/**
 * KRB.Distortion — декларативный слой искажений проекции.
 *
 * Один объект описывает всё: характер искажения (углы, площадь, форма…), вид
 * (изолинии или тепловая карта), палитру, границы и легенду. Создаётся либо как
 * отдельный слой (`new Distortion({...}).addTo(map)`), либо внутри `layers` карты.
 *
 * Низкоуровневые слои (IsolineLayer, HeatmapLayer, DistortionIsolineLayer) не
 * меняются: Distortion лишь переводит декларативные опции в их параметры и
 * подключает легенду (RasterLegend / LegendCore).
 */

import { SpatialObject } from './SpatialObject.js';
import { HeatmapLayer, type HeatmapLayerOptions } from './HeatmapLayer.js';
import { DistortionIsolineLayer, sampleDistortionGrid, type DistortionIsolineOptions } from './DistortionIsolines.js';
import { distortionField, distortionFieldExact, type DistortionMetric, SCALE_MAX_DEFAULT, ANGLE_MAX_DEFAULT } from './HeatmapSources.js';
import { areaUpperBoundOf } from './HeatmapField.js';
import { buildRasterLegend, type RasterLegendOptions } from './RasterLegend.js';
import type { MapLegend, LegendOptions } from './LegendCore.js';

/** Сетка по умолчанию — общая для изолиний и тепловой карты (одинаковая плотность). */
const DEFAULT_WIDTH = 180;
const DEFAULT_HEIGHT = 90;
// Сетка доходит почти до полюсов: искажение Меркатора там растёт без предела,
// и пустая полоса у полюса выглядела бы как «нет данных», а не как максимум.
const DEFAULT_BOUNDS = { lonMin: -180, lonMax: 180, latMin: -89.9, latMax: 89.9 };
/** Шаг уровней изолиний по умолчанию для характера: масштаб (безразмерный) и углы (градусы). */
function defaultStep(metric: DistortionMetric): number {
    switch (metric) {
        case 'scale': case 'm': case 'n': return 0.1;
        case 'angles': return 10;
        case 'total': return 0.25;
        default: return 0.1;
    }
}

/**
 * «Красивый» шаг изолиний для диапазона [min, max]: из ряда 1·10ᵏ, 2·10ᵏ, 5·10ᵏ
 * выбирается наименьший, при котором уровней будет не больше `targetCount`.
 * Так шаг подстраивается под реальный разброс значений, а не под фиксированную
 * константу (иначе при узком диапазоне, например масштаб 1.00…1.0035, уровней нет совсем).
 */
export function niceIsolineStep(min: number, max: number, targetCount = 10): number {
    const span = max - min;
    if (!Number.isFinite(span) || span <= 0) return 0;
    const raw = span / targetCount;
    const exp = Math.floor(Math.log10(raw));
    const base = Math.pow(10, exp);
    for (const m of [1, 2, 5, 10]) {
        const step = m * base;
        if (span / step <= targetCount) return step;
    }
    return base * 10;
}

/**
 * Уровни изолиний в явном виде: кратные «красивому» шагу внутри [min, max].
 * Используются, когда шаг не задан явно: тогда набор уровней не зависит от
 * фиксированного step и всегда попадает в реальный диапазон карты.
 */
export function niceIsolineLevels(min: number, max: number, targetCount = 10): number[] {
    const step = niceIsolineStep(min, max, targetCount);
    if (!(step > 0)) return [];
    const first = Math.ceil(min / step) * step;
    const out: number[] = [];
    for (let v = first; v <= max + 1e-12 * Math.abs(max); v += step) {
        out.push(+v.toPrecision(12));
    }
    return out;
}

/**
 * Доля ПЛОЩАДИ карты, которую должны покрывать классы (по её фактическому покрытию,
 * см. HeatmapGrid.areaUpperBound). Хвост сверх неё — «вылеты» — уходит в верхний класс.
 */
const UPPER_PERCENTILE = 0.95;

/**
 * Предел клампинга метрики (см. distortionFieldExact). Значения на нём — насыщенные
 * полюсные ячейки, а не тело карты; шкала от них не должна зависеть.
 */
function saturationCap(metric: DistortionMetric): number | undefined {
    switch (metric) {
        case 'angles': return ANGLE_MAX_DEFAULT;
        case 'scale': case 'm': case 'n': return SCALE_MAX_DEFAULT;
        case 'total': return undefined;   // смесь — клампится по частям, предела в одном числе нет
        default: return undefined;
    }
}

/** Характер искажения: синонимы для удобства («по углам», «по площади»). */
export type DistortionCharacter =
    | 'angles' | 'area' | 'shape' | 'scale' | 'total' | 'm' | 'n'
    | 'eiry-reduced' | 'eiry-historical' | 'eiry-all' | 'eiry-kavraisky'
    | 'jordan-all' | 'jordan-area' | 'jordan-kavraisky' | 'chebyshev'
    | 'углы' | 'площадь' | 'форма' | 'масштаб' | 'общая';

const CHARACTER_ALIASES: Record<string, DistortionMetric> = {
    'углы': 'angles', 'площадь': 'area', 'форма': 'shape', 'масштаб': 'scale', 'общая': 'total',
};

/** Вид отображения. */
export type DistortionKind = 'isolines' | 'heatmap';

export interface DistortionLegendConfig extends LegendOptions {
    /** Включить легенду. По умолчанию true, если задан target или title. */
    enabled?: boolean;
    /** Вид легенды для heatmap: 'classes' — окошки, 'gradient' — шкала. По умолчанию 'gradient'. */
    display?: 'classes' | 'gradient';
}

export interface DistortionLayerOptions {
    /** Характер: 'angles' | 'area' | 'total' | 'shape' | 'scale' (или русские синонимы). */
    character?: DistortionCharacter;
    /** Вид: 'isolines' (изолинии) или 'heatmap' (тепловая карта). По умолчанию 'heatmap'. */
    kind?: DistortionKind;
    /** Сетка по градусам: границы и разрешение. */
    bounds?: { lonMin: number; lonMax: number; latMin: number; latMax: number };
    width?: number;
    height?: number;

    /* ---- Общие: диапазон и классы ---- */
    /** Явный диапазон значений (фиксированная шкала — одна на все проекции). */
    min?: number;
    max?: number;
    /** Метод классификации (equal, jenks, quantile…) — для классов и уровней. */
    classification?: 'equal' | 'quantile' | 'jenks' | 'logarithmic' | 'stddev' | 'geometric' | 'arithmetic' | 'headtail' | number[];
    /** Число классов. */
    classes?: number;
    /** Красивые границы (см. prettifyBreaks). */
    pretty?: boolean;
    prettyTolerance?: number;

    /* ---- Тепловая карта ---- */
    /** Палитра: имя пресета ('viridis', 'terrain'…) или массив стопов. */
    colorRamp?: string | any[];
    /** Режим раскраски: 'continuous' | 'steps' | 'classes'. */
    mode?: 'continuous' | 'steps' | 'classes';
    /** Инвертировать палитру. */
    invert?: boolean;
    opacity?: number;

    /* ---- Изолинии ---- */
    /** Шаг уровней. */
    step?: number;
    /** Шаг главных уровней (кратный step). */
    majorStep?: number;
    /** Явный список уровней (приоритетнее step). */
    levels?: number[];
    color?: string | number;
    majorColor?: string | number;
    labels?: boolean;
    labelMajorOnly?: boolean;
    hachures?: boolean;

    /* ---- Легенда ---- */
    /** Легенда: true — по умолчанию, объект — с настройками (target, template, title). */
    legend?: boolean | DistortionLegendConfig;

    /** Высота над поверхностью, м. */
    altitude?: number;
    minZoom?: number;
    maxZoom?: number;
    title?: string;

    /**
     * Число узлов грубой сетки поля по широте (по долготе вдвое больше). Поле считается
     * на ней один раз и интерполируется; больше — точнее, но медленнее. По умолчанию 90.
     */
    coarse?: number;

    /** Низкоуровневый доступ: произвольные параметры низкоуровневого слоя. */
    layerOptions?: Record<string, any>;
}

/** Разрешает характер в метрику поля. */
export function resolveCharacter(c: DistortionCharacter | undefined): DistortionMetric {
    if (!c) return 'angles';
    if (CHARACTER_ALIASES[c]) return CHARACTER_ALIASES[c];
    return c as DistortionMetric;
}

/** Подпись характера для легенды и заголовка. */
export const CHARACTER_TITLES: Record<string, string> = {
    'eiry-reduced': 'Критерий Эйри', 'eiry-historical': 'Критерий Эйри (исторический)',
    'eiry-all': 'Критерий Эйри (по направлениям)', 'eiry-kavraisky': 'Критерий Эйри–Каврайского',
    'jordan-all': 'Критерий Иордана', 'jordan-area': 'Критерий Иордана (площади)',
    'jordan-kavraisky': 'Критерий Иордана–Каврайского', chebyshev: 'Критерий Чебышёва',
    angles: 'Искажение углов', area: 'Искажение площади', total: 'Общее искажение',
    shape: 'Искажение форм', scale: 'Масштаб площади', m: 'Масштаб по меридиану', n: 'Масштаб по параллели',
};

/**
 * Декларативный слой искажений. Внутри — HeatmapLayer или DistortionIsolineLayer
 * в зависимости от `kind`; карта видит обычный объектный слой с addTo/remove.
 */
export class Distortion extends SpatialObject {
    private _opts: DistortionLayerOptions;
    private _inner: any = null;
    private _legend: MapLegend | null = null;
    private _metric: DistortionMetric;

    constructor(options: DistortionLayerOptions = {}) {
        super();
        this._opts = { ...options };
        this._metric = resolveCharacter(options.character);
        this._opts.kind = options.kind ?? 'heatmap';
    }

    /** Текущий характер (метрика поля). */
    get character(): DistortionMetric { return this._metric; }

    /**
     * Поле искажений для текущего характера. Грубая сетка совпадает с границами слоя,
     * а узлы считаются один раз — иначе критерии по направлениям зависают.
     */
    private _field() {
        return distortionField(this._map.projection, {
            metric: this._metric,
            bounds: this._opts.bounds ?? DEFAULT_BOUNDS,
            coarse: this._opts.coarse ?? 90,
        });
    }

    /** Текущая легенда или null. */
    getLegend(): MapLegend | null { return this._legend; }

    /**
     * Меняет характер на лету. Поле заменяется на ЖИВОМ внутреннем слое (setField),
     * без пересоздания объекта на карте — это безопасно и быстро.
     */
    setCharacter(c: DistortionCharacter): this {
        this._metric = resolveCharacter(c);
        this._opts.character = c;
        if (!this._map || !this._inner) return this;
        const field = this._field();
        this._inner.setField(field);
        this._buildLegend();
        return this;
    }

    /**
     * Меняет вид (изолинии ↔ тепловая карта). Внутренний слой пересоздаётся, но
     * ОТЛОЖЕННО (после кадра), чтобы не блокировать обработчик клика.
     */
    setKind(kind: DistortionKind): this {
        if (this._opts.kind === kind) return this;
        this._opts.kind = kind;
        if (!this._map) return this;
        requestAnimationFrame(() => { if (this._map) this._rebuild(); });
        return this;
    }

    /** Полная перестройка внутреннего слоя (при смене вида/характера). */
    private _rebuild(): void {
        this._disposeInner();
        const field = this._field();
        if (this._opts.kind === 'isolines') this._buildIsolines(field);
        else this._buildHeatmap(field);
        this._buildLegend();
    }

    protected _onAttached(map: any): void {
        this._rebuild();
    }

    /** Скрытие делегируется внутреннему слою: он владеет визуальными элементами. */
    protected _applyHidden(): void {
        if (this._inner && typeof this._inner.setVisible === 'function') {
            this._inner.setVisible(false);
        }
    }

    /** Показ тоже прокидывается внутрь: иначе скрыть можно, а вернуть — нет. */
    override setVisible(visible: boolean): this {
        super.setVisible(visible);
        if (visible && this._inner && typeof this._inner.setVisible === 'function') {
            this._inner.setVisible(true);
        }
        return this;
    }

    protected _teardown(): void {
        this._disposeInner();
        if (this._legend) {
            try { this._legend.destroy(); } catch { /* swallow */ }
            this._legend = null;
        }
    }

    private _disposeInner(): void {
        if (this._inner) {
            try { this._inner.remove(); } catch { /* swallow */ }
            this._inner = null;
        }
    }

    /* ---- Изолинии ---- */
    private _buildIsolines(_field: any): void {
        const o = this._opts;
        // Изолинии строятся по ТОЧНОМУ полю на сетке 5° (узлы — точные значения
        // distortionAt, без второй интерполяции). Сетка — ровные шаги по широте и долготе,
        // как в учебной процедуре; её значения не сглаживаются билинейно.
        // Шаг 5° ровно: по долготе 73 узла (−180…180), по широте 35 (−85…85).
        // Широты симметричны и проходят через 0°, поэтому экватор — узел сетки.
        // Полюса Меркатора уходят в бесконечность, поэтому сетка обрезана на ±85°.
        const isoGridOpts = {
            lonMin: -180, lonMax: 180, latMin: -85, latMax: 85,
            width: 73, height: 35,
        };
        const field = distortionFieldExact(this._map.projection, {
            metric: this._metric,
            dLonDeg: 1e-4, dLatDeg: 1e-4,
        });
        // Шаг уровней зависит от характера: масштаб безразмерен и лежит в ~[0, 10],
        // углы — в градусах. Фиксированный шаг 5 для масштаба давал бы почти нет уровней.
        // Диапазон уровней — по покрытию площади (как у тепловой карты), если не задан явно:
        // полюсные выбросы не растягивают набор изолиний на всю карту.
        const area = o.min === undefined && o.max === undefined ? this._isoRange(field) : null;
        const lo = o.min ?? area?.min;
        const hi = o.max ?? area?.max;
        // Адаптивный шаг: если пользователь не задал ни step, ни levels, берём «красивый»
        // шаг из реального диапазона. Фиксированный шаг (5° / 0.1) при узком разбросе
        // давал ноль уровней — например, масштаб Меркатора на экваторе ≈ 1.0035.
        const adaptive = o.step === undefined && o.levels === undefined
            && lo !== undefined && hi !== undefined;
        const step = adaptive
            ? niceIsolineStep(lo, hi)
            : (o.step ?? defaultStep(this._metric));
        const levels = o.levels ?? (adaptive ? niceIsolineLevels(lo, hi) : undefined);
        const params: Record<string, any> = {
            step,
            majorStep: o.majorStep ?? step * 5,
            levels,
            min: lo,
            max: hi,
            labels: o.labels ?? true,
            labelMajorOnly: o.labelMajorOnly ?? true,
            color: o.color ?? '#2563eb',
            majorColor: o.majorColor ?? '#1e3a8a',
            hachures: o.hachures ?? false,
            ...(o.layerOptions ?? {}),
        };
        for (const k of Object.keys(params)) if (params[k] === undefined) delete params[k];
        const iso = new DistortionIsolineLayer({
            field,
            ...isoGridOpts,
            params,
            minZoom: o.minZoom,
            maxZoom: o.maxZoom,
        } as DistortionIsolineOptions);
        this._inner = iso;
        iso.addTo(this._map);
    }

    /* ---- Тепловая карта ---- */
    private _buildHeatmap(field: any): void {
        const o = this._opts;
        const palette = o.colorRamp ?? 'viridis';
        const hopts: HeatmapLayerOptions = {
            field,
            bounds: o.bounds ?? DEFAULT_BOUNDS,
            width: o.width ?? DEFAULT_WIDTH,
            height: o.height ?? DEFAULT_HEIGHT,
            palette,
            mode: o.mode,
            breaks: Array.isArray(o.classification) ? o.classification : undefined,
            invert: o.invert,
            min: o.min,
            max: o.max,
            // Верх шкалы — перцентиль: экстремумы у полюса не сжимают остальную карту.
            upperPercentile: o.min === undefined && o.max === undefined ? UPPER_PERCENTILE : undefined,
            // Насыщенные клампом полюсные ячейки не задают верх шкалы (см. HeatmapField.range).
            saturateAt: o.min === undefined && o.max === undefined ? saturationCap(this._metric) : undefined,
            opacity: o.opacity ?? 1,
            altitude: o.altitude,
            minZoom: o.minZoom,
            maxZoom: o.maxZoom,
            title: o.title,
            ...(o.layerOptions ?? {}),
        } as HeatmapLayerOptions;
        const heat = new HeatmapLayer(hopts);
        this._inner = heat;
        heat.addTo(this._map);
    }

    /* ---- Легенда ---- */
    private _buildLegend(): void {
        // Легенда осмысленна только для тепловой карты: изолинии подписываются сами.
        // Прежняя легенда (если была) убирается.
        if (this._legend) {
            try { this._legend.destroy(); } catch { /* swallow */ }
            this._legend = null;
        }
        if (this._opts.kind !== 'heatmap') return;

        const cfg = this._opts.legend;
        if (cfg === false || cfg === undefined) return;
        const lc: DistortionLegendConfig = typeof cfg === 'object' ? cfg : {};
        if (lc.enabled === false) return;

        // Значения берём из реального поля (сетка), чтобы классы и шкала совпадали с картой.
        const values = this._sampledValues();
        if (!values.length) return;
        // Верх шкалы считается по площади (как у тепловой карты), поэтому легенда и карта совпадают.
        const top = this._areaTop();

        const ropts: RasterLegendOptions = {
            colorRamp: this._opts.colorRamp ?? 'viridis',
            classification: this._opts.classification ?? 'equal',
            classes: this._opts.classes ?? 5,
            pretty: this._opts.pretty,
            prettyTolerance: this._opts.prettyTolerance,
            upperPercentile: this._opts.min === undefined && this._opts.max === undefined ? UPPER_PERCENTILE : undefined,
            saturateAt: this._opts.min === undefined && this._opts.max === undefined ? saturationCap(this._metric) : undefined,
            ceiling: this._opts.min === undefined && this._opts.max === undefined ? top : undefined,
            display: lc.display ?? (this._opts.kind === 'heatmap' ? 'gradient' : 'classes'),
            title: lc.title ?? this._opts.title ?? CHARACTER_TITLES[this._metric],
            template: lc.template,
            format: lc.format,
            ticks: true,
            layer: this,
        };
        try {
            this._legend = buildRasterLegend(values, ropts);
            if (lc.target) this._legend.mount(lc.target);
            lc.onReady?.(this._legend);
        } catch (err) {
            console.warn('Distortion: legend build failed', err);
        }
    }

    /**
     * Верх шкалы по покрытию площади: значение, которое покрывает UPPER_PERCENTILE
     * территории (с весом cos φ). Тот же расчёт, что у тепловой карты.
     */
    _areaTop(): number | null {
        return this._areaRange()?.max ?? null;
    }

    /**
     * Диапазон шкалы по покрытию площади: min — наименьшее значение сетки,
     * max — значение, покрывающее UPPER_PERCENTILE территории. Общий расчёт для
     * тепловой карты, легенды и изолиний.
     */
    _areaRange(): { min: number; max: number } | null {
        if (!this._map) return null;
        const b = this._opts.bounds ?? DEFAULT_BOUNDS;
        const width = this._opts.width ?? DEFAULT_WIDTH;
        const height = this._opts.height ?? DEFAULT_HEIGHT;
        const grid = sampleDistortionGrid(this._field(), { width, height, ...b });
        const max = areaUpperBoundOf(grid.values, grid.width, grid.height, b.latMin, b.latMax, UPPER_PERCENTILE);
        if (max === null) return null;
        let min = Infinity;
        for (const v of grid.values) if (v !== null && Number.isFinite(v) && v < min) min = v;
        return Number.isFinite(min) ? { min, max } : null;
    }

    /**
     * Диапазон для изолиний — по ТОЙ ЖЕ точной сетке 5°, которую строит слой.
     * Без этого уровни (например, 1.0) могли бы выпасть из диапазона, посчитанного по другой сетке.
     */
    private _isoRange(_field: any): { min: number; max: number } | null {
        if (!this._map) return null;
        const exact = distortionFieldExact(this._map.projection, { metric: this._metric });
        const grid = sampleDistortionGrid(exact, {
            width: 73, height: 35, lonMin: -180, lonMax: 180, latMin: -85, latMax: 85,
        });
        const max = areaUpperBoundOf(grid.values, grid.width, grid.height, -85, 85, UPPER_PERCENTILE);
        if (max === null) return null;
        let min = Infinity;
        for (const v of grid.values) if (v !== null && Number.isFinite(v) && v < min) min = v;
        return Number.isFinite(min) ? { min, max } : null;
    }

    /**
     * Значения поля на той же сетке, что и слой: основа для классов и шкалы легенды.
     * Использует общий сэмплер (sampleDistortionGrid), чтобы логика не дублировалась.
     */
    private _sampledValues(): number[] {
        if (!this._map) return [];
        const field = this._field();
        const grid = sampleDistortionGrid(field, {
            width: this._opts.width ?? DEFAULT_WIDTH,
            height: this._opts.height ?? DEFAULT_HEIGHT,
            ...(this._opts.bounds ?? DEFAULT_BOUNDS),
        });
        return grid.values.filter((v): v is number => v !== null);
    }

    getLabelType(): string { return 'distortion'; }
}
