/**
 * Поле искажений как объект карты в worldGroup с фиксированным разрешением.
 *
 * Построен поверх HeatmapLayer: тот строит меш и текстуру в мировых координатах
 * (как и любая тепловая карта), а здесь задаётся только поле и маска мира.
 *
 *  - Разрешение текстуры фиксированное (width × height, по умолчанию 256×256) и
 *    не зависит от зума: пиксели привязаны к миру, а не к экрану.
 *  - Маска мира: точка без значения (null) — прозрачный пиксель. Снаружи контура
 *    сетки (Graticule.getMaskPolygons) поле возвращает null, поэтому ничего за
 *    пределами мира не рисуется.
 *  - Пересборка — только при смене метрики, уровней или проекции, а не при зуме.
 *
 * @module DistortionFieldLayer
 */

import { HeatmapLayer, type HeatmapLayerOptions } from './HeatmapLayer.js';
import { Layer } from './Layers.js';
import { Marker } from './Marker.js';
import { fieldAt, type IsocolMetric, type IsocolProjection } from './DistortionField.js';
import type { FieldOptions } from './DistortionField.js';

/** Полигон мира: контур в мировых координатах карты. */
export type MaskPolygon = Array<[number, number]>;

/** Точка внутри полигона (чётность пересечений). */
export function pointInPolygon(x: number, y: number, poly: MaskPolygon): boolean {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const xi = poly[i][0], yi = poly[i][1];
        const xj = poly[j][0], yj = poly[j][1];
        if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
}

export interface DistortionFieldLayerOptions {
    /** Проекция карты (нужна для обратного преобразования и маски). */
    projection: IsocolProjection;
    /** Метрика, значение которой раскрашивается. */
    metric?: IsocolMetric;
    /** Контуры мира (мировые координаты): обычно graticule.getMaskPolygons(). */
    maskPolygons?: MaskPolygon[];
    /** Фиксированное разрешение текстуры в мире. По умолчанию 256 × 256. */
    width?: number;
    height?: number;
    /** Пределы значений, как у ядра. */
    scaleMax?: number;
    angleMax?: number;
    /** Палитра и прочее — передаётся в HeatmapLayer. */
    colorRamp?: string | any[];
    opacity?: number;
    altitude?: number;
}

/**
 * Поле значений метрики с маской мира. Точка внутри контура мира — значение метрики,
 * точка вне — null. Проекция проверяется в мировых координатах, как и маска graticule.
 */
export function maskedField(
    projection: IsocolProjection,
    metric: IsocolMetric,
    polygons: MaskPolygon[],
    opts: FieldOptions = {},
): (lon: number, lat: number) => number | null {
    return (lon: number, lat: number) => {
        if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
        if (polygons.length) {
            const w = (projection as any).fromLonLat ? projection.fromLonLat([lon, lat]) : null;
            if (!w || !Number.isFinite(w[0]) || !Number.isFinite(w[1])) return null;
            if (!polygons.some((poly) => pointInPolygon(w[0], w[1], poly))) return null;
        }
        return fieldAt(projection, metric, lon * Math.PI / 180, lat * Math.PI / 180, opts);
    };
}

export class DistortionFieldLayer extends HeatmapLayer {
    private _dfOpts: DistortionFieldLayerOptions;
    private _classes: number[] | null = null;
    private _tol = 1e-3;
    private _labelLayer: any = null;

    constructor(options: DistortionFieldLayerOptions) {
        const polys = options.maskPolygons ?? [];
        const field = maskedField(options.projection, options.metric ?? 'scale', polys, {
            scaleMax: options.scaleMax, angleMax: options.angleMax,
        });
        super({
            field,
            width: options.width ?? 256,
            height: options.height ?? 256,
            palette: options.colorRamp ?? 'viridis',
            opacity: options.opacity ?? 1,
            altitude: options.altitude ?? 0,
        } as HeatmapLayerOptions);
        this._dfOpts = { ...options, width: options.width ?? 256, height: options.height ?? 256 };
    }

    /** Смена метрики или контуров: пересобирает поле и текстуру (не при зуме). */
    /** Смена метрики или контуров: пересобирает поле и текстуру (не при зуме). */
    setMetric(metric: IsocolMetric, maskPolygons?: MaskPolygon[]): this {
        this._dfOpts.metric = metric;
        if (maskPolygons) this._dfOpts.maskPolygons = maskPolygons;
        const field = maskedField(
            this._dfOpts.projection,
            metric,
            this._dfOpts.maskPolygons ?? [],
            { scaleMax: this._dfOpts.scaleMax, angleMax: this._dfOpts.angleMax },
        );
        this.setField(field);
        return this;
    }

    /**
     * Точечный режим: пиксель окрашен, если значение μ попадает в допуск одного из
     * классов |μ − c| ≤ ε·max(1,|c|); иначе прозрачен. Поле в сетке не пересчитывается —
     * меняется только раскраска текстуры, поэтому ползунок ε не требует расчёта поля.
     */
    setClasses(classes: number[] | null, tol: number): this {
        this._classes = classes && classes.length ? classes.slice() : null;
        this._tol = tol;
        this._repaintPoints();
        this._scheduleAreaLabels();
        return this;
    }

    /** Подписи значений в центрах связных областей. Пересоздаются при каждой смене классов/допуска. */
    /** При отвязке слоя убираем и подписи областей. */
    _teardown(): void {
        this._clearAreaLabels();
        (HeatmapLayer.prototype as any)._teardown.call(this);
    }
    private _labelTimer: any = null;

    /** Подписи пересчитываются не на каждое движение ползунка, а после паузы. */
    private _scheduleAreaLabels(): void {
        if (this._labelTimer) clearTimeout(this._labelTimer);
        this._labelTimer = setTimeout(() => {
            this._labelTimer = null;
            this._refreshAreaLabels();
        }, 250);
    }
    private _refreshAreaLabels(): void {
        this._clearAreaLabels();
        const grid = (this as any)._grid;
        if (!grid || !this._classes || !this._map) return;
        const areas = findValueAreas(grid, this._classes, this._tol);
        if (!areas.length) return;
        const layer = new Layer();
        layer.addTo(this._map);
        for (const a of areas) {
            layer.add(new Marker({
                position: [a.lon, a.lat],
                iconUrl: null,
                title: String(+a.value.toPrecision(3)),
                titleStyle: {
                    // Белая подложка у подписи — читается на любом фоне (как у изолиний).
                    backgroundColor: 'rgba(255,255,255,0.85)',
                    color: '#1e3a8a',
                    fontWeight: '600',
                    fontSize: '11px',
                    padding: '1px 3px',
                    borderRadius: '3px',
                    fontFamily: 'sans-serif',
                },
            } as any));
        }
        this._labelLayer = layer;
    }

    private _clearAreaLabels(): void {
        if (this._labelLayer) {
            try { this._labelLayer.removeFromMap(); } catch { /* swallow */ }
            this._labelLayer = null;
        }
    }
    private _repaintPoints(): void {
        const grid = (this as any)._grid;
        const tex = (this as any)._texture;
        if (!grid || !tex || !this._classes) return;
        const n = grid.width * grid.height;
        const rgba: Uint8Array = tex.image.data;
        const cls = this._classes;
        const tol = this._tol;
        for (let k = 0; k < n; k++) {
            const v = grid.values[k];
            let on = false;
            if (v !== null && Number.isFinite(v)) {
                for (const c of cls) {
                    if (Math.abs(v - c) <= tol * Math.max(1, Math.abs(c))) { on = true; break; }
                }
            }
            const o = k * 4;
            rgba[o] = 30; rgba[o + 1] = 64; rgba[o + 2] = 175;   // синий, как у изолиний
            rgba[o + 3] = on ? 255 : 0;
        }
        tex.needsUpdate = true;
    }
}

/**
 * Связная область клеток с равным значением (в допуске класса), 4-связность.
 * Центр — среднее положение клеток в координатах lon/lat (сетка lon/lat, поэтому
 * центр лежит внутри области для выпуклых форм; для вогнутых берётся центроид клеток).
 */
export interface ValueArea {
    value: number;
    cells: number;
    lon: number;
    lat: number;
}

/**
 * Находит связные области клеток, попадающих в допуск каждого класса, и возвращает
 * их центры. Работает на заполненной сетке слоя; поле не пересчитывается.
 */
export function findValueAreas(
    grid: { width: number; height: number; values: Array<number | null>; lonAt(x: number): number; latAt(y: number): number },
    classes: number[],
    tol: number,
    minCells = 4,
): ValueArea[] {
    const W = grid.width, H = grid.height;
    const out: ValueArea[] = [];
    for (const c of classes) {
        const t = tol * Math.max(1, Math.abs(c));
        const hit = new Uint8Array(W * H);
        for (let k = 0; k < W * H; k++) {
            const v = grid.values[k];
            if (v !== null && Number.isFinite(v) && Math.abs(v - c) <= t) hit[k] = 1;
        }
        const seen = new Uint8Array(W * H);
        for (let start = 0; start < W * H; start++) {
            if (!hit[start] || seen[start]) continue;
            // flood fill (4-связность), стек вместо рекурсии
            const stack = [start];
            seen[start] = 1;
            let sx = 0, sy = 0, n = 0;
            while (stack.length) {
                const k = stack.pop()!;
                const x = k % W, y = (k - x) / W;
                sx += x; sy += y; n++;
                if (x > 0) { const nk = k - 1; if (hit[nk] && !seen[nk]) { seen[nk] = 1; stack.push(nk); } }
                if (x < W - 1) { const nk = k + 1; if (hit[nk] && !seen[nk]) { seen[nk] = 1; stack.push(nk); } }
                if (y > 0) { const nk = k - W; if (hit[nk] && !seen[nk]) { seen[nk] = 1; stack.push(nk); } }
                if (y < H - 1) { const nk = k + W; if (hit[nk] && !seen[nk]) { seen[nk] = 1; stack.push(nk); } }
            }
            if (n < minCells) continue;
            const cx = sx / n, cy = sy / n;
            // центр в координатах клеток → lon/lat (интерполяция по сетке)
            const x0 = Math.floor(cx), y0 = Math.floor(cy);
            const fx = cx - x0, fy = cy - y0;
            const lon = grid.lonAt(x0) * (1 - fx) + grid.lonAt(Math.min(W - 1, x0 + 1)) * fx;
            const lat = grid.latAt(y0) * (1 - fy) + grid.latAt(Math.min(H - 1, y0 + 1)) * fy;
            out.push({ value: c, cells: n, lon, lat });
        }
    }
    return out;
}