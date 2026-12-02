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
import { collectHeatInput, sampleLine, type HeatInput } from './HeatmapInput.js';
import { pointsField, polygonCoverField, type HeatPoint } from './HeatmapSources.js';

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
    /** Радиус влияния, метры (kde, idw). По умолчанию 300 000. */
    radius?: number;
    /** Размер ячейки, метры (count, hexbin). По умолчанию 50 000. */
    cellSize?: number;
    /** Показатель степени для idw. По умолчанию 2. */
    power?: number;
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
    resolution: [256, 128] as [number, number],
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
        return this;
    }

    /** Убирает тепловую карту с карты и отписывается от источника. */
    remove(): this {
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
        const prev = this._layer.getBounds();
        const changed = !prev || prev.lonMin !== bounds.lonMin || prev.lonMax !== bounds.lonMax
            || prev.latMin !== bounds.latMin || prev.latMax !== bounds.latMax;
        if (changed) this._layer.setBounds(bounds);   // перестраивает сетку с новыми границами
        this._layer.setField(field);                  // пересчёт поля и текстуры
    }

    /** Строит поле выбранным методом. */
    private _buildField(input: HeatInput): FieldFn {
        const method = this._opts.method!;
        const parts: FieldFn[] = [];

        if (method !== 'kde') {
            // idw / count / hexbin — следующий шаг реализации; не подменяем их молча KDE.
            throw new Error(`Heatmap: метод "${method}" ещё не реализован (доступен 'kde')`);
        }

        const pts = this._toHeatPoints(input);
        if (pts.length) {
            parts.push(pointsField(pts, {
                radiusKm: this._opts.radius! / 1000,   // внешний API — метры, внутри — км
                kernel: this._opts.kernel,
                softness: this._opts.softness,
                normalize: true,
                areaWeighted: true,
            }));
        }

        if (input.polygons.length) {
            parts.push(polygonCoverField(input.polygons));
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
