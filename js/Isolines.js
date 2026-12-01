/**
 * Ядро изолиний: построение линий равного значения по регулярной сетке
 * методом марширующих квадратов (marching squares).
 *
 * Модуль не зависит ни от Three.js, ни от карты: на вход — сетка значений
 * (`GridLike`), на выход — набор полилиний в координатах (lon, lat).
 * Так его можно использовать и для изолиний из GeoTIFF, и для линий равных
 * искажений проекций, и для любых других скалярных полей.
 *
 * Алгоритм: для каждой ячейки 2×2 узла строится 4-битный индекс
 * (бит = узел ≥ уровня), по таблице из 16 случаев получаются отрезки
 * на рёбрах ячейки; рёбра сшиваются в полилинии по общим точкам-рёбрам.
 *
 * @module Isolines
 */
/* ================================================================
   Вспомогательное: геометрия и доступ к сетке
   ================================================================ */
/** Длина полилинии в градусах (евклидова в координатах lon/lat). */
export function lineLength(pts) {
    let len = 0;
    for (let i = 1; i < pts.length; i++) {
        const dx = pts[i][0] - pts[i - 1][0];
        const dy = pts[i][1] - pts[i - 1][1];
        len += Math.hypot(dx, dy);
    }
    return len;
}
/** Значение узла с учётом политики nodata; `NaN` означает «пропустить ячейку». */
function readNode(v, nodata, level) {
    if (v === null || v === undefined || Number.isNaN(v)) {
        if (nodata === 'zero')
            return 0;
        if (nodata === 'low')
            return level - 1;
        return NaN;
    }
    return v;
}
/* ================================================================
   Марширующие квадраты
   ================================================================ */
/**
 * Строит все изолинии заданного уровня по сетке.
 *
 * Контракт:
 * - возвращает массив полилиний в координатах (lon, lat);
 * - `closed === true` — контур замкнут, первая и последняя точки
 *   считаются соседними (повторять первую точку в конце не нужно);
 * - линии без данных (`nodata`) не проходят через дыры;
 * - линии короче `minLength` отбрасываются;
 * - пустой массив, если уровень вне диапазона значений поля.
 *
 * @param grid Сетка значений.
 * @param level Уровень изолинии.
 * @param opts Дополнительные параметры.
 */
export function marchingSquares(grid, level, opts = {}) {
    const nodata = opts.nodata ?? 'skip';
    const minLength = opts.minLength ?? 0;
    const W = grid.width;
    const H = grid.height;
    if (W < 2 || H < 2)
        return [];
    // Предвычисляем координаты узлов по осям (lonAt/latAt могут быть дорогими).
    const lons = new Float64Array(W);
    const lats = new Float64Array(H);
    for (let x = 0; x < W; x++)
        lons[x] = grid.lonAt(x);
    for (let y = 0; y < H; y++)
        lats[y] = grid.latAt(y);
    // Нормализованные значения узлов (NaN — для пропуска).
    const vals = new Float64Array(W * H);
    for (let i = 0; i < W * H; i++) {
        vals[i] = readNode(grid.values[i], nodata, level);
    }
    // Ключ ребра: уникальный идентификатор стороны ячейки, общий для соседних ячеек.
    // Горизонтальное ребро (x,y)→(x+1,y): id = 2*(y*W+x)
    // Вертикальное ребро (x,y)→(x,y+1): id = 2*(y*W+x)+1
    // Интерполяция идёт по узлам, поэтому точки на общем ребре одинаковые.
    const edgePoint = (ax, ay, bx, by) => {
        const va = vals[ay * W + ax];
        const vb = vals[by * W + bx];
        const t = va === vb ? 0.5 : (level - va) / (vb - va);
        return [
            lons[ax] + (lons[bx] - lons[ax]) * t,
            lats[ay] + (lats[by] - lats[ay]) * t,
        ];
    };
    const pointOf = new Map();
    const adj = new Map();
    const link = (a, b) => {
        let la = adj.get(a);
        if (!la) {
            la = [];
            adj.set(a, la);
        }
        la.push(b);
        let lb = adj.get(b);
        if (!lb) {
            lb = [];
            adj.set(b, lb);
        }
        lb.push(a);
    };
    const hId = (x, y) => 2 * (y * W + x); // ребро (x,y)-(x+1,y)
    const vId = (x, y) => 2 * (y * W + x) + 1; // ребро (x,y)-(x,y+1)
    // Таблица случаев: индекс = b0 | b1<<1 | b2<<2 | b3<<3, где
    // b0 — (x,y), b1 — (x+1,y), b2 — (x+1,y+1), b3 — (x,y+1).
    // Возвращает список пар рёбер (0=bottom,1=right,2=top,3=left), соединяемых отрезком.
    // Для седловых случаев (5 и 10) выбираем разрешение по среднему значению ячейки.
    const EDGES_OF_CASE = [
        [], // 0
        [[3, 0]], // 1
        [[0, 1]], // 2
        [[3, 1]], // 3
        [[1, 2]], // 4
        [[3, 2], [1, 0]], // 5  saddle (резолв ниже)
        [[0, 2]], // 6
        [[3, 2]], // 7
        [[2, 3]], // 8
        [[2, 0]], // 9
        [[2, 1], [0, 3]], // 10 saddle (резолв ниже)
        [[2, 1]], // 11
        [[1, 3]], // 12
        [[1, 0]], // 13
        [[0, 3]], // 14
        [], // 15
    ];
    for (let y = 0; y < H - 1; y++) {
        for (let x = 0; x < W - 1; x++) {
            const v0 = vals[y * W + x];
            const v1 = vals[y * W + x + 1];
            const v2 = vals[(y + 1) * W + x + 1];
            const v3 = vals[(y + 1) * W + x];
            if (Number.isNaN(v0) || Number.isNaN(v1) || Number.isNaN(v2) || Number.isNaN(v3))
                continue;
            let idx = 0;
            if (v0 >= level)
                idx |= 1;
            if (v1 >= level)
                idx |= 2;
            if (v2 >= level)
                idx |= 4;
            if (v3 >= level)
                idx |= 8;
            if (idx === 0 || idx === 15)
                continue;
            // Идентификаторы рёбер ячейки: 0=bottom (y), 1=right (x+1), 2=top (y+1), 3=left (x).
            const edgeKey = [
                hId(x, y), // 0 bottom
                vId(x + 1, y), // 1 right
                hId(x, y + 1), // 2 top
                vId(x, y), // 3 left
            ];
            // Точка на каждом ребре (кэшируем, чтобы соседние ячейки получали одну точку).
            const edgeGeom = [
                () => edgePoint(x, y, x + 1, y),
                () => edgePoint(x + 1, y, x + 1, y + 1),
                () => edgePoint(x, y + 1, x + 1, y + 1),
                () => edgePoint(x, y, x, y + 1),
            ];
            let pairs = EDGES_OF_CASE[idx];
            // Седловые случаи: разрешаем по среднему значению (как в isolines.js).
            if (idx === 5 || idx === 10) {
                const avg = (v0 + v1 + v2 + v3) / 4;
                // Соединяем так, чтобы центр «высокой» области оставался с ней.
                const centerHigh = avg >= level;
                const high5 = [[3, 2], [1, 0]]; // для 5
                const high10 = [[2, 1], [0, 3]]; // для 10
                if (idx === 5)
                    pairs = centerHigh ? [[3, 0], [1, 2]] : high5;
                else
                    pairs = centerHigh ? [[0, 3], [2, 1]] : high10;
            }
            for (const [e1, e2] of pairs) {
                const id1 = edgeKey[e1];
                const id2 = edgeKey[e2];
                if (!pointOf.has(id1))
                    pointOf.set(id1, edgeGeom[e1]());
                if (!pointOf.has(id2))
                    pointOf.set(id2, edgeGeom[e2]());
                link(id1, id2);
            }
        }
    }
    // Сшиваем граф в полилинии. Каждая вершина степени 2 — внутри линии,
    // степени 1 — конец разомкнутой линии.
    const visited = new Set();
    const lines = [];
    const walk = (start) => {
        const ids = [start];
        visited.add(start);
        let prev = -1;
        let cur = start;
        while (true) {
            const nb = adj.get(cur) ?? [];
            // Следующий — непосещённый сосед, отличный от предыдущего.
            let next = -1;
            for (const n of nb) {
                if (!visited.has(n)) {
                    next = n;
                    break;
                }
            }
            if (next === -1)
                break;
            visited.add(next);
            ids.push(next);
            prev = cur;
            cur = next;
        }
        // Пытаемся расширить в другую сторону от старта (для открытых линий).
        const pts = ids.map((id) => pointOf.get(id));
        return { pts, ids };
    };
    // Открытые линии: начинаем с концов (степень 1).
    const degree = (id) => (adj.get(id) ?? []).length;
    for (const id of adj.keys()) {
        if (visited.has(id))
            continue;
        if (degree(id) === 1) {
            const { pts } = walk(id);
            if (pts.length >= 2) {
                const line = { value: level, points: pts, closed: false };
                if (minLength <= 0 || lineLength(pts) >= minLength)
                    lines.push(line);
            }
        }
    }
    // Замкнутые контуры: все оставшиеся непосещённые (степень 2).
    for (const id of adj.keys()) {
        if (visited.has(id))
            continue;
        const { pts, ids } = walk(id);
        if (pts.length < 3)
            continue;
        // Контур замкнут, если последний узел соседствует с первым.
        const closed = (adj.get(ids[ids.length - 1]) ?? []).includes(ids[0]);
        const outPts = pts;
        const line = { value: level, points: outPts, closed };
        if (minLength <= 0 || lineLength(outPts) >= minLength)
            lines.push(line);
    }
    return lines;
}
/** Максимальное число уровней — защита от взрыва при маленьком шаге. */
const MAX_LEVELS = 1000;
/**
 * Строит набор уровней (кратных шагу) с признаком «главная».
 *
 * Контракт:
 * - уровни кратны шагу, а не отсчитываются от `min`;
 * - число уровней ограничено разумным максимумом;
 * - главные — кратные `majorStep` либо перечисленные в `majorLevels`;
 * - при некорректном диапазоне или шаге — пустой массив.
 */
export function buildLevels(opts) {
    const { min, max, step, levels, majorStep, majorLevels = [], inset = 0 } = opts;
    if (!Number.isFinite(min) || !Number.isFinite(max) || max < min)
        return [];
    const majorSet = new Set(majorLevels.map((v) => +v.toFixed(10)));
    const isMajor = (v) => {
        if (majorSet.has(+v.toFixed(10)))
            return true;
        if (majorStep && majorStep > 0) {
            const k = Math.round(v / majorStep);
            return Math.abs(k * majorStep - v) < 1e-9 * Math.max(1, Math.abs(majorStep));
        }
        return false;
    };
    let raw;
    if (levels && levels.length) {
        raw = levels.filter((v) => Number.isFinite(v) && v >= min && v <= max);
    }
    else {
        if (!step || !Number.isFinite(step) || step <= 0)
            return [];
        const span = max - min;
        const pad = inset * step;
        const first = Math.ceil((min + pad) / step) * step;
        const last = Math.floor((max - pad) / step) * step;
        if (last < first)
            return [];
        const count = Math.floor((last - first) / step + 1e-9) + 1;
        if (count > MAX_LEVELS)
            return [];
        raw = [];
        for (let i = 0; i < count; i++) {
            const v = first + i * step;
            // Округление убирает накопление погрешности 0.1+0.2-подобного.
            raw.push(+v.toPrecision(12));
        }
        void span;
    }
    return raw.slice(0, MAX_LEVELS).map((value) => ({ value, major: isMajor(value) }));
}
/* ================================================================
   Устойчивый диапазон
   ================================================================ */
/**
 * Устойчивый диапазон значений поля для построения уровней.
 *
 * Численно продифференцированное поле (искажения проекций) имеет единичные
 * узлы со значениями на несколько порядков больше остальных. По глобальному
 * максимуму шаг шкалы становится огромным. Поэтому верхняя граница берётся
 * по квантилю: хвост выбросов отбрасывается.
 *
 * @returns `{ min, max, maxRaw }`: устойчивая верхняя граница `max`,
 *          настоящий максимум `maxRaw`; `null`, если валидных значений нет.
 */
export function fieldRange(values, quantile = 0.995) {
    const arr = [];
    for (const v of values) {
        if (v === null || v === undefined || Number.isNaN(v))
            continue;
        arr.push(v);
    }
    if (!arr.length)
        return null;
    arr.sort((a, b) => a - b);
    const min = arr[0];
    const maxRaw = arr[arr.length - 1];
    const q = Math.min(1, Math.max(0, quantile));
    const idx = Math.min(arr.length - 1, Math.max(0, Math.floor(q * (arr.length - 1))));
    const max = arr[idx];
    return { min, max, maxRaw };
}
/** Билинейная выборка значения поля в точке (lon, lat), `null` вне сетки. */
function sampleField(grid, lon, lat) {
    const W = grid.width, H = grid.height;
    if (W < 2 || H < 2)
        return null;
    const x0 = grid.lonAt(0), x1 = grid.lonAt(W - 1);
    const y0 = grid.latAt(0), y1 = grid.latAt(H - 1);
    const fx = (lon - x0) / (x1 - x0) * (W - 1);
    const fy = (lat - y0) / (y1 - y0) * (H - 1);
    if (!Number.isFinite(fx) || !Number.isFinite(fy))
        return null;
    if (fx < 0 || fy < 0 || fx > W - 1 || fy > H - 1)
        return null;
    const ix = Math.min(W - 2, Math.floor(fx));
    const iy = Math.min(H - 2, Math.floor(fy));
    const tx = fx - ix, ty = fy - iy;
    const v00 = grid.values[iy * W + ix];
    const v10 = grid.values[iy * W + ix + 1];
    const v01 = grid.values[(iy + 1) * W + ix];
    const v11 = grid.values[(iy + 1) * W + ix + 1];
    if (v00 == null || v10 == null || v01 == null || v11 == null)
        return null;
    return (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
}
/**
 * Бергштрихи — короткие штрихи поперёк изолинии, направленные в сторону
 * УБЫВАНИЯ значения поля.
 *
 * Для каждой выбранной точки линии градиент берётся численно по билинейной
 * выборке (центральные разности, а у края сетки — односторонние). Штрих
 * откладывается против градиента. Плоское поле или точка вне сетки — штрих
 * пропускается.
 */
export function buildHachures(lines, grid, opts = {}) {
    const spacing = opts.spacing ?? 2;
    const length = opts.length ?? 0.4;
    const majorOnly = opts.majorOnly ?? false;
    const out = [];
    if (spacing <= 0 || length <= 0)
        return out;
    const dxStep = Math.abs(grid.lonAt(1) - grid.lonAt(0)) || 1e-6;
    const dyStep = Math.abs(grid.latAt(1) - grid.latAt(0)) || 1e-6;
    for (const line of lines) {
        if (majorOnly && !line.major)
            continue;
        const pts = line.points;
        if (pts.length < 2)
            continue;
        // Идём по линии, откладывая штрих каждые `spacing` градусов.
        let acc = spacing / 2;
        for (let i = 1; i < pts.length; i++) {
            const [ax, ay] = pts[i - 1];
            const [bx, by] = pts[i];
            const seg = Math.hypot(bx - ax, by - ay);
            if (seg === 0)
                continue;
            while (acc <= seg) {
                const t = acc / seg;
                const px = ax + (bx - ax) * t;
                const py = ay + (by - ay) * t;
                const g = gradient(grid, px, py, dxStep, dyStep);
                if (g) {
                    const gl = Math.hypot(g[0], g[1]);
                    if (gl > 0) {
                        // Направление штриха — против градиента (в сторону убывания).
                        const ux = -g[0] / gl, uy = -g[1] / gl;
                        out.push([
                            [px, py],
                            [px + ux * length, py + uy * length],
                        ]);
                    }
                }
                acc += spacing;
            }
            acc -= seg;
        }
    }
    return out;
}
/** Численный градиент поля в точке (центральные или односторонние разности). */
function gradient(grid, lon, lat, dx, dy) {
    const c = sampleField(grid, lon, lat);
    if (c === null)
        return null;
    const xp = sampleField(grid, lon + dx, lat);
    const xm = sampleField(grid, lon - dx, lat);
    const yp = sampleField(grid, lon, lat + dy);
    const ym = sampleField(grid, lon, lat - dy);
    let gx = null, gy = null;
    if (xp !== null && xm !== null)
        gx = (xp - xm) / (2 * dx);
    else if (xp !== null)
        gx = (xp - c) / dx;
    else if (xm !== null)
        gx = (c - xm) / dx;
    if (yp !== null && ym !== null)
        gy = (yp - ym) / (2 * dy);
    else if (yp !== null)
        gy = (yp - c) / dy;
    else if (ym !== null)
        gy = (c - ym) / dy;
    if (gx === null || gy === null)
        return null;
    return [gx, gy];
}
/**
 * Выбирает точки для подписей на изолиниях.
 *
 * Подпись ставится с заданным шагом вдоль линии, угол наклона берётся по
 * касательной в точке. На замкнутом контуре — одна подпись.
 */
export function placeLabels(lines, opts = {}) {
    const along = opts.alongSpacing ?? 25;
    const majorOnly = opts.majorOnly ?? false;
    const startOffset = opts.startOffset ?? 10;
    const out = [];
    for (const line of lines) {
        const major = !!line.major;
        if (majorOnly && !major)
            continue;
        const pts = line.points;
        if (pts.length < 2)
            continue;
        const total = lineLength(pts);
        if (total === 0)
            continue;
        // Замкнутый контур: одна подпись в середине длины.
        if (line.closed) {
            const pos = total / 2;
            const hit = pointAtDistance(pts, pos);
            if (hit)
                out.push({ value: line.value, major, point: hit.point, angle: hit.angle });
            continue;
        }
        // Открытая линия: подписи с шагом `along`, начиная с `startOffset`.
        for (let d = startOffset; d < total; d += along) {
            const hit = pointAtDistance(pts, d);
            if (hit)
                out.push({ value: line.value, major, point: hit.point, angle: hit.angle });
        }
    }
    return out;
}
/** Точка на полилинии на расстоянии `d` от начала + касательная (градусы). */
function pointAtDistance(pts, d) {
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
        const [ax, ay] = pts[i - 1];
        const [bx, by] = pts[i];
        const seg = Math.hypot(bx - ax, by - ay);
        if (acc + seg >= d) {
            const t = seg === 0 ? 0 : (d - acc) / seg;
            const point = [ax + (bx - ax) * t, ay + (by - ay) * t];
            const angle = (Math.atan2(by - ay, bx - ax) * 180) / Math.PI;
            return { point, angle };
        }
        acc += seg;
    }
    return null;
}
