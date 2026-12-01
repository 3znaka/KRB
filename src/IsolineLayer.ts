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
import { marchingSquares, buildLevels, fieldRange, lineLength, buildHachures, metersToDegrees } from './Isolines.js';
import { runIsolineJob, buildWorkerSource } from './IsolineWorker.js';

/* ---------- Воркер: один на всё приложение, поднимается лениво ---------- */

interface IsolineWorkerClient {
    run(req: any): Promise<any>;
}

let _workerClient: IsolineWorkerClient | null | undefined = undefined;

/**
 * Клиент воркера. null — Worker недоступен (тогда используется синхронный fallback).
 * Воркер поднимается из Blob (как VectorTileWorker/GeoTiffLayer), один на приложение.
 */
function getIsolineWorker(): IsolineWorkerClient | null {
    if (_workerClient !== undefined) return _workerClient;
    if (typeof Worker === 'undefined' || typeof Blob === 'undefined') {
        _workerClient = null;
        return null;
    }
    try {
        const blobUrl = URL.createObjectURL(new Blob([buildWorkerSource()], { type: 'text/javascript' }));
        const worker = new Worker(blobUrl);
        const pending = new Map<number, (v: any) => void>();
        worker.onmessage = (e: MessageEvent) => {
            const cb = pending.get(e.data.id);
            if (cb) { pending.delete(e.data.id); cb(e.data); }
        };
        worker.onerror = (err) => console.error('IsolineWorker: ошибка', err);
        _workerClient = {
            run(req) {
                return new Promise((resolve) => {
                    pending.set(req.id, resolve);
                    worker.postMessage(req);
                });
            },
        };
    } catch (err) {
        console.warn('IsolineLayer: воркер недоступен, используется синхронный режим', err);
        _workerClient = null;
    }
    return _workerClient;
}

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
    /**
     * Точность построения, 0..1.
     * 1 — исходная сетка растра; 0 — изолинии не строятся;
     * промежуточные значения — степень уменьшения сетки (блочное усреднение).
     * Минимальная строимая сетка — 2×2 узла, ниже строить нечего.
     * По умолчанию 1.
     */
    precision?: number;
    /** Отсечение выбросов при автодиапазоне (квантиль). По умолчанию 0.995. */
    quantile?: number;
    /** Явный диапазон; иначе — по данным растра. */
    min?: number;
    max?: number;

    /* ---- Бергштрихи ---- */
    /** Рисовать бергштрихи. По умолчанию false. */
    hachures?: boolean;
    /**
     * Шаг бергштрихов вдоль изолинии, в МЕТРАХ (для lon/lat и глобуса переводится
     * грубо по широте). По умолчанию 1000.
     */
    hachureSpacing?: number;
    /** Длина штриха в ЭКРАННЫХ пикселях — масштабируется вместе с картой. По умолчанию 14. */
    hachureLengthPx?: number;
    /** Только на главных изолиниях. По умолчанию false. */
    hachureMajorOnly?: boolean;
    /** Каждая N-я изолиния (по порядку уровней): 1 — все. По умолчанию 1. */
    hachureEveryNth?: number;
    /** Штрих в самом остром углу линии (в приоритете), остальные — равномерно. По умолчанию true. */
    hachurePreferSharpCorner?: boolean;
    /** Цвет и толщина бергштрихов. */
    hachureColor?: string | number;
    hachureWidth?: number;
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
    precision: 1,
    hachures: false,
    hachureSpacing: 1000,
    hachureLengthPx: 14,
    hachureMajorOnly: false,
    hachureEveryNth: 1,
    hachurePreferSharpCorner: true,
    hachureColor: '#5a4632',
    hachureWidth: 1,
};

/** Минимальная сторона сетки, по которой ещё можно построить изолинии. */
const MIN_GRID_SIDE = 2;

/**
 * Уменьшает сетку блочным усреднением по коэффициенту `factor` (≥ 1).
 * nodata (null/NaN) исключается из среднего; блок без данных даёт null.
 */
function downsampleGrid(g, factor) {
    if (factor <= 1) return g;
    const W = Math.max(MIN_GRID_SIDE, Math.floor(g.width / factor));
    const H = Math.max(MIN_GRID_SIDE, Math.floor(g.height / factor));
    const fx = g.width / W, fy = g.height / H;
    const values = new Array(W * H);
    for (let by = 0; by < H; by++) {
        const y0 = Math.floor(by * fy), y1 = Math.min(g.height, Math.floor((by + 1) * fy));
        for (let bx = 0; bx < W; bx++) {
            const x0 = Math.floor(bx * fx), x1 = Math.min(g.width, Math.floor((bx + 1) * fx));
            let s = 0, n = 0;
            for (let y = y0; y < y1; y++) {
                for (let x = x0; x < x1; x++) {
                    const v = g.values[y * g.width + x];
                    if (v === null || v === undefined || Number.isNaN(v)) continue;
                    s += v; n++;
                }
            }
            values[by * W + bx] = n ? s / n : null;
        }
    }
    // Шаг узлов растёт пропорционально: узлы новой сетки покрывают тот же extent.
    return {
        width: W,
        height: H,
        values,
        origin: g.origin,
        resolution: [g.resolution[0] * fx, g.resolution[1] * fy],
    };
}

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
        this._hachures = [];                    // { line, anchor, dir } — для пересчёта длины на кадре
        this._generation = 0;                   // поколение задачи: отсекает устаревшие ответы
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
        // Инвалидируем всё, что ещё едет из воркера или порций через rAF.
        this._generation = (this._generation || 0) + 1;
        this._disposeLines();
        if (this._materials.normal) { this._materials.normal.dispose(); this._materials.normal = null; }
        if (this._materials.major) { this._materials.major.dispose(); this._materials.major = null; }
        if (this._materials.hachure) { this._materials.hachure.dispose(); this._materials.hachure = null; }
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
        this._rebuildAsync(map);
    }

    /** Старый синхронный путь (оставлен для справки; основной — _rebuildAsync). */
    private _rebuildSync(map: any): void {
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
        // precision: 0 — ничего не строим; 1 — исходная сетка; между — уменьшение.
        const precision = Math.max(0, Math.min(1, Number.isFinite(p.precision) ? p.precision : 1));
        if (precision <= 0) return;
        const factor = 1 / precision;
        const gridLike = this._asGridLike(downsampleGrid(this._grid, factor));
        const src = this._crs;
        const minLen = p.minLength ?? 0;

        // Все изолинии в CRS (нужны и для геометрии, и для бергштрихов).
        const isoCrs = [];
        for (const lvl of this._levels) {
            const lines = marchingSquares(gridLike, lvl.value, { nodata: 'skip', minLength: 0 });
            for (const line of lines) {
                isoCrs.push({ value: lvl.value, major: lvl.major, points: line.points, closed: line.closed });
            }
        }

        for (const line of isoCrs) {
            // Перевод узлов CRS → lon/lat (единая точка истины для карты и глобуса).
            const ll = this._toLonLat(line.points, src);
            if (ll.length < 2) continue;
            if (minLen > 0 && lineLength(ll) < minLen) continue;
            this._addLine(map, ll, line.major, line.closed);
        }

        // Бергштрихи: считаются в CRS (метры), затем переводятся в lon/lat.
        if (p.hachures) this._buildHachureSegments(map, gridLike, isoCrs, src);
    }

    /* ---------- асинхронная сборка (воркер + порции) ---------- */

    /**
     * Асинхронный путь: тяжёлая математика — в воркере, результат применяется
     * порционно через requestAnimationFrame. Номер поколения отсекает устаревшие ответы.
     */
    private _rebuildAsync(map: any): void {
        this._generation = (this._generation || 0) + 1;
        const gen = this._generation;
        const p = this._params;

        const range = (Number.isFinite(p.min) && Number.isFinite(p.max))
            ? { min: p.min, max: p.max } : fieldRange(this._grid.values, p.quantile);
        this._range = range ? { min: range.min, max: range.max } : null;
        if (!range) return;

        this._materials.normal = this._makeMaterial(p.color, p.width, p.opacity);
        this._materials.major = this._makeMaterial(p.majorColor, p.majorWidth, p.opacity);

        const geo = !!this._crs?.isGeographic;
        // Средняя широта сетки (в CRS = lat, если CRS географический) — для перевода метров.
        const latMid = this._grid.origin[1] + this._grid.resolution[1] * this._grid.height / 2;
        const req = {
            id: gen,
            grid: {
                width: this._grid.width, height: this._grid.height, values: this._grid.values,
                origin: this._grid.origin, resolution: this._grid.resolution,
            },
            params: {
                step: p.step, levels: p.levels ?? null, majorStep: p.majorStep,
                majorLevels: p.majorLevels ?? null, quantile: p.quantile,
                min: Number.isFinite(p.min) ? p.min : null,
                max: Number.isFinite(p.max) ? p.max : null,
                precision: p.precision, minLength: p.minLength ?? 0,
                hachures: p.hachures === true, hachureSpacing: p.hachureSpacing,
                hachureMajorOnly: p.hachureMajorOnly === true,
                hachureEveryNth: p.hachureEveryNth ?? 1,
                hachurePreferSharpCorner: p.hachurePreferSharpCorner !== false,
                geo, latMid,
            },
        };

        const worker = getIsolineWorker();
        if (!worker) {
            // Fallback: та же математика синхронно (без воркера).
            const res = runIsolineJob(req);
            this._applyResult(map, res, gen);
            return;
        }
        worker.run(req).then((res) => this._applyResult(map, res, gen))
            .catch((err) => console.error('IsolineLayer: воркер упал', err));
    }

    /** Применяет результат воркера порционно: по нескольку линий за кадр. */
    private _applyResult(map: any, res: any, gen: number): void {
        if (gen !== this._generation || !this._map) return; // устарело или слой отвязан
        this._disposeLines();
        this._levels = res.levels;
        const src = this._crs;
        const N = res.lineOffsets.length - 1;
        const perFrame = 40;
        let i = 0;

        const step = () => {
            if (gen !== this._generation || !this._map) return;
            const end = Math.min(N, i + perFrame);
            for (; i < end; i++) {
                const a = res.lineOffsets[i], b = res.lineOffsets[i + 1];
                const crs = [];
                for (let k = a; k < b; k++) crs.push([res.lineCoords[k * 2], res.lineCoords[k * 2 + 1]]);
                const ll = this._toLonLat(crs, src);
                if (ll.length < 2) continue;
                const major = res.lineMeta[i * 3 + 1] === 1;
                const closed = res.lineMeta[i * 3 + 2] === 1;
                this._addLine(map, ll, major, closed);
            }
            if (i < N) requestAnimationFrame(step);
            else this._applyHachuresAsync(map, res, gen);
        };
        requestAnimationFrame(step);
    }

    /** Бергштрихи из воркера: отрезки в CRS → lon/lat, порционно. */
    private _applyHachuresAsync(map: any, res: any, gen: number): void {
        const H = res.hachCoords.length / 4;
        if (!H) return;
        const src = this._crs;
        this._hachures = [];
        if (this._materials.hachure) this._materials.hachure.dispose();
        this._materials.hachure = this._makeMaterial(this._params.hachureColor, this._params.hachureWidth, this._params.opacity);
        let i = 0;
        const perFrame = 80;
        const step = () => {
            if (gen !== this._generation || !this._map) return;
            const end = Math.min(H, i + perFrame);
            for (; i < end; i++) {
                const a = [res.hachCoords[i * 4], res.hachCoords[i * 4 + 1]];
                const b = [res.hachCoords[i * 4 + 2], res.hachCoords[i * 4 + 3]];
                const ll = this._toLonLat([a, b], src);
                if (ll.length !== 2) continue;
                const line = this._addLine(map, ll, false, false, this._materials.hachure);
                if (line) {
                    // Направление/якорь сохраняем для экранного пересчёта длины.
                    const dir = [ll[1][0] - ll[0][0], ll[1][1] - ll[0][1]];
                    const dl = Math.hypot(dir[0], dir[1]) || 1;
                    this._hachures.push({ line, anchor: ll[0], dir: [dir[0] / dl, dir[1] / dl] });
                }
            }
            if (i < H) requestAnimationFrame(step);
            else this._updateHachureLengths(map);
        };
        requestAnimationFrame(step);
    }

    /** CRS-точки → lon/lat (пропуская невалидные). */
    private _toLonLat(pts, src) {
        const out = [];
        for (const [x, y] of pts) {
            const q = src && typeof src.toLonLat === 'function' ? src.toLonLat([x, y]) : null;
            if (q && Number.isFinite(q[0]) && Number.isFinite(q[1])) out.push([q[0], q[1]]);
        }
        return out;
    }

    /** Бергштрихи: отрезки в CRS → lon/lat → Line2 (одна группа, один материал). */
    private _buildHachureSegments(map, gridLike, isoCrs, src) {
        const p = this._params;
        const metersStep = p.hachureSpacing > 0 ? p.hachureSpacing : 1000;

        // Шаг в единицах сетки. Для географического CRS метры переводим в градусы
        // (грубо, по средней широте сетки); для проекционного — метры напрямую.
        const geo = !!this._crs?.isGeographic;
        let spacing = metersStep;
        if (geo) {
            const latMid = (gridLike.latAt(0) + gridLike.latAt(gridLike.height - 1)) / 2;
            spacing = metersToDegrees(metersStep, latMid).dLat;
        }

        // Длина: штрихи строим единичной длины (только направление). Реальная длина в
        // пикселях задаётся на кадре в _updateHachureLengths.
        const segs = buildHachures(isoCrs, gridLike, {
            spacing,
            length: 1,
            majorOnly: p.hachureMajorOnly === true,
            everyNth: p.hachureEveryNth ?? 1,
            preferSharpCorner: p.hachurePreferSharpCorner !== false,
        });
        if (!segs.length) return;

        if (this._materials.hachure) this._materials.hachure.dispose();
        this._materials.hachure = this._makeMaterial(p.hachureColor, p.hachureWidth, p.opacity);
        this._hachures = [];
        for (const [a, b] of segs) {
            const ll = this._toLonLat([a, b], src);
            if (ll.length !== 2) continue;
            const anchor = ll[0];
            // Единичное направление в ИСХОДНОЙ (lon/lat) системе: сохраняем для пересчёта на кадре.
            const dir = [ll[1][0] - ll[0][0], ll[1][1] - ll[0][1]];
            const dl = Math.hypot(dir[0], dir[1]) || 1;
            const line = this._addLine(map, [anchor, [anchor[0] + dir[0] / dl * 1e-9, anchor[1] + dir[1] / dl * 1e-9]],
                false, false, this._materials.hachure);
            if (line) this._hachures.push({ line, anchor, dir: [dir[0] / dl, dir[1] / dl] });
        }
        this._updateHachureLengths(map);
    }

    /**
     * Длина бергштрихов в экранных пикселях. Пересчитывает конец каждого штриха
     * на текущем масштабе карты (тот же принцип, что у Vector3D._applyConeScale):
     * мировая длина пикселя = 2·dist·tan(fov/2) / высота_canvas.
     * Вызывается из _update на каждом кадре; геометрия пересобирается только
     * при изменении масштаба.
     */
    private _updateHachureLengths(map) {
        if (!this._hachures || !this._hachures.length || !map) return;
        const lenPx = this._params.hachureLengthPx > 0 ? this._params.hachureLengthPx : 14;
        const canvas = map.renderer.domElement;
        const hPixels = Math.max(1, canvas.clientHeight);
        const fovRad = map.camera.fov * Math.PI / 180;
        const wgPos = map.worldGroup.position;
        const camPos = map.camera.position;
        const v = this._scratchVec;

        for (const h of this._hachures) {
            // Мировая точка якоря → расстояние до камеры → масштаб пикселя.
            const wp = this._anchorWorld(map, h.anchor);
            if (!wp) continue;
            const dist = camPos.distanceTo(v.set(wp.x + wgPos.x, wp.y + wgPos.y, wp.z + wgPos.z));
            const worldPerPixel = (2 * dist * Math.tan(fovRad / 2)) / hPixels;
            const lenWorld = lenPx * worldPerPixel;

            // Конец штриха в мире: якорь + направление * длина (в плоской карте — в XZ).
            const endLonLat = this._offsetLonLat(map, h.anchor, h.dir, lenWorld);
            if (!endLonLat) continue;
            this._setLineEnds(h.line, h.anchor, endLonLat, map);
        }
    }

    /** Адаптер: сетка растра → GridLike в координатах CRS. */
    private _asGridLike(g = this._grid) {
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

    /** Мировая точка (относительно worldGroup) для lon/lat якоря штриха. */
    private _anchorWorld(map, lonLat) {
        const globe = map.globe === true && !!map.surface;
        if (globe) {
            const p = map.projectSurfacePoint(lonLat, 'EPSG:4326', this._altitude, this._scratchVec, null);
            return p ? { x: p.x, y: p.y, z: p.z } : null;
        }
        const p = map.project(lonLat, 'EPSG:4326');
        if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null;
        return { x: p[0], y: this._altitude, z: p[1] };
    }

    /**
     * Конец штриха в lon/lat: сдвиг якоря на `lenWorld` метров в направлении dir.
     * Направление задано в lon/lat-пространстве, поэтому переводим метры в градусы
     * по широте якоря (та же грубая формула, что и в metersToDegrees).
     */
    private _offsetLonLat(map, anchor, dir, lenWorld) {
        const lat = anchor[1];
        // lenWorld — в мировых единицах карты. Для плоской карты оценка через масштаб
        // дала бы метры; на глобусе — через сферу. Используем метры на местности:
        // map.WORLD_SIZE соответствует окружности Земли, значит 1 мир-м ≈ 1 м местности
        // в EPSG:3857-подобной карте. Для глобуса геометрия в метрах эллипсоида тоже ≈ 1:1.
        const { dLon, dLat } = metersToDegrees(lenWorld, lat);
        return [anchor[0] + dir[0] * dLon, anchor[1] + dir[1] * dLat];
    }

    /** Переставляет концы Line2-штриха в мировые точки, посчитанные через ту же проекцию. */
    private _setLineEnds(line, a, b, map) {
        const pa = this._anchorWorld(map, a);
        const pb = this._anchorWorld(map, b);
        if (!pa || !pb) return;
        const cx = (pa.x + pb.x) / 2, cy = (pa.y + pb.y) / 2, cz = (pa.z + pb.z) / 2;
        const arr = new Float32Array([pa.x - cx, pa.y - cy, pa.z - cz, pb.x - cx, pb.y - cy, pb.z - cz]);
        line.geometry.setPositions(arr);
        line.position.set(cx, cy, cz);
        line.computeLineDistances();
    }

    /** Размещает одну полилинию (lon/lat) на карте или глобусе. Возвращает Line2. */
    private _addLine(map, lonLatPts, major, closed, materialOverride = null) {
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
        const mat = materialOverride ?? (major ? this._materials.major : this._materials.normal);
        const line = new Line2(geom, mat);
        line.computeLineDistances();
        line.position.set(cx, cy, cz);
        line.renderOrder = 998;
        this._group.add(line);
        this._lines.push(line);
        return line;
    }

    private _disposeLines(): void {
        for (const l of this._lines) {
            if (l.parent) l.parent.remove(l);
            if (l.geometry) l.geometry.dispose();
        }
        this._lines = [];
        this._hachures = [];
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
            // Бергштрихи держат постоянный экранный размер: пересчёт на каждом кадре.
            this._updateHachureLengths(map);
        } else {
            this._group.visible = false;
            this._isVisible = false;
        }
    }
}
