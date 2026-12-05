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
import { marchingSquares, buildLevels, fieldRange, lineLength, buildHachures, metersToDegrees, hachureDirection, gradient, cumulativeLengths, pointAt } from './Isolines.js';
import { runIsolineJob, buildWorkerSource } from './IsolineWorker.js';

/* ---------- Подпись изолинии (контракт TextManager, тип 'line') ---------- */

/**
 * Подпись одной изолинии. Позиция — центр длины линии (t = 0.5). Ориентация:
 * верх текста смотрит ВВЕРХ ПО ДАННЫМ, то есть против направления бергштриха (вниз по склону),
 * поэтому низ подписи прилегает к бергштриху. Угол — касательная линии в экране,
 * с выбором знака так, чтобы текст не был вверх ногами.
 */
class IsolineLabelSource {
    private _layer: any;
    private _value: number;
    private _major: boolean;
    private _lonLat: [number, number][];
    private _closed: boolean;
    private _t = 0.5;
    private _bgStyle: Record<string, string | number>;

    constructor(layer: any, value: number, major: boolean, lonLat: [number, number][], closed: boolean, bgStyle: Record<string, string | number>, t = 0.5) {
        this._layer = layer;
        this._value = value;
        this._major = major;
        this._lonLat = lonLat;
        this._closed = closed;
        this._bgStyle = bgStyle;
        // Позиция подписи фиксирована на выбранной доле длины линии (бюджетный выбор по экрану).
        this._t = t;
    }

    getText(): string { return String(Math.round(this._value)); }
    getTextStyle(): Record<string, string | number> {
        return {
            fontFamily: 'sans-serif',
            fontSize: this._major ? '12px' : '11px',
            fontWeight: this._major ? '700' : '400',
            color: this._layer._params.color ?? '#4a2f14',
            ...this._bgStyle,
        };
    }
    getTextZoomBounds() { return { min: -Infinity, max: Infinity }; }
    isVisible() { return this._layer.isVisible(); }   // публичный API SpatialObject
    getLabelType(): 'line' { return 'line'; }
    /** 'along' — TextManager поворачивает подпись по getScreenAngleAt (как у Polyline). */
    getPlacement(): 'along' { return 'along'; }
    getTitleVerticalAlign() { return 'center'; }
    getAllowOverflow() { return false; }
    getPriority() { return this._major ? 2 : 1; }
    getTitleAlign() { return 'center'; }
    getTitleOffset(): [number, number] { return [0, 0]; }
    getScreenPositionAt(t: number) { return this._layer._labelScreenPos(this._lonLat, this._closed, t); }
    getScreenAngleAt(t: number) { return this._layer._labelScreenAngle(this._lonLat, this._closed, t); }
    getLabelParameter() { return this._t; }
    setLabelParameter(t: number) { this._t = t; }
    getVisibleInterval() { return { min: 0, max: 1 }; }
}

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

    /* ---- Подписи ---- */
    /** Подписывать изолинии значениями. По умолчанию false. */
    labels?: boolean;
    /** Бюджет подписей НА ЭКРАН: не больше такого числа одновременно видимых. По умолчанию 5. */
    labelBudget?: number;
    /** Подписывать только главные изолинии. По умолчанию false. */
    labelMajorOnly?: boolean;
    /** Цвет подложки подписи (маскирует изолинию под текстом). По умолчанию белый полупрозрачный. */
    labelBackground?: string;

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
    /**
     * «Красивые» углы: штрих ставится в самом выразительном углу линии (острый у внешнего
     * контура, тупой у внутреннего), остальные — равномерно. По умолчанию true.
     */
    hachureNiceCorners?: boolean;
    /** Цвет и толщина бергштрихов. */
    hachureColor?: string | number;
    hachureWidth?: number;
    /** Бюджет бергштрихов НА ЭКРАН: не больше такого числа одновременно видимых. По умолчанию 30. */
    hachureBudget?: number;
}

/**
 * Настройки бергштрихов, передаваемые в конструктор. Перекрывают соответствующие
 * поля params (так удобно конфигурировать штрихи отдельно от изолиний).
 */
export interface IsolineHachureOptions {
    /** Рисовать бергштрихи. */
    enabled?: boolean;
    /** Бюджет на экран: сколько штрихов одновременно видно. */
    budget?: number;
    /**
     * Шаг вдоль изолинии, в метрах. Не задан — режим «равномерно на экране» (без метров).
     */
    spacing?: number;
    /** Длина штриха в экранных пикселях. */
    lengthPx?: number;
    /** Только на главных изолиниях. */
    majorOnly?: boolean;
    /** Каждая N-я изолиния по порядку уровней. */
    everyNth?: number;
    /** Приоритет острого угла. */
    niceCorners?: boolean;
    color?: string | number;
    width?: number;
}

export interface IsolineLayerOptions {
    /** Капители подписей объекта; не задано — глобальная настройка карты. */
    titleCaps?: boolean;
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
    /** Настройки бергштрихов (переопределяют поля params). */
    hachure?: IsolineHachureOptions;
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
    labels: false,
    labelBudget: 5,
    labelMajorOnly: false,
    labelBackground: 'rgba(255,255,255,0.85)',
    hachures: false,
    hachureSpacing: undefined,        // не задан — режим «равномерно на экране»
    hachureLengthPx: 14,
    hachureMajorOnly: false,
    hachureEveryNth: 1,
    hachureNiceCorners: true,
    hachureColor: '#5a4632',
    hachureWidth: 1,
    hachureBudget: 30,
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
        this._titleCaps = options.titleCaps ?? null;
        this._crsCode = options.crs ?? null;
        this._crs = null;
        this._params = { ...DEFAULTS, ...(options.params ?? {}) };
        // Настройки бергштрихов из конструктора перекрывают params.
        const h = options.hachure;
        if (h) {
            const map: Record<string, string> = {
                enabled: 'hachures', budget: 'hachureBudget', spacing: 'hachureSpacing',
                lengthPx: 'hachureLengthPx', majorOnly: 'hachureMajorOnly', everyNth: 'hachureEveryNth',
                niceCorners: 'hachureNiceCorners', color: 'hachureColor', width: 'hachureWidth',
            };
            for (const k of Object.keys(map)) {
                if (h[k] !== undefined) this._params[map[k]] = h[k];
            }
        }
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
        this._labelSources = [];                // { src, label } — подписи в TextManager
        this._lineRecords = [];                 // линии (lon/lat) для выбора подписей по экрану
        this._selectionPending = false;         // ожидание стабилизации камеры перед выбором
        this._lastZoom = null;                  // зум, при котором выбраны подписи (смена → снять)
        this._wasStable = false;                // предыдущее состояние стабильности камеры
        this._hachureRecords = [];              // кандидаты бергштрихов (lon/lat) до выбора бюджета
        this._fracCache = null;                 // WeakMap: линия → доли длины вершин
        this._hachureSelPending = false;        // ожидание стабилизации для выбора штрихов
        this._hachureSig = null;                // сигнатура вида, для которой пересчитаны штрихи
        this._labelWorldCache = new Map();      // мировая геометрия подписей: линия → t → геом.
        this._lenCache = null;                  // WeakMap: линия → кумулятивные длины
        this._segBuf = null;                    // переиспользуемый буфер отрезка штриха
    }

    /* ---------- публичный API ---------- */

    /** Обновить параметры визуализации и пересобрать линии. */
    setParams(patch: Partial<IsolineParams>): this {
        Object.assign(this._params, patch);
        this._linesIsoCache = null;
        if (this._map) this._rebuild(this._map);
        return this;
    }

    /**
     * Заменить сетку значений (например, при смене метрики искажений) и пересобрать линии.
     * Уровни пересчитываются по новым данным, если они не заданы явно (params.levels).
     */
    setGrid(grid: IsolineLayerOptions['grid']): this {
        this._grid = grid;
        this._linesIsoCache = null;
        if (this._map) this._rebuild(this._map);
        return this;
    }

    /**
     * Диагностика: сколько изолиний в кадре, бюджеты и фактически выведенные элементы.
     * «На экране» считается по проекции точек, а не по внутренним спискам.
     */
    getDebugInfo(): Record<string, any> {
        const map = this._map;
        const info: Record<string, any> = {
            attached: !!map,
            levels: this._levels.length,
            isolineRecords: this._lineRecords.length,
            labelBudget: this._params.labelBudget,
            labelsShown: this._labelSources.length,
            hachureBudget: this._params.hachureBudget,
            hachuresCandidates: this._hachureRecords.length,
            hachuresShown: this._hachures.length,
            stable: map?.textManager?.getDebugStats?.()?.isStable ?? null,
        };
        if (!map) return info;

        const cv = map.renderer.domElement;
        const W = cv.clientWidth, H = cv.clientHeight;
        const onScreen = (sp) => !!sp && sp.x >= 0 && sp.y >= 0 && sp.x <= W && sp.y <= H;

        // Изолинии, хотя бы одна точка которых в кадре.
        let linesInView = 0;
        for (const rec of this._lineRecords) {
            const pts = rec.lonLat;
            // Проверяем все точки линии: выборка по 8 могла пропустить видимый фрагмент длинной линии.
            for (let k = 0; k < pts.length; k++) {
                const wp = this._lonLatToWorldPoint(map, pts[k]);
                const sp = wp ? this._worldToScreen(map, wp) : null;
                if (onScreen(sp)) { linesInView++; break; }
            }
        }
        info.isolinesInView = linesInView;

        // Сколько кандидатов подписей и штрихов реально проходят фильтр экрана.
        const margin = 24;
        const onScreenM = (sp) => !!sp && sp.x >= margin && sp.y >= margin && sp.x <= W - margin && sp.y <= H - margin;
        let labelCandsRaw = 0, labelCandsScreen = 0;
        for (const lr of this._lineRecords) {
            for (let k = 1; k < 12; k++) {
                labelCandsRaw++;
                const sp = this._labelScreenPos(lr.lonLat, lr.closed, k / 12);
                if (onScreenM(sp)) labelCandsScreen++;
            }
        }
        info.labelCandidatesRaw = labelCandsRaw;

        // Геометрия линий: сколько вершин и насколько длинные сегменты (доля длины).
        let minVerts = Infinity, maxVerts = 0, maxSegFrac = 0;
        for (const lr of this._lineRecords) {
            const fr = this._fracCache?.get(lr.lonLat) ?? null;
            if (lr.lonLat.length > maxVerts) maxVerts = lr.lonLat.length;
            if (lr.lonLat.length < minVerts) minVerts = lr.lonLat.length;
            if (fr) for (let i = 1; i < fr.length; i++) {
                const d = fr[i] - fr[i - 1];
                if (d > maxSegFrac) maxSegFrac = d;
            }
        }
        info.linesVertsMin = minVerts;
        info.linesVertsMax = maxVerts;
        info.maxSegmentFraction = +maxSegFrac.toFixed(4);
        info.labelCandidatesOnScreen = labelCandsScreen;

        let hachCandsScreen = 0;
        for (const rec of this._hachureRecords) {
            const wp = this._lonLatToWorldPoint(map, rec.anchor);
            const sp = wp ? this._worldToScreen(map, wp) : null;
            if (onScreenM(sp)) hachCandsScreen++;
        }
        info.hachureCandidatesOnScreen = hachCandsScreen;

        // Где лежат все линии: диапазон lon/lat по записям и центр вида камеры в lon/lat.
        let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
        for (const rec of this._lineRecords) {
            for (const [lo, la] of rec.lonLat) {
                if (lo < minLon) minLon = lo; if (lo > maxLon) maxLon = lo;
                if (la < minLat) minLat = la; if (la > maxLat) maxLat = la;
            }
        }
        info.linesLonRange = [minLon, maxLon].map((v) => +v.toFixed(3));
        info.linesLatRange = [minLat, maxLat].map((v) => +v.toFixed(3));
        info.mapCenterLonLat = (() => {
            try {
                const c = map.getCenter ? map.getCenter() : null;
                return c ? c.map((v) => +v.toFixed(3)) : null;
            } catch { return null; }
        })();

        // Сырые значения для первой линии: показывают, где именно теряется точка.
        const sample = this._lineRecords[0];
        if (sample) {
            const ll = sample.lonLat[0];
            const wp = this._lonLatToWorldPoint(map, ll);
            const wg = map.worldGroup.position;
            const cam = map.camera.position;
            const sc = wp ? this._scratchVec.set(wp.x + wg.x, wp.y + wg.y, wp.z + wg.z).project(map.camera) : null;
            info.sampleLonLat = ll ? ll.map((v) => +v.toFixed(4)) : null;
            info.sampleWorld = wp ? [wp.x, wp.y, wp.z].map((v) => Math.round(v)) : null;
            info.sampleWorldGroup = [wg.x, wg.y, wg.z].map((v) => Math.round(v));
            info.sampleNdc = sc ? [+sc.x.toFixed(3), +sc.y.toFixed(3), +sc.z.toFixed(4)] : null;
            info.sampleCamera = [cam.x, cam.y, cam.z].map((v) => Math.round(v));
            info.canvas = [W, H];
        }

        // Подписи, реально видимые (точка на экране).
        let labelsOnScreen = 0;
        for (const rec of this._labelSources) {
            const sp = this._labelScreenPos(rec.src._lonLat, rec.src._closed, rec.src._t);
            if (onScreen(sp)) labelsOnScreen++;
        }
        info.labelsOnScreen = labelsOnScreen;

        // Штрихи, реально видимые (якорь на экране).
        let hachuresOnScreen = 0;
        for (const h of this._hachures) {
            const wp = this._lonLatToWorldPoint(map, h.anchor);
            const sp = wp ? this._worldToScreen(map, wp) : null;
            if (onScreen(sp)) hachuresOnScreen++;
        }
        info.hachuresOnScreen = hachuresOnScreen;
        return info;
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
        this._selectionPending = false;
        this._lineRecords = [];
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

    /* ---------- подписи: экранная геометрия ---------- */

    /** Мировая точка (относительно worldGroup) для lon/lat — та же проекция, что у линий. */
    private _lonLatToWorldPoint(map, lonLat) {
        const globe = map.globe === true && !!map.surface;
        if (globe) {
            const p = map.projectSurfacePoint(lonLat, 'EPSG:4326', this._altitude, this._scratchVec, null);
            return p ? { x: p.x, y: p.y, z: p.z } : null;
        }
        const p = map.project(lonLat, 'EPSG:4326');
        if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null;
        return { x: p[0], y: this._altitude, z: p[1] };
    }

    /** Мировая точка → экранные координаты (CSS px). null — за камерой/вне экрана. */
    private _worldToScreen(map, wp) {
        const wg = map.worldGroup.position;
        // Без clone(): переиспользуем scratch-вектор, проецируем на месте.
        const scr = this._scratchVec.set(wp.x + wg.x, wp.y + wg.y, wp.z + wg.z).project(map.camera);
        if (scr.z <= 0 || scr.z >= 1) return null;
        const canvas = map.renderer.domElement;
        return {
            x: (scr.x * 0.5 + 0.5) * canvas.clientWidth,
            y: (-scr.y * 0.5 + 0.5) * canvas.clientHeight,
        };
    }

    /**
     * Мировая геометрия подписи — НЕ зависит от камеры, считается один раз на линию/t:
     * мировая точка, мировая касательная (через соседние точки) и мировое направление
     * «вниз по склону». На кадре зума остаётся только проекция в экран.
     */
    private _labelWorldGeom(lonLat, closed, t) {
        const key = t.toFixed(4);
        let per = this._labelWorldCache.get(lonLat);
        if (!per) { per = new Map(); this._labelWorldCache.set(lonLat, per); }
        const cached = per.get(key);
        // Кэшируем только успешный результат: null не запоминаем, иначе однажды
        // отброшенная точка (например, до готовности проекции) навсегда пропадала бы.
        if (cached) return cached;

        const map = this._map;
        const geom = this._computeLabelWorldGeom(map, lonLat, closed, t);
        if (geom) per.set(key, geom);
        return geom;
    }

    private _computeLabelWorldGeom(map, lonLat, closed, t) {
        const pt = this._pointAtLengthFrac(lonLat, closed, t);
        if (!pt) return null;
        const wp = this._lonLatToWorldPoint(map, pt.point);
        if (!wp) return null;
        const eps = 1e-6;
        const a = this._pointAtLengthFrac(lonLat, closed, Math.max(0, t - eps));
        const b = this._pointAtLengthFrac(lonLat, closed, Math.min(1, t + eps));
        const wa = a ? this._lonLatToWorldPoint(map, a.point) : null;
        const wb = b ? this._lonLatToWorldPoint(map, b.point) : null;
        // Склон: градиент поля в CRS, мировой сдвиг по нему (одна проекция).
        const down = this._downhillWorldDir(map, pt.point, wp);
        return { wp, wa, wb, down };
    }

    /** Экранная точка подписи: одна проекция мировой точки. */
    _labelScreenPos(lonLat, closed, t) {
        const map = this._map;
        if (!map) return null;
        const g = this._labelWorldGeom(lonLat, closed, t);
        return g ? this._worldToScreen(map, g.wp) : null;
    }

    /**
     * Экранный угол подписи. Текст должен:
     *  1) идти вдоль касательной линии (без «вверх ногами», диапазон −90..90);
     *  2) иметь верх, направленный ВВЕРХ ПО ДАННЫМ — то есть против бергштриха (вниз по склону).
     * Верх текста в экранных координатах (локальный −y после поворота на θ) = (sin θ, −cos θ).
     * Если он смотрит по направлению склона (скалярное с ним > 0), поворачиваем на 180°.
     */
    _labelScreenAngle(lonLat, closed, t) {
        const map = this._map;
        if (!map) return 0;
        const g = this._labelWorldGeom(lonLat, closed, t);
        if (!g || !g.wa || !g.wb) return 0;

        // На кадре: только проекции двух точек касательной.
        const sa = this._worldToScreen(map, g.wa), sb = this._worldToScreen(map, g.wb);
        if (!sa || !sb) return 0;
        let theta = Math.atan2(sb.y - sa.y, sb.x - sa.x);

        // Верх текста (sin θ, −cos θ) должен смотреть против склона.
        // Склон — экранный вектор, посчитанный из мирового (через проекцию его конца).
        const down = g.down ? this._worldDirToScreen(map, g.wp, g.down) : null;
        if (down) {
            const upX = Math.sin(theta), upY = -Math.cos(theta);
            if (upX * down[0] + upY * down[1] > 0) theta += Math.PI;
        }
        // Не вверх ногами: нормализуем в (−90°, 90°].
        let deg = theta * 180 / Math.PI;
        while (deg > 90) deg -= 180;
        while (deg <= -90) deg += 180;
        return deg;
    }

    /** Мировой вектор склона → экранное единичное направление (одна проекция смещённой точки). */
    private _worldDirToScreen(map, wp, dir) {
        const s0 = this._worldToScreen(map, wp);
        if (!s0) return null;
        const step = 1;
        const moved = { x: wp.x + dir.x * step, y: wp.y + dir.y * step, z: wp.z + dir.z * step };
        const s1 = this._worldToScreen(map, moved);
        if (!s1) return null;
        const dx = s1.x - s0.x, dy = s1.y - s0.y;
        const l = Math.hypot(dx, dy);
        return l > 0 ? [dx / l, dy / l] : null;
    }

    /**
     * Мировое направление «вниз по склону» в точке (без привязки к камере).
     * Градиент в CRS → сдвиг точки в lon/lat → мировой вектор разностью.
     */
    private _downhillWorldDir(map, lonLat, wp) {
        const crs = this._crs;
        const c = crs && typeof crs.fromLonLat === 'function' ? crs.fromLonLat(lonLat) : null;
        if (!c) return null;
        const g = this._grid;
        const x = (c[0] - g.origin[0]) / g.resolution[0];
        const y = (c[1] - g.origin[1]) / g.resolution[1];
        const grad = this._gridGradientAt(x, y);
        if (!grad) return null;
        const step = 1e-4;
        const moved = this._lonLatToWorldPoint(map, [lonLat[0] - grad[0] * step, lonLat[1] - grad[1] * step]);
        if (!moved) return null;
        const dx = moved.x - wp.x, dy = moved.y - wp.y, dz = moved.z - wp.z;
        const l = Math.hypot(dx, dy, dz);
        return l > 0 ? { x: dx / l, y: dy / l, z: dz / l } : null;
    }

    /** Градиент сетки в индексных координатах (центральные разности, устойчиво к краю). */
    private _gridGradientAt(x, y): [number, number] | null {
        const g = this._grid;
        const at = (i, j) => {
            const ii = Math.max(0, Math.min(g.width - 1, Math.round(i)));
            const jj = Math.max(0, Math.min(g.height - 1, Math.round(j)));
            const v = g.values[jj * g.width + ii];
            return v === null || v === undefined || Number.isNaN(v) ? null : v;
        };
        const c = at(x, y);
        if (c === null) return null;
        const xp = at(x + 1, y), xm = at(x - 1, y), yp = at(x, y + 1), ym = at(x, y - 1);
        const gx = (xp !== null && xm !== null) ? (xp - xm) / 2 : 0;
        const gy = (yp !== null && ym !== null) ? (yp - ym) / 2 : 0;
        const l = Math.hypot(gx, gy);
        return l > 0 ? [gx / l, gy / l] : null;
    }

    /** Точка на полилинии (lon/lat) на доле длины f ∈ [0,1]. */
    private _pointAtLengthFrac(pts, closed, f) {
        // Кумулятивные длины не зависят от камеры — считаем один раз на линию.
        if (!this._lenCache) this._lenCache = new WeakMap();
        let entry = this._lenCache.get(pts);
        if (!entry) {
            const seq = closed ? [...pts, pts[0]] : pts;
            const acc = [0];
            for (let i = 1; i < seq.length; i++) {
                acc.push(acc[i - 1] + Math.hypot(seq[i][0] - seq[i - 1][0], seq[i][1] - seq[i - 1][1]));
            }
            entry = { seq, acc, total: acc[acc.length - 1] };
            this._lenCache.set(pts, entry);
        }
        const { seq, acc, total } = entry;
        if (seq.length < 2) return null;
        if (total === 0) return null;
        const target = Math.max(0, Math.min(1, f)) * total;
        for (let i = 1; i < seq.length; i++) {
            if (acc[i] >= target) {
                const seg = acc[i] - acc[i - 1];
                const t = seg === 0 ? 0 : (target - acc[i - 1]) / seg;
                return { point: [
                    seq[i - 1][0] + (seq[i][0] - seq[i - 1][0]) * t,
                    seq[i - 1][1] + (seq[i][1] - seq[i - 1][1]) * t,
                ] as [number, number] };
            }
        }
        return null;
    }

    /* ---------- выбор подписей по экрану (бюджет на экран) ---------- */

    /**
     * Ставит пересчёт выбора подписей. Выполняется только когда камера стабилизировалась
     * (TextManager.getDebugStats().isStable), как у lineLabelSource. Пока камера движется,
     * старые подписи остаются на месте; при смене зума снимаются все (см. _onZoomChanged).
     */
    private _scheduleLabelSelection(): void {
        if (this._selectionPending) return;
        this._selectionPending = true;
        const tick = () => {
            if (!this._map || !this._params.labels) { this._selectionPending = false; return; }
            const stats = this._map.textManager?.getDebugStats?.();
            if (stats && !stats.isStable) { requestAnimationFrame(tick); return; }
            this._selectionPending = false;
            this._selectLabels();
        };
        requestAnimationFrame(tick);
    }

    /**
     * Выбор подписей. Кандидаты — точки на всех видимых изолиниях. Отбор жадный:
     *  1) главные горизонтали раньше второстепенных;
     *  2) внутри группы — кандидат с максимальным расстоянием до уже выбранных на экране
     *     (равномерность), при этом отсеиваются кандидаты у края экрана и за камерой;
     *  3) остановка на labelBudget — больше подписей не регистрируется.
     */
    private _selectLabels(): void {
        const map = this._map;
        const p = this._params;
        if (!p.labels || !map?.textManager) { this._clearLabels(); return; }
        const budget = Math.max(0, Math.floor(p.labelBudget ?? 5));
        if (budget === 0) { this._clearLabels(); return; }

        const cv = map.renderer.domElement;
        const W = cv.clientWidth, H = cv.clientHeight;
        const margin = 24;
        const minGap = 60;
        const onScreen = (sp) => sp && sp.x >= margin && sp.y >= margin && sp.x <= W - margin && sp.y <= H - margin;

        // 1. Сохраняем уже видимые подписи (без перевыбора — нет мигания).
        //    Подпись считается видимой, если её точка всё ещё на экране.
        let kept = [];
        for (const rec of this._labelSources.slice()) {
            const sp = this._labelScreenPos(rec.src._lonLat, rec.src._closed, rec.src._t);
            if (onScreen(sp)) kept.push({ rec, sp });
            else { this._removeLabelRecord(rec); }
        }

        // 2. Переполнение — удаляем самые тесные (минимальное расстояние до соседа).
        //    При равенстве — второстепенные раньше главных.
        while (kept.length > budget) {
            let worstI = -1, worstD = Infinity, worstMajor = true;
            for (let i = 0; i < kept.length; i++) {
                let dmin = Infinity;
                for (let j = 0; j < kept.length; j++) {
                    if (i === j) continue;
                    const d = Math.hypot(kept[i].sp.x - kept[j].sp.x, kept[i].sp.y - kept[j].sp.y);
                    if (d < dmin) dmin = d;
                }
                const major = kept[i].rec.src._major;
                if (dmin < worstD || (dmin === worstD && worstMajor && !major)) {
                    worstD = dmin; worstI = i; worstMajor = major;
                }
            }
            this._removeLabelRecord(kept[worstI].rec);
            kept.splice(worstI, 1);
        }

        // 3. Дополнение до бюджета — кандидатами, далёкими от уже занятых мест.
        if (kept.length >= budget) return;
        if (!this._lineRecords.length) return;

        // Кандидаты — видимые вершины линий. Фиксированные доли длины не годятся: видимый
        // участок длинной линии почти никогда не попадает на 11 долей, и выбор получал одного
        // кандидата. Вершины же равномерно покрывают линию, так что на любом виде есть из чего выбрать.
        const candidates = [];
        for (const lr of this._lineRecords) {
            if (p.labelMajorOnly && !lr.major) continue;
            for (const t of this._visibleVertexFractions(lr)) {
                const sp = this._labelScreenPos(lr.lonLat, lr.closed, t);
                if (!onScreen(sp)) continue;
                candidates.push({ lr, t, sp, major: lr.major });
            }
        }
        if (!candidates.length) return;

        const occupied = kept.map((k) => k.sp);
        const pool = candidates.filter((c) => c.major).concat(candidates.filter((c) => !c.major));
        const bg = {
            backgroundColor: p.labelBackground ?? 'rgba(255,255,255,0.85)',
            padding: '1px 3px',
            borderRadius: '2px',
        };
        while (kept.length < budget && pool.length) {
            // Главные раньше; внутри группы — максимальное расстояние до занятых мест.
            let bestI = -1, bestD = -1, bestMajor = false;
            for (let i = 0; i < pool.length; i++) {
                const c = pool[i];
                let dmin = Infinity;
                for (const o of occupied) {
                    const d = Math.hypot(c.sp.x - o.x, c.sp.y - o.y);
                    if (d < dmin) dmin = d;
                }
                if (occupied.length === 0) dmin = Infinity;
                const better = (c.major && !bestMajor) || (c.major === bestMajor && dmin > bestD);
                if (bestI < 0 || better) { bestD = dmin; bestI = i; bestMajor = c.major; }
            }
            const pick = pool.splice(bestI, 1)[0];
            if (occupied.some((o) => Math.hypot(pick.sp.x - o.x, pick.sp.y - o.y) < minGap)) continue;
            const src = new IsolineLabelSource(this, pick.lr.value, pick.major, pick.lr.lonLat, pick.lr.closed, bg, pick.t);
            const label = map.textManager.addLabel(src);
            this._labelSources.push({ src, label });
            kept.push({ rec: { src, label }, sp: pick.sp });
            occupied.push(pick.sp);
        }
    }

    /**
     * Направление бергштриха в точке линии на видимом участке: то же правило, что в воркере
     * (hachureDirection + градиент в CRS). Возвращает единичный вектор в lon/lat-пространстве
     * или null, если направление не определено.
     */
    private _hachureDirAtFrac(lr, t): [number, number] | null {
        const crs = this._crs;
        if (!crs || typeof crs.fromLonLat !== 'function') return null;
        // Полилиния линии в CRS: направление считается в той же системе, что и в воркере.
        const pts = lr.lonLat.map((p) => crs.fromLonLat(p));
        if (pts.some((p) => !p)) return null;
        const acc = cumulativeLengths(pts);
        const total = acc[acc.length - 1];
        if (!(total > 0)) return null;
        const d = total * t;
        // Градиент в точке штриха (CRS): тот же, что воркер берёт в точке линии.
        const pt = pointAt(pts, acc, d);
        if (!pt) return null;
        const g = this._asGridLike(this._grid);
        const dxStep = Math.abs(g.lonAt(1) - g.lonAt(0)) || 1e-6;
        const dyStep = Math.abs(g.latAt(1) - g.latAt(0)) || 1e-6;
        const grad = gradient(g, pt[0], pt[1], dxStep, dyStep);
        // Направление поперёк линии, знак — вниз по склону (против градиента). Оно в CRS.
        const dirCrs = hachureDirection(pts, acc, d, grad);
        if (!dirCrs) return null;
        // Переводим направление в lon/lat: сдвигаем точку на малый шаг по dirCrs и берём разность
        // в lon/lat. Иначе оси CRS (метры) и lon/lat (градусы) смешиваются — штрих будет повёрнут.
        const eps = 1e-6 * total;
        const p0 = pointAt(pts, acc, d);
        if (!p0) return null;
        const q0 = crs.toLonLat(p0);
        const q1 = crs.toLonLat([p0[0] + dirCrs[0] * eps, p0[1] + dirCrs[1] * eps]);
        if (!q0 || !q1) return null;
        const dx = q1[0] - q0[0], dy = q1[1] - q0[1];
        const l = Math.hypot(dx, dy);
        return l > 0 ? [dx / l, dy / l] : null;
    }

    /** Лианг–Барски: часть отрезка A→B внутри прямоугольника [0,W]×[0,H].
     * Возвращает параметры [u0, u1] вдоль отрезка (0..1) либо null, если отрезок вне кадра.
     */
    private _clipSegmentToRect(ax, ay, bx, by, W, H): [number, number] | null {
        const dx = bx - ax, dy = by - ay;
        const p = [-dx, dx, -dy, dy];
        const q = [ax, W - ax, ay, H - ay];
        let u0 = 0, u1 = 1;
        for (let i = 0; i < 4; i++) {
            if (p[i] === 0) {
                if (q[i] < 0) return null;   // параллельно и снаружи
            } else {
                const r = q[i] / p[i];
                if (p[i] < 0) { if (r > u1) return null; if (r > u0) u0 = r; }
                else { if (r < u0) return null; if (r < u1) u1 = r; }
            }
        }
        return [u0, u1];
    }

    /**
     * Доли длины (0..1) вершин линии, которые попадают в кадр. Вершина — это узел полилинии,
     * её доля — накопленная длина / полная длина. Берём каждую N-ю вершину, чтобы не плодить
     * кандидатов на очень длинных линиях.
     */
    private _visibleVertexFractions(lr): number[] {
        const map = this._map;
        const pts = lr.lonLat;
        const n = pts.length;
        if (n < 3 || !map) return [];
        // Накопленные доли длины (кэш по ссылке на линию — длина не зависит от камеры).
        if (!this._fracCache) this._fracCache = new WeakMap();
        let fr = this._fracCache.get(pts);
        if (!fr) {
            const acc = [0];
            for (let i = 1; i < n; i++) acc.push(acc[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
            const total = acc[n - 1] || 1;
            fr = acc.map((a) => a / total);
            this._fracCache.set(pts, fr);
        }
        // Вершины — кандидаты, если попали в кадр. Но прямая линия может пересекать кадр,
        // при этом обе её вершины лежат за пределами экрана. Для таких отрезков добавляем
        // точки внутри отрезка (равномерно по доле длины), если они видны.
        const W = map.renderer.domElement.clientWidth, H = map.renderer.domElement.clientHeight;
        const onScreenT = (t) => {
            const ll = this._pointAtLengthFrac(pts, lr.closed, t);
            if (!ll) return false;
            const wp = this._lonLatToWorldPoint(map, ll.point);
            const sp = wp ? this._worldToScreen(map, wp) : null;
            return !!sp && sp.x >= 0 && sp.y >= 0 && sp.x <= W && sp.y <= H;
        };
        const step = Math.max(1, Math.floor(n / 400));
        const out = [];
        for (let i = 1; i < n - 1; i += step) {
            const t = fr[i];
            if (t <= 0 || t >= 1) continue;
            out.push(t);
        }
        // Отрезки, пересекающие кадр, но без видимых вершин (прямая линия из двух вершин, например):
        // обрезаем отрезок по прямоугольнику кадра и берём середину видимой части.
        // Равномерные выборки здесь не годятся — на длинном сегменте все они оказываются за кадром.
        const screenOfVertex = (i) => {
            const wp = this._lonLatToWorldPoint(map, pts[i]);
            return wp ? this._worldToScreen(map, wp) : null;
        };
        for (let i = 0; i < n - 1; i++) {
            const t0 = fr[i], t1 = fr[i + 1];
            if (t1 <= t0) continue;
            const a = screenOfVertex(i), b = screenOfVertex(i + 1);
            if (!a || !b) continue;             // без экранных концов обрезку не провести
            if (onScreenT(t0) || onScreenT(t1)) continue; // вершины уже учтены выше
            const clip = this._clipSegmentToRect(a.x, a.y, b.x, b.y, W, H);
            if (!clip) continue;
            const um = (clip[0] + clip[1]) / 2;
            const t = t0 + (t1 - t0) * um;
            if (t > 0 && t < 1) out.push(t);
        }
        return out;
    }

    /** Удаляет одну подпись из TextManager и из списка слоя. */
    private _removeLabelRecord(rec): void {
        try { this._map?.textManager?.removeLabel(rec.label); } catch { /* swallow */ }
        const i = this._labelSources.indexOf(rec);
        if (i >= 0) this._labelSources.splice(i, 1);
    }

    /**
     * Бергштрихи выбираются по тому же принципу, что подписи: бюджет НА ЭКРАН, главные
     * раньше, равномерность по экрану. Выбор — только при статичной камере; при смене
     * зума штрихи не удаляются (они дешёвые), а длина и выбор пересчитываются после покоя.
     */
    private _scheduleHachureSelection(): void {
        if (this._hachureSelPending) return;
        this._hachureSelPending = true;
        const tick = () => {
            if (!this._map || !this._params.hachures) { this._hachureSelPending = false; return; }
            const stats = this._map.textManager?.getDebugStats?.();
            if (stats && !stats.isStable) { requestAnimationFrame(tick); return; }
            this._hachureSelPending = false;
            this._selectHachures();
        };
        requestAnimationFrame(tick);
    }

    private _selectHachures(): void {
        const map = this._map;
        const p = this._params;
        if (!map || !p.hachures || !this._hachureRecords.length) { this._clearHachureBudget(); return; }

        const budget = Math.max(0, Math.floor(p.hachureBudget ?? 30));
        const cv = map.renderer.domElement;
        const W = cv.clientWidth, H = cv.clientHeight;
        const margin = 16;
        const minDist = 40;
        const onScreen = (sp) => sp && sp.x >= margin && sp.y >= margin && sp.x <= W - margin && sp.y <= H - margin;
        const screenOf = (anchor) => {
            const wp = this._lonLatToWorldPoint(map, anchor);
            return wp ? this._worldToScreen(map, wp) : null;
        };

        // 1. Сохраняем уже видимые штрихи (без пересоздания — нет мигания).
        let kept = [];
        for (const h of this._hachures.slice()) {
            const sp = screenOf(h.anchor);
            if (onScreen(sp)) kept.push({ h, sp });
            else this._removeHachure(h);
        }

        // 2. Переполнение — удаляем самые тесные (минимальное расстояние до соседа).
        while (kept.length > budget) {
            let worstI = -1, worstD = Infinity;
            for (let i = 0; i < kept.length; i++) {
                let dmin = Infinity;
                for (let j = 0; j < kept.length; j++) {
                    if (i === j) continue;
                    const d = Math.hypot(kept[i].sp.x - kept[j].sp.x, kept[i].sp.y - kept[j].sp.y);
                    if (d < dmin) dmin = d;
                }
                if (dmin < worstD) { worstD = dmin; worstI = i; }
            }
            this._removeHachure(kept[worstI].h);
            kept.splice(worstI, 1);
        }

        // 3. Дополнение до бюджета кандидатами, далёкими от занятых мест.
        if (kept.length < budget) {
            const occupied = kept.map((k) => k.sp);
            const cands = [];
            for (const rec of this._hachureRecords) {
                const sp = screenOf(rec.anchor);
                if (!onScreen(sp)) continue;
                cands.push({ rec, sp });
            }
            // Видимые участки линий без вершин в кадре (прямые из двух вершин): кандидаты на
            // видимой части. Направление — то же правило, что в воркере.
            for (const lr of this._lineRecords) {
                if (p.hachureMajorOnly && !lr.major) continue;
                for (const t of this._visibleVertexFractions(lr)) {
                    const ll = this._pointAtLengthFrac(lr.lonLat, lr.closed, t);
                    if (!ll) continue;
                    const sp = screenOf(ll.point);
                    if (!onScreen(sp)) continue;
                    const dir = this._hachureDirAtFrac(lr, t);
                    if (!dir) continue;
                    cands.push({ rec: { anchor: ll.point, dir }, sp });
                }
            }
            const pool = cands.slice();
            while (kept.length < budget && pool.length) {
                let bestI = -1, bestD = -1;
                for (let i = 0; i < pool.length; i++) {
                    let dmin = Infinity;
                    for (const o of occupied) {
                        const d = Math.hypot(pool[i].sp.x - o.x, pool[i].sp.y - o.y);
                        if (d < dmin) dmin = d;
                    }
                    if (occupied.length === 0) dmin = Infinity;
                    if (dmin > bestD) { bestD = dmin; bestI = i; }
                }
                if (bestI < 0) break;
                const pick = pool.splice(bestI, 1)[0];
                if (occupied.some((o) => Math.hypot(pick.sp.x - o.x, pick.sp.y - o.y) < minDist)) continue;
                if (!this._materials.hachure) {
                    this._materials.hachure = this._makeMaterial(p.hachureColor, p.hachureWidth, p.opacity);
                }
                const dir = pick.rec.dir;
                const ll = [pick.rec.anchor, [pick.rec.anchor[0] + dir[0] * 1e-9, pick.rec.anchor[1] + dir[1] * 1e-9]];
                const line = this._addLine(map, ll, false, false, this._materials.hachure);
                if (!line) continue;
                const h = { line, anchor: pick.rec.anchor, dir: pick.rec.dir };
                this._hachures.push(h);
                kept.push({ h, sp: pick.sp });
                occupied.push(pick.sp);
            }
        }

        this._hachureSig = null;   // длину пересчитать на текущем виде
        this._updateHachureLengths(map);
    }

    /** Удаляет один штрих (Line2) из группы и из списка. */
    private _removeHachure(h): void {
        if (h.line?.parent) h.line.parent.remove(h.line);
        if (h.line?.geometry) h.line.geometry.dispose();
        const li = this._lines.indexOf(h.line);
        if (li >= 0) this._lines.splice(li, 1);
        const hi = this._hachures.indexOf(h);
        if (hi >= 0) this._hachures.splice(hi, 1);
    }

    /** Убирает только Line2-штрихи (не подписи и не изолинии). */
    private _clearHachureBudget(): void {
        for (const h of this._hachures) {
            if (h.line?.parent) h.line.parent.remove(h.line);
            if (h.line?.geometry) h.line.geometry.dispose();
            const idx = this._lines.indexOf(h.line);
            if (idx >= 0) this._lines.splice(idx, 1);
        }
        this._hachures = [];
    }

    /** Снимает все подписи слоя из TextManager. */
    private _clearLabels(): void {
        for (const { label } of this._labelSources) {
            try { this._map?.textManager?.removeLabel(label); } catch { /* swallow */ }
        }
        this._labelSources = [];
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
                hachureNiceCorners: p.hachureNiceCorners !== false,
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
        this._lineRecords = [];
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
                const value = res.lineMeta[i * 3];
                this._addLine(map, ll, major, closed);
                // Запоминаем линию для выбора подписей по экрану (см. _selectLabels).
                this._lineRecords.push({ value, major, closed, lonLat: ll });
            }
            if (i < N) requestAnimationFrame(step);
            else {
                this._collectHachureCandidates(res);
                this._scheduleLabelSelection();
                this._scheduleHachureSelection();
            }
        };
        requestAnimationFrame(step);
    }

    /**
     * Кандидаты бергштрихов из воркера: отрезки CRS → lon/lat (якорь + направление).
     * Сами штрихи НЕ создаются: выбор бюджета на экран — в _selectHachures.
     */
    private _collectHachureCandidates(res: any): void {
        this._hachureRecords = [];
        const H = res.hachCoords.length / 4;
        if (!H || !this._params.hachures) return;
        const src = this._crs;
        for (let i = 0; i < H; i++) {
            const a = [res.hachCoords[i * 4], res.hachCoords[i * 4 + 1]];
            const b = [res.hachCoords[i * 4 + 2], res.hachCoords[i * 4 + 3]];
            const ll = this._toLonLat([a, b], src);
            if (ll.length !== 2) continue;
            const dir = [ll[1][0] - ll[0][0], ll[1][1] - ll[0][1]];
            const dl = Math.hypot(dir[0], dir[1]) || 1;
            this._hachureRecords.push({ anchor: ll[0], dir: [dir[0] / dl, dir[1] / dl] });
        }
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

    /**
     * Длина бергштрихов в экранных пикселях. Пересчитывает конец каждого штриха
     * на текущем масштабе карты (тот же принцип, что у Vector3D._applyConeScale):
     * мировая длина пикселя = 2·dist·tan(fov/2) / высота_canvas.
     * Вызывается из _update на каждом кадре; геометрия пересобирается только
     * при изменении масштаба.
     */
    private _updateHachureLengths(map) {
        if (!this._hachures || !this._hachures.length || !map) return;
        // Пересчёт только при изменении камеры/мира/размера canvas: на статичном кадре — ноль работы.
        const sig = this._viewSignature(map);
        if (sig === this._hachureSig) return;
        this._hachureSig = sig;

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

            // Конец штриха в мире: якорь + направление * длина.
            const endLonLat = this._offsetLonLat(map, h.anchor, h.dir, lenWorld);
            if (!endLonLat) continue;
            this._setLineEnds(h.line, h.anchor, endLonLat, map);
        }
    }

    /**
     * Сигнатура вида: камера, сдвиг мира, размер canvas. Если не изменилась — экранная
     * геометрия (штрихи, подписи) не пересчитывается. Значения округлены, чтобы
     * микродрожь не сбивала кэш.
     */
    private _viewSignature(map): string {
        const c = map.camera.position, w = map.worldGroup.position;
        const cv = map.renderer.domElement;
        const q = (n) => Math.round(n * 1e3);
        return [q(c.x), q(c.y), q(c.z), q(w.x), q(w.y), q(w.z),
                cv.clientWidth, cv.clientHeight, map.camera.fov,
                map.globe ? 1 : 0].join('|');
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
        const mat = new LineMaterial({
            color: color,
            linewidth: width,
            opacity: opacity,
            transparent: opacity < 1,
            depthTest: false,
            depthWrite: false,
            resolution: new THREE.Vector2(this._map.renderer.domElement.width,
                                          this._map.renderer.domElement.height),
        });
        // Обрезка stencil-маской сетки — как у остальных слоёв (сетка Graticule).
        applyGapMaskToMaterial(mat, this._map);
        return mat;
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
        // Переиспользуем буфер штриха: без аллокаций на каждом кадре.
        const buf = this._segBuf || (this._segBuf = new Float32Array(6));
        buf[0] = pa.x - cx; buf[1] = pa.y - cy; buf[2] = pa.z - cz;
        buf[3] = pb.x - cx; buf[4] = pb.y - cy; buf[5] = pb.z - cz;
        const geom = line.geometry;
        // Обновляем позиции на месте (instanceStart/End), а не создаём новую геометрию.
        geom.setPositions(buf);
        line.position.set(cx, cy, cz);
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
        this._clearLabels();
        for (const l of this._lines) {
            if (l.parent) l.parent.remove(l);
            if (l.geometry) l.geometry.dispose();
        }
        this._lines = [];
        this._hachures = [];
        this._hachureRecords = [];
        this._hachureSig = null;
        this._labelWorldCache = new Map();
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
        // Смена зума: подписи снимаются сразу, выбор заново — после стабилизации камеры.
        const zoom = map.continuousZoom;
        if (this._lastZoom !== null && zoom !== this._lastZoom) {
            this._clearLabels();
        }
        this._lastZoom = zoom;

        if (this._isWithinView()) {
            this._group.visible = true;
            this._isVisible = true;
            // Бергштрихи держат постоянный экранный размер: пересчёт на каждом кадре.
            this._updateHachureLengths(map);
            // Пересчёт выбора — после каждого перехода «движение → покой» (панорама/поворот/зум
            // закончились), а не на каждом кадре. Подписи между этим остаются на месте.
            const stable = map.textManager?.getDebugStats?.()?.isStable ?? true;
            if (this._params.labels && stable && !this._wasStable) this._scheduleLabelSelection();
            if (this._params.hachures && stable && !this._wasStable) this._scheduleHachureSelection();
            this._wasStable = stable;
        } else {
            this._group.visible = false;
            this._isVisible = false;
        }
    }
}
