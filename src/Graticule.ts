/**
 * Картографическая сетка (меридианы и параллели).
 * @module graticule
 */

import { THREE, Line2, LineMaterial, LineGeometry, } from './js_TP/tpb.js';
import { Projections } from './Projections.js';
import type { DownloadFormat } from './Downloader.js';
import { resolveUnitScale, scaleGeometry, engineeringCrsWkt } from './UnitScale.js';
import type { CrsLike } from './GeoJSONExportable.js';

export type LabelSide = 'top' | 'bottom' | 'left' | 'right';

/** Шаг сетки: число, null (адаптив), кортеж [lon, lat] или объект { lat?, lon? }. */
export type StepValue =
    | number
    | null
    | readonly [number | null, number | null]
    | { lat?: number | null; lon?: number | null };

export interface GraticuleOptions {
    crs?: string;
    step?: StepValue;
    /** Переопределяет step.lat (undefined — брать из step). */
    stepLat?: number | null;
    /** Переопределяет step.lon (undefined — брать из step). */
    stepLon?: number | null;
    maskGaps?: boolean;
    /** Адаптивность осей: true — обе адаптивны, false — обе фиксированы, undefined — решает step. */
    adaptiveStep?: boolean;
    targetPixelsBetweenLines?: number;
    color?: string | number;
    width?: number;
    opacity?: number;
    lineDasharray?: [number, number] | number | null;
    lineDashOffset?: number;
    minZoom?: number;
    maxZoom?: number;
    showLabels?: boolean;
    labelStyle?: Record<string, string | number>;
    labelMinZoom?: number;
    labelMaxZoom?: number;
    labelPriority?: number;
    labelSides?: LabelSide[];
    altitude?: number;
    renderOrder?: number;
    debug?: boolean;
}

export interface GraticuleDownloadOptions extends GraticuleExportOptions {
    /** Формат ('geojson' по умолчанию, 'shp', 'gpkg', …). */
    format?: DownloadFormat;
    /** Имя файла без расширения ('graticule' по умолчанию). */
    filename?: string;
    /** Писать член crs в корне FeatureCollection (по умолчанию true). */
    writeCrsMember?: boolean;
}

// ─────────────────────────────────────────────────────────────────────
// «Красивые» шаги
// ─────────────────────────────────────────────────────────────────────

const NICE_DEGREE_STEPS: number[] = [
    180, 90, 60, 30, 20, 15, 10, 5, 2, 1,
    30 / 60, 20 / 60, 15 / 60, 10 / 60, 5 / 60, 2 / 60, 1 / 60,
    30 / 3600, 20 / 3600, 15 / 3600, 10 / 3600, 5 / 3600, 2 / 3600, 1 / 3600,
    0.5 / 3600, 0.2 / 3600, 0.1 / 3600,
];

function niceLinearStep(target: number): number {
    if (!(target > 0) || !isFinite(target)) return 1;
    const exp = Math.floor(Math.log10(target));
    const base = Math.pow(10, exp);
    const candidates = [base, 2 * base, 5 * base, 10 * base];
    let best = candidates[0];
    let bestDiff = Math.abs(Math.log(candidates[0] / target));
    for (const v of candidates) {
        const d = Math.abs(Math.log(v / target));
        if (d < bestDiff) { best = v; bestDiff = d; }
    }
    return best;
}

function niceDegreeStep(target: number): number {
    if (!(target > 0) || !isFinite(target)) return 1;
    let best = NICE_DEGREE_STEPS[0];
    let bestDiff = Math.abs(Math.log(NICE_DEGREE_STEPS[0] / target));
    for (const v of NICE_DEGREE_STEPS) {
        const d = Math.abs(Math.log(v / target));
        if (d < bestDiff) { best = v; bestDiff = d; }
    }
    return best;
}

// ─────────────────────────────────────────────────────────────────────
// Нормализация StepValue
// ─────────────────────────────────────────────────────────────────────

/** Превращает «сырое» значение шага в число (>0) или `null` (адаптив). */
function normalizeStep(v: number | null | undefined): number | null {
    return v != null && isFinite(v) && v > 0 ? v : null;
}

/** Разбирает `StepValue` в пару `{ lat, lon }`, где `null` = адаптив. */
function parseStepValue(
    sv: StepValue | undefined,
): { lat: number | null; lon: number | null } {
    if (sv == null) return { lat: null, lon: null };

    if (typeof sv === 'number') {
        const v = normalizeStep(sv);
        return { lat: v, lon: v };
    }

    if (Array.isArray(sv)) {
        // Порядок как в OpenLayers: [lon, lat].
        // Array.isArray не сужает readonly tuples — приводим явно.
        const arr = sv as readonly [number | null, number | null];
        return { lat: normalizeStep(arr[1]), lon: normalizeStep(arr[0]) };
    }

    // Осталась только объектная форма.
    const obj = sv as { lat?: number | null; lon?: number | null };
    return { lat: normalizeStep(obj.lat), lon: normalizeStep(obj.lon) };
}

// ─────────────────────────────────────────────────────────────────────
// Константы
// ─────────────────────────────────────────────────────────────────────

const SAMPLE_COUNT = 32;
const MAX_CACHED_LINES = 3000;
const PRUNE_PADDING_FACTOR = 3;
const LABEL_MARGIN = 4;

const FULL_WORLD_STEP_DEG = 1;
const FULL_WORLD_STEP_FRAC = 0.01;

const INWARD_ANCHOR: Record<LabelSide, string> = {
    top: 'bottom',
    bottom: 'top',
    left: 'right',
    right: 'left',
};

// ─────────────────────────────────────────────────────────────────────
// Публичные типы для getPoints()
// ─────────────────────────────────────────────────────────────────────

export interface GraticulePoint {
    id: string;
    kind: 'intersection' | 'edge';
    crs: [number, number];
    world: [number, number, number];
    edge?: LabelSide;
    meridianId?: string;
    parallelId?: string;
    lineId?: string;
    lineKind?: 'meridian' | 'parallel';
}

export interface GetPointsOptions {
    includeIntersections?: boolean;
    includeEdges?: boolean;
    visibleOnly?: boolean;
    sides?: LabelSide[];
}

// ─────────────────────────────────────────────────────────────────────
// Внутренние типы
// ─────────────────────────────────────────────────────────────────────

class GridLabelSource {
    _graticule: Graticule;
    _anchor: LabelAnchor | null = null;
    _text: string;

    constructor(graticule: Graticule, text: string) {
        this._graticule = graticule;
        this._text = text;
    }

    getText(): string { return this._text; }
    getTextStyle(): Record<string, string | number> { return this._graticule._labelStyle; }
    getTextZoomBounds() { return { min: -Infinity, max: Infinity }; }
    isVisible(): boolean {
        if (!this._graticule._showLabels) return false;
        const z = this._graticule._map?.continuousZoom ?? 0;
        if (z < this._graticule._labelMinZoom || z > this._graticule._labelMaxZoom) return false;
        return this._anchor?.visibleOnScreen ?? false;
    }
    getLabelType(): 'point' { return 'point'; }
    getPriority(): number {
        if (!this._anchor) return this._graticule._labelPriority;
        return this._graticule._labelPriority + this._anchor.roundness;
    }
    getScreenPosition() { return this._anchor?.screenPos ?? null; }
    getTitleVariableAnchor(): string[] | null {
        if (!this._anchor) return null;
        return [INWARD_ANCHOR[this._anchor.renderSide]];
    }
    getTitleAlign() { return 'center' as const; }
    getTitleVerticalAlign() { return 'center' as const; }
}

interface LabelAnchor {
    isStart: boolean;
    /** Индекс точки в points3D, к которой привязана подпись (для глобуса — не обязательно край). */
    anchorIdx?: number;
    side: LabelSide;
    renderSide: LabelSide;
    stableId: string;
    source: GridLabelSource;
    screenPos: { x: number; y: number } | null;
    visibleOnScreen: boolean;
    roundness: number;
}

interface SampledLine {
    pts: Array<[number, number, number]>;
    crs: Array<[number, number]>;
}

interface LineInfo {
    stableId: string;
    kind: 'meridian' | 'parallel';
    value: number;
    text: string;
    line2: any;                      // THREE.Group из Line2
    segments: SampledLine[];         // куски, из которых собран line2
    points3D: Array<[number, number, number]>;  // конкатенация всех сегментов (для меток)
    crsSamples: Array<[number, number]>;
    labels: LabelAnchor[];
    /** Глобус: маска видимости сэмплов по горизонту (для пересборки геометрии). */
    visMask?: string;
}

interface Viewport {
    minLon: number;
    maxLon: number;
    minLat: number;
    maxLat: number;
}

interface EdgeCrossing {
    segment: number;
    t: number;
}

// ─────────────────────────────────────────────────────────────────────
// Graticule
// ─────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────
// Экспорт в GeoJSON
// ─────────────────────────────────────────────────────────────────
interface GraticuleExportOptions {
  /** СК, в которой строятся линии сетки (например, 'EPSG:4326'). По умолчанию - текущая СК сетки. */
  gridCrs?: string;
  /** 
   * Целевая СК для экспорта координат. 
   * Если не задана (или 'local'), координаты остаются в world-метрах проекции карты, 
   * а CRS указывается как LOCAL_CS (абстрактная декартова).
   * Если задана (например, 'EPSG:4326'), координаты перепроецируются в эту СК.
   */
  targetCrs?: string | 'local';
  /** Шаг по широте (в единицах gridCrs). Если null - берется текущий шаг сетки. */
  stepLat?: number | null;
  /** Шаг по долготе (в единицах gridCrs). Если null - берется текущий шаг сетки. */
  stepLon?: number | null;
  /** Ограничивающий прямоугольник в gridCrs [minLon, minLat, maxLon, maxLat]. По умолчанию - весь мир. */
  extent?: [number, number, number, number];
  /** Количество точек на каждую линию сетки. По умолчанию 64. */
  samplesPerLine?: number;
  /** true — автоматически привести координаты к реальным метрам. */
    trueScale?: boolean;
    /** Ручной коэффициент; приоритет над trueScale. */
    unitScale?: number;
}

export class Graticule {
    _map: any = null;
    _crsCode: string;
    _crsRaw: any = null;

    /** Шаг по широте (параллели). `null` — адаптив. */
    _stepLat: number | null;
    /** Шаг по долготе (меридианы). `null` — адаптив. */
    _stepLon: number | null;

    _targetPixelsBetweenLines: number;
    _currentStepLat: number = 0;
    _currentStepLon: number = 0;

    private _maskGroup: any = null;
    private _maskLineCount: number = -1;
private _maskEnabled: boolean;

    _color: string | number;
    _width: number;
    _opacity: number;
    _lineDasharray: [number, number] | number | null;
    _lineDashOffset: number;

    _minZoom: number;
    _maxZoom: number;
    _visible: boolean = true;
    _renderOrder: number;
    /** Порядок из опций (для плоской карты); на глобусе _applyRenderOrder временно поднимает выше объектов. */
    _defaultRenderOrder: number;

    _showLabels: boolean;
    _labelStyle: Record<string, string | number>;
    _labelMinZoom: number;
    _labelMaxZoom: number;
    _labelPriority: number;
    _labelSides: Set<LabelSide>;
    _altitude: number;
    _debug: boolean;

    _material: any = null;
    _linesGroup: any = null;
    _lineInfos: LineInfo[] = [];

    _needsRebuild: boolean = true;
    _genMode: 'full-world' | 'viewport' = 'full-world';

    private _lastCamMatrix = new Float32Array(16);
    private _lastProjMatrix = new Float32Array(16);
    private _lastWgMatrix = new Float32Array(16);
    private _lastActiveLabelIds: Set<string> | null = null;

    private _scratchVx: Float64Array = new Float64Array(SAMPLE_COUNT + 2);
    private _scratchVy: Float64Array = new Float64Array(SAMPLE_COUNT + 2);
    private _scratchVz: Float64Array = new Float64Array(SAMPLE_COUNT + 2);

    private _tmpVec: any = new THREE.Vector3();
    /** Центр и радиус силуэта глобуса на экране (для выбора переходов). */
    private _silCenter: { x: number; y: number } | null = null;
    private _silRadius: number | null = null;
    private _mvMatrix: any = new THREE.Matrix4();

    constructor(options: GraticuleOptions = {}) {
        this._crsCode = options.crs ?? 'EPSG:4326';

        // ── Шаги по осям ──
        const parsed = parseStepValue(options.step);
        this._stepLat = options.stepLat !== undefined
            ? normalizeStep(options.stepLat)
            : parsed.lat;
        this._stepLon = options.stepLon !== undefined
            ? normalizeStep(options.stepLon)
            : parsed.lon;

        // Мастер-переключатель adaptiveStep (для обратной совместимости).
        if (options.adaptiveStep === true) {
            this._stepLat = null;
            this._stepLon = null;
        } else if (options.adaptiveStep === false) {
            if (this._stepLat == null) {
                console.warn(
                    '[Graticule] adaptiveStep=false, but stepLat is not set — freezing to 1',
                );
                this._stepLat = 1;
            }
            if (this._stepLon == null) {
                console.warn(
                    '[Graticule] adaptiveStep=false, but stepLon is not set — freezing to 1',
                );
                this._stepLon = 1;
            }
        }

        this._targetPixelsBetweenLines = options.targetPixelsBetweenLines ?? 100;

        this._color = options.color ?? '#666666';
        this._width = options.width ?? 1;
        this._opacity = options.opacity ?? 1;
        this._lineDasharray = options.lineDasharray ?? null;
        this._lineDashOffset = options.lineDashOffset ?? 0;

        this._minZoom = options.minZoom ?? -Infinity;
        this._maxZoom = options.maxZoom ?? Infinity;
        this._renderOrder = options.renderOrder ?? 100000;
        this._defaultRenderOrder = this._renderOrder;

        this._showLabels = options.showLabels ?? true;
        this._labelStyle = options.labelStyle ?? {
            fontSize: '10px',
            fontFamily: 'sans-serif',
            color: '#797979',
            padding: '5px 5px',
        };
        this._labelMinZoom = options.labelMinZoom ?? -Infinity;
        this._labelMaxZoom = options.labelMaxZoom ?? Infinity;
        this._labelPriority = options.labelPriority ?? 1e9;
        this._labelSides = new Set<LabelSide>(
            options.labelSides ?? ['top', 'bottom', 'left', 'right'],
        );
        this._altitude = options.altitude ?? 0;
        this._debug = options.debug ?? false;

        this._maskEnabled = options.maskGaps ?? true;
    }

    // ─────────────────────────────────────────────────────────────────
    // Сеттеры / геттеры шага
    // ─────────────────────────────────────────────────────────────────

    /** Задать шаг сразу по обеим осям (или разный — см. `StepValue`). */
    setStep(step: StepValue): this {
        const parsed = parseStepValue(step);
        this._stepLat = parsed.lat;
        this._stepLon = parsed.lon;
        this._needsRebuild = true;
        this._lastActiveLabelIds = null;
        return this;
    }
    /** Возвращает lon-шаг (для обратной совместимости). */
    getStep(): number { return this._currentStepLon; }

    /** Задать шаг только для параллелей (широт). `null` — адаптив. */
    setStepLat(step: number | null): this {
        this._stepLat = normalizeStep(step);
        this._needsRebuild = true;
        this._lastActiveLabelIds = null;
        return this;
    }
    /** Задать шаг только для меридианов (долгот). `null` — адаптив. */
    setStepLon(step: number | null): this {
        this._stepLon = normalizeStep(step);
        this._needsRebuild = true;
        this._lastActiveLabelIds = null;
        return this;
    }

    getStepLat(): number { return this._currentStepLat; }
    getStepLon(): number { return this._currentStepLon; }
    getSteps(): { lat: number; lon: number } {
        return { lat: this._currentStepLat, lon: this._currentStepLon };
    }

    isAdaptiveStep(): boolean {
        return this._stepLat === null || this._stepLon === null;
    }
    isAdaptiveStepLat(): boolean { return this._stepLat === null; }
    isAdaptiveStepLon(): boolean { return this._stepLon === null; }

    setAdaptiveStep(on: boolean): this {
        if (on) {
            this._stepLat = null;
            this._stepLon = null;
        } else {
            if (this._stepLat === null) this._stepLat = this._currentStepLat || 1;
            if (this._stepLon === null) this._stepLon = this._currentStepLon || 1;
        }
        this._needsRebuild = true;
        this._lastActiveLabelIds = null;
        return this;
    }

    // ─────────────────────────────────────────────────────────────────
    // Прочие сеттеры / геттеры
    // ─────────────────────────────────────────────────────────────────

    setTargetPixelsBetweenLines(px: number): this {
        if (px > 0) {
            this._targetPixelsBetweenLines = px;
            this._needsRebuild = true;
        }
        return this;
    }
    getTargetPixelsBetweenLines(): number { return this._targetPixelsBetweenLines; }

    setCrs(code: string): this {
        if (code === this._crsCode) return this;
        this._crsCode = code;
        try {
            this._crsRaw = this._map ? Projections.getRaw(code) : null;
        } catch {
            this._crsRaw = null;
        }
        this._needsRebuild = true;
        this._lastActiveLabelIds = null;
        if (this._map) this._createStencilMask();
        return this;
    }
    getCrs(): string { return this._crsCode; }

    setColor(color: string | number): this {
        this._color = color;
        if (this._material) {
            this._material.color.set(color as any);
            this._material.needsUpdate = true;
        }
        return this;
    }
    getColor(): string | number { return this._color; }

    setWidth(width: number): this {
        if (!(width > 0)) return this;
        this._width = width;
        if (this._material) {
            this._material.linewidth = width;
            this._material.needsUpdate = true;
        }
        return this;
    }
    getWidth(): number { return this._width; }

    setOpacity(opacity: number): this {
        const v = Math.max(0, Math.min(1, opacity));
        this._opacity = v;
        if (this._material) {
            this._material.opacity = v;
            // На глобусе сетка всегда в прозрачной очереди (поверх полигонов).
            const tr = this._isGlobe() || v < 1;
            if (this._material.transparent !== tr) {
                this._material.transparent = tr;
                this._material.needsUpdate = true;
            }
        }
        return this;
    }
    getOpacity(): number { return this._opacity; }

    setLineDasharray(v: [number, number] | number | null): this {
        this._lineDasharray = v;
        if (this._material) {
            if (v == null) {
                this._material.dashed = false;
            } else {
                const [d, g] = typeof v === 'number' ? [v, v] : [v[0], v[1]];
                this._material.dashed = true;
                this._material.dashSize = d;
                this._material.gapSize = g;
                this._material.dashOffset = this._lineDashOffset;
            }
            this._material.needsUpdate = true;
        }
        return this;
    }
    getLineDasharray(): [number, number] | number | null { return this._lineDasharray; }

    setLineDashOffset(v: number): this {
        this._lineDashOffset = v;
        if (this._material) {
            this._material.dashOffset = v;
            this._material.needsUpdate = true;
        }
        return this;
    }
    getLineDashOffset(): number { return this._lineDashOffset; }

    setVisible(v: boolean): this {
        this._visible = !!v;
        if (this._linesGroup) this._linesGroup.visible = this._visible;
        return this;
    }
    isVisible(): boolean { return this._visible; }

    setLabelsVisible(v: boolean): this {
        this._showLabels = !!v;
        this._lastActiveLabelIds = null;
        return this;
    }
    isLabelsVisible(): boolean { return this._showLabels; }

    setLabelStyle(style: Record<string, string | number>): this {
        this._labelStyle = { ...style };
        this._lastActiveLabelIds = null;
        return this;
    }
    getLabelStyle(): Record<string, string | number> { return { ...this._labelStyle }; }

    setLabelSides(sides: LabelSide[]): this {
        this._labelSides = new Set<LabelSide>(sides);
        this._needsRebuild = true;
        this._lastActiveLabelIds = null;
        return this;
    }
    getLabelSides(): LabelSide[] { return Array.from(this._labelSides); }

    setZoomBounds(min: number, max: number): this {
        this._minZoom = min;
        this._maxZoom = max;
        return this;
    }
    getZoomBounds(): { min: number; max: number } { return { min: this._minZoom, max: this._maxZoom }; }

    setRenderOrder(order: number): this {
        this._renderOrder = order;
        // Пользовательский порядок — базовый для плоской карты; на глобусе он
        // не переопределяется стековым порядком, см. _applyRenderOrder.
        if (!this._isGlobe()) this._defaultRenderOrder = order;
        for (const info of this._lineInfos) {
            if (!info.line2) continue;
            if (typeof info.line2.traverse === 'function') {
                info.line2.traverse((obj: any) => { obj.renderOrder = order; });
            } else {
                info.line2.renderOrder = order;
            }
        }
        return this;
    }
    getRenderOrder(): number { return this._renderOrder; }

    // ─────────────────────────────────────────────────────────────────
    // Layer lifecycle
    // ─────────────────────────────────────────────────────────────────

    /** Режим глобуса: карта в globe-режиме и есть поверхность эллипсоида. */
    private _isGlobe(): boolean {
        const m = this._map;
        return !!(m && m.globe && m.surface && typeof m.projectSurfaceVertex === 'function');
    }

    /**
     * Глобус, параллель: подписи слева и справа от видимой дуги.
     * Видимая точка — не за горизонтом и попадает в экран. Левый якорь — видимая точка
     * с наименьшим экранным X, правый — с наибольшим.
     */
    private _assignParallelSilhouetteAnchors(
        info: LineInfo,
        pts: Array<[number, number, number]>,
        mvMatrix: any,
        projMatrix: any,
        W: number,
        H: number,
        nearZ: number,
    ): void {
        // Силуэт глобуса на экране: центр диска и радиус (в пикселях).
        const disk = this._silhouetteDisk(mvMatrix, projMatrix, W, H, nearZ);
        if (!disk) {
            for (const lbl of info.labels) {
                lbl.screenPos = null;
                lbl.visibleOnScreen = false;
            }
            return;
        }

        const OUTSET = 30; // px наружу от силуэта

        // Центр и радиус силуэта — для выбора переходов на самом краю диска.
        this._silCenter = { x: disk.cx, y: disk.cy };
        this._silRadius = disk.r;

        // Экранные точки параллели (null — за горизонтом или вне near).
        const scr: Array<{ x: number; y: number } | null> = new Array(pts.length);
        for (let i = 0; i < pts.length; i++) {
            if (this._isPointOccluded(pts[i])) { scr[i] = null; continue; }
            const v = this._tmpVec.set(pts[i][0], pts[i][1], pts[i][2]).applyMatrix4(mvMatrix);
            scr[i] = this._projectPointToScreen(v.x, v.y, v.z, projMatrix, W, H, nearZ);
        }

        for (const lbl of info.labels) {
            const edge = this._findSilhouetteCrossing(scr, lbl.side, pts, mvMatrix, projMatrix, W, H, nearZ);
            if (!edge) {
                lbl.screenPos = null;
                lbl.visibleOnScreen = false;
                continue;
            }
            lbl.anchorIdx = edge.idx;

            // Итоговая позиция — после всех расчётов: левые на OUTSET px левее,
            // правые на OUTSET px правее (по X).
            const dxSide = lbl.side === 'left' ? -OUTSET : OUTSET;
            lbl.screenPos = {
                x: edge.x + dxSide,
                y: edge.y,
            };
            lbl.renderSide = lbl.side;
            lbl.visibleOnScreen = true;
        }
    }

    /** Точка силуэта на параллели (переход видно↔невидно), интерполированная по экрану. */
    private _findSilhouetteCrossing(
        scr: Array<{ x: number; y: number } | null>,
        side: LabelSide,
        pts: Array<[number, number, number]>,
        mvMatrix: any,
        projMatrix: any,
        W: number,
        H: number,
        nearZ: number,
    ): { x: number; y: number; idx: number } | null {
        // Порог видимости: точка на силуэте, если cos(угла между нормалью и камерой) = R/C.
        const surf = this._map?.surface;
        const R = surf?.b ?? surf?.a ?? 6378137;
        const camLocal = this._tmpVec.set(0, 0, 0).applyMatrix4(this._mvMatrix.clone().invert());
        const C = camLocal.length();
        const thr = C > 0 ? R / C : 1;
        // cos в точке p (локальные координаты) относительно направления на камеру
        const cosAt = (p: [number, number, number]) => {
            const pl = Math.hypot(p[0], p[1], p[2]) || 1;
            return (p[0] * camLocal.x + p[1] * camLocal.y + p[2] * camLocal.z) / (pl * C);
        };

        let best: { x: number; y: number; idx: number } | null = null;
        let bestScore = Infinity;
        const n = scr.length;
        for (let i = 0; i < n; i++) {
            const j = (i + 1) % n;
            const a = scr[i];
            const b = scr[j];
            // переход видимость ↔ невидимость между соседними сэмплами
            if (!!a === !!b) continue;
            const iv = a ? i : j;          // видимый сэмпл
            const ih = a ? j : i;          // невидимый
            const vis = a ?? b!;
            // Интерполяция по cos: находим долю t между видимым и невидимым,
            // где cos проходит через порог → точка на силуэте, плавно меняется.
            const cv = cosAt(pts[iv]);
            const ch = cosAt(pts[ih]);
            const den = cv - ch;
            const t = Math.abs(den) > 1e-12 ? Math.min(1, Math.max(0, (cv - thr) / den)) : 0;
            const pa = pts[iv], pb = pts[ih];
            const p: [number, number, number] = [
                pa[0] + (pb[0] - pa[0]) * t,
                pa[1] + (pb[1] - pa[1]) * t,
                pa[2] + (pb[2] - pa[2]) * t,
            ];
            const v = this._tmpVec.set(p[0], p[1], p[2]).applyMatrix4(mvMatrix);
            const sp = this._projectPointToScreen(v.x, v.y, v.z, projMatrix, W, H, nearZ)
                ?? { x: vis.x, y: vis.y };

            // Переход должен лежать НА силуэте, а не внутри диска: берём только тех, у кого
            // радиус от центра диска не меньше радиуса силуэта (с запасом на погрешность).
            const cx = this._silCenter?.x ?? sp.x;
            const cy = this._silCenter?.y ?? sp.y;
            const rad = Math.hypot(sp.x - cx, sp.y - cy);
            const rimR = this._silRadius ?? rad;
            if (rad < rimR * 0.97) continue;

            // Среди силуэтных переходов выбираем нужную сторону по экранному X
            // (min для left, max для right) — это стабильнее, чем минимум по всем.
            const score = side === 'left' ? sp.x : -sp.x;
            if (score < bestScore) {
                bestScore = score;
                best = { x: sp.x, y: sp.y, idx: iv };
            }
        }
        return best;
    }

    /** Силуэтные подписи имеют смысл, только если диск глобуса целиком в экране. */
    private _silhouetteVisible(
        mvMatrix: any, projMatrix: any, W: number, H: number, nearZ: number,
    ): boolean {
        const disk = this._silhouetteDisk(mvMatrix, projMatrix, W, H, nearZ);
        if (!disk) return false;
        return disk.cx - disk.r >= 0 && disk.cx + disk.r <= W
            && disk.cy - disk.r >= 0 && disk.cy + disk.r <= H;
    }

    /** Силуэт глобуса на экране: центр диска и радиус (в пикселях). */
    private _silhouetteDisk(
        mvMatrix: any, projMatrix: any, W: number, H: number, nearZ: number,
    ): { cx: number; cy: number; r: number } | null {
        const surf = this._map?.surface;
        const R = surf?.b ?? surf?.a ?? 6378137;
        // камера в системе worldGroup — обратная матрица mv
        const camLocal = this._tmpVec.set(0, 0, 0).applyMatrix4(
            this._mvMatrix.clone().invert(),
        );
        const C = camLocal.length();
        if (!(C > R * 1.0001)) return null;

        // центр Земли (начало координат local) → экран; mvMatrix переводит в view-space
        const cRaw = this._projectRaw(0, 0, 0, projMatrix, W, H, mvMatrix);
        if (!cRaw) return null;

        // точка края диска: сдвиг от центра по направлению, перпендикулярному к камере
        const d = R * R / C;                                 // расстояние до плоскости края
        const rEdge = R * Math.sqrt(1 - (R * R) / (C * C));  // радиус края в мировых ед.
        const n = camLocal.clone().normalize();              // направление на камеру
        // перпендикуляр к n (любой, в плоскости края)
        const up = Math.abs(n.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
        const e1 = new THREE.Vector3().crossVectors(n, up).normalize();
        const edgePt = n.clone().multiplyScalar(d).add(e1.multiplyScalar(rEdge));
        const eRaw = this._projectRaw(
            edgePt.x, edgePt.y, edgePt.z,
            projMatrix, W, H, mvMatrix,
        );
        if (!eRaw) return null;

        const r = Math.hypot(eRaw.x - cRaw.x, eRaw.y - cRaw.y);
        return { cx: cRaw.x, cy: cRaw.y, r };
    }

    /** Проекция точки без отсечения по экрану (для центра и края диска). */
    private _projectRaw(
        x: number, y: number, z: number, projMatrix: any, W: number, H: number, mvMatrix?: any,
    ): { x: number; y: number } | null {
        const v = this._tmpVec.set(x, y, z);
        if (mvMatrix) v.applyMatrix4(mvMatrix);
        const t = v.applyMatrix4(projMatrix);
        const sx = (t.x * 0.5 + 0.5) * W;
        const sy = (-t.y * 0.5 + 0.5) * H;
        if (!Number.isFinite(sx) || !Number.isFinite(sy)) return null;
        return { x: sx, y: sy };
    }

    /** View-space точка → экранные координаты; null, если за near или вне экрана. */
    private _projectPointToScreen(
        x: number, y: number, z: number,
        projMatrix: any, W: number, H: number, nearZ: number,
    ): { x: number; y: number } | null {
        if (z > nearZ) return null;
        const t = this._tmpVec.set(x, y, z).applyMatrix4(projMatrix);
        const sx = (t.x * 0.5 + 0.5) * W;
        const sy = (-t.y * 0.5 + 0.5) * H;
        if (!Number.isFinite(sx) || !Number.isFinite(sy)) return null;
        if (sx < 0 || sx > W || sy < 0 || sy > H) return null;
        return { x: sx, y: sy };
    }

    /** Точка сетки за горизонтом (проверка через map.isWorldPointOccluded). */
    private _isPointOccluded(p: [number, number, number]): boolean {
        const m = this._map;
        if (!m || typeof m.isWorldPointOccluded !== 'function') return false;
        const v = this._tmpVec.set(p[0], p[1], p[2]);
        const wg = m.worldGroup;
        if (wg) v.applyMatrix4(wg.matrixWorld);
        return !!m.isWorldPointOccluded(v);
    }

    addTo(map: any): this {
        if (this._map === map) return this;
        if (this._map) this.removeFromMap();
        this._map = map;
        this._crsRaw = Projections.getRaw(this._crsCode);

        this._linesGroup = new THREE.Group();
        this._linesGroup.name = 'graticule';
        this._linesGroup.visible = this._visible;
        map.worldGroup.add(this._linesGroup);

        this._createMaterial();
         this._createStencilMask(); 
        this._needsRebuild = true;
        this._lastActiveLabelIds = null;
        this._lastCamMatrix.fill(0);
        this._lastProjMatrix.fill(0);
        this._lastWgMatrix.fill(0);
        return this;
    }

    removeFromMap(): void {
        const map = this._map;
        if (!map) return;

        if (map.textManager) {
            try { map.textManager.pruneStaleLabels(new Set(), this, { fade: false }); } catch {}
        }

        this._clearAllLines();
         this._destroyStencilMask();
         if (this._map) this._map.__hasGapMaskCache = undefined;

        if (this._material) {
            try { this._material.dispose(); } catch {}
            this._material = null;
        }
        if (this._linesGroup && this._linesGroup.parent) {
            this._linesGroup.parent.remove(this._linesGroup);
        }
        this._linesGroup = null;
        this._map = null;
        this._lastActiveLabelIds = null;
        this._lastCamMatrix.fill(0);
        this._lastProjMatrix.fill(0);
        this._lastWgMatrix.fill(0);
    }

    _dispose(): void { this.removeFromMap(); }

    /**
     * Публичная полная пересборка под текущий режим карты (плоскость/глобус) и
     * текущую проекцию: маска, материал, линии и подписи. Вызывается, когда карта
     * сменила поверхность и граттикула должна перестроиться без повторного addTo.
     */
    rebuild(): void {
        if (!this._map) return;
        this._destroyStencilMask();
        this._createStencilMask();
        this._clearAllLines();
        this._lastActiveLabelIds = null;
        this._lastCamMatrix.fill(0);
        this._lastProjMatrix.fill(0);
        this._lastWgMatrix.fill(0);
        this._needsRebuild = true;
    }

    /**
     * Вызывается стеком слоёв карты (CoreLayers._rebuildLayerStack). На глобусе
     * граттикула обязана рисоваться ПОСЛЕ полигонов (900…903) и полилиний (950),
     * иначе depth-тест не отсекает её дальнюю сторону и сетка «проходит» сквозь сферу.
     * Поэтому порядок не выводится из стека тайлов, а фиксируется выше объектов.
     */
    _applyRenderOrder(_base: number): void {
        const GLOBE_GRATICULE_ORDER = 1000;   // > POLYGON_RENDER_ORDER (≤ 903) и Polyline (950)
        const order = this._isGlobe() ? GLOBE_GRATICULE_ORDER : this._defaultRenderOrder;
        if (order !== this._renderOrder) this.setRenderOrder(order);
    }

    getBounds(_crs?: string): null { return null; }

    // ─────────────────────────────────────────────────────────────────
    // Per-frame update
    // ─────────────────────────────────────────────────────────────────

    _postUpdate(map: any): void {
        if (!this._map || map !== this._map) return;
        if (!this._visible) return;

        const z = map.continuousZoom;
        if (z < this._minZoom || z > this._maxZoom) {
            if (this._linesGroup) this._linesGroup.visible = false;
            return;
        }
        if (this._linesGroup) this._linesGroup.visible = true;

        const cameraMoved = this._syncCameraSnapshot(map);

        if (!cameraMoved && !this._needsRebuild && this._lineInfos.length > 0) {
            this._updateLabelsInTextManager();
            return;
        }

        const viewport = this._getViewport();
        if (!viewport) return;

        const steps = this._resolveSteps(viewport);
        const stepChanged =
            steps.lat !== this._currentStepLat ||
            steps.lon !== this._currentStepLon;

        const crs = this._crsRaw;
        const isGeo = !!crs.isGeographic;
        const hasLobes = this._getLobes() !== null;

        // Per-axis проверка «full-world» (для Y исправлено halfExtentX → halfExtentY).
        const fullWorldLat = (isGeo || hasLobes)
            ? steps.lat >= FULL_WORLD_STEP_DEG
            : steps.lat >= (2 * crs.halfExtentY) * FULL_WORLD_STEP_FRAC;
        const fullWorldLon = (isGeo || hasLobes)
            ? steps.lon >= FULL_WORLD_STEP_DEG
            : steps.lon >= (2 * crs.halfExtentX) * FULL_WORLD_STEP_FRAC;

        const mode: 'full-world' | 'viewport' =
            (fullWorldLat || fullWorldLon) ? 'full-world' : 'viewport';
        const modeChanged = mode !== this._genMode;

        if (stepChanged || modeChanged || this._needsRebuild || this._lineInfos.length === 0) {
            this._currentStepLat = steps.lat;
            this._currentStepLon = steps.lon;
            this._genMode = mode;
            this._rebuildAll(viewport, steps, mode);
            this._needsRebuild = false;
        } else if (cameraMoved) {
            this._addMissingLines(viewport, steps, mode);
            // Глобус: горизонт зависит от камеры — видимые куски линий пересобираем.
            if (this._isGlobe()) this._rebuildVisibleRuns();
        }

        // Маска по отрисованным линиям: пересобираем при появлении новых линий
        // (только непрерывная проекция, см. _createStencilMask).
        if (!this._isGlobe() && this._maskEnabled && !this._getLobes()) {
            const sig = this._lineInfos.length;
            if (sig !== this._maskLineCount) {
                this._maskLineCount = sig;
                this._createStencilMask();
            }
        }

        this._updateResolution();
        this._updateLabelPositions(viewport);
        this._updateLabelsInTextManager();
    }

    private _syncCameraSnapshot(map: any): boolean {
        if (!map.camera || !map.worldGroup) return false;
        const camE = map.camera.matrixWorld.elements as Float32Array;
        const projE = map.camera.projectionMatrix.elements as Float32Array;
        const wgE = map.worldGroup.matrixWorld.elements as Float32Array;
        let changed = false;
        for (let i = 0; i < 16; i++) {
            if (Math.abs(camE[i]  - this._lastCamMatrix[i])  > 1e-9) { changed = true; break; }
            if (Math.abs(projE[i] - this._lastProjMatrix[i]) > 1e-9) { changed = true; break; }
            if (Math.abs(wgE[i]   - this._lastWgMatrix[i])   > 1e-9) { changed = true; break; }
        }
        if (changed) {
            this._lastCamMatrix.set(camE);
            this._lastProjMatrix.set(projE);
            this._lastWgMatrix.set(wgE);
        }
        return changed;
    }

private _getLobes(): any[] | null {
    // Lobes лежат в RAW-модуле проекции (ESRI_54052.js), а не в обёртке
    // Projections.getWorld(...). Достаём raw по коду проекции карты.
    const map = this._map as any;
    const code = map?.projection?.code ?? this._crsRaw?.code ?? null;

    let raw: any = null;
    if (code) {
        try { raw = Projections.getRaw(code); } catch { raw = null; }
    }
    if (!raw) raw = this._crsRaw;
    if (!raw) return null;

    if (this._debug) {
        console.log(
            '[Graticule] _getLobes:',
            'code=', code,
            'rawCtor=', raw.constructor?.name,
            'raw.lobes=', raw.lobes,
            'raw.options?.lobes=', raw.options?.lobes,
        );
    }

    const lobes = raw.lobes ?? raw.options?.lobes;
    return (Array.isArray(lobes) && lobes.length > 0) ? lobes : null;
}

    /** Лепестки, реально «владеющие» данной параллелью (lat). */
    private _getEligibleLobesForLat(lat: number, lobes: any[]): any[] {
        const out: any[] = [];
        const covered: Array<[number, number]> = [];
        for (const lobe of lobes) {
            if (lat < lobe.latMin || lat > lobe.latMax) continue;
            if (_isRangeCovered(lobe.lonMin, lobe.lonMax, covered)) continue;
            out.push(lobe);
            covered.push([lobe.lonMin, lobe.lonMax]);
        }
        return out;  // порядок = порядок в LOBES (слева → направо)
    }

private _getEligibleLobesForLon(lon: number, lobes: any[]): any[] {
    const out: any[] = [];
    for (const lobe of lobes) {
        // Небольшой допуск (1e-9), чтобы граница попадала в оба лепестка
        if (lon < lobe.lonMin - 1e-9 || lon > lobe.lonMax + 1e-9) continue;
        out.push(lobe);
    }
    // для меридианов нужен порядок юг → север (для подписей start/end)
    out.sort((a, b) => a.latMin - b.latMin);
    return out;
}

private _createMaterial(): void {
    const canvas = this._map.renderer.domElement;
    // Глобус: сетка должна быть ПОВЕРХ полигонов и полилиний. Для этого материал
    // переводится в прозрачную очередь (transparent: true) — она рисуется после
    // непрозрачных объектов, а depthTest отключён, чтобы полигоны, записавшие
    // глубину, не отсекали сетку. Видимость дальней стороны обеспечивают
    // геометрические проверки горизонта (_isPointOccluded / _silhouetteVisible).
    // depthWrite выключен: сетка не портит глубину других объектов.
    const globe = this._isGlobe();
    const mat = new LineMaterial({
        color: this._color as any,
        linewidth: this._width,
        opacity: this._opacity,
        transparent: globe ? true : this._opacity < 1,
        depthTest: false,
        depthWrite: false,
        resolution: new THREE.Vector2(canvas.width, canvas.height),
        worldUnits: false,
    });
    if (this._lineDasharray != null) {
        const [d, g] = typeof this._lineDasharray === 'number'
            ? [this._lineDasharray, this._lineDasharray]
            : [this._lineDasharray[0], this._lineDasharray[1]];
        mat.dashed = true;
        mat.dashSize = d;
        mat.gapSize = g;
        mat.dashOffset = this._lineDashOffset;
    }

 if (this._maskEnabled && !globe) {
        mat.stencilWrite = true;
        mat.stencilRef = 1;
        mat.stencilFunc = THREE.EqualStencilFunc ?? 514;
        mat.stencilFail = THREE.KeepStencilOp ?? 7680;
        mat.stencilZFail = THREE.KeepStencilOp ?? 7680;
        mat.stencilZPass = THREE.KeepStencilOp ?? 7680;
    } else {
        mat.stencilWrite = false;
    }

    this._material = mat;
}

    private _updateResolution(): void {
        if (!this._material || !this._map) return;
        const canvas = this._map.renderer.domElement;
        const r = this._material.resolution;
        if (r.x !== canvas.width || r.y !== canvas.height) {
            r.set(canvas.width, canvas.height);
        }
    }

    private _getViewport(): Viewport {
        let minLon = -180, maxLon = 180, minLat = -90, maxLat = 90;
        const b = this._map.getBounds();
        if (b) {
            const [[a, c], [d, e]] = b;
            if (isFinite(a) && isFinite(c) && isFinite(d) && isFinite(e)) {
                const loLon = Math.min(a, d), hiLon = Math.max(a, d);
                const loLat = Math.min(c, e), hiLat = Math.max(c, e);
                if (hiLon > loLon && hiLat > loLat) {
                    minLon = Math.max(-180, loLon);
                    maxLon = Math.min(180, hiLon);
                    minLat = Math.max(-90, loLat);
                    maxLat = Math.min(90, hiLat);
                }
            }
        }
        const dLon = (maxLon - minLon) * 0.5;
        const dLat = (maxLat - minLat) * 0.5;
        return {
            minLon: Math.max(-180, minLon - dLon),
            maxLon: Math.min(180, maxLon + dLon),
            minLat: Math.max(-90, minLat - dLat),
            maxLat: Math.min(90, maxLat + dLat),
        };
    }

    /** Разрешает шаги по обеим осям с учётом адаптивности. */
    private _resolveSteps(vp: Viewport): { lat: number; lon: number } {
        return {
            lat: this._resolveAxisStep(vp, 'lat'),
            lon: this._resolveAxisStep(vp, 'lon'),
        };
    }

    /**
     * Шаг по одной оси. При адаптивном шаге каждая ось масштабируется
     * своим масштабом (`degPerPx` / `unitsPerPx`), чтобы визуальная
     * плотность линий была одинаковой.
     */
    private _resolveAxisStep(vp: Viewport, axis: 'lat' | 'lon'): number {
        const fixed = axis === 'lat' ? this._stepLat : this._stepLon;
        if (fixed != null) return fixed;

        const canvas = this._map.renderer.domElement;
        const W = canvas.clientWidth || 1;
        const H = canvas.clientHeight || 1;
        const hasLobes = this._getLobes() !== null;

        if (this._crsRaw?.isGeographic || hasLobes) {
            const span = axis === 'lat'
                ? (vp.maxLat - vp.minLat) / H
                : (vp.maxLon - vp.minLon) / W;
            return niceDegreeStep(span * this._targetPixelsBetweenLines);
        }

        const crs = this._crsRaw;
        const [x1, y1] = crs.fromLonLat([vp.minLon, vp.minLat]) || [0, 0];
        const [x2, y2] = crs.fromLonLat([vp.maxLon, vp.maxLat]) || [0, 0];
        const span = axis === 'lat'
            ? Math.abs(y2 - y1) / H
            : Math.abs(x2 - x1) / W;
        return niceLinearStep(span * this._targetPixelsBetweenLines);
    }

    // ─────────────────────────────────────────────────────────────────
    // Генерация линий
    // ─────────────────────────────────────────────────────────────────

    private _clearAllLines(): void {
        if (this._map?.textManager) {
            try { this._map.textManager.pruneStaleLabels(new Set(), this, { fade: false }); } catch {}
        }
        for (const info of this._lineInfos) this._destroyLine(info);
        this._lineInfos = [];
        this._lastActiveLabelIds = null;
    }

    private _rebuildAll(
        viewport: Viewport,
        steps: { lat: number; lon: number },
        mode: 'full-world' | 'viewport',
    ): void {
        this._clearAllLines();
        this._addMissingLines(viewport, steps, mode);
    }

    private _addMissingLines(
        viewport: Viewport,
        steps: { lat: number; lon: number },
        mode: 'full-world' | 'viewport',
    ): void {
        const crs = this._crsRaw;
        const isGeo = !!crs.isGeographic;
        const hasLobes = this._getLobes() !== null;
        // Формульные проекции (addUrl / registerFormula) принимают (lat, lon) и умеют
        // обратное преобразование toLonLat. Для них параллели и меридианы должны быть
        // линиями постоянной широты/долготы, а не разверткой по x при фиксированном y
        // (иначе экватор и близкие параллели растягиваются). Поэтому сэмплируем в lon/lat.
        const isFormula = typeof (crs as any).toLonLat === 'function'
            && typeof (crs as any).fromLonLat === 'function'
            && (crs as any).projName === 'formula';
        // Итерация по долготе/широте, если CRS geographic, есть разрывы или формульная проекция
        // Проекции с центральным меридианом ≠ 0 (UTM, LAEA, Альберс и т.п.): сетка
        // должна строиться в lon/lat вокруг lon0, а не в проекционных координатах
        // вокруг нуля — иначе меридианы и параллели сдвигаются и обрезаются.
        const lon0 = Number.isFinite((crs as any).lon0) ? (crs as any).lon0 : 0;
        const isOffsetProj = !isGeo && !hasLobes && !isFormula && Math.abs(lon0) > 1e-9;
        const useGeoIter = isGeo || hasLobes || isFormula || isOffsetProj;

        let genMinX: number, genMaxX: number, genMinY: number, genMaxY: number;

        if (mode === 'full-world') {
            if (useGeoIter) {
                // Смещённая проекция: сетка только в полосе своей зоны (±90° от lon0),
                // за её пределами проекция не определена (UTM — ±3°, см. Projection._domainExtent).
                const half = isOffsetProj ? 90 : 180;
                genMinX = lon0 - half; genMaxX = lon0 + half;
                genMinY = -90;         genMaxY = 90;
            } else {
                genMinX = -crs.halfExtentX; genMaxX = crs.halfExtentX;
                genMinY = -crs.halfExtentY; genMaxY = crs.halfExtentY;
            }
        } else {
            if (useGeoIter) {
                genMinX = viewport.minLon;
                genMaxX = viewport.maxLon;
                genMinY = viewport.minLat;
                genMaxY = viewport.maxLat;
            } else {
                const p1 = crs.fromLonLat([viewport.minLon, viewport.minLat]);
                const p2 = crs.fromLonLat([viewport.maxLon, viewport.maxLat]);
                if (!p1 || !p2) return;
                const cx = (p1[0] + p2[0]) * 0.5;
                const cy = (p1[1] + p2[1]) * 0.5;
                const hx = Math.abs(p2[0] - p1[0]);
                const hy = Math.abs(p2[1] - p1[1]);
                genMinX = cx - hx; genMaxX = cx + hx;
                genMinY = cy - hy; genMaxY = cy + hy;
            }
        }

        const existing = new Set<string>();
        for (const info of this._lineInfos) existing.add(info.stableId);

        const N = SAMPLE_COUNT;
        const newInfos: LineInfo[] = [];
        let addedM = 0, addedP = 0;

        // ── Меридианы (шаг по долготе = steps.lon) ──
        const stepLon = steps.lon;
        const startX = Math.ceil(genMinX / stepLon - 1e-9) * stepLon;
        for (let v = startX; v <= genMaxX + stepLon * 1e-6; v += stepLon) {
            const value = Math.abs(v) < stepLon * 1e-9 ? 0 : v;
            const id = `grid:m:${round6(value)}`;
            if (existing.has(id)) continue;

            const segments = useGeoIter
                ? this._sampleMeridianGeo(value, N)
                : this._sampleMeridianProj(value, N);
            if (!segments.length) continue;

            const pts = concatSegmentsPts(segments);
            if (pts.length < 2) continue;
            const crsPts = concatSegmentsCrs(segments);

            const text = this._formatLabel(value, false, stepLon, isGeo);
            const info: LineInfo = {
                stableId: id, kind: 'meridian', value, text,
                line2: this._buildLine2(segments),
                segments,
                points3D: pts,
                crsSamples: crsPts,
                labels: this._buildLabelAnchors(id, 'meridian', text, value, stepLon, isGeo),
            };
            if (this._linesGroup) this._linesGroup.add(info.line2);
            newInfos.push(info);
            addedM++;
        }

        // ── Параллели (шаг по широте = steps.lat) ──
        const stepLat = steps.lat;
        const startY = Math.ceil(genMinY / stepLat - 1e-9) * stepLat;
        for (let v = startY; v <= genMaxY + stepLat * 1e-6; v += stepLat) {
            const value = Math.abs(v) < stepLat * 1e-9 ? 0 : v;
            const id = `grid:p:${round6(value)}`;
            if (existing.has(id)) continue;

            const segments = useGeoIter
                ? this._sampleParallelGeo(value, N)
                : this._sampleParallelProj(value, N);
            if (!segments.length) continue;

            const pts = concatSegmentsPts(segments);
            if (pts.length < 2) continue;
            const crsPts = concatSegmentsCrs(segments);

            const text = this._formatLabel(value, true, stepLat, isGeo);
            const info: LineInfo = {
                stableId: id, kind: 'parallel', value, text,
                line2: this._buildLine2(segments),
                segments,
                points3D: pts,
                crsSamples: crsPts,
                labels: this._buildLabelAnchors(id, 'parallel', text, value, stepLat, isGeo),
            };
            if (this._linesGroup) this._linesGroup.add(info.line2);
            newInfos.push(info);
            addedP++;
        }

        for (const info of newInfos) this._lineInfos.push(info);

        if (this._debug && (addedM || addedP)) {
            console.log(
                `[Graticule] mode=${mode} stepLat=${stepLat} stepLon=${stepLon} ` +
                `hasLobes=${hasLobes} added M=${addedM} P=${addedP} total=${this._lineInfos.length}`,
            );
        }

        if (this._lineInfos.length > MAX_CACHED_LINES) {
            this._pruneFarLines(viewport, mode);
        }
    }

    private _buildLabelAnchors(
        lineId: string,
        kind: 'meridian' | 'parallel',
        text: string,
        value: number,
        step: number,
        isGeo: boolean,
    ): LabelAnchor[] {
        const roundness = computeRoundness(value, step, isGeo);
        const startSide: LabelSide = kind === 'meridian' ? 'bottom' : 'left';
        const endSide: LabelSide = kind === 'meridian' ? 'top' : 'right';

        const makeAnchor = (isStart: boolean, side: LabelSide): LabelAnchor => {
            const stableId = `${lineId}:${side}`;
            const source = new GridLabelSource(this, text);
            const anchor: LabelAnchor = {
                isStart,
                side,
                renderSide: side,
                stableId,
                source,
                screenPos: null,
                visibleOnScreen: false,
                roundness,
            };
            source._anchor = anchor;
            return anchor;
        };

        // Глобус: меридианы подписываем на экваторе (середина по широте), параллели —
        // на силуэте (индекс выбирается динамически в _updateLabelScreenPositions).
        // Меридианы на глобусе: обе подписи (bottom/top) создаём всегда; экваторный якорь
        // ставим на кадре, только когда силуэт виден (см. _updateLabelScreenPositions).
        if (this._isGlobe() && kind === 'meridian') {
            const eq = makeAnchor(true, 'bottom');
            eq.anchorIdx = Math.floor(SAMPLE_COUNT / 2); // lat ≈ 0 при равномерной выборке по широте
            const topA = makeAnchor(false, 'top');
            return [eq, topA];
        }

        return [
            makeAnchor(true, startSide),
            makeAnchor(false, endSide),
        ];
    }

    private _pruneFarLines(viewport: Viewport, mode: 'full-world' | 'viewport'): void {
        if (mode === 'full-world') return;
        const crs = this._crsRaw;
        const p1 = crs.fromLonLat([viewport.minLon, viewport.minLat]);
        const p2 = crs.fromLonLat([viewport.maxLon, viewport.maxLat]);
        if (!p1 || !p2) return;

        const spanX = Math.abs(p2[0] - p1[0]);
        const spanY = Math.abs(p2[1] - p1[1]);
        const padX = spanX * PRUNE_PADDING_FACTOR;
        const padY = spanY * PRUNE_PADDING_FACTOR;
        const loX = Math.min(p1[0], p2[0]) - padX;
        const hiX = Math.max(p1[0], p2[0]) + padX;
        const loY = Math.min(p1[1], p2[1]) - padY;
        const hiY = Math.max(p1[1], p2[1]) + padY;

        const kept: LineInfo[] = [];
        for (const info of this._lineInfos) {
            const inRange = info.kind === 'meridian'
                ? (info.value >= loX && info.value <= hiX)
                : (info.value >= loY && info.value <= hiY);
            if (inRange) kept.push(info);
            else this._destroyLine(info);
        }
        this._lineInfos = kept;
        this._lastActiveLabelIds = null;
    }

    // ── Сэмплирование ──

    /**
     * Адаптивная выборка линии в lon/lat с дроблением сегментов.
     *
     * Инвариант-тест гладкости не зависит от масштаба: проекция середины lon/lat-отрезка
     * должна лежать около середины хорды между проекциями концов. Если проецирование
     * «прыгает» (разрыв, складка, заворот через полюс/граничную особенность) — дробим
     * отрезок пополам. На максимальной глубине нерегулярный сегмент не выпускаем:
     * получаем разрыв линии вместо паразитной прямой поперёк карты.
     *
     * Возвращает набор полилиний (в lon/lat-координатах и в мировых координатах).
     */
    private _adaptiveSampleLine(
        from: [number, number],
        to: [number, number],
        projectLonLat: (lon: number, lat: number) => [number, number, number] | null,
    ): SampledLine[] {
        const MAX_DEPTH = 15;
        const REL_DEVIATION = 0.05;
        const MIN_PROJ_LEN = 0.5;

        const memo = new Map<string, [number, number, number] | null>();
        const proj = (lon: number, lat: number) => {
            const key = `${lon}|${lat}`;
            let r = memo.get(key);
            if (r === undefined) {
                r = projectLonLat(lon, lat);
                memo.set(key, r);
            }
            return r;
        };
        const finite = (p: [number, number, number] | null): p is [number, number, number] =>
            !!p && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]);

        const polylines: SampledLine[] = [];
        let cur: SampledLine | null = null;
        const flush = () => {
            if (cur && cur.pts.length > 1) polylines.push(cur);
            cur = null;
        };
        const emit = (ll: [number, number], w: [number, number, number]) => {
            if (!cur) cur = { pts: [], crs: [] };
            cur.pts.push(w);
            cur.crs.push(ll);
        };

        // Гладкость: проекция середины лежит близко к середине хорды.
        const isSmooth = (
            a: [number, number], b: [number, number],
            A: [number, number, number], B: [number, number, number],
        ): boolean => {
            const mLL: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
            const Mp = proj(mLL[0], mLL[1]);
            if (!finite(Mp)) return false;
            const dx = B[0] - A[0], dy = B[1] - A[1], dz = B[2] - A[2];
            const chordLen = Math.hypot(dx, dy, dz);
            if (chordLen < MIN_PROJ_LEN) return true;
            const cx = (A[0] + B[0]) / 2, cy = (A[1] + B[1]) / 2, cz = (A[2] + B[2]) / 2;
            const dev = Math.hypot(Mp[0] - cx, Mp[1] - cy, Mp[2] - cz);
            return dev <= chordLen * REL_DEVIATION;
        };

        const recurse = (
            a: [number, number], b: [number, number],
            depth: number, A: [number, number, number] | null, B: [number, number, number] | null,
        ) => {
            // Ленивая проекция концов: A/B переиспользуются из родителя.
            const PA = A ?? proj(a[0], a[1]);
            const PB = B ?? proj(b[0], b[1]);
            if (!finite(PA) || !finite(PB)) { flush(); return; }

            if (depth >= MAX_DEPTH) {
                if (isSmooth(a, b, PA, PB)) {
                    if (!cur) emit(a, PA);
                    emit(b, PB);
                } else {
                    flush();
                }
                return;
            }

            if (isSmooth(a, b, PA, PB)) {
                if (!cur) emit(a, PA);
                emit(b, PB);
                return;
            }

            const m: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
            const PM = proj(m[0], m[1]);
            recurse(a, m, depth + 1, PA, finite(PM) ? PM : null);
            recurse(m, b, depth + 1, finite(PM) ? PM : null, PB);
        };

        // Базовая равномерная сетка из SAMPLE_COUNT отрезков: адаптив дробит только
        // внутри каждого, поэтому плотность не падает ниже прежней (32 точки).
        // Это устраняет «грубые» меридианы и даёт стабильный старт для параллелей.
        const K = SAMPLE_COUNT;
        for (let i = 0; i < K; i++) {
            const t0 = i / K, t1 = (i + 1) / K;
            const a: [number, number] = [
                from[0] + (to[0] - from[0]) * t0,
                from[1] + (to[1] - from[1]) * t0,
            ];
            const b: [number, number] = [
                from[0] + (to[0] - from[0]) * t1,
                from[1] + (to[1] - from[1]) * t1,
            ];
            recurse(a, b, 0, null, null);
        }
        flush();
        return polylines;
    }

    /**
     * Адаптивная выборка в lon/lat для текущего режима (глобус / плоская карта).
     * Глобус: точка на поверхности эллипсоида; плоскость: projectSafe в мировые координаты.
     * `_isLat` зарезервирован под выбор оси дробления (сейчас используется общая логика).
     */
    private _adaptiveSampleGeo(
        from: [number, number],
        to: [number, number],
        _fixedLat: number,
        _isLat: boolean,
    ): SampledLine[] {
        const map = this._map;
        const globe = this._isGlobe();
        const v = globe ? new THREE.Vector3() : null;
        const alt = this._altitude;
        const projectLonLat = (lon: number, lat: number): [number, number, number] | null => {
            if (globe) {
                const p = map.projectSurfaceVertex([lon, lat], 'EPSG:4326', alt, null, v);
                return p ? [p.x, p.y, p.z] : null;
            }
            const w = map.projectSafe([lon, lat], this._crsRaw);
            return w ? [w[0], alt, w[1]] : null;
        };
        return this._adaptiveSampleLine(from, to, projectLonLat);
    }

    /**
     * Параллель. Возвращает от 1 до N сегментов: по одному на каждый лепесток,
     * в котором реально лежит lat. Проекция без разрывов → 1 сегмент.
     */
    private _sampleParallelGeo(lat: number, _N: number): SampledLine[] {
        const lobes = this._getLobes();

        if (this._debug) {
            console.log(`[Graticule] _sampleParallelGeo lat=${lat} lobes=${lobes ? lobes.length : 'null'}`);
            if (lobes) {
                console.log(`[Graticule] lobes:`, lobes.map(l => `${l.lonMin}-${l.lonMax}`));
            }
        }

        if (!lobes) {
            // Концы чуть внутрь диапазона: lon=±180 на шве wrap180 уходит в соседний край
            // и даёт null/разрыв, из-за которого параллель целиком пропадала.
            const EDGE = 1e-6;
            return this._adaptiveSampleGeo(
                [-180 + EDGE, lat], [180 - EDGE, lat], lat, /*isLat*/ false,
            );
        }

        const eligible = this._getEligibleLobesForLat(lat, lobes);
        if (!eligible.length) return [];

        if (this._debug) {
            console.log(`[Graticule] eligible lobes for lat=${lat}: ${eligible.length}`);
        }

        const EPS_LON = 1e-6;
        const segments: SampledLine[] = [];

        for (let li = 0; li < eligible.length; li++) {
            const lobe = eligible[li];
            const isFirst = li === 0;

            // Точка lonMin принадлежит ПЕРВОМУ лепестку, который её содержит
            // (forward() делает break по первому совпадению), поэтому для
            // не-первых лепестков отступаем внутрь.
            // Правый край тоже отступаем внутрь: lon=180 wrap180'ом уходит в лепесток 0.
            const lonStart = lobe.lonMin + (isFirst ? 0 : EPS_LON);
            const lonEnd   = lobe.lonMax - EPS_LON;
            if (lonEnd - lonStart <= 0) continue;

            segments.push(...this._adaptiveSampleGeo(
                [lonStart, lat], [lonEnd, lat], lat, /*isLat*/ false,
            ));
        }
        return segments;
    }

    /**
     * Меридиан. Возвращает сегменты по лепесткам, отсортированные юг → север.
     */
    private _sampleMeridianGeo(lon: number, _N: number): SampledLine[] {
        const lobes = this._getLobes();

        if (!lobes) {
            const latMin = -89.99, latMax = 89.99;
            // Смещённая проекция: меридиан за пределами полусферы вокруг lon0 — на обратной
            // стороне зоны, там проекция не определена; такие точки отбрасываем.
            const lon0 = Number.isFinite((this._crsRaw as any)?.lon0) ? (this._crsRaw as any).lon0 : 0;
            const offset = !this._crsRaw?.isGeographic && Math.abs(lon0) > 1e-9;
            if (offset && Math.abs(lon - lon0) > 90 + 1e-9 && Math.abs(lon - lon0) < 270 - 1e-9) return [];
            return this._adaptiveSampleGeo(
                [lon, latMin], [lon, latMax], lon, /*isLat*/ true,
            );
        }

         const eligible = this._getEligibleLobesForLon(lon, lobes); // уже юг → север
    if (!eligible.length) return [];

    const EPS_LAT = 1e-6;
    const EPS_LON = 1e-6; // <-- добавили
    const segments: SampledLine[] = [];

    for (let li = 0; li < eligible.length; li++) {
        const lobe = eligible[li];
        const isFirst = li === 0;
        const isLast  = li === eligible.length - 1;

        // Если меридиан проходит точно по границе лепестка, смещаем его
        // немного внутрь, чтобы projectSafe не выбрал соседний лепесток.
        let sampleLon = lon;
        if (lon <= lobe.lonMin + EPS_LON) sampleLon = lobe.lonMin + EPS_LON;
        else if (lon >= lobe.lonMax - EPS_LON) sampleLon = lobe.lonMax - EPS_LON;

        const latStart = Math.max(-89.99, lobe.latMin + (isFirst ? 0 : EPS_LAT));
        const latEnd   = Math.min( 89.99, lobe.latMax - (isLast  ? 0 : EPS_LAT));
        if (latEnd - latStart <= 0) continue;

        // Адаптивная выборка по широте со сдвинутой долготой (см. sampleLon),
        // а в метках (crs) оставляем исходную lon.
        const sub = this._adaptiveSampleGeo(
            [sampleLon, latStart], [sampleLon, latEnd], lon, /*isLat*/ true,
        );
        for (const s of sub) {
            segments.push({ pts: s.pts, crs: s.crs.map(([, la]) => [lon, la] as [number, number]) });
        }
    }
    return segments;
}

    private _sampleMeridianProj(x: number, N: number): SampledLine[] {
        const map = this._map;
        const crs = this._crsRaw;
        const yMin = -crs.halfExtentY, yMax = crs.halfExtentY;
        const pts: Array<[number, number, number]> = [];
        const crsArr: Array<[number, number]> = [];
        for (let i = 0; i <= N; i++) {
            const y = yMin + (yMax - yMin) * (i / N);
            const world = map.projectSafe([x, y], crs);
            if (!world) continue;
            pts.push([world[0], this._altitude, world[1]]);
            crsArr.push([x, y]);
        }
        return pts.length >= 2 ? [{ pts, crs: crsArr }] : [];
    }

    private _sampleParallelProj(y: number, N: number): SampledLine[] {
        const map = this._map;
        const crs = this._crsRaw;
        const xMin = -crs.halfExtentX, xMax = crs.halfExtentX;
        const pts: Array<[number, number, number]> = [];
        const crsArr: Array<[number, number]> = [];
        for (let i = 0; i <= N; i++) {
            const x = xMin + (xMax - xMin) * (i / N);
            const world = map.projectSafe([x, y], crs);
            if (!world) continue;
            pts.push([world[0], this._altitude, world[1]]);
            crsArr.push([x, y]);
        }
        return pts.length >= 2 ? [{ pts, crs: crsArr }] : [];
    }

private _createStencilMask(): void {
    this._destroyStencilMask();
    this._maskLineCount = this._lineInfos.length;
    // Глобус: плоская маска (контур по projectSafe) не совпадает с видимым полушарием
    // и не нужна — окклюзию даёт depthTest + эллипсоидный окклюдер.
    if (this._isGlobe()) return;
    if (!this._maskEnabled || !this._map || !this._crsRaw) return;

    const realLobes = this._getLobes();
    // Если лепестков нет (непрерывная проекция), создаем один искусственный.
    // Для смещённых проекций (UTM, LAEA…) мир дальше полусферы от lon0 не однозначен:
    // контур на весь мир самопересекается и режет карту — берём только полосу зоны.
    let lobes = realLobes;
    if (!lobes) {
        const lon0 = Number.isFinite((this._crsRaw as any)?.lon0) ? (this._crsRaw as any).lon0 : 0;
        const offset = !this._crsRaw?.isGeographic && Math.abs(lon0) > 1e-9;
        const half = offset ? 90 : 180;
        lobes = [{ latMin: -90, latMax: 90, lonMin: lon0 - half, lonMax: lon0 + half }];
    }

    const group = new THREE.Group();
    group.name = 'graticule-mask';
    group.renderOrder = -1000000;

    // Контур по реально отрисованным линиям — только для непрерывной проекции (один контур).
    // Для лепестковых проекций каждый лепесток имеет свою границу, поэтому там остаётся обход.
    const rendered = realLobes ? null : this._boundaryFromRenderedLines();

    for (const lobe of lobes) {
        const boundary = rendered ?? this._sampleLobeBoundary(lobe);
        if (boundary.length < 3) continue;

        const shape = new THREE.Shape();
        shape.moveTo(boundary[0][0], boundary[0][1]);
        for (let i = 1; i < boundary.length; i++) {
            shape.lineTo(boundary[i][0], boundary[i][1]);
        }
        shape.closePath();

        const geom = new THREE.ShapeGeometry(shape);
        geom.rotateX(Math.PI / 2);

        const pos = geom.attributes.position;
        for (let i = 0; i < pos.count; i++) pos.setY(i, this._altitude);

        const mat = new THREE.MeshBasicMaterial({
            colorWrite: false,
            depthWrite: false,
            depthTest: false,
            stencilWrite: true,
            stencilRef: 1,
            stencilFunc: THREE.AlwaysStencilFunc ?? 519,
            stencilZPass: THREE.ReplaceStencilOp ?? 7681,
            stencilFail: THREE.KeepStencilOp ?? 7680,
            stencilZFail: THREE.KeepStencilOp ?? 7680,
            side: THREE.DoubleSide,
        });

        const mesh = new THREE.Mesh(geom, mat);
        mesh.renderOrder = -1000000;
        mesh.frustumCulled = false;
        group.add(mesh);
    }

    this._maskGroup = group;
    this._map.worldGroup.add(group);
    this._map.__hasGapMaskCache = undefined; // сбрасываем кэш

    if (this._debug) console.log(`[Graticule] stencil mask: ${group.children.length} lobes`);
}

/**
 * Контур маски по реально отрисованным линиям сетки: выпуклая оболочка
 * всех мировых точек меридианов/параллелей (x, z). Возвращает null, если
 * линий ещё нет — тогда вызывающий код использует расчётный обход.
 */
private _boundaryFromRenderedLines(): Array<[number, number]> | null {
    const pts: Array<[number, number]> = [];
    for (const info of this._lineInfos) {
        for (const seg of info.segments) {
            for (const p of seg.pts) {
                if (Number.isFinite(p[0]) && Number.isFinite(p[2])) pts.push([p[0], p[2]]);
            }
        }
    }
    if (pts.length < 3) return null;

    // Андрю: выпуклая оболочка (против часовой стрелки).
    pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
        (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower: Array<[number, number]> = [];
    for (const p of pts) {
        while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
            lower.pop();
        }
        lower.push(p);
    }
    const upper: Array<[number, number]> = [];
    for (let i = pts.length - 1; i >= 0; i--) {
        const p = pts[i];
        while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
            upper.pop();
        }
        upper.push(p);
    }
    upper.pop();
    lower.pop();
    const hull = lower.concat(upper);
    return hull.length >= 3 ? hull : null;
}

/** Обход границы лепестка в lon/lat, проекция каждой точки. */
/**
 * Контуры stencil-маски сетки в координатах мира карты (та же геометрия, что у маски;
 * см. _createStencilMask). Точка внутри любого контура видна, вне — нет.
 * Пустой массив — маска отключена, глобус или карта не подключена.
 */
getMaskPolygons(): Array<Array<[number, number]>> {
    if (!this._map || !this._maskEnabled || this._isGlobe()) return [];
    const realLobes = this._getLobes();
    const lobes = realLobes ?? [{ latMin: -90, latMax: 90, lonMin: -180, lonMax: 180 }];
    const rendered = realLobes ? null : this._boundaryFromRenderedLines();
    const polys: Array<Array<[number, number]>> = [];
    for (const lobe of lobes) {
        const boundary = rendered ?? this._sampleLobeBoundary(lobe);
        if (boundary.length >= 3) polys.push(boundary);
    }
    return polys;
}
private _sampleLobeBoundary(lobe: any): Array<[number, number]> {
    const N = 64;
    const pts: Array<[number, number]> = [];
    const EPS = 1e-4;
    const EPS_LON = 1e-4; // Сдвиг для разрыва маски

    const push = (lon: number, lat: number) => {
        const w = this._map.projectSafe([lon, lat], this._crsRaw);
        if (w) pts.push([w[0], w[1]]);
    };

    const latTop = lobe.latMax - (Math.abs(lobe.latMax) >= 90 ? EPS : 0);
    const latBot = lobe.latMin + (Math.abs(lobe.latMin) >= 90 ? EPS : 0);

    // Границы лепестков на долготе ±180 обязаны попасть в свой лепесток:
    // проекция нормализует 180° → -180° (wrap180), и точка уходит в соседний
    // лепесток. Поэтому сдвигаем ОБЕ границы внутрь на EPS_LON — и для глобальных
    // краёв, и для внутренних. Иначе маска шва 180° строится неверно.
    const lonMin = lobe.lonMin + EPS_LON;
    const lonMax = lobe.lonMax - EPS_LON;

    for (let i = 0; i <= N; i++) {
        push(lonMin + (lonMax - lonMin) * (i / N), latTop);
    }
    for (let i = 1; i < N; i++) {
        push(lonMax, latTop + (latBot - latTop) * (i / N));
    }
    for (let i = 0; i <= N; i++) {
        push(lonMax + (lonMin - lonMax) * (i / N), latBot);
    }
    for (let i = 1; i < N; i++) {
        push(lonMin, latBot + (latTop - latBot) * (i / N));
    }
    return pts;
}

private _destroyStencilMask(): void {
    if (!this._maskGroup) return;
    if (this._maskGroup.parent) this._maskGroup.parent.remove(this._maskGroup);
    this._maskGroup.traverse((obj: any) => {
        try { obj.geometry?.dispose(); } catch {}
        try { obj.material?.dispose(); } catch {}
    });
    this._maskGroup = null;
}

    // ── Line2 ──

    private _buildLine2(segments: SampledLine[]): any {
        const group = new THREE.Group();

        if (this._debug) {
            console.log(`[Graticule] _buildLine2 segments=${segments.length}`);
        }

        // Глобус: геометрия режется по горизонту, а не полагается на depthTest.
        // Иначе дальние дуги, выходящие за силуэт диска при наклоне, рисуются
        // фантомно (окклюдер эллипсоида не закрывает их на краю).
        const globe = this._isGlobe();

        for (const seg of segments) {
            const runs: Array<Array<[number, number, number]>> = [];
            let run: Array<[number, number, number]> = [];
            for (const p of seg.pts) {
                const [x, y, z] = p;
                if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)
                    || (globe && this._isPointOccluded(p))) {
                    if (run.length) { runs.push(run); run = []; }
                    continue;
                }
                run.push(p);
            }
            if (run.length) runs.push(run);

            for (const r of runs) {
                if (r.length < 2) continue;
                const flat: number[] = [];
                for (const [x, y, z] of r) flat.push(x, y, z);
                const geom = new LineGeometry();
                geom.setPositions(flat);
                geom.computeBoundingSphere();
                const line = new Line2(geom, this._material);
                line.computeLineDistances();
                line.renderOrder = this._renderOrder;
                line.frustumCulled = true;
                group.add(line);
            }
        }

        if (this._debug) {
            console.log(`[Graticule] _buildLine2 created ${group.children.length} lines`);
        }

        return group;
    }

    /**
     * Глобус: пересобрать геометрию линий, если изменилась маска горизонта.
     * Маска — битовая строка видимости сэмплов; пересборка только при её смене,
     * поэтому плавное вращение без смены видимости почти ничего не стоит.
     */
    private _rebuildVisibleRuns(): void {
        for (const info of this._lineInfos) {
            if (!info.segments.length) continue;
            let mask = '';
            for (const seg of info.segments) {
                for (const p of seg.pts) mask += this._isPointOccluded(p) ? '0' : '1';
                mask += '|';
            }
            if (mask === info.visMask) continue;
            info.visMask = mask;

            if (info.line2) {
                if (info.line2.parent) info.line2.parent.remove(info.line2);
                if (typeof info.line2.traverse === 'function') {
                    info.line2.traverse((obj: any) => { try { obj.geometry?.dispose(); } catch {} });
                }
            }
            info.line2 = this._buildLine2(info.segments);
            info.line2.traverse?.((obj: any) => { obj.renderOrder = this._renderOrder; });
            if (this._linesGroup) this._linesGroup.add(info.line2);
        }
    }

    private _destroyLine(info: LineInfo): void {
        if (!info.line2) return;
        if (info.line2.parent) info.line2.parent.remove(info.line2);
        if (typeof info.line2.traverse === 'function') {
            info.line2.traverse((obj: any) => {
                try { obj.geometry?.dispose(); } catch {}
            });
        } else {
            try { info.line2.geometry?.dispose(); } catch {}
        }
        info.line2 = null;
    }

    // ─────────────────────────────────────────────────────────────────
    // Позиционирование подписей (с учётом сегментов)
    // ─────────────────────────────────────────────────────────────────

    /**
     * Ищет позицию подписи начала/конца линии.
     *
     * 1. Если крайняя точка (start = самая первая точки первого сегмента;
     *    end = самая последняя точка последнего сегмента) видна на экране —
     *    ставим подпись на ней.
     * 2. Иначе ищем первое/последнее пересечение с границей экрана
     *    по сегментам (не переходя «прыжок» между лепестками).
     */
    private _findLineEndLabel(
        info: LineInfo,
        isStart: boolean,
        defaultSide: LabelSide,
        vx: Float64Array,
        vy: Float64Array,
        vz: Float64Array,
        W: number,
        H: number,
        nearZ: number,
        projMatrix: any,
    ): { x: number; y: number; side: LabelSide; isEdge: boolean } | null {
        const M = LABEL_MARGIN;
        const clampX = (x: number) => Math.max(M, Math.min(W - M, x));
        const clampY = (y: number) => Math.max(M, Math.min(H - M, y));
        const tmp = this._tmpVec;

        const projectViewPoint = (x: number, y: number, z: number): { x: number; y: number } | null => {
            tmp.set(x, y, z).applyMatrix4(projMatrix);
            const sx = (tmp.x * 0.5 + 0.5) * W;
            const sy = (-tmp.y * 0.5 + 0.5) * H;
            if (!Number.isFinite(sx) || !Number.isFinite(sy)) return null;
            return { x: sx, y: sy };
        };

        const isEndpointVisible = (idx: number): { x: number; y: number } | null => {
            if (vz[idx] > nearZ) return null;
            // Глобус: конец за горизонтом не считается видимым, даже если попадает в экран.
            if (this._isGlobe() && this._isPointOccluded(pts[idx])) return null;
            const p = projectViewPoint(vx[idx], vy[idx], vz[idx]);
            if (!p) return null;
            if (p.x >= 0 && p.x <= W && p.y >= 0 && p.y <= H) return p;
            return null;
        };

        // Границы сегментов в конкатенированном массиве точек.
        const ranges: Array<[number, number]> = [];
        {
            let idx = 0;
            for (const seg of info.segments) {
                ranges.push([idx, idx + seg.pts.length]);
                idx += seg.pts.length;
            }
        }
        const total = ranges.length ? ranges[ranges.length - 1][1] : 0;
        const pts = info.points3D;

        if (isStart) {
            // Правило 1: начальный конец всей линии виден?
            if (total > 0) {
                const startPt = isEndpointVisible(0);
                if (startPt) {
                    return { x: clampX(startPt.x), y: clampY(startPt.y), side: defaultSide, isEdge: false };
                }
            }
            // Правило 3: первое пересечение с экраном, идя от начала — только
            // внутри сегментов (без «прыжка» между лепестками) и только на видимой стороне.
            for (const [s, e] of ranges) {
                for (let i = s; i < e - 1; i++) {
                    if (this._isGlobe() && (this._isPointOccluded(pts[i]) || this._isPointOccluded(pts[i + 1]))) continue;
                    const hit = this._getClippedSegmentScreenIntersection(
                        vx[i], vy[i], vz[i],
                        vx[i + 1], vy[i + 1], vz[i + 1],
                        W, H, nearZ, projMatrix,
                    );
                    if (hit) {
                        return { x: clampX(hit.x), y: clampY(hit.y), side: hit.edge, isEdge: true };
                    }
                }
            }
        } else {
            // Правило 2: конечный конец всей линии виден?
            if (total > 0) {
                const endPt = isEndpointVisible(total - 1);
                if (endPt) {
                    return { x: clampX(endPt.x), y: clampY(endPt.y), side: defaultSide, isEdge: false };
                }
            }
            // Правило 4: последнее пересечение с экраном, идя от конца —
            // только внутри сегментов (в обратном порядке).
            for (let k = ranges.length - 1; k >= 0; k--) {
                const [s, e] = ranges[k];
                for (let i = e - 2; i >= s; i--) {
                    if (this._isGlobe() && (this._isPointOccluded(pts[i]) || this._isPointOccluded(pts[i + 1]))) continue;
                    const hit = this._getClippedSegmentScreenIntersection(
                        vx[i + 1], vy[i + 1], vz[i + 1],
                        vx[i], vy[i], vz[i],
                        W, H, nearZ, projMatrix,
                    );
                    if (hit) {
                        return { x: clampX(hit.x), y: clampY(hit.y), side: hit.edge, isEdge: true };
                    }
                }
            }
        }

        // Правило 5 (вариант А, только глобус): пересечения с краем нет, но видимая дуга
        // есть — ставим подпись на её видимом конце (ближайшем к нужной стороне).
        if (this._isGlobe()) {
            const scan = isStart
                ? (k: number) => k
                : (k: number) => total - 1 - k;
            for (let k = 0; k < total; k++) {
                const idx = scan(k);
                if (this._isPointOccluded(pts[idx])) continue;
                const p = this._projectPointToScreen(vx[idx], vy[idx], vz[idx], projMatrix, W, H, nearZ);
                if (p) {
                    return { x: p.x, y: p.y, side: defaultSide, isEdge: false };
                }
            }
        }

        // Правило 6: ни край, ни пересечение не найдены.
        return null;
    }

    private _getClippedSegmentScreenIntersection(
        vx1: number, vy1: number, vz1: number,
        vx2: number, vy2: number, vz2: number,
        W: number, H: number,
        nearZ: number,
        projMatrix: any,
    ): { x: number; y: number; edge: LabelSide; t: number } | null {
        if (vz1 > nearZ && vz2 > nearZ) return null;

        let ax = vx1, ay = vy1, az = vz1;
        let bx = vx2, by = vy2, bz = vz2;

        if (az > nearZ) {
            const tNear = (nearZ - az) / (bz - az);
            ax += (bx - ax) * tNear;
            ay += (by - ay) * tNear;
            az = nearZ;
        } else if (bz > nearZ) {
            const tNear = (nearZ - az) / (bz - az);
            bx = ax + (bx - ax) * tNear;
            by = ay + (by - ay) * tNear;
            bz = nearZ;
        }

        const tmp = this._tmpVec;
        tmp.set(ax, ay, az).applyMatrix4(projMatrix);
        const x1 = (tmp.x * 0.5 + 0.5) * W;
        const y1 = (-tmp.y * 0.5 + 0.5) * H;

        tmp.set(bx, by, bz).applyMatrix4(projMatrix);
        const x2 = (tmp.x * 0.5 + 0.5) * W;
        const y2 = (-tmp.y * 0.5 + 0.5) * H;

        if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) {
            return null;
        }

        let minT = Infinity;
        let bestHit: { x: number; y: number; edge: LabelSide; t: number } | null = null;

        const epsT = 1e-7;
        const epsPos = 1e-4;

        const checkHit = (t: number, x: number, y: number, edge: LabelSide) => {
            if (t >= -epsT && t <= 1 + epsT && x >= -epsPos && x <= W + epsPos && y >= -epsPos && y <= H + epsPos) {
                const clampedT = Math.max(0, Math.min(1, t));
                if (clampedT < minT) {
                    minT = clampedT;
                    bestHit = {
                        x: Math.max(0, Math.min(W, x)),
                        y: Math.max(0, Math.min(H, y)),
                        edge,
                        t: clampedT,
                    };
                }
            }
        };

        const dx = x2 - x1;
        const dy = y2 - y1;

        if ((x1 <= 0 && x2 >= 0) || (x1 >= 0 && x2 <= 0)) {
            if (Math.abs(dx) > 1e-12) {
                const t = (0 - x1) / dx;
                checkHit(t, 0, y1 + dy * t, 'left');
            }
        }
        if ((x1 <= W && x2 >= W) || (x1 >= W && x2 <= W)) {
            if (Math.abs(dx) > 1e-12) {
                const t = (W - x1) / dx;
                checkHit(t, W, y1 + dy * t, 'right');
            }
        }
        if ((y1 <= 0 && y2 >= 0) || (y1 >= 0 && y2 <= 0)) {
            if (Math.abs(dy) > 1e-12) {
                const t = (0 - y1) / dy;
                checkHit(t, x1 + dx * t, 0, 'top');
            }
        }
        if ((y1 <= H && y2 >= H) || (y1 >= H && y2 <= H)) {
            if (Math.abs(dy) > 1e-12) {
                const t = (H - y1) / dy;
                checkHit(t, x1 + dx * t, H, 'bottom');
            }
        }

        return bestHit;
    }

    private _ensureScratchCapacity(n: number): void {
        if (this._scratchVx.length < n) {
            const size = Math.max(n, this._scratchVx.length * 2);
            this._scratchVx = new Float64Array(size);
            this._scratchVy = new Float64Array(size);
            this._scratchVz = new Float64Array(size);
        }
    }

    private _updateLabelPositions(_viewport: Viewport): void {
        const map = this._map;
        const camera = map.camera;
        const canvas = map.renderer.domElement;
        const W = canvas.clientWidth;
        const H = canvas.clientHeight;
        const tmp = this._tmpVec;

        const mvMatrix = this._mvMatrix.multiplyMatrices(
            camera.matrixWorldInverse,
            map.worldGroup.matrixWorld,
        );
        const projMatrix = camera.projectionMatrix;
        const isOrtho = !!camera.isOrthographicCamera;
        const nearZ = isOrtho ? Infinity : -Math.max(1e-4, camera.near || 0.1);

        const silVisible = this._isGlobe() && this._silhouetteVisible(mvMatrix, projMatrix, W, H, nearZ);

        for (const info of this._lineInfos) {
            const pts = info.points3D;

            // Глобус, края не видны: меридианы — как на плоской карте (сверху/снизу).
            // Экваторный якорь отключаем, чтобы сработала плоская ветка _findLineEndLabel.
            if (this._isGlobe() && info.kind === 'meridian') {
                for (const lbl of info.labels) {
                    if (silVisible) {
                        if (lbl.side === 'bottom') lbl.anchorIdx = Math.floor(SAMPLE_COUNT / 2);
                        else lbl.anchorIdx = undefined;
                    } else {
                        lbl.anchorIdx = undefined;
                    }
                }
            }

            // Глобус, края видны: параллели подписываются снаружи силуэта.
            // Глобус, края не видны (диск заполняет экран): как на плоской карте — подпись
            // в точке пересечения линии с краем экрана (ветка _findLineEndLabel ниже).
            if (this._isGlobe() && info.kind === 'parallel' && pts.length >= 2 && this._silhouetteVisible(mvMatrix, projMatrix, W, H, nearZ)) {
                this._assignParallelSilhouetteAnchors(info, pts, mvMatrix, projMatrix, W, H, nearZ);
                continue;
            }

            if (pts.length < 2) {
                for (const lbl of info.labels) {
                    lbl.visibleOnScreen = false;
                    lbl.screenPos = null;
                }
                continue;
            }

            const n = pts.length;
            this._ensureScratchCapacity(n);
            const vx = this._scratchVx;
            const vy = this._scratchVy;
            const vz = this._scratchVz;

            for (let i = 0; i < n; i++) {
                const [px, py, pz] = pts[i];
                tmp.set(px, py, pz).applyMatrix4(mvMatrix);
                vx[i] = tmp.x;
                vy[i] = tmp.y;
                vz[i] = tmp.z;
            }

            for (const lbl of info.labels) {
                // Глобус с явным якорем: подпись садится на выбранную точку линии.
                if (this._isGlobe() && lbl.anchorIdx !== undefined) {
                    const idx = lbl.anchorIdx;
                    const occluded = this._isPointOccluded(pts[idx]);
                    const sp = occluded ? null : this._projectPointToScreen(vx[idx], vy[idx], vz[idx], projMatrix, W, H, nearZ);
                    if (sp) {
                        lbl.screenPos = { x: sp.x, y: sp.y };
                        lbl.renderSide = lbl.side;
                        lbl.visibleOnScreen = true;
                    } else {
                        lbl.screenPos = null;
                        lbl.visibleOnScreen = false;
                    }
                    continue;
                }

                const res = this._findLineEndLabel(
                    info,
                    lbl.isStart,
                    lbl.side,
                    vx, vy, vz,
                    W, H,
                    nearZ,
                    projMatrix,
                );

                // Видимость решает _findLineEndLabel: он уже отбрасывает невидимые точки
                // (правила 3–5), поэтому здесь отдельную проверку конца линии не делаем.
                if (res && (!res.isEdge || this._labelSides.has(res.side))) {
                    lbl.screenPos = { x: res.x, y: res.y };
                    lbl.renderSide = res.side;
                    lbl.visibleOnScreen = true;
                } else {
                    lbl.screenPos = null;
                    lbl.visibleOnScreen = false;
                }
            }
        }
    }

    private _updateLabelsInTextManager(): void {
        const tm = this._map?.textManager;
        if (!tm) return;

        const z = this._map.continuousZoom;
        const show = this._showLabels && z >= this._labelMinZoom && z <= this._labelMaxZoom;

        if (!show) {
            if (this._lastActiveLabelIds !== null) {
                try { tm.pruneStaleLabels(new Set(), this, { fade: false }); } catch {}
                this._lastActiveLabelIds = null;
            }
            return;
        }

        const activeIds = new Set<string>();
        const sources: Array<{ id: string; source: GridLabelSource }> = [];
        for (const info of this._lineInfos) {
            for (const lbl of info.labels) {
                activeIds.add(lbl.stableId);
                sources.push({ id: lbl.stableId, source: lbl.source });
            }
        }

        if (this._lastActiveLabelIds !== null && this._setsEqual(this._lastActiveLabelIds, activeIds)) {
            return;
        }

        try {
            tm.pruneStaleLabels(activeIds, this, { fade: false });
        } catch (e) { console.warn(e); }

        for (const { id, source } of sources) {
            const existing = tm._labelsById ? tm._labelsById.get(id) : null;
            if (existing) {
                if (existing.source === source && !existing.removing && !existing.fadingOut) {
                    continue;
                }
                try { tm.removeLabel?.(id); } catch {}
                try { tm._labelsById.delete(id); } catch {}
            }
            try { tm.addLabel(source, id, this); }
            catch (e) { console.warn(e); }
        }

        this._lastActiveLabelIds = activeIds;
    }

    private _setsEqual(a: Set<string>, b: Set<string>): boolean {
        if (a.size !== b.size) return false;
        for (const v of a) if (!b.has(v)) return false;
        return true;
    }

    // ─────────────────────────────────────────────────────────────────
    // Публичный API: точки сетки
    // ─────────────────────────────────────────────────────────────────

    getPoints(options: GetPointsOptions = {}): GraticulePoint[] {
        const includeIntersections = options.includeIntersections ?? true;
        const includeEdges = options.includeEdges ?? true;
        const visibleOnly = options.visibleOnly ?? true;
        const sides: LabelSide[] = options.sides
            ?? ['top', 'bottom', 'left', 'right'];

        const result: GraticulePoint[] = [];
        if (!this._map || !this._lineInfos.length) return result;

        const map = this._map;
        const camera = map.camera;
        const canvas = map.renderer.domElement;
        const W = canvas.clientWidth;
        const H = canvas.clientHeight;
        const wgMatrix = map.worldGroup.matrixWorld;
        const mvMatrix = this._mvMatrix.multiplyMatrices(
            camera.matrixWorldInverse,
            wgMatrix,
        );
        const projMatrix = camera.projectionMatrix;
        const isOrtho = !!camera.isOrthographicCamera;
        const nearZ = isOrtho ? Infinity : -Math.max(1e-4, camera.near || 0.1);
        const tmp = new THREE.Vector3();

        const onScreen = (x: number, y: number, z: number): boolean => {
            tmp.set(x, y, z).applyMatrix4(mvMatrix);
            if (tmp.z > nearZ) return false;
            tmp.applyMatrix4(projMatrix);
            const px = (tmp.x * 0.5 + 0.5) * W;
            const py = (-tmp.y * 0.5 + 0.5) * H;
            return px >= -1 && px <= W + 1 && py >= -1 && py <= H + 1;
        };

        // ── 1. Пересечения ──
        if (includeIntersections) {
            const meridians: LineInfo[] = [];
            const parallels: LineInfo[] = [];
            for (const info of this._lineInfos) {
                (info.kind === 'meridian' ? meridians : parallels).push(info);
            }

            for (const m of meridians) {
                for (const p of parallels) {
                    const w2 = map.projectSafe([m.value, p.value], this._crsRaw);
                    if (!w2) continue;
                    const world: [number, number, number] =
                        [w2[0], this._altitude, w2[1]];
                    if (visibleOnly && !onScreen(world[0], world[1], world[2])) continue;
                    result.push({
                        id: `${m.stableId}×${p.stableId}`,
                        kind: 'intersection',
                        crs: [m.value, p.value],
                        world,
                        meridianId: m.stableId,
                        parallelId: p.stableId,
                    });
                }
            }
        }

        // ── 2. Точки на краях ──
        // Каждый сегмент обрабатываем отдельно: между лепестками нет
        // реального «отрезка», по которому можно было бы искать пересечение.
        if (includeEdges) {
            const CAP = SAMPLE_COUNT + 2;
            const sx  = new Float64Array(CAP);
            const sy  = new Float64Array(CAP);
            const vis = new Uint8Array(CAP);

            for (const info of this._lineInfos) {
                for (let segIdx = 0; segIdx < info.segments.length; segIdx++) {
                    const seg = info.segments[segIdx];
                    const pts = seg.pts;
                    const crsS = seg.crs;
                    if (pts.length < 2 || crsS.length !== pts.length) continue;
                    const n = pts.length;
                    if (n > CAP) continue;

                    for (let i = 0; i < n; i++) {
                        const [px, py, pz] = pts[i];
                        tmp.set(px, py, pz).applyMatrix4(mvMatrix);
                        vis[i] = tmp.z <= nearZ ? 1 : 0;
                        tmp.applyMatrix4(projMatrix);
                        sx[i]  = (tmp.x * 0.5 + 0.5) * W;
                        sy[i]  = (-tmp.y * 0.5 + 0.5) * H;
                    }

                    for (const side of sides) {
                        const crossings = this._findEdgeCrossings(
                            side, sx, sy, vis, n, W, H,
                        );
                        for (const cr of crossings) {
                            const iA = cr.segment, iB = iA + 1, t = cr.t;
                            const pA = pts[iA], pB = pts[iB];
                            const cA = crsS[iA], cB = crsS[iB];

                            const world: [number, number, number] = [
                                pA[0] + (pB[0] - pA[0]) * t,
                                pA[1] + (pB[1] - pA[1]) * t,
                                pA[2] + (pB[2] - pA[2]) * t,
                            ];
                            const crs: [number, number] = [
                                cA[0] + (cB[0] - cA[0]) * t,
                                cA[1] + (cB[1] - cA[1]) * t,
                            ];

                            if (visibleOnly && !onScreen(world[0], world[1], world[2])) continue;

                            result.push({
                                id: `${info.stableId}:${segIdx}:${side}:${iA}:${t.toFixed(4)}`,
                                kind: 'edge',
                                crs,
                                world,
                                edge: side,
                                lineId: info.stableId,
                                lineKind: info.kind,
                            });
                        }
                    }
                }
            }
        }

        return result;
    }

    getPointsMap(options: GetPointsOptions = {}): Map<string, GraticulePoint> {
        const out = new Map<string, GraticulePoint>();
        for (const p of this.getPoints(options)) {
            out.set(`${p.crs[0]},${p.crs[1]}`, p);
        }
        return out;
    }

    // ── Хелпер: все пересечения с ребром ──

    private _findEdgeCrossings(
        side: LabelSide,
        sx: Float64Array,
        sy: Float64Array,
        vis: Uint8Array,
        n: number,
        W: number,
        H: number,
    ): EdgeCrossing[] {
        const out: EdgeCrossing[] = [];

        if (side === 'top' || side === 'bottom') {
            const edgeY = side === 'top' ? 0 : H;
            for (let i = 0; i < n - 1; i++) {
                if (!vis[i] || !vis[i + 1]) continue;
                const y1 = sy[i], y2 = sy[i + 1];
                const crosses = (y1 >= edgeY && y2 < edgeY)
                             || (y1 <  edgeY && y2 >= edgeY);
                if (!crosses) continue;
                const t = (edgeY - y1) / (y2 - y1);
                const x = sx[i] + (sx[i + 1] - sx[i]) * t;
                if (x < 0 || x > W) continue;
                out.push({ segment: i, t });
            }
        } else {
            const edgeX = side === 'left' ? 0 : W;
            for (let i = 0; i < n - 1; i++) {
                if (!vis[i] || !vis[i + 1]) continue;
                const x1 = sx[i], x2 = sx[i + 1];
                const crosses = (x1 >= edgeX && x2 < edgeX)
                             || (x1 <  edgeX && x2 >= edgeX);
                if (!crosses) continue;
                const t = (edgeX - x1) / (x2 - x1);
                const y = sy[i] + (sy[i + 1] - sy[i]) * t;
                if (y < 0 || y > H) continue;
                out.push({ segment: i, t });
            }
        }

        return out;
    }

    // ─────────────────────────────────────────────────────────────────
    // Форматирование
    // ─────────────────────────────────────────────────────────────────

    private _formatLabel(value: number, isLat: boolean, step: number, isGeo: boolean): string {
        if (!isGeo) return this._formatLinear(value, step);

        const abs = Math.abs(value);
        const dir = isLat
            ? (value > 0 ? 'С' : value < 0 ? 'Ю' : '')
            : (value > 0 ? 'В' : value < 0 ? 'З' : '');

        if (value === 0) return '0°';

        if (step >= 1) {
            const d = Math.round(abs);
            return dir ? `${d}°` : `${d}°`;
        }
        if (step >= 1 / 60 - 1e-12) {
            const deg = Math.floor(abs);
            const min = Math.round((abs - deg) * 60);
            if (min === 60) return dir ? `${deg + 1}°${dir}` : `${deg + 1}°`;
            if (deg === 0)  return dir ? `${min}'${dir}`     : `${min}'`;
            if (min === 0)  return dir ? `${deg}°${dir}`     : `${deg}°`;
            return dir ? `${deg}°${min}'${dir}` : `${deg}°${min}'`;
        }
        const deg = Math.floor(abs);
        const mFull = (abs - deg) * 60;
        const min = Math.floor(mFull);
        let sec = Math.round((mFull - min) * 60);
        if (sec === 60) { sec = 0; }
        if (deg === 0 && min === 0) return dir ? `${sec}"${dir}` : `${sec}"`;
        if (deg === 0) return dir ? `${min}'${sec}"${dir}` : `${min}'${sec}"`;
        if (sec === 0 && min === 0) return dir ? `${deg}°${dir}` : `${deg}°`;
        return dir ? `${deg}°${min}'${sec}"${dir}` : `${deg}°${min}'${sec}"`;
    }

    private _formatLinear(value: number, step: number): string {
        if (step >= 1000) return `${(value / 1000).toFixed(0)}km`;
        if (step >= 1) return `${Math.round(value)}m`;
        if (step >= 0.1) return `${value.toFixed(1)}m`;
        return `${value.toFixed(2)}m`;
    }



// ── Новый внутренний метод: только сборка FeatureCollection ──
private _buildFeatureCollection(
    options: GraticuleExportOptions & { writeCrsMember?: boolean } = {},
): any {
    if (!this._map) throw new Error('[Graticule] Cannot export: map is not attached');

    const gridCrsCode = options.gridCrs ?? this._crsCode;
    const gridCrsRaw  = Projections.getRaw(gridCrsCode);
    if (!gridCrsRaw) throw new Error(`[Graticule] Unknown gridCrs: ${gridCrsCode}`);
    const isGeo = !!gridCrsRaw.isGeographic;

    let stepLat = options.stepLat ?? (this._currentStepLat > 0 ? this._currentStepLat : 10);
    let stepLon = options.stepLon ?? (this._currentStepLon > 0 ? this._currentStepLon : 10);
    if (!(stepLat > 0)) stepLat = 10;
    if (!(stepLon > 0)) stepLon = 10;

    let minLon = -180, maxLon = 180, minLat = -90, maxLat = 90;
    if (options.extent) [minLon, minLat, maxLon, maxLat] = options.extent;

    const N = Math.max(2, options.samplesPerLine ?? 64);
    const features: any[] = [];

    // По умолчанию — проекция карты, как и у SpatialObject.download()
    const targetCrsCode = options.targetCrs
        ?? ((this._map.projection as any)?.code as string | undefined)
        ?? 'EPSG:4326';
    const isLocal = targetCrsCode === 'local';
           const targetCrsRaw = isLocal
            ? Projections.getRaw((this._map.projection as any)?.code ?? gridCrsCode)
            : Projections.getRaw(targetCrsCode);
    if (!targetCrsRaw) throw new Error(`[Graticule] Unknown targetCrs: ${targetCrsCode}`);

    const project = (lon: number, lat: number): [number, number] | null => {
        if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
        if (Math.abs(lon) > 180.0001 || Math.abs(lat) > 90.0001) return null;
        let out: number[] | null = null;
        try {
            if (gridCrsRaw.isGeographic) {
                out = targetCrsRaw.fromLonLat([lon, lat]);
            } else {
                const gc = gridCrsRaw.fromLonLat([lon, lat]);
                if (!gc || !Number.isFinite(gc[0]) || !Number.isFinite(gc[1])) return null;
                out = (targetCrsRaw === gridCrsRaw) ? gc : gridCrsRaw.convertTo(targetCrsRaw, gc);
            }
        } catch { return null; }
        if (!out || !Number.isFinite(out[0]) || !Number.isFinite(out[1])) return null;
        return [out[0], out[1]];
    };

    const buildLine = (
        kind: 'meridian' | 'parallel',
        value: number,
        start: number,
        end: number,
        isLon: boolean,
    ) => {
        const coords: number[][] = [];
        const stepSize = (end - start) / N;
        const flush = () => {
            if (coords.length >= 2) {
                features.push({
                    type: 'Feature',
                    properties: {
                        kind,
                        value,
                        gridCrs: gridCrsCode,
                        label: this._formatLabel(
                            value, !isLon,
                            isLon ? stepLon : stepLat,
                            isGeo,
                        ),
                    },
                    geometry: { type: 'LineString', coordinates: coords.slice() },
                });
            }
            coords.length = 0;
        };
        for (let i = 0; i <= N; i++) {
            const v = start + stepSize * i;
            const lon = isLon ? value : v;
            const lat = isLon ? v : value;
            const p = project(lon, lat);
            if (p) coords.push(p);
            else  flush();
        }
        flush();
    };

    const startLon = Math.ceil(minLon / stepLon - 1e-9) * stepLon;
    for (let lon = startLon; lon <= maxLon + stepLon * 1e-6; lon += stepLon) {
        const v = Math.abs(lon) < stepLon * 1e-9 ? 0 : lon;
        buildLine('meridian', v, minLat, maxLat, true);
    }
    const startLat = Math.ceil(minLat / stepLat - 1e-9) * stepLat;
    for (let lat = startLat; lat <= maxLat + stepLat * 1e-6; lat += stepLat) {
        const v = Math.abs(lat) < stepLat * 1e-9 ? 0 : lat;
        buildLine('parallel', v, minLon, maxLon, false);
    }

            const manual = options.unitScale;
        const unitScale = resolveUnitScale(targetCrsRaw as unknown as CrsLike, options);
        if (unitScale !== 1) {
            for (const f of features) f.geometry = scaleGeometry(f.geometry, unitScale);
        }

        const fc: any = { type: 'FeatureCollection', features };
        if (unitScale !== 1) {
            fc.unitScale = unitScale;
            fc.sourceCrs = targetCrsCode;
        }


    if (options.writeCrsMember !== false) {
        if (isLocal) {
            fc.crs = {
                type: 'name',
                properties: {
                    name:
                        `ENGCRS["Local Cartesian (World Units)",` +
                        `EDATUM["Unknown engineering datum"],` +
                        `CS[Cartesian,2],` +
                        `AXIS["(E)",east,ORDER[1],LENGTHUNIT["metre",1]],` +
                        `AXIS["(N)",north,ORDER[2],LENGTHUNIT["metre",1]]]`,
                },
            };
        } else {
           const m    = targetCrsCode.match(/^EPSG:(\d+)$/i);
                const name = m
                    ? `urn:ogc:def:crs:EPSG::${m[1]}`
                    : (unitScale !== 1
                        ? engineeringCrsWkt(`${targetCrsCode} (metres)`)
                        : targetCrsCode);
                fc.crs = { type: 'name', properties: { name } };
        }
    }

    return fc;
}

// ── Старый API: строка ──
toGeoJSON(options: GraticuleExportOptions = {}): string {
    return JSON.stringify(this._buildFeatureCollection(options));
}

// ── Новый единый API ──
async download(options: GraticuleDownloadOptions = {}): Promise<void> {
    if (!this._map) throw new Error('[Graticule] Cannot export: map is not attached');

    const fc = this._buildFeatureCollection(options);

    // downloader есть у карты; fallback — на случай, если понадобится
    // использовать Graticule вне карты (сейчас невозможно, но на будущее).
    const downloader = this._map.downloader;
    await downloader.downloadCollection(fc, {
        format:   options.format,
        filename: options.filename ?? 'graticule',
    });
}

// ── Обратная совместимость ──
async downloadGeoJSON(
    options: GraticuleExportOptions = {},
    filename?: string,
): Promise<void> {
    return this.download({ ...options, format: 'geojson', filename });
}

    

}

// ─────────────────────────────────────────────────────────────────────
// Утилиты
// ─────────────────────────────────────────────────────────────────────

function concatSegmentsPts(segments: SampledLine[]): Array<[number, number, number]> {
    const out: Array<[number, number, number]> = [];
    for (const seg of segments) for (const p of seg.pts) out.push(p);
    return out;
}

function concatSegmentsCrs(segments: SampledLine[]): Array<[number, number]> {
    const out: Array<[number, number]> = [];
    for (const seg of segments) for (const p of seg.crs) out.push(p);
    return out;
}

/**
 * Проверяет, полностью ли отрезок [lo, hi] покрыт объединением ranges.
 * Используется для отсева дублирующихся лепестков.
 */
function _isRangeCovered(lo: number, hi: number, ranges: Array<[number, number]>): boolean {
    if (lo >= hi) return true;
    const relevant = ranges
        .filter(([a, b]) => b > lo && a < hi)
        .sort((a, b) => a[0] - b[0]);
    let cur = lo;
    for (const [a, b] of relevant) {
        if (a > cur) return false;
        if (b > cur) cur = b;
        if (cur >= hi) return true;
    }
    return cur >= hi;
}

function round6(v: number): number {
    return Math.round(v * 1e6) / 1e6;
}

function computeRoundness(value: number, step: number, isGeo: boolean): number {
    const absV = Math.abs(value);
    const eps  = Math.max(step * 1e-6, 1e-9);

    if (absV < eps) return 1000;
    if (isGeo && absV >= 179.999) return 999;

    if (isGeo) {
        const nice = [90, 60, 45, 30, 20, 15, 10, 5, 2, 1];
        for (let i = 0; i < nice.length; i++) {
            const d = nice[i];
            if (d < step * 0.999) continue;
            const rem = absV % d;
            if (rem < eps || d - rem < eps) {
                return 900 - i * 50;
            }
        }
        return 100;
    }

    const mag = Math.pow(10, Math.floor(Math.log10(Math.max(absV, step))));
    const niceLinear = [mag * 10, mag * 5, mag * 2, mag];
    for (let i = 0; i < niceLinear.length; i++) {
        const d = niceLinear[i];
        if (d < step * 0.999) continue;
        const rem = absV % d;
        if (rem < eps || d - rem < eps) {
            return 900 - i * 100;
        }
    }
    return 100;
}