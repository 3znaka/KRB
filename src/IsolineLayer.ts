// @ts-nocheck
/**
 * Изолинии растра как пространственный объект карты.
 *
 * Пайплайн:
 *   растр (CRS файла) → marchingSquares (Isolines.ts, в координатах CRS)
 *   → вершины переводятся в lon/lat (`Projections.get(crs).toLonLat`)
 *   → размещаются через `map.project` (плоскость) или `map.projectSurfacePoint` (глобус).
 *
 * Схема размещения повторяет Polyline/PointCloud: геометрия центрируется
 * на среднем origin (точность float32), группа линий лежит в `worldGroup`.
 *
 * @module IsolineLayer
 */

import { THREE, Line2, LineMaterial, LineGeometry } from './js_TP/tpb.js';
import { SpatialObject } from './SpatialObject.js';
import { Projections } from './Projections.js';
import { applyGapMaskToMaterial } from './PolygonUtils.js';
import { marchingSquares, buildLevels, fieldRange, lineLength } from './Isolines.js';

/** Параметры визуализации изолиний (по аналогии с DotParams). */
export interface IsolineParams {
    /** Шаг между горизонталями в единицах значения растра. */
    step?: number;
    /** Явный список уровней (приоритетнее step). */
    levels?: number[];
    /** Шаг главных горизонталей — кратный step. */
    majorStep?: number;
    /** Отдельные уровни, принудительно главные. */
    majorLevels?: number[];
    /** Толщина обычных горизонталей, px. По умолчанию 1. */
    width?: number;
    /** Толщина главных горизонталей, px. По умолчанию 2.2. */
    majorWidth?: number;
    /** Цвет обычных горизонталей. По умолчанию '#7a5a3a'. */
    color?: string | number;
    /** Цвет главных горизонталей. По умолчанию '#4a2f14'. */
    majorColor?: string | number;
    /** Непрозрачность. По умолчанию 0.9. */
    opacity?: number;
    /** Минимальная длина линии в градусах (отсев мусора). По умолчанию 0. */
    minLength?: number;
    /** Отсечение выбросов при автодиапазоне (квантиль). По умолчанию 0.995. */
    quantile?: number;
    /** Явный диапазон; иначе — по данным растра. */
    min?: number;
    max?: number;
}

export interface IsolineLayerOptions {
    /** Растр: { width, height, values, lonAt/latAt не нужны — есть origin/resolution в CRS файла }. */
    grid: {
        width: number;
        height: number;
        values: Array<number | null>;
        origin: [number, number];        // координаты левого-нижнего узла в CRS
        resolution: [number, number];    // шаг по осям в CRS (dy может быть < 0)
    };
    /** CRS растра (код, например 'EPSG:32637'). */
    crs?: string;
    params?: IsolineParams;
    /** Высота над поверхностью, м. */
    altitude?: number;
    minZoom?: number;
    maxZoom?: number;
}

const DEFAULTS = {
    width: 1,
    majorWidth: 2.2,
    color: '#7a5a3a',
    majorColor: '#4a2f14',
    opacity: 0.9,
    minLength: 0,
    quantile: 0.995,
};

export class IsolineLayer extends SpatialObject {
    constructor(options: IsolineLayerOptions) {
        super();
        if (!options?.grid) throw new Error('IsolineLayer: options.grid required');
        this._grid = options.grid;
        this._crsCode = options.crs ?? null;
        this._crs = null;
        this._params = { ...DEFAULTS, ...(options.params ?? {}) };
        this._altitude = options.altitude ?? 0;
        this._minZoom = options.minZoom ?? -Infinity;
        this._maxZoom = options.maxZoom ?? Infinity;

        this._group = new THREE.Group();
        this._lines = [];        // Line2 объекты
        this._materials = { normal: null, major: null };
        this._levels = [];       // { value, major }
        this._range = null;
        this._linesIsoCache = null; // изолинии в CRS, пересобираются при смене params/grid
        this._scratchVec = new THREE.Vector3(); // out для projectSurfacePoint
    }

    /* ---------- публичный API ---------- */

    /** Обновить параметры визуализации и пересобрать линии. */
    setParams(patch: Partial<IsolineParams>): this {
        Object.assign(this._params, patch);
        this._linesIsoCache = null;
        if (this._map) this._rebuild(this._map);
        return this;
    }

    getParams(): IsolineParams { return { ...this._params }; }

    /** Текущие уровни (value, major). */
    getLevels(): Array<{ value: number; major: boolean }> { return this._levels.slice(); }

    /** Диапазон значений растра, по которому построены уровни. */
    getRange(): { min: number; max: number } | null { return this._range; }

    /* ---------- жизненный цикл SpatialObject ---------- */

    protected _onAttached(map: any): void {
        this._crs = this._crsCode ? Projections.get(this._crsCode) : map.inputCRS;
        if (map.worldGroup) map.worldGroup.add(this._group);
        this._rebuild(map);
        this._isVisible = false;
    }

    protected _teardown(): void {
        this._disposeLines();
        if (this._materials.normal) { this._materials.normal.dispose(); this._materials.normal = null; }
        if (this._materials.major) { this._materials.major.dispose(); this._materials.major = null; }
        if (this._group.parent) this._group.parent.remove(this._group);
        this._crs = null;
    }

    protected _applyHidden(): void {
        this._group.visible = false;
    }

    getLabelType(): string { return 'isolines'; }

    /** Пересборка при смене проекции карты (вызывается из reproject()). */
    /* reproject() из SpatialObject вызывает _teardown + _attach → _onAttached. */

    /* ---------- построение ---------- */

    private _rebuild(map: any): void {
        if (!map) return;
        this._disposeLines();
        const p = this._params;

        // 1. Диапазон и уровни (в значениях растра).
        const range = (Number.isFinite(p.min) && Number.isFinite(p.max))
            ? { min: p.min, max: p.max }
            : fieldRange(this._grid.values, p.quantile);
        this._range = range ? { min: range.min, max: range.max } : null;
        if (!range) return;

        const span = range.max - range.min;
        const step = p.step > 0 ? p.step : (span / 20 || 1);
        const majorStep = p.majorStep > 0 ? p.majorStep : step * 5;
        this._levels = buildLevels({
            min: range.min,
            max: range.max,
            step: p.levels ? undefined : step,
            levels: p.levels,
            majorStep,
            majorLevels: p.majorLevels,
        });

        // 2. Материалы (одна пара на весь слой).
        this._materials.normal = this._makeMaterial(p.color, p.width, p.opacity);
        this._materials.major = this._makeMaterial(p.majorColor, p.majorWidth, p.opacity);

        // 3. Изолинии в CRS растра → lon/lat → геометрия.
        const gridLike = this._asGridLike();
        const src = this._crs;
        const minLen = p.minLength ?? 0;

        for (const lvl of this._levels) {
            const lines = marchingSquares(gridLike, lvl.value, { nodata: 'skip', minLength: 0 });
            for (const line of lines) {
                // Перевод узлов CRS → lon/lat (единая точка истины для карты и глобуса).
                const ll = [];
                for (const [x, y] of line.points) {
                    const q = src && typeof src.toLonLat === 'function' ? src.toLonLat([x, y]) : null;
                    if (q && Number.isFinite(q[0]) && Number.isFinite(q[1])) ll.push([q[0], q[1]]);
                }
                if (ll.length < 2) continue;
                if (minLen > 0 && lineLength(ll) < minLen) continue;
                this._addLine(map, ll, lvl.major, line.closed);
            }
        }
    }

    /** Адаптер: сетка растра → GridLike в координатах CRS. */
    private _asGridLike() {
        const g = this._grid;
        return {
            width: g.width,
            height: g.height,
            values: g.values,
            lonAt: (x) => g.origin[0] + x * g.resolution[0],
            latAt: (y) => g.origin[1] + y * g.resolution[1],
        };
    }

    private _makeMaterial(color, width, opacity) {
        return new LineMaterial({
            color: color,
            linewidth: width,
            opacity: opacity,
            transparent: opacity < 1,
            depthTest: false,
            depthWrite: false,
            resolution: new THREE.Vector2(this._map.renderer.domElement.width,
                                          this._map.renderer.domElement.height),
        });
    }

    /** Размещает одну полилинию (lon/lat) на карте или глобусе. */
    private _addLine(map, lonLatPts, major, closed) {
        const globe = map.globe === true && !!map.surface;
        const pts = [];
        for (const [lon, lat] of lonLatPts) {
            if (globe) {
                // Сигнатура: projectSurfacePoint(coord, fromCrs, height, out, origin).
                // out обязателен (WorldSurface.position пишет в него), origin не нужен.
                const p = map.projectSurfacePoint([lon, lat], 'EPSG:4326', this._altitude, this._scratchVec, null);
                if (p) pts.push([p.x, p.y, p.z]);
            } else {
                const p = map.project([lon, lat], 'EPSG:4326');
                if (p && Number.isFinite(p[0]) && Number.isFinite(p[1])) {
                    pts.push([p[0], this._altitude, p[1]]);
                }
            }
        }
        if (pts.length < 2) return;
        if (closed) pts.push(pts[0]);

        // Центр линии — origin для float32-точности.
        let cx = 0, cy = 0, cz = 0;
        for (const q of pts) { cx += q[0]; cy += q[1]; cz += q[2]; }
        cx /= pts.length; cy /= pts.length; cz /= pts.length;

        const arr = new Float32Array(pts.length * 3);
        for (let i = 0; i < pts.length; i++) {
            arr[i * 3]     = pts[i][0] - cx;
            arr[i * 3 + 1] = pts[i][1] - cy;
            arr[i * 3 + 2] = pts[i][2] - cz;
        }

        const geom = new LineGeometry();
        geom.setPositions(arr);
        const line = new Line2(geom, major ? this._materials.major : this._materials.normal);
        line.computeLineDistances();
        line.position.set(cx, cy, cz);
        line.renderOrder = 998;
        this._group.add(line);
        this._lines.push(line);
    }

    private _disposeLines(): void {
        for (const l of this._lines) {
            if (l.parent) l.parent.remove(l);
            if (l.geometry) l.geometry.dispose();
        }
        this._lines = [];
        this._group.clear();
    }

    /** Обновление разрешения материалов при изменении canvas (как у Polyline._update). */
    _update(map: any): void {
        if (!map || !this._materials.normal) return;
        const canvas = map.renderer.domElement;
        for (const m of [this._materials.normal, this._materials.major]) {
            if (m.resolution.x !== canvas.width || m.resolution.y !== canvas.height) {
                m.resolution.set(canvas.width, canvas.height);
            }
        }
        if (this._isWithinView()) {
            this._group.visible = true;
            this._isVisible = true;
        } else {
            this._group.visible = false;
            this._isVisible = false;
        }
    }
}
