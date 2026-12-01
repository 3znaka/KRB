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
import { HeatmapLayer } from './HeatmapLayer.js';
import { DistortionIsolineLayer, sampleDistortionGrid } from './DistortionIsolines.js';
import { distortionField } from './HeatmapSources.js';
import { buildRasterLegend } from './RasterLegend.js';
/** Сетка по умолчанию — общая для изолиний и тепловой карты (одинаковая плотность). */
const DEFAULT_WIDTH = 180;
const DEFAULT_HEIGHT = 90;
// Сетка доходит почти до полюсов: искажение Меркатора там растёт без предела,
// и пустая полоса у полюса выглядела бы как «нет данных», а не как максимум.
const DEFAULT_BOUNDS = { lonMin: -180, lonMax: 180, latMin: -89.9, latMax: 89.9 };
/** Шаг уровней изолиний по умолчанию для характера: масштаб (безразмерный) и углы (градусы). */
function defaultStep(metric) {
    switch (metric) {
        case 'scale':
        case 'm':
        case 'n': return 0.1;
        case 'angles': return 10;
        case 'total': return 0.25;
        default: return 0.1;
    }
}
/** Перцентиль верхней границы шкалы: экстремумы у полюса не сжимают остальную карту. */
const UPPER_PERCENTILE = 0.995;
const CHARACTER_ALIASES = {
    'углы': 'angles', 'площадь': 'area', 'форма': 'shape', 'масштаб': 'scale', 'общая': 'total',
};
/** Разрешает характер в метрику поля. */
export function resolveCharacter(c) {
    if (!c)
        return 'angles';
    if (CHARACTER_ALIASES[c])
        return CHARACTER_ALIASES[c];
    return c;
}
/** Подпись характера для легенды и заголовка. */
export const CHARACTER_TITLES = {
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
    _opts;
    _inner = null;
    _legend = null;
    _metric;
    constructor(options = {}) {
        super();
        this._opts = { ...options };
        this._metric = resolveCharacter(options.character);
        this._opts.kind = options.kind ?? 'heatmap';
    }
    /** Текущий характер (метрика поля). */
    get character() { return this._metric; }
    /**
     * Поле искажений для текущего характера. Грубая сетка совпадает с границами слоя,
     * а узлы считаются один раз — иначе критерии по направлениям зависают.
     */
    _field() {
        return distortionField(this._map.projection, {
            metric: this._metric,
            bounds: this._opts.bounds ?? DEFAULT_BOUNDS,
            coarse: this._opts.coarse ?? 90,
        });
    }
    /** Текущая легенда или null. */
    getLegend() { return this._legend; }
    /**
     * Меняет характер на лету. Поле заменяется на ЖИВОМ внутреннем слое (setField),
     * без пересоздания объекта на карте — это безопасно и быстро.
     */
    setCharacter(c) {
        this._metric = resolveCharacter(c);
        this._opts.character = c;
        if (!this._map || !this._inner)
            return this;
        const field = this._field();
        this._inner.setField(field);
        this._buildLegend();
        return this;
    }
    /**
     * Меняет вид (изолинии ↔ тепловая карта). Внутренний слой пересоздаётся, но
     * ОТЛОЖЕННО (после кадра), чтобы не блокировать обработчик клика.
     */
    setKind(kind) {
        if (this._opts.kind === kind)
            return this;
        this._opts.kind = kind;
        if (!this._map)
            return this;
        requestAnimationFrame(() => { if (this._map)
            this._rebuild(); });
        return this;
    }
    /** Полная перестройка внутреннего слоя (при смене вида/характера). */
    _rebuild() {
        this._disposeInner();
        const field = this._field();
        if (this._opts.kind === 'isolines')
            this._buildIsolines(field);
        else
            this._buildHeatmap(field);
        this._buildLegend();
    }
    _onAttached(map) {
        this._rebuild();
    }
    /** Скрытие делегируется внутреннему слою: он владеет визуальными элементами. */
    _applyHidden() {
        if (this._inner && typeof this._inner.setVisible === 'function') {
            this._inner.setVisible(false);
        }
    }
    /** Показ тоже прокидывается внутрь: иначе скрыть можно, а вернуть — нет. */
    setVisible(visible) {
        super.setVisible(visible);
        if (visible && this._inner && typeof this._inner.setVisible === 'function') {
            this._inner.setVisible(true);
        }
        return this;
    }
    _teardown() {
        this._disposeInner();
        if (this._legend) {
            try {
                this._legend.destroy();
            }
            catch { /* swallow */ }
            this._legend = null;
        }
    }
    _disposeInner() {
        if (this._inner) {
            try {
                this._inner.remove();
            }
            catch { /* swallow */ }
            this._inner = null;
        }
    }
    /* ---- Изолинии ---- */
    _buildIsolines(field) {
        const o = this._opts;
        // Шаг уровней зависит от характера: масштаб безразмерен и лежит в ~[0, 10],
        // углы — в градусах. Фиксированный шаг 5 для масштаба давал бы почти нет уровней.
        const step = o.step ?? defaultStep(this._metric);
        const params = {
            step,
            majorStep: o.majorStep ?? step * 4,
            levels: o.levels,
            min: o.min,
            max: o.max,
            labels: o.labels ?? true,
            labelMajorOnly: o.labelMajorOnly ?? true,
            color: o.color ?? '#2563eb',
            majorColor: o.majorColor ?? '#1e3a8a',
            hachures: o.hachures ?? false,
            ...(o.layerOptions ?? {}),
        };
        for (const k of Object.keys(params))
            if (params[k] === undefined)
                delete params[k];
        const iso = new DistortionIsolineLayer({
            field,
            width: o.width ?? DEFAULT_WIDTH,
            height: o.height ?? DEFAULT_HEIGHT,
            ...(o.bounds ?? DEFAULT_BOUNDS),
            params,
            minZoom: o.minZoom,
            maxZoom: o.maxZoom,
        });
        this._inner = iso;
        iso.addTo(this._map);
    }
    /* ---- Тепловая карта ---- */
    _buildHeatmap(field) {
        const o = this._opts;
        const palette = o.colorRamp ?? 'viridis';
        const hopts = {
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
            opacity: o.opacity ?? 1,
            altitude: o.altitude,
            minZoom: o.minZoom,
            maxZoom: o.maxZoom,
            title: o.title,
            ...(o.layerOptions ?? {}),
        };
        const heat = new HeatmapLayer(hopts);
        this._inner = heat;
        heat.addTo(this._map);
    }
    /* ---- Легенда ---- */
    _buildLegend() {
        // Легенда осмысленна только для тепловой карты: изолинии подписываются сами.
        // Прежняя легенда (если была) убирается.
        if (this._legend) {
            try {
                this._legend.destroy();
            }
            catch { /* swallow */ }
            this._legend = null;
        }
        if (this._opts.kind !== 'heatmap')
            return;
        const cfg = this._opts.legend;
        if (cfg === false || cfg === undefined)
            return;
        const lc = typeof cfg === 'object' ? cfg : {};
        if (lc.enabled === false)
            return;
        // Значения берём из реального поля (сетка), чтобы классы и шкала совпадали с картой.
        const values = this._sampledValues();
        if (!values.length)
            return;
        const ropts = {
            colorRamp: this._opts.colorRamp ?? 'viridis',
            classification: this._opts.classification ?? 'equal',
            classes: this._opts.classes ?? 5,
            pretty: this._opts.pretty,
            prettyTolerance: this._opts.prettyTolerance,
            upperPercentile: this._opts.min === undefined && this._opts.max === undefined ? UPPER_PERCENTILE : undefined,
            display: lc.display ?? (this._opts.kind === 'heatmap' ? 'gradient' : 'classes'),
            title: lc.title ?? this._opts.title ?? CHARACTER_TITLES[this._metric],
            template: lc.template,
            format: lc.format,
            ticks: true,
            layer: this,
        };
        try {
            this._legend = buildRasterLegend(values, ropts);
            if (lc.target)
                this._legend.mount(lc.target);
            lc.onReady?.(this._legend);
        }
        catch (err) {
            console.warn('Distortion: legend build failed', err);
        }
    }
    /**
     * Значения поля на той же сетке, что и слой: основа для классов и шкалы легенды.
     * Использует общий сэмплер (sampleDistortionGrid), чтобы логика не дублировалась.
     */
    _sampledValues() {
        if (!this._map)
            return [];
        const field = this._field();
        const grid = sampleDistortionGrid(field, {
            width: this._opts.width ?? DEFAULT_WIDTH,
            height: this._opts.height ?? DEFAULT_HEIGHT,
            ...(this._opts.bounds ?? DEFAULT_BOUNDS),
        });
        return grid.values.filter((v) => v !== null);
    }
    getLabelType() { return 'distortion'; }
}
