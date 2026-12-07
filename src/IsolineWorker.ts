/**
 * Воркер построения изолиний.
 *
 * Вся тяжёлая математика (marching squares, даунсэмпл, уровни, бергштрихи) выполняется
 * здесь, вне основного потока. Воркер получает сетку растра и параметры и возвращает
 * плоские Float32Array в координатах CRS растра (transferable — без копирования).
 *
 * Перевод в lon/lat и создание THREE-объектов остаются в основном потоке
 * (нужны Projections и карта), они выполняются порционно в IsolineLayer.
 *
 * Код воркера собирается из самих функций модуля Isolines.ts через Function#toString,
 * поэтому математика существует в одном экземпляре.
 *
 * @module IsolineWorker
 */

import {
    marchingSquares,
    tangentPoints,
    buildLevels,
    fieldRange,
    buildHachures,
    lineLength,
    metersToDegrees,
    readNode,
    cumulativeLengths,
    turnAngles,
    hachureDirection,
    pointAt,
    hachureDistances,
    sampleField,
    gradient,
    isInwardRing,
} from './Isolines.js';

/** Входные данные задачи. */
export interface IsolineWorkerRequest {
    id: number;
    grid: { width: number; height: number; values: Array<number | null>;
            origin: [number, number]; resolution: [number, number] };
    params: {
        step: number; levels: number[] | null; majorStep: number; majorLevels: number[] | null;
        quantile: number; min: number | null; max: number | null; precision: number;
        minLength: number;
        hachures: boolean; hachureSpacing: number; hachureMajorOnly: boolean;
        hachureEveryNth: number; hachureNiceCorners: boolean;
        geo: boolean; latMid: number;
    };
}

/**
 * Результат: все линии одним буфером.
 *  - lineCoords: Float32Array x,y,x,y,... (CRS);
 *  - lineOffsets: Int32Array — начала линий в точках (длина = lineCount + 1);
 *  - lineMeta: Float64Array [value, major(0/1), closed(0/1)] на линию;
 *  - hachCoords: Float32Array отрезков (4 значения: ax,ay,bx,by);
 */
export interface IsolineWorkerResult {
    id: number;
    lineCoords: Float32Array;
    lineOffsets: Int32Array;
    lineMeta: Float64Array;
    hachCoords: Float32Array;
    levels: Array<{ value: number; major: boolean }>;
    range: { min: number; max: number } | null;
}

/**
 * Соединяет точки касаний в цепочки по соседству вдоль строки (одинаковая широта).
 * Точки одной строки, идущие подряд по долготе с шагом сетки, образуют одну полилинию.
 * Самодостаточна: сериализуется в воркер вместе с runIsolineJob.
 */
export function chainTangents(
    pts: Array<[number, number]>,
    gridLike: { lonAt: (x: number) => number; width: number },
): Array<Array<[number, number]>> {
    if (pts.length === 0) return [];
    // Шаг сетки по долготе — по первым двум столбцам.
    const dLon = Math.abs(gridLike.lonAt(1) - gridLike.lonAt(0)) || 1;
    // Группировка по широте (одинаковые строки).
    const byLat = new Map<number, Array<[number, number]>>();
    for (const p of pts) {
        const key = p[1];
        let arr = byLat.get(key);
        if (!arr) { arr = []; byLat.set(key, arr); }
        arr.push(p);
    }
    const chains: Array<Array<[number, number]>> = [];
    for (const row of byLat.values()) {
        row.sort((a, b) => a[0] - b[0]);
        let cur: Array<[number, number]> = [row[0]];
        for (let i = 1; i < row.length; i++) {
            // Соседний по долготе: разрыв не больше полутора шагов сетки.
            if (row[i][0] - row[i - 1][0] <= dLon * 1.5) {
                cur.push(row[i]);
            } else {
                if (cur.length >= 2) chains.push(cur);
                cur = [row[i]];
            }
        }
        if (cur.length >= 2) chains.push(cur);
    }
    return chains;
}

/**
 * Тело воркера. Самодостаточно: использует только функции, переданные в строке кода.
 * Ниже функция сериализуется в строку и подставляется в Blob.
 */
export function runIsolineJob(req: IsolineWorkerRequest): IsolineWorkerResult {
    const g = req.grid;
    const p = req.params;

    // Диапазон и уровни — по исходным данным (шкала не зависит от precision).
    const range = (Number.isFinite(p.min) && Number.isFinite(p.max))
        ? { min: p.min as number, max: p.max as number }
        : fieldRange(g.values, p.quantile);
    if (!range) {
        return emptyResult(req.id, null);
    }
    const span = range.max - range.min;
    const step = p.step > 0 ? p.step : (span / 20 || 1);
    const majorStep = p.majorStep > 0 ? p.majorStep : step * 5;
    const levels = buildLevels({
        min: range.min, max: range.max,
        step: p.levels ? undefined : step,
        levels: p.levels ?? undefined,
        majorStep,
        majorLevels: p.majorLevels ?? undefined,
    });

    // Точность: 0 — ничего не строим.
    const precision = Math.max(0, Math.min(1, Number.isFinite(p.precision) ? p.precision : 1));
    if (precision <= 0) return emptyResult(req.id, range, levels);

    const grid = downsample(g, 1 / precision);
    const gridLike = {
        width: grid.width,
        height: grid.height,
        values: grid.values,
        lonAt: (x: number) => grid.origin[0] + x * grid.resolution[0],
        latAt: (y: number) => grid.origin[1] + y * grid.resolution[1],
    };

    // Все линии в CRS.
    const iso: Array<{ value: number; major: boolean; points: [number, number][]; closed: boolean }> = [];
    for (const lvl of levels) {
        for (const line of marchingSquares(gridLike, lvl.value, { nodata: 'skip', minLength: 0 })) {
            iso.push({ value: lvl.value, major: lvl.major, points: line.points, closed: line.closed });
        }
        // Касания уровня (поле касается уровня с одной стороны — например, m = 1 на Меркаторе):
        // соединяем точки касаний в полилинии по широте-строке и кладём в тот же поток, что и линии,
        // чтобы они получили тот же стиль и подпись уровня.
        const touch = tangentPoints(gridLike, lvl.value);
        for (const chain of chainTangents(touch, gridLike)) {
            iso.push({ value: lvl.value, major: lvl.major, points: chain, closed: false });
        }
    }

    // Упаковка линий.
    let totalPts = 0;
    for (const l of iso) totalPts += l.points.length;
    const lineCoords = new Float32Array(totalPts * 2);
    const lineOffsets = new Int32Array(iso.length + 1);
    const lineMeta = new Float64Array(iso.length * 3);
    let k = 0;
    for (let i = 0; i < iso.length; i++) {
        const l = iso[i];
        lineOffsets[i] = k / 2;
        for (const [x, y] of l.points) { lineCoords[k++] = x; lineCoords[k++] = y; }
        lineMeta[i * 3] = l.value;
        lineMeta[i * 3 + 1] = l.major ? 1 : 0;
        lineMeta[i * 3 + 2] = l.closed ? 1 : 0;
    }
    lineOffsets[iso.length] = k / 2;

    // Бергштрихи (в CRS): шаг в метрах → в единицы сетки для географического CRS.
    let hachCoords = new Float32Array(0);
    if (p.hachures) {
        // Шаг задан явно — переводим метры в единицы сетки; не задан — режим «по экрану».
        let spacing: number | undefined = undefined;
        if (p.hachureSpacing > 0) {
            spacing = p.geo ? metersToDegrees(p.hachureSpacing, p.latMid).dLat : p.hachureSpacing;
        }
        const segs = buildHachures(iso, gridLike, {
            spacing,
            length: 1,
            majorOnly: p.hachureMajorOnly,
            everyNth: p.hachureEveryNth,
            niceCorners: p.hachureNiceCorners,
        });
        hachCoords = new Float32Array(segs.length * 4);
        for (let i = 0; i < segs.length; i++) {
            const [a, b] = segs[i];
            hachCoords[i * 4] = a[0]; hachCoords[i * 4 + 1] = a[1];
            hachCoords[i * 4 + 2] = b[0]; hachCoords[i * 4 + 3] = b[1];
        }
    }

    return {
        id: req.id,
        lineCoords, lineOffsets, lineMeta, hachCoords,
        levels: levels.map((l) => ({ value: l.value, major: l.major })),
        range,
    };
}

function emptyResult(id: number, range: any, levels: any[] = []): IsolineWorkerResult {
    return {
        id,
        lineCoords: new Float32Array(0),
        lineOffsets: new Int32Array(1),
        lineMeta: new Float64Array(0),
        hachCoords: new Float32Array(0),
        levels: levels.map((l) => ({ value: l.value, major: l.major })),
        range,
    };
}

/** Блочное усреднение (как downsampleGrid в IsolineLayer), nodata исключается. */
function downsample(g: any, factor: number): any {
    if (factor <= 1) return g;
    const W = Math.max(2, Math.floor(g.width / factor));
    const H = Math.max(2, Math.floor(g.height / factor));
    const fx = g.width / W, fy = g.height / H;
    const values = new Array(W * H);
    for (let by = 0; by < H; by++) {
        const y0 = Math.floor(by * fy), y1 = Math.min(g.height, Math.floor((by + 1) * fy));
        for (let bx = 0; bx < W; bx++) {
            const x0 = Math.floor(bx * fx), x1 = Math.min(g.width, Math.floor((bx + 1) * fx));
            let s = 0, n = 0;
            for (let y = y0; y < y1; y++) {
                for (let x = x0; x < x1; x++) {
                    const v = g.values[y * g.width + x];
                    if (v === null || v === undefined || Number.isNaN(v)) continue;
                    s += v; n++;
                }
            }
            values[by * W + bx] = n ? s / n : null;
        }
    }
    return { width: W, height: H, values,
             origin: g.origin, resolution: [g.resolution[0] * fx, g.resolution[1] * fy] };
}

/**
 * Собирает исходник воркера: сериализованные функции + обработчик сообщений.
 * Вызывается один раз; результат кэшируется.
 */
export function buildWorkerSource(): string {
    // Полный набор функций модуля: внутренние зависимости (readNode, gradient, …)
    // должны быть в воркере, иначе вызов упадёт с ReferenceError.
    const fns = [
        lineLength, readNode, marchingSquares, tangentPoints, chainTangents, buildLevels, fieldRange,
        metersToDegrees, cumulativeLengths, turnAngles, hachureDirection,
        pointAt, hachureDistances, sampleField, buildHachures, gradient, isInwardRing,
    ].map((f) => f.toString()).join('\n');
    // Имя вызываемой функции в воркере берём из самой строки объявления, а не из
    // литерала 'runIsolineJob': минификатор переименовывает функцию (runIsolineJob → P),
    // а текст внутри шаблона остаётся прежним → ReferenceError в воркере.
    // Поэтому в воркер кладём явный алиас с фиксированным именем.
    return `
${fns}
${runIsolineJob.toString()}
${emptyResult.toString()}
${downsample.toString()}
const __runIsolineJob = ${runIsolineJob.name};
self.onmessage = (e) => {
    const res = __runIsolineJob(e.data);
    const transfer = [res.lineCoords.buffer, res.lineOffsets.buffer,
                      res.lineMeta.buffer, res.hachCoords.buffer];
    self.postMessage(res, transfer);
};
`;
}
