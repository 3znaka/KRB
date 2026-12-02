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

import { HeatmapLayer, type HeatmapLayerOptions, type FieldFn } from './HeatmapLayer.js';
import { HeatmapGrid } from './HeatmapField.js';
import { collectHeatInput, sampleLine, type HeatInput } from './HeatmapInput.js';
import {
    pointsField, polygonCoverField, idwField, countField, hexbinField, type HeatPoint,
} from './HeatmapSources.js';

/** Центроиды полигонов (среднее вершин внешнего кольца) с весом полигона — для idw. */
function polygonCentroids(input: HeatInput): HeatPoint[] {
    return input.polygons.map(pg => {
        const ring = pg.rings[0] ?? [];
        let x = 0, y = 0;
        for (const [lon, lat] of ring) { x += lon; y += lat; }
        const n = Math.max(1, ring.length);
        return { lon: x / n, lat: y / n, weight: pg.weight };
    });
}

/** Сэмплы внутри полигонов на сетке ~ 0.5° — для count/hexbin (вес делится между сэмплами). */
function polygonSamples(input: HeatInput): HeatPoint[] {
    const out: HeatPoint[] = [];
    const STEP = 0.5;
    for (const pg of input.polygons) {
        const outer = pg.rings[0] ?? [];
        if (outer.length < 3) continue;
        let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
        for (const [lon, lat] of outer) {
            minLon = Math.min(minLon, lon); maxLon = Math.max(maxLon, lon);
            minLat = Math.min(minLat, lat); maxLat = Math.max(maxLat, lat);
        }
        const inside: [number, number][] = [];
        for (let lat = minLat + STEP / 2; lat < maxLat; lat += STEP) {
            for (let lon = minLon + STEP / 2; lon < maxLon; lon += STEP) {
                if (pointInPolygon(lon, lat, outer) && !pg.rings.slice(1).some(h => pointInPolygon(lon, lat, h))) {
                    inside.push([lon, lat]);
                }
            }
        }
        if (!inside.length) continue;
        const share = pg.weight / inside.length;
        for (const [lon, lat] of inside) out.push({ lon, lat, weight: share });
    }
    return out;
}

/** Точка внутри замкнутого кольца (ray casting). */
function pointInPolygon(lon: number, lat: number, ring: [number, number][]): boolean {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i], [xj, yj] = ring[j];
        if (((yi > lat) !== (yj > lat)) && (lon < (xj - xi) * (lat - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
}

export type HeatmapMethod = 'kde' | 'idw' | 'count' | 'hexbin';
export type HeatmapKernel = 'gaussian' | 'linear' | 'constant';
export type HeatmapBlendMode = 'normal' | 'multiply' | 'screen' | 'add';

export interface HeatmapExtent {
    /** Отступ вокруг охвата данных, метры. По умолчанию 0. */
    pad?: number;
}

export interface HeatmapOptions {
    /**
     * Источник: живая ссылка на слой/объект карты, массив точек `{lon, lat, value?}`,
     * массив объектов карты или GeoJSON.
     */
    source: any;
    /** Метод построения поля. По умолчанию 'kde'. */
    method?: HeatmapMethod;
    /** Имя поля веса в свойствах объекта. По умолчанию — вес 1. */
    value?: string | null;
    /**
     * Радиус влияния, метры (kde, idw). Для idw, если не задан, вычисляется по данным
     * (среднее расстояние до соседа × 2.5). Для kde по умолчанию 300 000.
     */
    radius?: number;
    /** @internal Задан ли радиус явно. */
    radiusExplicit?: boolean;
    /** Размер ячейки, метры (count, hexbin). По умолчанию 50 000. */
    cellSize?: number;
    /** Показатель степени для idw (Modified Shepard: w = (max(0,R−d)/(R·d))^p). По умолчанию 2. */
    power?: number;
    /** count: 'density' — ρ̂ = v̂/S_c (км⁻²), иначе суммарный v̂. По умолчанию false. */
    density?: boolean;
    /** hexbin: агрегат 'sum' (Σw), 'count' (Σ1), 'mean' (Σw/Σ1). По умолчанию 'sum'. */
    aggregate?: 'sum' | 'count' | 'mean';
    /** Ядро для kde. По умолчанию 'gaussian'. */
    kernel?: HeatmapKernel;
    /**
     * Мягкость края (степень размытия), 0..1. По умолчанию 0.5.
     * 0 — плоское пятно с мягким краем; 1 — узкий пик, быстро гаснущий.
     */
    softness?: number;
    /**
     * Охват растра: 'features' — bbox источника (по умолчанию), 'world' — весь мир,
     * либо явные границы в градусах.
     */
    extent?: 'features' | 'world' | { lonMin: number; lonMax: number; latMin: number; latMax: number } | HeatmapExtent;
    /** Разрешение растра [ширина, высота], узлы. По умолчанию [256, 128]. */
    resolution?: [number, number];
    /**
     * Режим растра.
     *  - true (по умолчанию): растр перестраивается при каждой смене зума и панорамы;
     *    `resolution` — разрешение для отрисовки в пределах экрана (фиксированное по размеру).
     *  - false: растр строится один раз с `resolution` и охватом `extent` (pad | world | bbox).
     */
    dynamic?: boolean;
    /** Палитра, режим и прочие параметры раскраски — передаются в HeatmapLayer. */
    palette?: any;
    mode?: 'continuous' | 'steps' | 'classes';
    steps?: number;
    breaks?: number[];
    logScale?: boolean;
    invert?: boolean;
    min?: number;
    max?: number;
    upperPercentile?: number;
    nodataColor?: [number, number, number, number];
    /** Непрозрачность 0..1. По умолчанию 1. */
    opacity?: number;
    /** Режим наложения. По умолчанию 'normal'. */
    blendMode?: HeatmapBlendMode;
    altitude?: number;
    alwaysOnTop?: boolean;
    title?: string;
}

const DEFAULTS = {
    method: 'kde' as HeatmapMethod,
    radius: 300_000,
    cellSize: 50_000,
    power: 2,
    kernel: 'gaussian' as HeatmapKernel,
    softness: 0.5,
    resolution: [256, 256] as [number, number],
    dynamic: false,
    blendMode: 'normal' as HeatmapBlendMode,
    opacity: 1,
};

/** Шаг сэмплирования полилиний, метры (точки вдоль линии для KDE). */
const LINE_SAMPLE_STEP_M = 5000;

export class Heatmap {
    private _opts: HeatmapOptions;
    private _source: any;
    private _layer: HeatmapLayer | null = null;
    private _map: any = null;
    private _unsubscribe: (() => void) | null = null;
    private _pending = false;
    private _input: HeatInput | null = null;

    constructor(options: HeatmapOptions) {
        if (!options || options.source === undefined) {
            throw new Error('Heatmap: options.source обязателен');
        }
        this._opts = {
            ...options,
            method: options.method ?? DEFAULTS.method,
            radius: options.radius ?? DEFAULTS.radius,
            radiusExplicit: options.radius !== undefined,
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
    addTo(map: any): this {
        if (this._map === map) return this;
        this.remove();
        this._map = map;
        this._layer = new HeatmapLayer(this._buildLayerOptions());
        this._layer.addTo(map);
        this._subscribe();
        this._rebuildField();
        if (this._opts.dynamic !== false) this._subscribeZoom(map);
        return this;
    }

    /* ==== Адаптивный растр: под видимую область и текущий уровень зума ==== */

    private _zoomOffs: (() => void)[] = [];
    private _lastLevel: number | null = null;
    private _chainToken = 0;
    private _forceRebuild = false;
    private _lastView: { lonMin: number; lonMax: number; latMin: number; latMax: number } | null = null;

    /** Ограничение разрешения адаптивного растра, px по стороне. */
    private static readonly ADAPTIVE_CAP = 512;

    private _subscribeZoom(map: any): void {
        this._zoomOffs.forEach(off => off());
        this._zoomOffs = [];
        if (!map?.on) return;
        const onEnd = () => this._maybeRebuildForView();
        this._zoomOffs.push(map.on('zoomend', onEnd));
        this._zoomOffs.push(map.on('moveend', onEnd));
        this._maybeRebuildForView();
    }

    /** Видимая область в градусах: углы экрана + запас 20%. Null, если не вычисляется. */
    private _visibleLonLatBounds(): { lonMin: number; lonMax: number; latMin: number; latMax: number } | null {
        const map = this._map;
        const c = map?.renderer?.domElement;
        if (!c || !map.screenToLonLat) return null;
        const raw = [[0, 0], [c.clientWidth, 0], [0, c.clientHeight], [c.clientWidth, c.clientHeight]]
            .map(([x, y]) => map.screenToLonLat(x, y));
        // Углы экрана за пределами мира дают null (луч не попадает на Землю).
        // При мелком масштабе экран шире мира — это не ошибка: видим весь мир по этой оси.
        const corners = raw.filter(Boolean);
        if (corners.length === 0) {
            // Ни один угол не попал на мир: видим весь мир.
            return { lonMin: -180, lonMax: 180, latMin: -85, latMax: 85 };
        }
        let lonMin = Infinity, lonMax = -Infinity, latMin = Infinity, latMax = -Infinity;
        for (const [lon, lat] of corners) {
            lonMin = Math.min(lonMin, lon); lonMax = Math.max(lonMax, lon);
            latMin = Math.min(latMin, lat); latMax = Math.max(latMax, lat);
        }
        // Если не все углы попали на мир, экран шире мира по соответствующей оси — расширяем до края.
        if (corners.length < raw.length) {
            lonMin = -180; lonMax = 180; latMin = -85; latMax = 85;
        }
        const padLon = (lonMax - lonMin) * 0.2, padLat = (latMax - latMin) * 0.2;
        return {
            lonMin: Math.max(-180, lonMin - padLon), lonMax: Math.min(180, lonMax + padLon),
            latMin: Math.max(-85, latMin - padLat), latMax: Math.min(85, latMax + padLat),
        };
    }

    /**
     * Перестраивает растр, только если сменился дискретный уровень зума или видимая
     * область заметно сдвинулась (> 25% её размера). Иначе старый растр остаётся.
     */
    private _maybeRebuildForView(): void {
        if (!this._layer || !this._map) return;
        const zoom = this._map.getZoom?.();
        if (!Number.isFinite(zoom)) return;
        const level = Math.round(zoom);
        const view = this._visibleLonLatBounds();
        if (!view) return;

        const prev = this._lastView;
        const shifted = !prev || (
            Math.abs(view.lonMin - prev.lonMin) > 0.25 * (prev.lonMax - prev.lonMin) ||
            Math.abs(view.latMin - prev.latMin) > 0.25 * (prev.latMax - prev.latMin));
        // Изменение параметров поля (метод, радиус, степень и т.д.) требует перестройки
        // даже без смены зума и области: иначе сеттер «не срабатывает» до зума.
        const force = this._forceRebuild === true;
        this._forceRebuild = false;
        if (level === this._lastLevel && !shifted && !force) return;

        this._lastLevel = level;
        this._lastView = view;

        // Разрешение фиксированное (по умолчанию 256×256); меняется только область покрытия.
        // Стоимость пересчёта постоянна, независимо от масштаба.
        const [w, h] = this._opts.resolution ?? [256, 256];

        // Растр сразу в полном разрешении: грубого прохода нет, так как размер не меняется.
        const chain = (this._chainToken = (this._chainToken ?? 0) + 1);
        this._layer.rebuildAsync({ bounds: view, width: w, height: h, rowsPerTick: 16 })
            .then(() => { if (chain !== this._chainToken) return; });
    }

    /** Убирает тепловую карту с карты и отписывается от источника. */
    remove(): this {
        this._zoomOffs.forEach(off => off());
        this._zoomOffs = [];
        this._unsubscribe?.();
        this._unsubscribe = null;
        if (this._layer) this._layer.remove?.();
        this._layer = null;
        this._map = null;
        this._input = null;
        return this;
    }

    /* ==== Источник (живая ссылка) ==== */

    getSource(): any { return this._source; }

    /** Переключить источник. Подписка переносится на новый слой. */
    setSource(source: any): this {
        this._unsubscribe?.();
        this._unsubscribe = null;
        this._source = source;
        this._subscribe();
        this.refresh();
        return this;
    }

    /** Ручной пересчёт — когда источник менялся без уведомления. */
    refresh(): this {
        this._rebuildField();
        return this;
    }

    /* ==== Метод и параметры ==== */

    setMethod(method: HeatmapMethod): this { return this._set('method', method); }
    getMethod(): HeatmapMethod { return this._opts.method!; }

    /** Радиус влияния, метры (kde, idw). */
    setRadius(meters: number): this { return this._set('radius', meters); }
    getRadius(): number { return this._opts.radius!; }

    /** Размер ячейки, метры (count, hexbin). */
    setCellSize(meters: number): this { return this._set('cellSize', meters); }

    /** Степень IDW (1/d^p): больше — локальнее переходы. */
    setPower(power: number): this { return this._set('power', power); }
    getPower(): number { return this._opts.power!; }

    /** Верхний перцентиль шкалы 0..1 (отсекает выбросы сверху, напр. одну крупную точку). */
    setUpperPercentile(p: number | undefined): this {
        this._opts.upperPercentile = p;
        // HeatmapLayer читает upperPercentile из своих опций при пересчёте диапазона.
        this._layer?.setColorize(this._opts.mode ?? 'continuous', { upperPercentile: p });
        return this;
    }
    getUpperPercentile(): number | undefined { return this._opts.upperPercentile; }
    getCellSize(): number { return this._opts.cellSize!; }

    setValue(field: string | null): this { return this._set('value', field); }
    getValue(): string | null { return this._opts.value ?? null; }

    setKernel(kernel: HeatmapKernel): this { return this._set('kernel', kernel); }
    getKernel(): HeatmapKernel { return this._opts.kernel!; }

    /** Мягкость края 0..1 (степень размытия). */
    setSoftness(softness: number): this { return this._set('softness', softness); }
    getSoftness(): number { return this._opts.softness!; }

    setExtent(extent: HeatmapOptions['extent']): this { return this._set('extent', extent); }
    getExtent(): HeatmapOptions['extent'] { return this._opts.extent; }

    setResolution(width: number, height: number): this {
        return this._set('resolution', [width, height] as [number, number]);
    }
    getResolution(): [number, number] { return [...this._opts.resolution!] as [number, number]; }

    /* ==== Отображение (без пересчёта поля) ==== */

    setPalette(palette: any): this { return this._style('setPalette', palette, 'palette'); }
    getPalette(): any { return this._opts.palette; }

    setMode(mode: 'continuous' | 'steps' | 'classes', extra: Partial<HeatmapOptions> = {}): this {
        this._opts = { ...this._opts, mode, ...extra };
        this._layer?.setColorize(mode, extra);
        return this;
    }
    getMode(): string { return this._opts.mode ?? 'continuous'; }

    setOpacity(v: number): this {
        this._opts.opacity = Math.max(0, Math.min(1, v));
        this._layer?.setOpacity(this._opts.opacity);
        return this;
    }
    getOpacity(): number { return this._opts.opacity!; }

    setBlendMode(mode: HeatmapBlendMode): this {
        this._opts.blendMode = mode;
        this._layer?.setBlendMode?.(mode);
        return this;
    }
    getBlendMode(): HeatmapBlendMode { return this._opts.blendMode!; }

    setVisible(visible: boolean): this {
        this._layer?.setVisible(visible);
        return this;
    }
    isVisible(): boolean { return this._layer?.isVisible() ?? true; }

    /** Текущее поле (сетка значений) — для легенды и отладки. */
    getGrid() { return this._layer?.getGrid() ?? null; }
    getRange() { return this._layer?.getRange() ?? null; }

    /* ==== Внутреннее ==== */

    private _set<K extends keyof HeatmapOptions>(key: K, value: HeatmapOptions[K]): this {
        (this._opts as any)[key] = value;
        this._rebuildField();
        return this;
    }

    private _style(setter: 'setPalette', value: any, key: keyof HeatmapOptions): this {
        (this._opts as any)[key] = value;
        (this._layer as any)?.[setter]?.(value);
        return this;
    }

    private _subscribe(): void {
        const src = this._source;
        if (src && typeof src.onChange === 'function') {
            this._unsubscribe = src.onChange(() => this._scheduleRebuild());
        }
    }

    /** Пересчёт не чаще раза за кадр — массовые изменения источника не запускают KDE много раз. */
    private _scheduleRebuild(): void {
        if (this._pending) return;
        this._pending = true;
        requestAnimationFrame(() => {
            this._pending = false;
            this._rebuildField();
        });
    }

    /** Собирает вход из источника и обновляет поле слоя. */
    private _rebuildField(): void {
        if (!this._layer) return;
        this._input = collectHeatInput(this._source, { valueField: this._opts.value ?? null });
        const bounds = this._resolveExtent(this._input);
        const field = this._buildField(this._input);
        this._refRange = this._computeRefRange(field);
        // Шкала не должна зависеть от того, какой кусок растра сейчас виден: диапазон
        // считается по данным на опорной сетке охвата и фиксируется до смены источника/параметров.
        this._layer.setColorize(this._opts.mode ?? 'continuous', {
            min: this._refRange?.min, max: this._refRange?.max,
        });
        // Адаптивный режим (zoom/move) считает растр асинхронно в _maybeRebuildForView:
        // синхронная перестройка здесь заполняла бы сетку целиком в главном потоке.
        if (this._adaptiveActive()) {
            this._layer.setFieldOnly(field);          // только новая функция поля, без заполнения
            this._forceRebuild = true;                // изменился параметр/источник — пересчитать сейчас
            this._maybeRebuildForView();
            return;
        }
        const prev = this._layer.getBounds();
        const changed = !prev || prev.lonMin !== bounds.lonMin || prev.lonMax !== bounds.lonMax
            || prev.latMin !== bounds.latMin || prev.latMax !== bounds.latMax;
        if (changed) this._layer.setBounds(bounds);   // перестраивает сетку с новыми границами
        this._layer.setField(field);                  // пересчёт поля и текстуры
    }

    private _refRange: { min: number; max: number } | null = null;

    /**
     * Диапазон шкалы по данным: значения поля на опорной сетке охвата мира.
     * Не зависит от масштаба и от видимого куска растра, поэтому яркость точки стабильна.
     */
    private _computeRefRange(field: FieldFn): { min: number; max: number } | null {
        const [w, h] = this._opts.resolution ?? [256, 256];
        const grid = new HeatmapGrid({
            lonMin: -180, lonMax: 180, latMin: -85, latMax: 85, width: w, height: h,
        }).fill((lon, lat) => {
            try { return field(lon, lat); } catch { return null; }
        });
        return grid.range(0, this._opts.upperPercentile);
    }

    /** Динамический режим: растр перестраивается при зуме и панораме (опция dynamic). */
    private _adaptiveActive(): boolean {
        return this._opts.dynamic !== false;
    }

    /** Строит поле выбранным методом. */
    private _buildField(input: HeatInput): FieldFn {
        const method = this._opts.method!;
        const parts: FieldFn[] = [];
        const pts = this._toHeatPoints(input);

        if (method === 'kde') {
            // Плотность: маркеры и линии (сэмплы) складываются ядром, полигоны — заливкой.
            if (pts.length) {
                parts.push(pointsField(pts, {
                    radiusKm: this._opts.radius! / 1000,   // внешний API — метры, внутри — км
                    kernel: this._opts.kernel,
                    softness: this._opts.softness,
                    normalize: true,
                    areaWeighted: true,
                }));
            }
            if (input.polygons.length) parts.push(polygonCoverField(input.polygons));
        } else if (method === 'idw') {
            // Интерполяция значения: полигоны → центроид с их весом (заливка тут не уместна).
            const all = [...pts, ...polygonCentroids(input)];
            if (all.length) {
                // Классический Shepard: радиус не используется, все точки участвуют (как в QGIS).
                parts.push(idwField(all, { power: this._opts.power }));
            }
        } else if (method === 'count' || method === 'hexbin') {
            // Накопление по ячейкам: полигоны вносят вес в сэмплы своей площади.
            const all = [...pts, ...polygonSamples(input)];
            if (all.length) {
                const cellKm = this._opts.cellSize! / 1000;
                parts.push(method === 'count'
                    ? countField(all, { cellKm, density: this._opts.density })
                    : hexbinField(all, { cellKm, aggregate: this._opts.aggregate }));
            }
        } else {
            throw new Error(`Heatmap: неизвестный метод "${method}" (kde | idw | count | hexbin)`);
        }

        return (lon: number, lat: number) => {
            let sum: number | null = null;
            for (const f of parts) {
                const v = f(lon, lat);
                if (v !== null && Number.isFinite(v)) sum = (sum ?? 0) + v;
            }
            return sum;
        };
    }

    /** Точки для KDE: маркеры как есть, линии — сэмплы вдоль линии с долей веса. */
    private _toHeatPoints(input: HeatInput): HeatPoint[] {
        const out: HeatPoint[] = input.points.map(p => ({ lon: p.lon, lat: p.lat, weight: p.weight }));
        for (const line of input.lines) {
            const samples = sampleLine(line.coords, LINE_SAMPLE_STEP_M);
            if (!samples.length) continue;
            const share = line.weight / samples.length;
            for (const [lon, lat] of samples) out.push({ lon, lat, weight: share });
        }
        return out;
    }

    /** Охват растра в градусах по настройке extent. */
    private _resolveExtent(input: HeatInput) {
        const e = this._opts.extent ?? 'features';
        if (e === 'world') return { lonMin: -180, lonMax: 180, latMin: -85, latMax: 85 };
        if (typeof e === 'object' && 'lonMin' in e) return e;
        // 'features' или { pad }: bbox данных, расширенный на pad (метры → градусы).
        const b = input.bbox;
        if (!b) return { lonMin: -180, lonMax: 180, latMin: -85, latMax: 85 };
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

    private _buildLayerOptions(): HeatmapLayerOptions {
        const o = this._opts;
        const [w, h] = o.resolution!;
        return {
            field: () => null,            // реальное поле подставляется в _rebuildField через setField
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
        } as HeatmapLayerOptions;
    }
}
