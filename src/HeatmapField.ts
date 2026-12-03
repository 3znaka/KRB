// @ts-nocheck
/**
 * Абстрактная модель регулярного растрового поля — ядро тепловых карт.
 *
 * Модуль не знает ни про Three.js, ни про проекции: это просто сетка значений
 * на lon/lat с интерполяцией, нормализацией и вычислением цвета. Благодаря
 * этому его можно использовать для любых полей — искажений проекции,
 * плотности маркеров, агрегатов по полигонам.
 *
 * @module HeatmapField
 */

import { resolveColorRamp, sampleColorRamp } from './ColorRamps.js';

/** Значение поля в узле сетки: число или `null` (нет данных). */
export type FieldValue = number | null;

/**
 * Палитра: имя пресета из COLOR_RAMP_PRESETS или массив стопов.
 */
export type PaletteInput = string | any[];

/** Режим раскраски значений. */
export type ColorizeMode =
    /** Непрерывная: t = (v − min) / (max − min). */
    | 'continuous'
    /** Дискретная: `steps` равных интервалов в диапазоне. */
    | 'steps'
    /** По явным границам классов (значения `v >= breaks[i]`). */
    | 'classes';

export interface ColorizeOptions {
    /** Палитра (имя пресета или массив стопов). */
    palette?: PaletteInput;
    /** Режим раскраски. По умолчанию `continuous`. */
    mode?: ColorizeMode;
    /** Количество ступеней для режима `steps` (по умолчанию 5). */
    steps?: number;
    /** Границы классов (по возрастанию) для режима `classes`. */
    breaks?: number[];
    /** Минимум и максимум для нормировки; по умолчанию — из поля. */
    min?: number;
    max?: number;
    /** Логарифмическая нормировка (полезно для площади искажений). */
    logScale?: boolean;
    /**
     * Инвертировать палитру: «больше — холоднее». По умолчанию false.
     */
    invert?: boolean;
    /** Цвет для узлов без данных. По умолчанию прозрачный. */
    nodataColor?: [number, number, number, number];
    /**
     * Режим «повтор узора»: шаг периода в единицах значения. Палитра проходит весь
     * свой диапазон на каждом отрезке [k·repeat, (k+1)·repeat), затем начинается заново.
     * Так видны границы переходов. Не задан или ≤ 0 — обычная непрерывная шкала.
     */
    repeat?: number;
}

/**
 * Регулярная сетка значений на прямоугольнике lon/lat.
 *
 * Значения хранятся построчно, начиная с `latMin` (югу) к `latMax` (северу);
 * внутри строки — от `lonMin` к `lonMax`. Такая ориентация совпадает
 * с порядком строк в текстуре карты, где v = 0 — низ.
 */
export class HeatmapGrid {
    /** Западная граница, градусы. */
    lonMin: number;
    /** Восточная граница, градусы. */
    lonMax: number;
    /** Южная граница, градусы. */
    latMin: number;
    /** Северная граница, градусы. */
    latMax: number;
    /** Ширина сетки в узлах. */
    width: number;
    /** Высота сетки в узлах. */
    height: number;
    /** Значения: `values[y * width + x]`. */
    values: FieldValue[];

    constructor(opts: {
        lonMin: number;
        lonMax: number;
        latMin: number;
        latMax: number;
        width: number;
        height: number;
        values?: FieldValue[];
    }) {
        this.lonMin = opts.lonMin;
        this.lonMax = opts.lonMax;
        this.latMin = opts.latMin;
        this.latMax = opts.latMax;
        this.width = Math.max(2, Math.floor(opts.width));
        this.height = Math.max(2, Math.floor(opts.height));
        this.values = opts.values ?? new Array(this.width * this.height).fill(null);
    }

    /** Долгота узла по индексу столбца. */
    lonAt(x: number): number {
        return this.lonMin + (this.lonMax - this.lonMin) * (x / (this.width - 1));
    }

    /** Широта узла по индексу строки. */
    latAt(y: number): number {
        return this.latMin + (this.latMax - this.latMin) * (y / (this.height - 1));
    }

    /** Значение в узле. */
    get(x: number, y: number): FieldValue {
        if (x < 0 || y < 0 || x >= this.width || y >= this.height) return null;
        return this.values[y * this.width + x];
    }

    /** Записать значение в узел. */
    set(x: number, y: number, v: FieldValue): void {
        if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
        this.values[y * this.width + x] = v;
    }

    /**
     * Билинейная интерполяция значения в произвольной точке.
     * Если все четыре соседа пусты — `null`; недостающие заменяются
     * средним из имеющихся.
     */
    sample(lon: number, lat: number): FieldValue {
        const fx = (this.width - 1) * (lon - this.lonMin) / (this.lonMax - this.lonMin);
        const fy = (this.height - 1) * (lat - this.latMin) / (this.latMax - this.latMin);
        if (fx < 0 || fy < 0 || fx > this.width - 1 || fy > this.height - 1) return null;

        const x0 = Math.floor(fx), y0 = Math.floor(fy);
        const x1 = Math.min(this.width - 1, x0 + 1);
        const y1 = Math.min(this.height - 1, y0 + 1);
        const tx = fx - x0, ty = fy - y0;

        const v00 = this.get(x0, y0), v10 = this.get(x1, y0);
        const v01 = this.get(x0, y1), v11 = this.get(x1, y1);

        if (v00 !== null && v10 !== null && v01 !== null && v11 !== null) {
            const a = v00 + (v10 - v00) * tx;
            const b = v01 + (v11 - v01) * tx;
            return a + (b - a) * ty;
        }
        let sum = 0, cnt = 0;
        for (const v of [v00, v10, v01, v11]) if (v !== null) { sum += v; cnt++; }
        return cnt > 0 ? sum / cnt : null;
    }

    /** Заполнить поле результатом функции `fn(lon, lat) → value|null`. */
    /**
     * Заполнить только строки [y0, y1) — для асинхронного построения порциями.
     * Полное заполнение = fillRows(fn, 0, height). Строки независимы, порядок не важен.
     */
    fillRows(fn: (lon: number, lat: number, x: number, y: number) => FieldValue, y0: number, y1: number): this {
        const yEnd = Math.min(this.height, y1);
        for (let y = Math.max(0, y0); y < yEnd; y++) {
            const lat = this.latAt(y);
            for (let x = 0; x < this.width; x++) {
                const lon = this.lonAt(x);
                this.values[y * this.width + x] = fn(lon, lat, x, y);
            }
        }
        return this;
    }

    fill(fn: (lon: number, lat: number, x: number, y: number) => FieldValue): this {
        for (let y = 0; y < this.height; y++) {
            const lat = this.latAt(y);
            for (let x = 0; x < this.width; x++) {
                const lon = this.lonAt(x);
                this.values[y * this.width + x] = fn(lon, lat, x, y);
            }
        }
        return this;
    }

    /**
     * Минимум и максимум по непустым значениям.
     * @param percentile Отсечение выбросов: 0..1 (например 0.02 — отбросить
     *        по 2% крайних значений с каждой стороны). По умолчанию 0.
     */
    /**
     * Верхняя граница по ПЛОЩАДИ: наименьшее значение v, при котором узлы со значением ≤ v
     * покрывают долю `areaShare` территории. Каждый узел весится косинусом широты
     * (площадь ячейки на сфере), иначе полярные полосы переоценены. Значения выше — «вылеты».
     */
    areaUpperBound(areaShare = 0.95): number | null {
        return areaUpperBoundOf(this.values, this.width, this.height, this.latMin, this.latMax, areaShare);
    }

    range(percentile = 0, upperPercentile?: number, saturateAt?: number): { min: number; max: number } | null {
        const vals = [];
        for (const v of this.values) if (v !== null && Number.isFinite(v)) vals.push(v);
        if (vals.length === 0) return null;
        vals.sort((a, b) => a - b);
        const n = vals.length;
        const lo = Math.floor(percentile * (n - 1));
        // Верх шкалы — по покрытию площади (см. areaUpperBound): вылеты сверху отсекаются,
        // а классы заполняют территорию. Если площадь не посчиталась — запасной путь.
        const areaTop = upperPercentile !== undefined ? this.areaUpperBound(upperPercentile) : null;
        let hi = areaTop !== null
            ? vals.findIndex(v => v >= areaTop)
            : upperPercentile !== undefined
                ? Math.floor(upperPercentile * (n - 1))
                : n - 1 - lo;
        if (hi < 0) hi = n - 1;
        // Значения, упёршиеся в предел клампинга (saturateAt), — это не «тело» карты,
        // а насыщенные полюсные ячейки. Если перцентиль попал в них, верх шкалы берём
        // по последнему ненасыщенному значению: тогда тело карты занимает ramp целиком.
        if (saturateAt !== undefined && vals[hi] >= saturateAt) {
            let k = hi;
            while (k > lo && vals[k] >= saturateAt) k--;
            hi = k;
        }
        return { min: vals[lo], max: vals[Math.max(lo, hi)] };
    }

    /** Площадь (в узлах) с ненулевыми данными — для оценки покрытия. */
    filledCount(): number {
        let n = 0;
        for (const v of this.values) if (v !== null && Number.isFinite(v)) n++;
        return n;
    }
}

/**
 * Верхняя граница по ПЛОЩАДИ для регулярной сетки (строки от latMin к latMax).
 * Наименьшее значение v, при котором узлы ≤ v покрывают долю `areaShare` территории.
 * Вес узла — cos(широты): площадь ячейки на сфере. Значения выше — «вылеты».
 */
export function areaUpperBoundOf(
    values: FieldValue[],
    width: number,
    height: number,
    latMin: number,
    latMax: number,
    areaShare = 0.95,
): number | null {
    const pts: [number, number][] = [];
    let total = 0;
    for (let y = 0; y < height; y++) {
        const lat = latMin + (latMax - latMin) * (y / (height - 1));
        const w = Math.max(0, Math.cos(lat * Math.PI / 180));
        for (let x = 0; x < width; x++) {
            const v = values[y * width + x];
            if (v === null || !Number.isFinite(v)) continue;
            pts.push([v, w]);
            total += w;
        }
    }
    if (pts.length === 0 || !(total > 0)) return null;
    pts.sort((a, b) => a[0] - b[0]);
    const target = areaShare * total;
    let acc = 0;
    for (const [v, w] of pts) {
        acc += w;
        if (acc >= target) return v;
    }
    return pts[pts.length - 1][0];
}

/**
 * Преобразует значение поля в RGBA-цвет по палитре и режиму.
 *
 * Цвет возвращается как массив `[r, g, b, a]` (0..255). Для пустых значений —
 * `nodataColor` или прозрачный.
 */
export function colorizeValue(
    value: FieldValue,
    range: { min: number; max: number } | null,
    opts: ColorizeOptions = {},
): [number, number, number, number] {
    const nodata = opts.nodataColor ?? [0, 0, 0, 0];
    if (value === null || !Number.isFinite(value) || !range) return nodata;

    const ramp = resolveColorRamp(opts.palette ?? 'viridis');
    const mode = opts.mode ?? 'continuous';

    // Прямое попадание в класс — без нормировки.
    if (mode === 'classes' && Array.isArray(opts.breaks) && opts.breaks.length > 0) {
        const breaks = opts.breaks;
        let idx = 0;
        for (let i = 0; i < breaks.length; i++) if (value >= breaks[i]) idx = i;
        // Классы равномерно распределены по палитре.
        const t = breaks.length > 1 ? idx / (breaks.length - 1) : 0.5;
        return applyInvert(sampleColorRamp(ramp, t), opts.invert);
    }

    // Повтор узора: палитра цикличны с периодом `repeat` в единицах значения.
    // Положение в палитре — остаток от деления: 0..repeat → полная палитра, далее — заново.
    if (opts.repeat !== undefined && opts.repeat > 0 && Number.isFinite(value)) {
        const period = opts.repeat;
        const phase = ((value % period) + period) % period;   // остаток в [0, period)
        return applyInvert(sampleColorRamp(ramp, phase / period), opts.invert);
    }

    // Ступенчатая раскраска: квантуем нормированное значение.
    let t = normalize(value, range, opts);
    if (mode === 'steps') {
        const steps = Math.max(2, Math.floor(opts.steps ?? 5));
        t = Math.round(t * (steps - 1)) / (steps - 1);
    }
    return applyInvert(sampleColorRamp(ramp, t), opts.invert);
}

/** Нормирует значение в 0..1 с учётом log-шкалы. */
export function normalize(
    value: number,
    range: { min: number; max: number },
    opts: ColorizeOptions = {},
): number {
    let { min, max } = range;
    let v = value;
    if (opts.logScale) {
        // Лог-шкала требует положительных значений.
        const shift = Math.max(0, 1e-6 - Math.min(min, v));
        min = Math.log(Math.max(1e-6, min + shift));
        max = Math.log(Math.max(1e-6, max + shift));
        v = Math.log(Math.max(1e-6, v + shift));
    }
    if (!(max > min)) return 0.5;
    return Math.min(1, Math.max(0, (v - min) / (max - min)));
}

function applyInvert(
    c: [number, number, number, number],
    invert?: boolean,
): [number, number, number, number] {
    return invert ? [c[0], c[1], c[2], c[3]] : c;
}

/**
 * Растеризует сетку в RGBA-массив (для `THREE.DataTexture`).
 *
 * @param grid Сетка значений.
 * @param range Диапазон нормировки.
 * @param opts Параметры раскраски.
 * @param alpha Общая непрозрачность 0..1, умножается на альфу цвета.
 */
export function rasterizeGrid(
    grid: HeatmapGrid,
    range: { min: number; max: number } | null,
    opts: ColorizeOptions = {},
    alpha = 1,
): Uint8Array {
    const w = grid.width, h = grid.height;
    const rgba = new Uint8Array(w * h * 4);
    const aMul = Math.max(0, Math.min(1, alpha));
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const v = grid.values[y * w + x];
            const [r, g, b, a] = colorizeValue(v, range, opts);
            const i = (y * w + x) * 4;
            rgba[i] = r;
            rgba[i + 1] = g;
            rgba[i + 2] = b;
            rgba[i + 3] = Math.round(a * aMul);
        }
    }
    return rgba;
}