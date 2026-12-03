// RasterLegend.ts
// Легенда растра: чистая логика без привязки к слою.
//  - classifyRaster    — решает тип (дискретный / непрерывный) и считает классы;
//  - buildRasterLegend — строит MapLegend поверх LegendCore.
// GeoTiffLayer использует эти функции; их можно вызывать и напрямую (низкоуровнево).

import { calculateBreaks, type ClassificationMethod } from './Classification.js';
import { resolveColorRamp, sampleColorRamp } from './ColorRamps.js';
import {
    MapLegend, buildGradientLegend, buildGradientCanvas, buildCategoryLegend, buildClassLegend,
    type LegendFormatOptions, type GradientTickStyles, rgbaToHex, defaultFormatNumber,
} from './LegendCore.js';

/** Тип растра: категории (landuse) или непрерывное поле (температура). */
export type RasterKind = 'discrete' | 'continuous' | 'auto';

export interface RasterClassifyOptions {
    /** Явный тип; 'auto' определяется по числу уникальных значений. */
    kind?: RasterKind;
    /** Метод классификации для непрерывного растра (breaks). */
    classification?: ClassificationMethod;
    /** Число классов для непрерывного растра. */
    classes?: number;
    /** Значение «нет данных» — пропускается. */
    noData?: number | null;
    /**
     * Верхний перцентиль диапазона (0..1): max берётся как значение на этой доле выборки,
     * экстремумы сверху не сжимают шкалу. Совпадает с upperPercentile тепловой карты.
     */
    upperPercentile?: number;
    /** Предел клампинга поля: насыщенные значения не задают верх шкалы (см. HeatmapField.range). */
    saturateAt?: number;
    /** Готовый верх шкалы (по покрытию площади). Задаёт max, если он указан. */
    ceiling?: number | null;
    /** Порог для auto: не больше этого числа уникальных целых значений → дискретный. */
    maxDiscreteValues?: number;
}

export interface RasterClassification {
    kind: 'discrete' | 'continuous';
    /** Непрерывный: границы классов [min, …, max]. */
    breaks: number[];
    /** Дискретный: уникальные категории по возрастанию. */
    categories: number[];
    min: number;
    max: number;
}

/** Максимум значений, по которым считаем классы (Jenks O(n²) — нельзя на всём растре). */
const SAMPLE_LIMIT = 2000;

/** Детерминированная выборка: равномерный шаг по массиву. */
function sampleValues(data: ArrayLike<number>, noData: number | null, limit: number): number[] {
    const step = Math.max(1, Math.floor(data.length / limit));
    const out: number[] = [];
    for (let i = 0; i < data.length; i += step) {
        const v = data[i];
        if (!Number.isFinite(v)) continue;
        if (noData !== null && v === noData) continue;
        out.push(v);
    }
    return out;
}

/**
 * «Красивые» мантиссы: 1, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 8, 10 — с ними получаются
 * круглые числа 1, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 8, 10, 15, 20, 25, 30, 35, 40…
 * Кандидаты строятся по МОДУЛЮ значения и знак возвращается отдельно, поэтому
 * отрицательные границы округляются так же, как положительные (-35, -50, -15…).
 */
const PRETTY_MANTISSAS = [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 6, 7, 7.5, 8, 9, 10];

/** Все «красивые» кандидаты около модуля abs в диапазоне декад [abs/10, abs·10]. */
function prettyCandidates(abs: number): number[] {
    const out: number[] = [];
    const base = Math.floor(Math.log10(abs));
    for (let e = base - 1; e <= base + 1; e++) {
        const p = Math.pow(10, e);
        for (const m of PRETTY_MANTISSAS) out.push(m * p);
    }
    return out;
}

/**
 * Ближайшее «красивое» значение к v в окне ±tolerance (абсолютные единицы).
 * Знак сохраняется; возвращает v, если в окне ничего нет — граница не двигается.
 */
export function nearestPrettyValue(v: number, tolerance: number): number {
    if (!(tolerance > 0) || v === 0 || !Number.isFinite(v)) return v;
    const sign = v < 0 ? -1 : 1;
    const abs = Math.abs(v);
    let best = v, bestDist = Infinity;
    for (const c of prettyCandidates(abs)) {
        const cand = sign * c;
        const d = Math.abs(cand - v);
        if (d <= tolerance && d < bestDist) { best = cand; bestDist = d; }
    }
    return best;
}

/**
 * Делает границы классов «красивыми» (для растра, где цвета менять нельзя):
 * каждая внутренняя граница сдвигается к ближайшему красивому значению,
 * если тот лежит в пределах tolerance — доли ширины соседних классов (по умолчанию 25%).
 * min и max не трогаем; границы остаются строго возрастающими.
 */
export function prettifyBreaks(breaks: number[], tolerance = 0.25): number[] {
    if (!Array.isArray(breaks) || breaks.length < 3) return breaks.slice();
    const out = breaks.slice();
    // Соседи берутся из ИСХОДНОГО массива: иначе сдвиг одной границы меняет допуск
    // следующей, и цепочка съезжает (так появлялись -36 вместо -35).
    for (let i = 1; i < breaks.length - 1; i++) {
        const left = breaks[i - 1];
        const right = breaks[i + 1];
        const width = Math.min(breaks[i] - left, right - breaks[i]);
        if (!(width > 0)) continue;
        const candidate = nearestPrettyValue(breaks[i], tolerance * width);
        // Граница двигается только внутри своего окна между соседями (с запасом), монотонность сохраняется.
        if (candidate > left && candidate < right) out[i] = candidate;
    }
    return out;
}

/**
 * Классифицирует растр: определяет тип и считает классы.
 * Для дискретного — список категорий; для непрерывного — breaks выбранным методом.
 */
export function classifyRaster(
    data: ArrayLike<number>,
    opts: RasterClassifyOptions = {},
): RasterClassification {
    const noData = opts.noData ?? null;
    const sample = sampleValues(data, noData, SAMPLE_LIMIT);
    if (sample.length === 0) {
        return { kind: 'continuous', breaks: [], categories: [], min: 0, max: 0 };
    }

    let min = Infinity, max = -Infinity;
    const unique = new Set<number>();
    for (const v of sample) {
        if (v < min) min = v;
        if (v > max) max = v;
        if (unique.size <= (opts.maxDiscreteValues ?? 20)) unique.add(v);
    }
    // Верхняя граница по перцентилю (если задана): экстремум не растягивает шкалу.
    if (opts.upperPercentile !== undefined && sample.length > 1) {
        const sorted = sample.slice().sort((a, b) => a - b);
        let hi = Math.min(sorted.length - 1, Math.floor(opts.upperPercentile * (sorted.length - 1)));
        // Насыщенные клампом значения не задают верх шкалы — та же логика, что в HeatmapField.range.
        if (opts.saturateAt !== undefined) {
            while (hi > 0 && sorted[hi] >= opts.saturateAt) hi--;
        }
        max = sorted[hi];
    }
    const allIntegers = sample.every(v => Number.isInteger(v));
    const maxDiscrete = opts.maxDiscreteValues ?? 20;
    const looksDiscrete = allIntegers && unique.size <= maxDiscrete;

    let kind: 'discrete' | 'continuous';
    if (opts.kind === 'discrete' || opts.kind === 'continuous') kind = opts.kind;
    else kind = looksDiscrete ? 'discrete' : 'continuous';

    if (kind === 'discrete') {
        // Категории — все уникальные значения (по выборке; для малого числа классов это полный набор).
        const categories = [...unique].sort((a, b) => a - b);
        return { kind, breaks: [], categories, min, max };
    }

    // Классы строим по «телу» данных: значения выше верха шкалы (вылеты) не растягивают интервалы.
    // Верх шкалы — по покрытию площади (ceiling), он совпадает с тепловой картой.
    if (opts.ceiling !== undefined && opts.ceiling !== null && Number.isFinite(opts.ceiling)) {
        max = opts.ceiling;
    }
    let classSample = sample;
    if (max < Infinity) {
        const body = sample.filter(v => v <= max);
        if (body.length >= 2) classSample = body;
    }
    const breaks = calculateBreaks(classSample, opts.classification ?? 'jenks', opts.classes ?? 5);
    // Верхняя граница последнего класса — отсечённый max, а не выброс.
    if (breaks.length >= 2) breaks[breaks.length - 1] = max;
    return { kind, breaks, categories: [], min, max };
}

export interface RasterLegendOptions extends RasterClassifyOptions {
    /** Палитра (имя пресета или стопы). */
    colorRamp?: string | any[];
    /**
     * Режим «повтор узора»: период палитры в единицах значения. Легенда показывает
     * ровно один цикл [0, repeat] — тот же градиент, что на карте, с отметками границ цикла.
     */
    repeat?: number;
    /** Цвета категорий (дискретный): по одному на категорию; иначе берутся из палитры. */
    categoryColors?: Record<number, string>;
    /** Подписи категорий (дискретный). */
    categoryLabels?: Record<number, string>;
    /**
     * Вид непрерывного растра: 'classes' — окошки по группам (по умолчанию),
     * 'gradient' — непрерывная шкала.
     */
    display?: 'classes' | 'gradient';
    /** Направление шкалы (display: 'gradient'). */
    orientation?: 'horizontal' | 'vertical';
    /** Отметки с подписями на шкале (display: 'gradient'), если нет своего шаблона. */
    ticks?: boolean;
    /**
     * Красивые границы: классы сдвигаются к круглым значениям (1, 2, 2.5, 5 × 10^k).
     * Цвета растра не меняются — пересчитываются только границы и цвета плашек.
     */
    pretty?: boolean;
    /** Допуск сдвига границы — доля ширины класса (по умолчанию 0.25). */
    prettyTolerance?: number;
    /** Инлайн-стили отметок (переопределяют KRB.css). */
    styles?: GradientTickStyles;
    title?: string;
    template?: string;
    format?: LegendFormatOptions;
    dpr?: number;
    layer?: any;
}

/**
 * Строит легенду растра: дискретную (окошки по категориям или классам)
 * либо непрерывную (градиент с подписями по breaks).
 */
export function buildRasterLegend(
    data: ArrayLike<number>,
    opts: RasterLegendOptions = {},
): MapLegend {
    const ramp = resolveColorRamp(opts.colorRamp ?? 'viridis');

    // Повтор узора: легенда = один цикл палитры [0, repeat]. Диапазон данных здесь не нужен:
    // цвет зависит только от остатка по периоду, поэтому шкала совпадает с картой при любом шаге.
    if (opts.repeat !== undefined && opts.repeat > 0 && Number.isFinite(opts.repeat)) {
        const period = opts.repeat;
        return buildGradientLegend({
            ramp,
            min: 0,
            max: period,
            // Отметки на границах цикла: 0 и период — там палитра начинается заново.
            breaks: [0, period],
            orientation: opts.orientation,
            dpr: opts.dpr,
            title: opts.title,
            template: opts.template,
            format: opts.format,
            layer: opts.layer,
            ticks: opts.ticks,
            styles: opts.styles,
            roundEdges: false,
        });
    }

    const cls = classifyRaster(data, opts);

    // Дискретный растр: одна категория — одно окошко.
    if (cls.kind === 'discrete') {
        const n = cls.categories.length;
        const colors = cls.categories.map((c, i) => {
            const explicit = opts.categoryColors?.[c];
            if (explicit) return explicit;
            const t = n > 1 ? i / (n - 1) : 0.5;
            return rgbaToHex(sampleColorRamp(ramp, t));
        });
        const labels = cls.categories.map(c => opts.categoryLabels?.[c] ?? String(c));
        return buildCategoryLegend({
            categories: cls.categories.map((c, i) => ({ value: c, label: labels[i], color: colors[i] })),
            title: opts.title, template: opts.template, layer: opts.layer,
        });
    }

    // Pretty: границы сдвигаются к красивым значениям. Цвета растра менять нельзя,
    // поэтому пересчитываем breaks, а цвет плашки — по середине НОВОГО интервала.
    const breaks = opts.pretty ? prettifyBreaks(cls.breaks, opts.prettyTolerance) : cls.breaks;

    // Непрерывный растр: группы по breaks (equal, jenks, …) — каждая группа одно окошко,
    // цвет — из середины интервала палитры. Это и есть дискретная легенда непрерывного поля.
    if (opts.display !== 'gradient') {
        return buildBreakClassLegend(breaks, cls.min, cls.max, ramp, opts);
    }

    // Непрерывная шкала — по запросу display: 'gradient'; на шкале двигаются только границы.
    return buildGradientLegend({
        ramp,
        min: cls.min,
        max: cls.max,
        breaks,
        orientation: opts.orientation,
        dpr: opts.dpr,
        title: opts.title,
        template: opts.template,
        format: opts.format,
        layer: opts.layer,
        ticks: opts.ticks,
        styles: opts.styles,
        roundEdges: opts.pretty === true,
    });
}

/**
 * Шкала без данных: канвас из палитры, сразу. Диапазон и отметки задаются позже
 * через legend.setRange(min, max, breaks) — когда растр прочитан.
 */
export function buildRasterGradientShell(opts: RasterLegendOptions = {}): MapLegend {
    const ramp = resolveColorRamp(opts.colorRamp ?? 'viridis');
    const { canvas, css, orientation } = buildGradientCanvas({
        ramp, orientation: opts.orientation, dpr: opts.dpr,
    });
    const legend = new MapLegend({
        layer: opts.layer,
        kind: 'gradient',
        diagramType: 'gradient',
        title: opts.title,
        template: opts.template,
        fields: [],
    });
    // Диапазон пока неизвестен: отметок нет, канвас готов.
    legend.gradient = { css, canvas, ticks: [], min: 0, max: 0, orientation };
    legend.styles = opts.styles;
    legend.showTicks = opts.ticks === true;
    legend.gradientFormat = opts.format?.number ?? defaultFormatNumber;
    return legend;
}

/**
 * Окошки по интервалам breaks: цвет группы — из палитры в середине интервала
 * (t = (i + 0.5) / n), подпись — диапазон «от … до …».
 */
function buildBreakClassLegend(
    breaks: number[],
    min: number,
    max: number,
    ramp: any,
    opts: RasterLegendOptions,
): MapLegend {
    // Цвет плашки — по положению середины интервала в диапазоне значений растра,
    // поэтому сдвиг границ (pretty) сразу меняет цвет.
    const span = max - min;
    const colors = breaks.slice(0, -1).map((lo, i) => {
        const mid = (lo + breaks[i + 1]) / 2;
        const t = span > 0 ? (mid - min) / span : 0.5;
        return rgbaToHex(sampleColorRamp(ramp, Math.min(1, Math.max(0, t))));
    });
    return buildClassLegend({
        breaks,
        colors,
        format: opts.format,
        title: opts.title,
        template: opts.template,
        layer: opts.layer,
    });
}
