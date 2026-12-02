/**
 * Heatmap — тепловая карта на основе геоданных.
 *
 * Публичный фасад: принимает живую ссылку на слой-источник (маркеры, точки GeoJSON,
 * полилинии, полигоны), метод построения поля и параметры растра. Внутри строит
 * поле (HeatmapSources) и отдаёт его в HeatmapLayer, который занимается мешем,
 * текстурой, проекциями и глобусом.
 *
 * @module Heatmap
 */
import { HeatmapLayer } from './HeatmapLayer.js';
import { collectHeatInput, sampleLine } from './HeatmapInput.js';
import { pointsField, polygonCoverField } from './HeatmapSources.js';
const DEFAULTS = {
    method: 'kde',
    radius: 300_000,
    cellSize: 50_000,
    power: 2,
    kernel: 'gaussian',
    softness: 0.5,
    resolution: [256, 128],
    blendMode: 'normal',
    opacity: 1,
};
/** Шаг сэмплирования полилиний, метры (точки вдоль линии для KDE). */
const LINE_SAMPLE_STEP_M = 5000;
export class Heatmap {
    _opts;
    _source;
    _layer = null;
    _map = null;
    _unsubscribe = null;
    _pending = false;
    _input = null;
    constructor(options) {
        if (!options || options.source === undefined) {
            throw new Error('Heatmap: options.source обязателен');
        }
        this._opts = {
            ...options,
            method: options.method ?? DEFAULTS.method,
            radius: options.radius ?? DEFAULTS.radius,
            cellSize: options.cellSize ?? DEFAULTS.cellSize,
            power: options.power ?? DEFAULTS.power,
            kernel: options.kernel ?? DEFAULTS.kernel,
            softness: options.softness ?? DEFAULTS.softness,
            resolution: options.resolution ?? DEFAULTS.resolution,
            blendMode: options.blendMode ?? DEFAULTS.blendMode,
            opacity: options.opacity ?? DEFAULTS.opacity,
        };
        this._source = options.source;
    }
    /* ==== Жизненный цикл ==== */
    /** Добавляет тепловую карту на карту (как и `layers: [...]`). */
    addTo(map) {
        if (this._map === map)
            return this;
        this.remove();
        this._map = map;
        this._layer = new HeatmapLayer(this._buildLayerOptions());
        this._layer.addTo(map);
        this._subscribe();
        this._rebuildField();
        return this;
    }
    /** Убирает тепловую карту с карты и отписывается от источника. */
    remove() {
        this._unsubscribe?.();
        this._unsubscribe = null;
        if (this._layer)
            this._layer.remove?.();
        this._layer = null;
        this._map = null;
        this._input = null;
        return this;
    }
    /* ==== Источник (живая ссылка) ==== */
    getSource() { return this._source; }
    /** Переключить источник. Подписка переносится на новый слой. */
    setSource(source) {
        this._unsubscribe?.();
        this._unsubscribe = null;
        this._source = source;
        this._subscribe();
        this.refresh();
        return this;
    }
    /** Ручной пересчёт — когда источник менялся без уведомления. */
    refresh() {
        this._rebuildField();
        return this;
    }
    /* ==== Метод и параметры ==== */
    setMethod(method) { return this._set('method', method); }
    getMethod() { return this._opts.method; }
    /** Радиус влияния, метры (kde, idw). */
    setRadius(meters) { return this._set('radius', meters); }
    getRadius() { return this._opts.radius; }
    /** Размер ячейки, метры (count, hexbin). */
    setCellSize(meters) { return this._set('cellSize', meters); }
    getCellSize() { return this._opts.cellSize; }
    setValue(field) { return this._set('value', field); }
    getValue() { return this._opts.value ?? null; }
    setKernel(kernel) { return this._set('kernel', kernel); }
    getKernel() { return this._opts.kernel; }
    /** Мягкость края 0..1 (степень размытия). */
    setSoftness(softness) { return this._set('softness', softness); }
    getSoftness() { return this._opts.softness; }
    setExtent(extent) { return this._set('extent', extent); }
    getExtent() { return this._opts.extent; }
    setResolution(width, height) {
        return this._set('resolution', [width, height]);
    }
    getResolution() { return [...this._opts.resolution]; }
    /* ==== Отображение (без пересчёта поля) ==== */
    setPalette(palette) { return this._style('setPalette', palette, 'palette'); }
    getPalette() { return this._opts.palette; }
    setMode(mode, extra = {}) {
        this._opts = { ...this._opts, mode, ...extra };
        this._layer?.setColorize(mode, extra);
        return this;
    }
    getMode() { return this._opts.mode ?? 'continuous'; }
    setOpacity(v) {
        this._opts.opacity = Math.max(0, Math.min(1, v));
        this._layer?.setOpacity(this._opts.opacity);
        return this;
    }
    getOpacity() { return this._opts.opacity; }
    setBlendMode(mode) {
        this._opts.blendMode = mode;
        this._layer?.setBlendMode?.(mode);
        return this;
    }
    getBlendMode() { return this._opts.blendMode; }
    setVisible(visible) {
        this._layer?.setVisible(visible);
        return this;
    }
    isVisible() { return this._layer?.isVisible() ?? true; }
    /** Текущее поле (сетка значений) — для легенды и отладки. */
    getGrid() { return this._layer?.getGrid() ?? null; }
    getRange() { return this._layer?.getRange() ?? null; }
    /* ==== Внутреннее ==== */
    _set(key, value) {
        this._opts[key] = value;
        this._rebuildField();
        return this;
    }
    _style(setter, value, key) {
        this._opts[key] = value;
        this._layer?.[setter]?.(value);
        return this;
    }
    _subscribe() {
        const src = this._source;
        if (src && typeof src.onChange === 'function') {
            this._unsubscribe = src.onChange(() => this._scheduleRebuild());
        }
    }
    /** Пересчёт не чаще раза за кадр — массовые изменения источника не запускают KDE много раз. */
    _scheduleRebuild() {
        if (this._pending)
            return;
        this._pending = true;
        requestAnimationFrame(() => {
            this._pending = false;
            this._rebuildField();
        });
    }
    /** Собирает вход из источника и обновляет поле слоя. */
    _rebuildField() {
        if (!this._layer)
            return;
        this._input = collectHeatInput(this._source, { valueField: this._opts.value ?? null });
        const bounds = this._resolveExtent(this._input);
        const field = this._buildField(this._input);
        const prev = this._layer.getBounds();
        const changed = !prev || prev.lonMin !== bounds.lonMin || prev.lonMax !== bounds.lonMax
            || prev.latMin !== bounds.latMin || prev.latMax !== bounds.latMax;
        if (changed)
            this._layer.setBounds(bounds); // перестраивает сетку с новыми границами
        this._layer.setField(field); // пересчёт поля и текстуры
    }
    /** Строит поле выбранным методом. */
    _buildField(input) {
        const method = this._opts.method;
        const parts = [];
        if (method !== 'kde') {
            // idw / count / hexbin — следующий шаг реализации; не подменяем их молча KDE.
            throw new Error(`Heatmap: метод "${method}" ещё не реализован (доступен 'kde')`);
        }
        const pts = this._toHeatPoints(input);
        if (pts.length) {
            parts.push(pointsField(pts, {
                radiusKm: this._opts.radius / 1000, // внешний API — метры, внутри — км
                kernel: this._opts.kernel,
                softness: this._opts.softness,
                normalize: true,
                areaWeighted: true,
            }));
        }
        if (input.polygons.length) {
            parts.push(polygonCoverField(input.polygons));
        }
        return (lon, lat) => {
            let sum = null;
            for (const f of parts) {
                const v = f(lon, lat);
                if (v !== null && Number.isFinite(v))
                    sum = (sum ?? 0) + v;
            }
            return sum;
        };
    }
    /** Точки для KDE: маркеры как есть, линии — сэмплы вдоль линии с долей веса. */
    _toHeatPoints(input) {
        const out = input.points.map(p => ({ lon: p.lon, lat: p.lat, weight: p.weight }));
        for (const line of input.lines) {
            const samples = sampleLine(line.coords, LINE_SAMPLE_STEP_M);
            if (!samples.length)
                continue;
            const share = line.weight / samples.length;
            for (const [lon, lat] of samples)
                out.push({ lon, lat, weight: share });
        }
        return out;
    }
    /** Охват растра в градусах по настройке extent. */
    _resolveExtent(input) {
        const e = this._opts.extent ?? 'features';
        if (e === 'world')
            return { lonMin: -180, lonMax: 180, latMin: -85, latMax: 85 };
        if (typeof e === 'object' && 'lonMin' in e)
            return e;
        // 'features' или { pad }: bbox данных, расширенный на pad (метры → градусы).
        const b = input.bbox;
        if (!b)
            return { lonMin: -180, lonMax: 180, latMin: -85, latMax: 85 };
        const pad = typeof e === 'object' && e.pad ? e.pad : 0;
        const dLat = pad / 111_320;
        const cos = Math.max(0.01, Math.cos(((b.latMin + b.latMax) / 2) * Math.PI / 180));
        const dLon = pad / (111_320 * cos);
        return {
            lonMin: Math.max(-180, b.lonMin - dLon),
            lonMax: Math.min(180, b.lonMax + dLon),
            latMin: Math.max(-85, b.latMin - dLat),
            latMax: Math.min(85, b.latMax + dLat),
        };
    }
    _buildLayerOptions() {
        const o = this._opts;
        const [w, h] = o.resolution;
        return {
            field: () => null, // реальное поле подставляется в _rebuildField через setField
            width: w,
            height: h,
            palette: o.palette,
            mode: o.mode,
            steps: o.steps,
            breaks: o.breaks,
            logScale: o.logScale,
            invert: o.invert,
            min: o.min,
            max: o.max,
            upperPercentile: o.upperPercentile,
            nodataColor: o.nodataColor,
            opacity: o.opacity,
            altitude: o.altitude,
            alwaysOnTop: o.alwaysOnTop,
            title: o.title ?? 'Heatmap',
        };
    }
}
