/**
 * KRB.Distortion — декларативный слой искажений проекции.
 *
 * Один объект описывает всё: характер искажения (углы, площадь, форма…), вид
 * (изолинии или тепловая карта), палитру, границы и легенду. Создаётся либо как
 * отдельный слой (`new Distortion({...}).addTo(map)`), либо внутри `layers` карты.
 *
 * Низкоуровневые слои (HeatmapLayer, DistortionFieldLayer) не
 * меняются: Distortion лишь переводит декларативные опции в их параметры и
 * подключает легенду (RasterLegend / LegendCore).
 */

import { SpatialObject } from './SpatialObject.js';
import { HeatmapLayer, type HeatmapLayerOptions } from './HeatmapLayer.js';
import { DistortionFieldLayer } from './DistortionFieldLayer.js';
import { distortionField, type DistortionMetric, SCALE_MAX_DEFAULT, ANGLE_MAX_DEFAULT } from './HeatmapSources.js';
import { areaUpperBoundOf } from './HeatmapField.js';
import { buildRasterLegend, type RasterLegendOptions } from './RasterLegend.js';
import type { MapLegend, LegendOptions } from './LegendCore.js';

/** Сетка по умолчанию — у тепловой карты. */
const DEFAULT_WIDTH = 180;
const DEFAULT_HEIGHT = 90;
// Сетка доходит почти до полюсов: искажение Меркатора там растёт без предела,
// и пустая полоса у полюса выглядела бы как «нет данных», а не как максимум.
const DEFAULT_BOUNDS = { lonMin: -180, lonMax: 180, latMin: -89.9, latMax: 89.9 };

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
    | 'eiry-historical' | 'eiry-reduced' | 'eiry-kavraisky' | 'jordan-all' | 'jordan-kavraisky' | 'klingach' | 'konusova'
    | 'углы' | 'площадь' | 'форма' | 'масштаб' | 'общая';

const CHARACTER_ALIASES: Record<string, DistortionMetric> = {
    'углы': 'angles', 'площадь': 'area', 'форма': 'shape', 'масштаб': 'scale', 'общая': 'total',
};

/** Вид отображения. */
export type DistortionKind = 'heatmap' | 'canvas';

export interface DistortionLegendConfig extends LegendOptions {
    /** Включить легенду. По умолчанию true, если задан target или title. */
    enabled?: boolean;
    /** Вид легенды для heatmap: 'classes' — окошки, 'gradient' — шкала. По умолчанию 'gradient'. */
    display?: 'classes' | 'gradient';
}

export interface DistortionLayerOptions {
    /** Капители подписей объекта; не задано — глобальная настройка карты. */
    titleCaps?: boolean;
    /** Характер: 'angles' | 'area' | 'total' | 'shape' | 'scale' (или русские синонимы). */
    character?: DistortionCharacter;
    /** Вид: 'heatmap' (тепловая карта) или 'canvas' (точки по допуску). По умолчанию 'heatmap'. */
    kind?: DistortionKind;
    /** Поведение за пределом шкалы: 'saturate' (обрезка, по умолчанию) или 'repeat' (повтор узора). */
    clamp?: 'saturate' | 'repeat';
    /**
     * Шаг повтора узора для тепловой карты (режим clamp: 'repeat'): палитра проходит
     * весь цикл на каждом отрезке ширины `repeatStep` в единицах искажения, затем заново.
     * Не задан — шаг берётся по умолчанию (масштаб: 1, углы: 10°).
     */
    repeatStep?: number;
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
    'klingach': 'Критерий Клингача', 'konusova': 'Критерий Конусовой (угол, °)', 'eiry-reduced': 'Критерий Эйри', 'eiry-historical': 'Критерий Эйри (исторический)',
    'eiry-kavraisky': 'Критерий Эйри–Каврайского',
    'jordan-all': 'Критерий Иордана', 
    'jordan-kavraisky': 'Критерий Иордана–Каврайского', chebyshev: 'Критерий Чебышёва',
    angles: 'Искажение углов', area: 'Искажение площади', total: 'Общее искажение',
    shape: 'Искажение форм', scale: 'Масштаб площади', m: 'Масштаб по меридиану', n: 'Масштаб по параллели',
};

/**
 * Декларативный слой искажений. Внутри — HeatmapLayer (тепловая карта) или DistortionFieldLayer (точки)
 * в зависимости от `kind`; карта видит обычный объектный слой с addTo/remove.
 */
/**
 * Авто-уровни по 5–95% площади поля: «красивый» шаг, единица — если попадает в диапазон.
 * Та же логика, что у вида canvas в примере; общая для классов точечного режима.
 */
export function autoLevelsOf(values: number[]): number[] {
    const f = values.filter(Number.isFinite).sort((a, b) => a - b);
    if (!f.length) return [];
    // Перцентили отсекают краевые значения; единица может лежать у края распределения
    // (например, у Меркатора), поэтому её проверяем по полному min..max поля.
    const fullLo = f[0], fullHi = f[f.length - 1];
    const lo = f[Math.floor(f.length * 0.05)], hi = f[Math.floor(f.length * 0.95)];
    const span = hi - lo;
    const out: number[] = [];
    if (span > 0) {
        const base = Math.pow(10, Math.floor(Math.log10(span / 6)));
        const step = [1, 2, 5, 10].map((m) => m * base).find((s) => span / s <= 6) ?? base * 10;
        for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-12; v += step) out.push(+v.toPrecision(10));
    }
    // Единица обязательна для масштабных оценок: если поле её содержит, она в наборе.
    // Сетка узлов обычно не попадает в точную единицу (минимум ≈ 1.0002 на экваторе Меркатора),
    // поэтому допуск относительный: если минимум поля в пределах 1e-3 от 1, единица — в наборе.
    const nearUnit = fullLo <= 1 + 1e-3 + 1e-9 && fullHi >= 1 - 1e-9;
    if (nearUnit && !out.some((v) => Math.abs(v - 1) < 1e-9)) out.push(1);
    if (!out.length) out.push(f[Math.floor(f.length / 2)]);
    return out.sort((a, b) => a - b);
}
export class Distortion extends SpatialObject {
    private _opts: DistortionLayerOptions;
    private _inner: any = null;
    private _legend: MapLegend | null = null;
    private _metric: DistortionMetric;
    private _tol = 1e-3;

    constructor(options: DistortionLayerOptions = {}) {
        super();
        this._opts = { ...options };
        this._titleCaps = options.titleCaps ?? null;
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
            clamp: this._opts.clamp ?? 'saturate',
        });
    }

    /** Шаг повтора узора по умолчанию: масштаб — 1 ед., углы — 10°. */
    private _repeatStep(): number {
        const s = this._opts.repeatStep;
        if (Number.isFinite(s) && (s as number) > 0) return s as number;
        return this._metric === 'angles' ? 10 : 1;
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
        // Изоколы не имеют setField: поле у них вычисляется по метрике, поэтому
        // характер меняется пересборкой внутреннего слоя (синхронно).
        this._rebuild();
        return this;
    }

    /**
     * Меняет вид (изолинии ↔ тепловая карта). Внутренний слой пересоздаётся, но
     * ОТЛОЖЕННО (после кадра), чтобы не блокировать обработчик клика.
     */
    /**
     * Явные уровни изолиний (например, [0.5, 1, 2]). Пустой массив или null — вернуть
     * автоматический набор. Пересобирает внутренний слой синхронно.
     */
    setLevels(levels: number[] | null): this {
        this._opts.levels = levels && levels.length ? levels.filter((v) => Number.isFinite(v)) : undefined;
        if (this._map && this._opts.kind === 'canvas') this._rebuild();
        return this;
    }
    setKind(kind: DistortionKind): this {
        if (this._opts.kind === kind) return this;
        this._opts.kind = kind;
        if (!this._map) return this;
        // Синхронно: отложенная пересборка через rAF срабатывала уже после смены
        // проекции/карты и строила слой по устаревшему _map и кэшу прежней проекции.
        this._rebuild();
        return this;
    }

    /** Полная перестройка внутреннего слоя (при смене вида/характера). */
    private _rebuild(): void {
        this._disposeInner();
        const field = this._field();
        if (this._opts.kind === 'canvas') this._buildCanvas();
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

    /* ---- Тепловая карта ---- */
    /**
     * Вид «canvas»: точки в вакууме — пиксель окрашен, если значение попадает в допуск
     * одного из классов. Текстура 256×256 в worldGroup строится один раз; ползунок
     * допуска перекрашивает её без пересчёта поля.
     */
    private _buildCanvas(): void {
        const o = this._opts;
        const layer = new DistortionFieldLayer({
            projection: this._map.projection,
            metric: this._metric as any,
            maskPolygons: this._maskPolygons(),
            width: o.width ?? 256,
            height: o.height ?? 256,
            opacity: o.opacity ?? 1,
            altitude: o.altitude,
        });
        this._inner = layer;
        layer.addTo(this._map);
        layer.setClasses(this._canvasClasses(layer), this._tol);
    }

    /** Классы для вида canvas: явные levels или авто по полю слоя. */
    private _canvasClasses(layer: any): number[] {
        if (this._opts.levels?.length) return this._opts.levels.slice();
        const grid = layer.getGrid?.();
        return grid ? autoLevelsOf(Array.from(grid.values)) : [];
    }

    /**
     * Режим за пределом шкалы: 'saturate' — обрезка, 'repeat' — повтор узора.
     * Пересобирает слой, так как от режима зависит само поле.
     */
    setClamp(clamp: 'saturate' | 'repeat'): this {
        if (this._opts.clamp === clamp) return this;
        this._opts.clamp = clamp;
        if (this._map) this._rebuild();
        return this;
    }

    /**
     * Шаг повтора узора (ед. искажения) для тепловой карты. Меняет раскраску растра и
     * легенду — поле не пересчитывается. Имеет смысл при clamp: 'repeat'.
     */
    setRepeatStep(step: number): this {
        if (!(Number.isFinite(step) && step > 0)) return this;
        this._opts.repeatStep = step;
        if (this._inner && this._opts.kind === 'heatmap' && typeof this._inner.setRepeat === 'function') {
            this._inner.setRepeat(this._repeatStep());
        }
        // Легенда должна соответствовать новому шагу: пересобираем её (поле не трогаем).
        if (this._map && this._opts.kind === 'heatmap') this._buildLegend();
        return this;
    }

    /** Период повтора узора для легенды и карты, или undefined в обычном режиме. */
    private _repeatPeriod(): number | undefined {
        return this._opts.clamp === 'repeat' ? this._repeatStep() : undefined;
    }
    /**
     * Допуск уровня ε (относительный) для вида canvas. Меняет только раскраску
     * текстуры; поле не пересчитывается.
     */
    setTolerance(tol: number): this {
        this._tol = tol;
        if (this._inner && this._opts.kind === 'canvas') {
            this._inner.setClasses(this._canvasClasses(this._inner), tol);
        }
        return this;
    }

    /** Контуры мира для маски вида canvas — из graticule карты, если она есть. */
    private _maskPolygons(): Array<Array<[number, number]>> {
        const g = (this._map as any)?.graticule ?? (this._map as any)?._graticule;
        return g && typeof g.getMaskPolygons === 'function' ? g.getMaskPolygons() : [];
    }
    private _buildHeatmap(field: any): void {
        const o = this._opts;
        const palette = o.colorRamp ?? 'viridis';
        const repeat = (o.clamp === 'repeat') ? this._repeatStep() : undefined;
        const hopts: HeatmapLayerOptions = {
            field,
            bounds: o.bounds ?? DEFAULT_BOUNDS,
            width: o.width ?? DEFAULT_WIDTH,
            height: o.height ?? DEFAULT_HEIGHT,
            palette,
            mode: o.mode,
            breaks: Array.isArray(o.classification) ? o.classification : undefined,
            invert: o.invert,
            // repeat: цвет циклично повторяется с шагом repeatStep (см. HeatmapField.colorizeValue).
            // Шкала не нужна — палитра привязана к остатку от шага.
            repeat,
            min: o.clamp === 'repeat' ? undefined : o.min,
            max: o.clamp === 'repeat' ? undefined : o.max,
            // Верх шкалы — перцентиль: экстремумы у полюса не сжимают остальную карту.
            upperPercentile: o.min === undefined && o.max === undefined && (o.clamp ?? 'saturate') === 'saturate' ? UPPER_PERCENTILE : undefined,
            // Насыщенные клампом полюсные ячейки не задают верх шкалы (см. HeatmapField.range).
            saturateAt: o.min === undefined && o.max === undefined && (o.clamp ?? 'saturate') === 'saturate' ? saturationCap(this._metric) : undefined,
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

        // Повтор узора: легенда — один цикл палитры по шагу, как на карте; поле не выбираем.
        const repeat = this._repeatPeriod();
        // Значения берём из реального поля (сетка), чтобы классы и шкала совпадали с картой.
        const values = repeat !== undefined ? [] : this._sampledValues();
        if (repeat === undefined && !values.length) return;
        // Верх шкалы считается по площади (как у тепловой карты), поэтому легенда и карта совпадают.
        const top = repeat !== undefined ? undefined : this._areaTop();

        const ropts: RasterLegendOptions = {
            repeat,
            colorRamp: this._opts.colorRamp ?? 'viridis',
            classification: this._opts.classification ?? 'equal',
            classes: this._opts.classes ?? 5,
            pretty: this._opts.pretty,
            prettyTolerance: this._opts.prettyTolerance,
            upperPercentile: this._opts.min === undefined && this._opts.max === undefined ? UPPER_PERCENTILE : undefined,
            saturateAt: this._opts.min === undefined && this._opts.max === undefined && (this._opts.clamp ?? 'saturate') === 'saturate' ? saturationCap(this._metric) : undefined,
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
        const width = Math.max(2, Math.floor(this._opts.width ?? DEFAULT_WIDTH));
        const height = Math.max(2, Math.floor(this._opts.height ?? DEFAULT_HEIGHT));
        const field = this._field();
        const values: Array<number | null> = new Array(width * height);
        let min = Infinity;
        for (let y = 0; y < height; y++) {
            const lat = b.latMin + (b.latMax - b.latMin) * y / (height - 1);
            for (let x = 0; x < width; x++) {
                const lon = b.lonMin + (b.lonMax - b.lonMin) * x / (width - 1);
                const v = field(lon, lat);
                values[y * width + x] = v;
                if (v !== null && Number.isFinite(v) && v < min) min = v;
            }
        }
        const max = areaUpperBoundOf(values, width, height, b.latMin, b.latMax, UPPER_PERCENTILE);
        if (max === null) return null;
        return Number.isFinite(min) ? { min, max } : null;
    }

    /**
     * Значения поля на равномерной сетке lon/lat — выборка для классов и шкалы
     * легенды тепловой карты. Сетка здесь только хранилище точек (не растр для
     * интерполяции): значения берутся из точного поля.
     */
    private _sampledValues(): number[] {
        if (!this._map) return [];
        const field = this._field();
        const b = this._opts.bounds ?? DEFAULT_BOUNDS;
        const W = Math.max(2, Math.floor(this._opts.width ?? DEFAULT_WIDTH));
        const H = Math.max(2, Math.floor(this._opts.height ?? DEFAULT_HEIGHT));
        const out: number[] = [];
        for (let y = 0; y < H; y++) {
            const lat = b.latMin + (b.latMax - b.latMin) * y / (H - 1);
            for (let x = 0; x < W; x++) {
                const lon = b.lonMin + (b.lonMax - b.lonMin) * x / (W - 1);
                const v = field(lon, lat);
                if (v !== null && Number.isFinite(v)) out.push(v);
            }
        }
        return out;
    }

    getLabelType(): string { return 'distortion'; }
}
