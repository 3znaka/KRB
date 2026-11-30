// @ts-nocheck
/**
 * Ядро изолиний: построение линий равного значения по регулярной сетке
 * методом марширующих квадратов (marching squares).
 *
 * Модуль не зависит ни от Three.js, ни от карты: на вход — сетка значений
 * (`HeatmapGrid` или любой объект с `values/width/height/lonAt/latAt`),
 * на выход — набор полилиний в координатах (lon, lat). Так его можно
 * использовать и для изолиний из GeoTIFF, и для линий равных искажений
 * проекций, и для любых других скалярных полей.
 *
 * @module Isolines
 */

/** Точка в географических координатах. */
export type LonLat = [number, number];

/** Значение поля в узле: число или `null` (нет данных). */
export type NodeValue = number | null;

/** Минимальная сетка, с которой работает построитель. */
export interface GridLike {
    width: number;
    height: number;
    values: NodeValue[];
    lonAt(x: number): number;
    latAt(y: number): number;
}

/** Одна изолиния — замкнутая или разомкнутая полилиния. */
export interface IsoLine {
    /** Уровень значения, которому соответствует линия. */
    value: number;
    /** Точки линии в порядке обхода. */
    points: LonLat[];
    /** Замкнутая ли линия (контур внутри сетки). */
    closed: boolean;
}

export interface MarchingOptions {
    /**
     * Как трактовать `null`/NaN в узлах.
     * - `'skip'` — клетки с дырами пропускаются (линия рвётся);
     * - `'zero'` — считать их нулём;
     * - `'low'` — считать значением ниже уровня (поле «дыр» не пересекается).
     * По умолчанию `'skip'`.
     */
    nodata?: 'skip' | 'zero' | 'low';
    /** Минимальная длина линии в градусах, короче — отбрасываем. По умолчанию 0. */
    minLength?: number;
}

/**
 * Строит все изолинии заданного уровня по сетке.
 *
 * Алгоритм: для каждой клетки сетки 2×2 вычисляется её тип по знаку
 * (v − level) в четырёх углах (16 вариантов), и по типу выводится
 * отрезок (или два отрезка) линии внутри клетки. Затем отрезки
 * склеиваются в полилинии.
 */
export function marchingSquares(
    grid: GridLike,
    levelIn: number,
    opts: MarchingOptions = {},
): IsoLine[] {
    if (!grid || grid.width < 2 || grid.height < 2) return [];
    if (!Number.isFinite(levelIn)) return [];
    const nodata = opts.nodata ?? 'skip';
    const minLen = opts.minLength ?? 0;

    // Сдвиг уровня только для знаков (маски), чтобы ни один узел не лежал ровно
    // на уровне. Доли интерполяции считаем по исходному уровню.
    const bias = levelBias(grid, levelIn);
    const level = levelIn + bias;

    const W = grid.width, H = grid.height;
    const CW = W - 1, CH = H - 1;               // число клеток по осям

    // ── 1. Маски клеток и значения узлов ──
    // Узел (x,y) «выше» если значение > level. Клетка (x,y) имеет углы
    // (x,y),(x+1,y),(x+1,y+1),(x,y+1). Узлы без данных — по политике nodata.
    const nodeVal = new Float64Array(W * H);
    const nodeOk = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            const v = getNode(grid, x, y, nodata);
            const i = y * W + x;
            if (v === undefined) { nodeOk[i] = 0; nodeVal[i] = 0; }
            else { nodeOk[i] = 1; nodeVal[i] = v; }
        }
    }

    // ── 2. Для каждой клетки — список переходов по её сторонам ──
    // Стороны: 0 — низ (y), 1 — право (x+1), 2 — верх (y+1), 3 — лево (x).
    // Внутри клетки линия соединяет пары сторон. Для каждой стороны клетки
    // известно, какая соседняя клетка её делит (см. neighbour ниже).
    const cellMask = new Uint8Array(CW * CH);
    const cellOk = new Uint8Array(CW * CH);
    for (let y = 0; y < CH; y++) {
        for (let x = 0; x < CW; x++) {
            const i00 = y * W + x, i10 = i00 + 1, i01 = i00 + W, i11 = i01 + 1;
            const ci = y * CW + x;
            if (!nodeOk[i00] || !nodeOk[i10] || !nodeOk[i01] || !nodeOk[i11]) {
                cellOk[ci] = 0; continue;
            }
            cellOk[ci] = 1;
            let m = 0;
            if (nodeVal[i00] > level) m |= 1;
            if (nodeVal[i10] > level) m |= 2;
            if (nodeVal[i01] > level) m |= 4;
            if (nodeVal[i11] > level) m |= 8;
            cellMask[ci] = m;
        }
    }

    // ── 3. Пары сторон на клетку по маске (седло — по центру) ──
    // Стороны: 0 низ, 1 право, 2 верх, 3 лево.
    const pairsFor = (x: number, y: number, m: number): [number, number][] => {
        switch (m) {
            case 1: return [[3, 0]];
            case 2: return [[0, 1]];
            case 3: return [[3, 1]];
            case 4: return [[2, 3]];
            case 5: return saddlePairs(x, y, m, nodeVal, W, level, [[3, 0], [2, 1]], [[3, 2], [0, 1]]);
            case 6: return [[0, 2]];
            case 7: return [[2, 1]];
            case 8: return [[1, 2]];
            case 9: return [[1, 0]];
            case 10: return saddlePairs(x, y, m, nodeVal, W, level, [[3, 1], [0, 2]], [[3, 0], [1, 2]]);
            case 11: return [[3, 2]];
            case 12: return [[1, 3]];
            case 13: return [[1, 2]];
            case 14: return [[0, 2]];
            default: return [];
        }
    };

    // ── 4. Обход: переходы между клетками по общим сторонам ──
    // Сторона клетки (x,y) с номером s соединяется с соседом:
    //   низ(0)  → клетка (x, y-1), её сторона верх(2)
    //   право(1)→ клетка (x+1, y), её сторона лево(3)
    //   верх(2) → клетка (x, y+1), её сторона низ(0)
    //   лево(3) → клетка (x-1, y), её сторона право(1)
    // Каждая сторона клетки делит ровно одно ребро сетки, поэтому
    // переход структурный: без сравнения координат и округлений.
    const sideCell = (x: number, y: number, s: number): [number, number, number] => {
        switch (s) {
            case 0: return [x, y - 1, 2];
            case 1: return [x + 1, y, 3];
            case 2: return [x, y + 1, 0];
            default: return [x - 1, y, 1];
        }
    };

    // Точка на стороне клетки (x,y): доля t от начала стороны.
    // Используем доли по исходному уровню levelIn (без сдвига).
    const sidePoint = (x: number, y: number, s: number): LonLat => {
        const n00 = y * W + x, n10 = n00 + 1, n01 = n00 + W, n11 = n01 + 1;
        const e00 = nodeVal[n00] - levelIn, e10 = nodeVal[n10] - levelIn;
        const e01 = nodeVal[n01] - levelIn, e11 = nodeVal[n11] - levelIn;
        let t: number;
        switch (s) {
            case 0: t = frac(e00, e10); break;
            case 1: t = frac(e10, e11); break;
            case 2: t = frac(e01, e11); break;
            default: t = frac(e00, e01); break;
        }
        return pointOnEdge(x, y, s, t, grid);
    };

    // used[ci*4 + s] — сторона клетки ci уже пройдена/занята.
    const used = new Uint8Array(CW * CH * 4);
    const out: IsoLine[] = [];

    // Пары сторон клетки: из стороны `s` идём через линию в сторону `o`.
    const otherSide = (x: number, y: number, m: number, s: number): number => {
        for (const [a, b] of pairsFor(x, y, m)) {
            if (a === s) return b;
            if (b === s) return a;
        }
        return -1;
    };

    // Строит линию, начиная из клетки (cx,cy) со стороны s0, идя в направлении
    // «от s0 через клетку»; возвращает точки и признак замыкания.
    const walk = (startX: number, startY: number, startS: number) => {
        const pts: LonLat[] = [];
        // Первая точка — на стороне startS клетки start.
        pts.push(sidePoint(startX, startY, startS));
        let cx = startX, cy = startY, entry = startS;
        let closed = false;
        while (true) {
            const ci = cy * CW + cx;
            const exit = otherSide(cx, cy, cellMask[ci], entry);
            if (exit < 0) break;
            used[ci * 4 + entry] = 1;
            used[ci * 4 + exit] = 1;
            pts.push(sidePoint(cx, cy, exit));
            const [nx, ny, ns] = sideCell(cx, cy, exit);
            if (nx < 0 || ny < 0 || nx >= CW || ny >= CH) break;   // край сетки
            const nci = ny * CW + nx;
            if (!cellOk[nci] || cellMask[nci] === 0 || cellMask[nci] === 15) break;
            if (used[nci * 4 + ns]) {
                // Вернулись к стартовой стороне — замкнутый контур.
                if (nx === startX && ny === startY && ns === startS) closed = true;
                break;
            }
            cx = nx; cy = ny; entry = ns;
        }
        return { pts, closed };
    };

    // ── 5. Сначала разомкнутые линии: стартуем с краёв сетки ──
    // Сторона клетки на краю сетки (сосед отсутствует) — конец линии.
    const onBoundary = (x: number, y: number, s: number): boolean => {
        const [nx, ny] = sideCell(x, y, s);
        return nx < 0 || ny < 0 || nx >= CW || ny >= CH;
    };

    for (let y = 0; y < CH; y++) {
        for (let x = 0; x < CW; x++) {
            const ci = y * CW + x;
            if (!cellOk[ci]) continue;
            const m = cellMask[ci];
            if (m === 0 || m === 15) continue;
            for (const [a, b] of pairsFor(x, y, m)) {
                for (const s of [a, b]) {
                    if (used[ci * 4 + s] || !onBoundary(x, y, s)) continue;
                    // Старт с граничной стороны: идём внутрь.
                    const { pts } = walkFrom(x, y, s);
                    pushLine(out, levelIn, pts, false, minLen);
                }
            }
        }
    }

    // walkFrom — старт от граничной стороны: линия идёт внутрь клетки.
    function walkFrom(x: number, y: number, s: number) {
        const pts: LonLat[] = [sidePoint(x, y, s)];
        let cx = x, cy = y, entry = s;
        while (true) {
            const ci = cy * CW + cx;
            const exit = otherSide(cx, cy, cellMask[ci], entry);
            if (exit < 0) break;
            used[ci * 4 + entry] = 1;
            used[ci * 4 + exit] = 1;
            pts.push(sidePoint(cx, cy, exit));
            const [nx, ny, ns] = sideCell(cx, cy, exit);
            if (nx < 0 || ny < 0 || nx >= CW || ny >= CH) break;
            const nci = ny * CW + nx;
            if (!cellOk[nci] || cellMask[nci] === 0 || cellMask[nci] === 15) break;
            if (used[nci * 4 + ns]) break;
            cx = nx; cy = ny; entry = ns;
        }
        return { pts };
    }

    // ── 6. Оставшиеся — замкнутые контуры ──
    for (let y = 0; y < CH; y++) {
        for (let x = 0; x < CW; x++) {
            const ci = y * CW + x;
            if (!cellOk[ci]) continue;
            const m = cellMask[ci];
            if (m === 0 || m === 15) continue;
            for (const [a, b] of pairsFor(x, y, m)) {
                for (const s of [a, b]) {
                    if (used[ci * 4 + s]) continue;
                    const { pts, closed } = walk(x, y, s);
                    pushLine(out, levelIn, pts, closed, minLen);
                }
            }
        }
    }

    return out;
}

/**
 * Седло (маски 5 и 10): два варианта соединения сторон. Выбираем по центру
 * клетки; для вырожденного случая (поле вдоль одной оси) берём сквозной вариант.
 */
function saddlePairs(
    x: number, y: number, m: number,
    nodeVal: Float64Array, W: number, level: number,
    variantA: [number, number][],
    variantB: [number, number][],
): [number, number][] {
    const n00 = y * W + x;
    const d00 = nodeVal[n00], d10 = nodeVal[n00 + 1];
    const d01 = nodeVal[n00 + W], d11 = nodeVal[n00 + W + 1];
    const centre = (d00 + d10 + d01 + d11) / 4;
    const vertical = d00 === d01 && d10 === d11;
    const horizontal = d00 === d10 && d01 === d11;
    if (vertical || horizontal) return variantA;
    const centreAbove = centre > level;
    const aboveAtCorner00 = d00 > level;
    return centreAbove === aboveAtCorner00 ? variantA : variantB;
}
/** Малый сдвиг уровня: сотая доля минимального ненулевого |v − level|. */
function levelBias(grid: GridLike, level: number): number {
    let minGap = Infinity;
    for (const v of grid.values) {
        if (v === null || v === undefined || !Number.isFinite(v)) continue;
        const g = Math.abs(v - level);
        if (g > 0 && g < minGap) minGap = g;
    }
    if (!Number.isFinite(minGap)) return 0;
    return minGap * 0.01;
}

/** Значение узла с учётом политики nodata; `undefined` — узел непригоден. */
function getNode(grid: GridLike, x: number, y: number, nodata: string): number | undefined {
    const v = grid.values[y * grid.width + x];
    if (v === null || v === undefined || !Number.isFinite(v)) {
        if (nodata === 'zero') return 0;
        if (nodata === 'low') return -Infinity;
        return undefined;
    }
    return v;
}

/** Доля t ∈ [0,1] между двумя значениями (нулевая точка интерполяции). */
function frac(a: number, b: number): number {
    const d = a - b;
    if (!Number.isFinite(d) || Math.abs(d) < 1e-12) return 0.5;
    const t = a / d;
    return t < 0 ? 0 : t > 1 ? 1 : t;
}

/** Точка на стороне клетки (x,y) по доле t: 0 низ, 1 право, 2 верх, 3 лево. */
function pointOnEdge(x: number, y: number, which: number, t: number, grid: GridLike): LonLat {
    const lon0 = grid.lonAt(x), lon1 = grid.lonAt(x + 1);
    const lat0 = grid.latAt(y), lat1 = grid.latAt(y + 1);
    switch (which) {
        case 0: return [lon0 + (lon1 - lon0) * t, lat0];
        case 1: return [lon1, lat0 + (lat1 - lat0) * t];
        case 2: return [lon0 + (lon1 - lon0) * t, lat1];
        case 3: return [lon0, lat0 + (lat1 - lat0) * t];
        default: return [lon0, lat0];
    }
}

function pushLine(out: IsoLine[], level: number, pts: LonLat[], closed: boolean, minLen: number): void {
    if (pts.length < 2) return;
    if (minLen > 0 && lineLength(pts) < minLen) return;
    out.push({ value: level, points: pts, closed });
}

export function lineLength(pts: LonLat[]): number {
    let s = 0;
    for (let i = 1; i < pts.length; i++) {
        s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    }
    return s;
}

/* ================================================================
   Набор уровней
   ================================================================ */

export interface LevelOptions {
    /** Диапазон значений поля. */
    min: number;
    max: number;
    /** Шаг между изолиниями. */
    step?: number;
    /** Или явный список уровней (приоритетнее `step`). */
    levels?: number[];
    /** Шаг главных (утолщённых) изолиний — кратный `step`. */
    majorStep?: number;
    /** Отдельные уровни, принудительно считающиеся главными. */
    majorLevels?: number[];
    /** Не строить линии у самого края диапазона (доля шага), по умолчанию 0. */
    inset?: number;
}

/** Один уровень изолинии с признаком «главная». */
export interface IsoLevel {
    value: number;
    major: boolean;
}

/**
 * Строит набор уровней от min до max с заданным шагом.
 *
 * Главными считаются уровни, кратные `majorStep` (если задан),
 * либо перечисленные в `majorLevels`.
 */
export function buildLevels(opts: LevelOptions): IsoLevel[] {
    const { min, max } = opts;
    if (!Number.isFinite(min) || !Number.isFinite(max) || !(max > min)) return [];

    let values: number[] = [];
    if (Array.isArray(opts.levels) && opts.levels.length) {
        values = opts.levels.filter(v => Number.isFinite(v) && v >= min && v <= max);
    } else {
        const step = opts.step;
        if (!Number.isFinite(step) || !(step > 0)) return [];
        // Начинаем с первого кратного шага не ниже min (+ inset).
        const inset = opts.inset != null ? opts.inset * step : 0;
        const from = min + inset;
        const to = max - inset;
        // Число уровней ограничиваем, чтобы случайно не построить миллионы линий.
        const count = Math.floor((to - from) / step) + 1;
        if (count > 5000) {
            // Прореживаем шаг, сохраняя первые уровни.
            const k = Math.ceil(count / 5000);
            const stepK = step * k;
            for (let v = Math.ceil(from / stepK) * stepK; v <= to + 1e-12; v += stepK) values.push(v);
        } else {
            for (let v = Math.ceil(from / step - 1e-9) * step; v <= to + 1e-12; v += step) values.push(v);
        }
    }

    const majorSet = new Set((opts.majorLevels ?? []).map(v => roundKey(v)));
    const majorStep = opts.majorStep;

    return values.map(v => {
        let major = false;
        if (majorSet.size) major = majorSet.has(roundKey(v));
        if (majorStep && Number.isFinite(majorStep) && majorStep > 0) {
            const q = v / majorStep;
            major = major || Math.abs(q - Math.round(q)) < 1e-6;
        }
        return { value: v, major };
    });
}

function roundKey(v: number): number {
    return Math.round(v * 1e6) / 1e6;
}

/* ================================================================
   Бергштрихи
   ================================================================ */

export interface HachureOptions {
    /** Шаг между штрихами вдоль линии, в градусах. По умолчанию 2. */
    spacing?: number;
    /** Длина штриха в градусах. По умолчанию 0.4. */
    length?: number;
    /** Только на главных изолиниях. По умолчанию false. */
    majorOnly?: boolean;
}

/**
 * Бергштрихи (hachures) — короткие штрихи поперёк изолинии, направленные
 * в сторону УБЫВАНИЯ значения поля.
 *
 * Для каждого штриха берётся точка на линии, вычисляется градиент поля
 * численно по сетке, и штрих откладывается против градиента
 * (туда, где значение меньше). Если градиент не определён, штрих
 * пропускается.
 *
 * @param lines Изолинии из `marchingSquares`.
 * @param grid Сетка поля (для градиента).
 * @param opts Параметры штрихов.
 */
export function buildHachures(
    lines: IsoLine[],
    grid: GridLike,
    opts: HachureOptions = {},
): Segment[] {
    const spacing = opts.spacing ?? 2;
    const len = opts.length ?? 0.4;
    if (!(spacing > 0) || !(len > 0)) return [];

    const out: Segment[] = [];

    for (const line of lines) {
        const pts = line.points;
        if (pts.length < 2) continue;

        // Пройдём вдоль линии, отмеряя расстояние.
        let acc = spacing * 0.5;      // сдвиг, чтобы не ставить штрих на самом начале
        for (let i = 1; i < pts.length; i++) {
            const a = pts[i - 1];
            const b = pts[i];
            const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (!(segLen > 0)) continue;

            while (acc <= segLen) {
                const t = acc / segLen;
                const p: LonLat = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
                const h = hachureAt(p, grid, a, b, len);
                if (h) out.push(h);
                acc += spacing;
            }
            acc -= segLen;
        }
    }
    return out;
}

/** Один бергштрих в точке p, перпендикулярно направлению a→b. */
function hachureAt(p: LonLat, grid: GridLike, a: LonLat, b: LonLat, len: number): Segment | null {
    // Касательная к линии.
    let tx = b[0] - a[0], ty = b[1] - a[1];
    const tl = Math.hypot(tx, ty);
    if (!(tl > 0)) return null;
    tx /= tl; ty /= tl;

    // Градиент поля (по сетке): направление роста значения.
    const g = gradientAt(grid, p[0], p[1]);
    if (!g) return null;

    // Вектор убывания — против градиента.
    let gx = -g[0], gy = -g[1];
    const gl = Math.hypot(gx, gy);
    if (!(gl > 1e-12)) return null;
    gx /= gl; gy /= gl;

    // Проекция на нормаль к линии, чтобы штрих был перпендикулярен изолинии
    // и указывал именно вниз по склону.
    let nx = -ty, ny = tx;
    if (nx * gx + ny * gy < 0) { nx = -nx; ny = -ny; }

    return [p, [p[0] + nx * len, p[1] + ny * len]];
}

/** Градиент поля по сетке (в градусах), `null` вне сетки. */
function gradientAt(grid: GridLike, lon: number, lat: number): [number, number] | null {
    const dx = (grid.lonAt(grid.width - 1) - grid.lonAt(0)) / (grid.width - 1);
    const dy = (grid.latAt(grid.height - 1) - grid.latAt(0)) / (grid.height - 1);
    if (!(dx > 0) || !(dy > 0)) return null;

    const vL = sampleNearest(grid, lon - dx, lat);
    const vR = sampleNearest(grid, lon + dx, lat);
    const vB = sampleNearest(grid, lon, lat - dy);
    const vT = sampleNearest(grid, lon, lat + dy);
    if (vL === null || vR === null || vB === null || vT === null) return null;

    return [(vR - vL) / (2 * dx), (vT - vB) / (2 * dy)];
}

function sampleNearest(grid: GridLike, lon: number, lat: number): number | null {
    const fx = (grid.width - 1) * (lon - grid.lonAt(0)) / (grid.lonAt(grid.width - 1) - grid.lonAt(0));
    const fy = (grid.height - 1) * (lat - grid.latAt(0)) / (grid.latAt(grid.height - 1) - grid.latAt(0));
    if (fx < 0 || fy < 0 || fx > grid.width - 1 || fy > grid.height - 1) return null;
    const v = grid.values[Math.round(fy) * grid.width + Math.round(fx)];
    return v === null || v === undefined || !Number.isFinite(v) ? null : v;
}

/* ================================================================
   Подписи изолиний
   ================================================================ */

export interface LabelCandidate {
    value: number;
    major: boolean;
    /** Точка на линии, где ставим подпись (в градусах). */
    point: LonLat;
    /** Угол наклона линии в этой точке, градусы (для повёрнутой подписи). */
    angle: number;
}

export interface LabelPlacementOptions {
    /** Минимальное расстояние между подписями ОДНОЙ линии, градусы. По умолчанию 25. */
    alongSpacing?: number;
    /** Подписывать только главные изолинии. По умолчанию false. */
    majorOnly?: boolean;
    /** Начинать подпись с отступом от начала линии, градусы. По умолчанию 10. */
    startOffset?: number;
}

/**
 * Выбирает точки для подписей на изолиниях.
 *
 * Подпись ставится с заданным шагом вдоль линии; угол наклона берётся
 * по касательной, чтобы подпись шла вдоль линии.
 */
export function placeLabels(
    lines: (IsoLine & { major?: boolean })[],
    opts: LabelPlacementOptions = {},
): LabelCandidate[] {
    const along = opts.alongSpacing ?? 25;
    const startOffset = opts.startOffset ?? 10;
    const out: LabelCandidate[] = [];

    for (const line of lines) {
        if (opts.majorOnly && !line.major) continue;
        const pts = line.points;
        if (pts.length < 2) continue;

        // Суммарная длина для размещения.
        let total = lineLength(pts);
        if (line.closed) total = Math.max(total, 1e-9);

        // На замкнутом контуре одна подпись сверху; на открытой — через шаг.
        if (line.closed) {
            const at = pointAtFraction(pts, 0.25);
            if (at) out.push({ value: line.value, major: !!line.major, point: at.p, angle: at.angle });
            continue;
        }

        let acc = startOffset;
        while (acc < total) {
            const at = pointAtDistance(pts, acc);
            if (at) out.push({ value: line.value, major: !!line.major, point: at.p, angle: at.angle });
            acc += along;
        }
    }
    return out;
}

function pointAtFraction(pts: LonLat[], f: number): { p: LonLat; angle: number } | null {
    const total = lineLength(pts);
    return pointAtDistance(pts, total * f);
}

function pointAtDistance(pts: LonLat[], dist: number): { p: LonLat; angle: number } | null {
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (acc + d >= dist) {
            const t = d > 0 ? (dist - acc) / d : 0;
            const p: LonLat = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
            // Угол в экранных координатах: ось Y — север, поэтому берём −dy.
            const angle = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
            return { p, angle };
        }
        acc += d;
    }
    return null;
}
