/** Polyline — полилиния (Line2) с высотами узлов, видимостью по зуму и подписью. */

import { Projections } from './Projections.js';
import { THREE, Line2, LineMaterial, LineGeometry } from './js_TP/tpb.js';
import { SpatialObject, ZoomInterpolation, SpatialPosition, NormalizedPosition } from './SpatialObject.js';
import type {
    GeoJSONExportable,
    GeoJSONGeometry,
    CrsLike,
} from './GeoJSONExportable.js';
import { douglasPeuckerIndices, simplifyRingIndices } from './Simplify.js';
import { applyGapMaskToMaterial } from './PolygonUtils.js';
import { VectorLineLabelSource } from './LineLabelSource.js';

/**
 * Порядок отрисовки полилиний: выше всех полигонов (POLYGON_RENDER_ORDER: 900–903),
 * ниже подписей. Единая точка, чтобы не разъезжались значения.
 */
export const POLYLINE_RENDER_ORDER = 950;
import { pathLength, type LonLat as GeoLonLat } from './Geodesy.js';

export type LonLat = [number, number];
export type PolylinePosition = SpatialPosition;
export type PolylineTitleAlignH = 'left' | 'center' | 'right';
export type PolylineTitleAlignV = 'top' | 'middle' | 'center' | 'bottom';
export type PolylineTitlePlacement = 'center' | 'along';
export type PolylineAltitudeMode = 'clampToGround' | 'absolute';
export type LineDasharray = [number, number] | number;


export interface PolylineOptions {
    positions: PolylinePosition[];
    crs?: string;
    /** Цвет линии. Допускается также `stroke` (алиас). */
    color?: string | number;
    /** Алиас `color` для линий. */
    stroke?: string | number;
    opacity?: number;
    width?: number;
    altitudeMode?: PolylineAltitudeMode;
    altitude?: number;
    /** @deprecated Используйте `altitude`. */
    altitudeOffset?: number;
    minZoom?: number;
    maxZoom?: number;
    depthTest?: boolean;
    depthWrite?: boolean;
    heightUpdateInterval?: number;
    title?: string;
    titleOffset?: [number, number];
    titleAlign?: PolylineTitleAlignH;
    titleStyle?: Record<string, string | number>;
    titleCaps?: boolean;
    titleMinZoom?: number;
    titleMaxZoom?: number;
    titlePlacement?: PolylineTitlePlacement;
    titleVerticalAlign?: PolylineTitleAlignV;
    titleAllowOverflow?: boolean;
    titlePriority?: number;
    tooltip?: string;
    onClick?: (event: MouseEvent, polyline: Polyline) => void;
    onHover?: (hovered: boolean) => void;
    properties?: Record<string, any>;
    userData?: Record<string, any>;
    /** `[dash, gap]` в world-метрах, либо число (`[n, n]`). */
    lineDasharray?: LineDasharray;
    lineDashOffset?: number;
    zoomInterpolate?: ZoomInterpolation | null;

    simplify?: boolean;
    simplifyTolerance?: number;
    simplifyZoomBucket?: number;
}

const REBUILD_DEBOUNCE_MS = 60;

interface BoundingCache {
    cx: number; cy: number; cz: number; r: number;
}

interface SimplifiedLineData {
    abs: [number, number][];
    nodeH: number[];
    /** lon/lat вершин (для глобуса); синхронно с abs/nodeH, может отсутствовать. */
    lonLat?: Array<[number, number] | null>;
}

export class Polyline extends SpatialObject implements GeoJSONExportable {
    // ── Данные ──
    private _positions: PolylinePosition[];
    private _crsCode: string | null;
    private _crs: any | null;
    /** Кэш геодезической длины, м; сбрасывается при смене позиций. */
    private _lengthCache: number | null = null;

    // ── Оформление ──
    private _color: string | number;
    private _opacity: number;
    private _width: number;
    private _altitudeMode: PolylineAltitudeMode;
    private _depthTest: boolean;
    private _depthWrite: boolean;
    private _depthFlagsExplicit: boolean = false;
    private _lineDasharray: LineDasharray | null = null;
    private _lineDashOffset: number = 0;

    // ── Высоты ──
    private _heightUpdateInterval: number;
    private _lastHeightUpdateTime = 0;
    private _heightsFinalized = false;
    private _absPositions: Array<[number, number]> = [];
    private _nodeHeights: number[] = [];
    /** lon/lat текущих (после упрощения) вершин — для размещения на глобусе. */
    private _vertexLonLat: Array<[number, number] | null> = [];
    /** Время последнего пересчёта подписи (для ограничения частоты). */
    private _labelLastCompute = 0;
    /** Сигнатура входов подписи: при неизменной — пересчёт пропускается. */
    private _labelSig: {
        camX: number; camY: number; camZ: number;
        qx: number; qy: number; qz: number; qw: number;
        wgX: number; wgY: number; wgZ: number;
        geom: any;
    } | null = null;
    /** Мировые точки вершин на глобусе (для подписей); null — плоский режим. */
    private _globeWorldPoints: Array<{ x: number; y: number; z: number }> | null = null;
    private _cachedHeights: number[] | null = null;

    // ── LOD ──
    private _simplify = true;
    private _simplifyTolerance = 0.5;
    private _simplifyZoomBucket = 1;
    private _simplifyCache = new Map<number, SimplifiedLineData>();
    private _fullLineData: SimplifiedLineData | null = null;
    private _currentSimplifyBucket = -1;
    private _pendingBucket = -1;
    private _rebuildTimer: ReturnType<typeof setTimeout> | null = null;
    private _pendingRebuild = false;

    // ── Кэши / перфоманс ──
    private _projectedCache: [number, number][] | null = null;
    private _normalizedCache: NormalizedPosition[] | null = null;
    private _positionsDirty = true;
    private _bsCache: BoundingCache | null = null;

    /** Локальный origin геометрии (Float32-точность); считается один раз от полного набора вершин. */
    private _localOrigin = new THREE.Vector3(0, 0, 0);
    private _localOriginValid = false;

    // ── Подпись ──
    private _titlePlacement: PolylineTitlePlacement;
    private _titleVerticalAlign: PolylineTitleAlignV;
    private _labelT = 0.5;
    private _labelPrefixSums: number[] | null = null;

    private _tmpLabelWorld = new THREE.Vector3();
    private _tmpLabelScreen = new THREE.Vector3();
    private _tmpLabelScreen2 = new THREE.Vector3();

    private _screenData: {
        points3D: any[] | null;
        segLengths: number[] | null;
        totalLen: number;
        visibleInterval: { min: number; max: number } | null;
        camera: any;
        map: any;
        valid: boolean;
    } = {
        points3D: null, segLengths: null, totalLen: 0,
        visibleInterval: null, camera: null, map: null, valid: false,
    };

    // ── 3D-объекты ──
    private _line: any = null;
    private _material: any = null;
    private _geometry: any = null;

    // ── Интерактив ──
    private _unregisterInteraction: (() => void) | null = null;

    constructor(options: PolylineOptions) {
        super();

        if (options.zoomInterpolate) this.setZoomInterpolations(options.zoomInterpolate);
        this._properties = options.properties ?? {};
        this._userData = options.userData ?? {};
        if (!options.positions?.length || options.positions.length < 2) {
            throw new Error('Polyline: options.positions required, at least 2 points');
        }

        this._positions = options.positions;
        this._simplify = options.simplify ?? true;
        this._simplifyTolerance = options.simplifyTolerance ?? 0.5;
        this._simplifyZoomBucket = options.simplifyZoomBucket ?? 1;
        this._crsCode = options.crs ?? null;
       this._crs = this._crsCode ? Projections.get(this._crsCode) : null;

        this._color = options.color ?? options.stroke ?? '#3388ff';
        this._opacity = options.opacity ?? 1;
        this._width = options.width || 2;
        this._altitudeMode = options.altitudeMode ?? 'clampToGround';
        this._altitude = options.altitude ?? options.altitudeOffset ?? 0;
        this._lineDasharray = options.lineDasharray ?? null;
        this._lineDashOffset = options.lineDashOffset ?? 0;
        this._minZoom = options.minZoom ?? -Infinity;
        this._maxZoom = options.maxZoom ?? Infinity;
        this._depthTest = options.depthTest ?? false;
        this._depthWrite = options.depthWrite ?? false;
        // true, если depthTest/depthWrite заданы пользователем явно (тогда не трогаем).
        this._depthFlagsExplicit = options.depthTest !== undefined || options.depthWrite !== undefined;

        this._heightUpdateInterval = options.heightUpdateInterval ?? 500;

        this._title = options.title ?? '';
        this._titleAlign = options.titleAlign ?? 'center';
        this._titleStyle = options.titleStyle ?? {};
        this._titleCaps = options.titleCaps ?? null;
        this._titleMinZoom = options.titleMinZoom ?? -Infinity;
        this._titleMaxZoom = options.titleMaxZoom ?? Infinity;
        this._titlePlacement = options.titlePlacement ?? 'center';
        this._titleVerticalAlign = options.titleVerticalAlign ?? 'center';
        this._userTitleOffset = options.titleOffset
            ? [options.titleOffset[0], options.titleOffset[1]]
            : null;
        this._titleAllowOverflow = options.titleAllowOverflow ?? false;
        this._titlePriority = options.titlePriority ?? 0;
        this._resolveTitleOffset();

        this._tooltipText = options.tooltip ?? '';
        this._onClick = options.onClick ?? null;
        this._onHover = options.onHover ?? null;
    }

    // =================================================================
    // Хуки SpatialObject
    // =================================================================

    protected _onAttached(map: any): void {
        this._crs = this._crsCode ? Projections.get(this._crsCode) : map.inputCRS;

        // Глобус: включаем проверку глубины, чтобы эллипсоидный окклюдер
        // (WorldSurface.createOccluder, depth-only) закрывал обратную сторону.
        // Без этого линия рисуется поверх окклюдера. Явные флаги пользователя не трогаем.
        // Глобус: без depth-теста и записи глубины — линия всегда поверх полигонов
        // (порядок задаёт renderOrder). Окклюзию за горизонтом проверяем в _update.
        if (map.globe === true && !this._depthFlagsExplicit) {
            this._depthTest = false;
            this._depthWrite = false;
        }

        this._projectedCache = null;
        this._normalizedCache = null;
        this._fullLineData = null;
        this._simplifyCache.clear();
        this._localOriginValid = false;
        this._ensureLocalOrigin();

        if (this._rebuildTimer) {
            clearTimeout(this._rebuildTimer);
            this._rebuildTimer = null;
        }
        this._pendingBucket = -1;
        this._pendingRebuild = false;

        this._geometry = new LineGeometry();
        const canvas = map.renderer.domElement;
        this._material = new LineMaterial({
            color: this._color,
            linewidth: this._width,
            opacity: this._opacity,
            // transparent всегда: прозрачная очередь рисуется ПОСЛЕ непрозрачных полигонов
            // (очередь важнее renderOrder), поэтому линии гарантированно поверх полигонов.
            transparent: true,
            depthTest: this._depthTest,
            depthWrite: this._depthWrite,
            resolution: new THREE.Vector2(canvas.width, canvas.height),
            ...this._computeDashUniforms(),
        });
        
  
        applyGapMaskToMaterial(this._material, map); 
        
        this._line = new Line2(this._geometry, this._material);
        this._line.position.copy(this._localOrigin);
        // Явный порядок: полилинии строго поверх полигонов (их renderOrder 900–903).
        this._line.renderOrder = POLYLINE_RENDER_ORDER;
        map.worldGroup.add(this._line);

        const initialBucket = this._simplify
            ? Math.floor(map.currentDiscreteZoom / this._simplifyZoomBucket)
            : -1;
        this._doRebuildForBucket(initialBucket);

        this._registerInteraction(map);
        this._isVisible = false;
    }

    protected _teardown(): void {
        if (this._rebuildTimer) {
            clearTimeout(this._rebuildTimer);
            this._rebuildTimer = null;
        }
        this._pendingBucket = -1;
        this._pendingRebuild = false;

        if (this._unregisterInteraction) {
            this._unregisterInteraction();
            this._unregisterInteraction = null;
        }
        if (this._line) {
            this._line.parent?.remove(this._line);
            this._geometry?.dispose();
            this._material?.dispose();
            this._line = null;
            this._geometry = null;
            this._material = null;
        }
        this._crs = null;
        this._screenData.valid = false;
        this._screenData.points3D = null;
        this._screenData.segLengths = null;
        this._screenData.map = null;
        this._screenData.camera = null;
        this._labelPrefixSums = null;
        this._projectedCache = null;
        this._normalizedCache = null;
        this._fullLineData = null;
        this._simplifyCache.clear();
        this._currentSimplifyBucket = -1;
        this._absPositions = [];
        this._nodeHeights = [];
        this._cachedHeights = null;
        this._heightsFinalized = false;
        this._positionsDirty = true;
        this._bsCache = null;
        this._localOriginValid = false;
    }

    protected _applyHidden(): void {
        if (this._line) this._line.visible = false;
        this._screenData.valid = false;
        this._labelPrefixSums = null;
    }

    protected _onTooltipChanged(): void {
        if (this._map) this._registerInteraction(this._map);
    }

    protected _onAltitudeChanged(): void {
        this._cachedHeights = null;
        this._heightsFinalized = false;
        this._lastHeightUpdateTime = 0;
        this._screenData.valid = false;
        this._labelPrefixSums = null;
        this._positionsDirty = true;
        this._bsCache = null;
    }

    getLabelType(): 'line' { return 'line'; }

    /**
     * Подпись вдоль линии (titlePlacement 'along') — тот же механизм, что у векторных
     * тайлов: VectorLineLabelSource (буквы по кривой, выбор позиции по коллизиям).
     * Регистрируем не самого Polyline, а источник с геометрией линии в координатах
     * worldGroup. Для 'center' остаётся обычная точечная подпись.
     */
    _makeAlongLabelSource(): any | null {
        const map = this._map;
        if (!map || !this._title) return null;
        const pts = this._absPositions;
        if (!pts || pts.length < 2) return null;
        // Группа-«пустышка» с нулевым смещением: точки уже относительно worldGroup.
        const group = { position: { x: 0, y: 0, z: 0 } };
        const self = this;
        // Точки читаются лениво, при каждом обращении: геометрия Polyline меняется
        // при зуме (упрощение) и при setPositions — подпись следует за актуальной линией.
        const lineData = {
            get points() { return self._labelPointsRelWorld(); },
            text: this._displayTitleForLine(),
            // Видимость читаем лениво: при attach _isVisible ещё false, а объект затем показывается.
            get visible() { return self._isVisible !== false; },
            priority: this._titlePriority ?? 0,
            zoomBounds: { min: this._titleMinZoom ?? -Infinity, max: this._titleMaxZoom ?? Infinity },
            textColor: this._titleStyle?.color,
            fontSize: this._titleStyle?.fontSize,
            fontFamily: this._titleStyle?.fontFamily,
            fontWeight: this._titleStyle?.fontWeight,
            textShadow: this._titleStyle?.textShadow,
            textTransform: this._titleStyle?.textTransform,
            textFontStyle: this._titleStyle?.fontStyle,
            textLetterSpacing: this._titleStyle?.letterSpacing,
            placement: 'along',
        };
        return new VectorLineLabelSource(map, lineData, group, {
            textStroke: (this._titleStyle as any)?.textStroke ?? '',
            textFilter: (this._titleStyle as any)?.textFilter ?? '',
        });
    }

    /** Точки линии относительно worldGroup (x, y, z) — актуальные, без кэша устаревших данных. */
    _labelPointsRelWorld(): Array<{ x: number; y: number; z: number }> {
        const map = this._map;
        const pts = this._absPositions;
        if (!map || !pts || pts.length < 2) return [];
        const wgPos = map.worldGroup.position;
        const globe = this._globeWorldPoints;
        const useGlobe = !!globe && globe.length === pts.length;
        const out: Array<{ x: number; y: number; z: number }> = new Array(pts.length);
        for (let i = 0; i < pts.length; i++) {
            if (useGlobe) {
                const g = globe![i];
                out[i] = { x: g.x - wgPos.x, y: g.y - wgPos.y, z: g.z - wgPos.z };
                continue;
            }
            const [ax, az] = pts[i];
            const y = this._cachedHeights ? (this._cachedHeights[i] ?? 0) : 0;
            out[i] = { x: ax, y, z: az };
        }
        return out;
    }

    /** Источник подписи: 'along' — VectorLineLabelSource, иначе сам объект (как у всех). */
    protected _createTextLabelSource(tm: any): any {
        if (this._titlePlacement !== 'along') return super._createTextLabelSource(tm);
        const src = this._makeAlongLabelSource();
        return src ? tm.addLabel(src) : null;
    }

    _displayTitleForLine(): string {
        const tm: any = this._map?.textManager;
        if (tm?._displayText) return tm._displayText(this);
        return this._title;
    }

    override getTitleVerticalAlign(): PolylineTitleAlignV {
        return this._titleVerticalAlign || 'center';
    }

    override getScreenPosition(): { x: number; y: number } | null {
        return this.getScreenPositionAt(this._labelT);
    }

    // =================================================================
    // Локальный origin
    // =================================================================

    private _worldPerPixel(z: number): number {
        return this._map.WORLD_SIZE / (Math.pow(2, z) * this._map.TILE_PIXELS);
    }
/** Нормализация всех узлов (один раз до инвалидации кэша). */
private _getNormalized(): NormalizedPosition[] {
    if (this._normalizedCache) return this._normalizedCache;
    this._normalizedCache = this._positions.map(p => this._normalizePosition(p, this._crs));
    return this._normalizedCache;
}

/** lon/lat вершины (WGS-84 градусы) для глобуса; null, если не переводится. */
private _lonLatOfNormalized(nn: NormalizedPosition): [number, number] | null {
    if (nn.lonLat) return [nn.lonLat[0], nn.lonLat[1]];
    const src = this._crs ?? this._map?.inputCRS;
    if (!src || typeof src.toLonLat !== 'function') return null;
    const ll = src.toLonLat(nn.coord);
    if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1])) return null;
    return [ll[0], ll[1]];
}

private _projectNormalized(nn: NormalizedPosition): [number, number] {
    // ВАЖНО: для ECEF проецируем точные lon/lat напрямую, а не nn.coord:
    // round-trip через 2D-проекцию ECEF ограничен видимой полусферой,
    // а полилиния должна работать по всему глобусу (Москва→Токио).
    const p = nn.lonLat
        ? this._map.project(nn.lonLat, 'EPSG:4326')
        : this._map.project(nn.coord, this._crs);
    let x = p[0];
    let y = p[1];
    if (!Number.isFinite(x)) x = 0;
    if (!Number.isFinite(y)) y = 0;
    return [x, y];
}

private _getFullProjected(): [number, number][] {
    if (this._projectedCache) return this._projectedCache;
    const norm = this._getNormalized();
    const out: [number, number][] = new Array(norm.length);
    for (let i = 0; i < norm.length; i++) out[i] = this._projectNormalized(norm[i]);
    this._projectedCache = out;
    return out;
}

    /** Считает среднее исходных проекций как локальный origin (идемпотентно). */
    private _ensureLocalOrigin(): void {
        if (this._localOriginValid) return;
        const projected = this._getFullProjected();
        if (!projected.length) {
            this._localOrigin.set(0, 0, 0);
            this._localOriginValid = true;
            return;
        }
        let sx = 0, sz = 0;
        for (let i = 0; i < projected.length; i++) {
            sx += projected[i][0];
            sz += projected[i][1];
        }
        this._localOrigin.set(sx / projected.length, 0, sz / projected.length);
        this._localOriginValid = true;
    }

    // =================================================================
    // LOD
    // =================================================================

private _getFullLineData(): SimplifiedLineData {
    if (this._fullLineData) return this._fullLineData;
    const projected = this._getFullProjected();
    const norm = this._getNormalized();
    const n = this._positions.length;
    const abs: [number, number][] = new Array(n);
    const nodeH: number[] = new Array(n);
    // lon/lat вершин — нужны глобусу (projectSurfaceVertex), как у полигона.
    const lonLat: Array<[number, number] | null> = new Array(n);
    for (let i = 0; i < n; i++) {
        abs[i] = projected[i];
        nodeH[i] = norm[i].nodeHeight;   // для ECEF — h над эллипсоидом, не Z_ecef
        lonLat[i] = this._lonLatOfNormalized(norm[i]);
    }
    this._fullLineData = { abs, nodeH, lonLat };
    return this._fullLineData;
}

    private _getSimplifiedData(bucket: number): SimplifiedLineData {
        if (!this._simplify || !this._map || bucket < 0) {
            return this._getFullLineData();
        }
        const hit = this._simplifyCache.get(bucket);
        if (hit) return hit;

        const full = this._getFullLineData();
        const pts = full.abs;
        const n = pts.length;
        if (n < 3) {
            this._simplifyCache.set(bucket, full);
            return full;
        }

        const z = bucket * this._simplifyZoomBucket;
        const tolWorld = this._worldPerPixel(z) * this._simplifyTolerance;

        const isClosed =
            n >= 4 &&
            pts[0][0] === pts[n - 1][0] &&
            pts[0][1] === pts[n - 1][1];

        const keptIdx = isClosed
            ? simplifyRingIndices(pts, tolWorld)
            : douglasPeuckerIndices(pts, tolWorld);

        if ((isClosed && keptIdx.length < 3) || keptIdx.length < 2 || keptIdx.length === n) {
            this._simplifyCache.set(bucket, full);
            return full;
        }

        const abs: [number, number][] = new Array(keptIdx.length);
        const nodeH: number[] = new Array(keptIdx.length);
        const lonLat: Array<[number, number] | null> | undefined = full.lonLat
            ? new Array(keptIdx.length)
            : undefined;
        for (let k = 0; k < keptIdx.length; k++) {
            const idx = keptIdx[k];
            abs[k] = pts[idx];
            nodeH[k] = full.nodeH[idx];
            if (lonLat) lonLat[k] = full.lonLat![idx];
        }

        const result: SimplifiedLineData = { abs, nodeH, lonLat };
        this._simplifyCache.set(bucket, result);
        return result;
    }

    private _doRebuildForBucket(bucket: number, data?: SimplifiedLineData): void {
        if (!this._map) return;
        this._pendingRebuild = false;
        this._currentSimplifyBucket = bucket;

        this._ensureLocalOrigin();
        if (this._line) this._line.position.copy(this._localOrigin);

        const resolved = data ?? this._getSimplifiedData(bucket);
        this._absPositions = resolved.abs;
        this._nodeHeights = resolved.nodeH;
        this._vertexLonLat = resolved.lonLat ?? [];
        this._globeWorldPoints = null; // пересчитается в _buildGlobeArray

        this._cachedHeights = null;
        this._heightsFinalized = false;
        this._lastHeightUpdateTime = 0;
        this._screenData.valid = false;
        this._labelPrefixSums = null;
        this._positionsDirty = true;
        this._bsCache = null;
    }

    private _onSimplifyBucketChange(bucket: number): void {
        if (bucket === this._currentSimplifyBucket) return;
        const prevCount = this._absPositions.length;
        const data = this._getSimplifiedData(bucket);
        if (prevCount > 0 && data.abs.length === prevCount && this._currentSimplifyBucket >= 0) {
            this._currentSimplifyBucket = bucket;
            return;
        }
        if (!this._isVisible) {
            this._pendingRebuild = true;
            return;
        }
        this._doRebuildForBucket(bucket, data);
    }

    private _scheduleBucketChange(bucket: number): void {
        if (this._rebuildTimer) {
            this._pendingBucket = bucket;
            return;
        }
        this._pendingBucket = bucket;
        this._rebuildTimer = setTimeout(() => {
            this._rebuildTimer = null;
            if (!this._map) return;
            const b = this._pendingBucket;
            this._pendingBucket = -1;
            if (b >= 0 && b !== this._currentSimplifyBucket) {
                this._onSimplifyBucketChange(b);
            }
        }, REBUILD_DEBOUNCE_MS);
    }

    // =================================================================
    // Интерактив
    // =================================================================

    private _registerInteraction(map: any): void {
        if (!map.interaction || typeof map.interaction.register !== 'function') return;
        if (this._unregisterInteraction) {
            this._unregisterInteraction();
            this._unregisterInteraction = null;
        }
        if (!this._onClick && !this._onHover && !this._tooltipText) return;

        this._unregisterInteraction = map.interaction.register(this, {
            getMeshes: () => this._line ? [this._line] : [],
            getBoundingSphere: () => {
                if (this._absPositions.length === 0) return null;

                let c = this._bsCache;
                if (!c) {
                    let minX = Infinity, minY = Infinity, minZ = Infinity;
                    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
                    for (let i = 0; i < this._absPositions.length; i++) {
                        const [ax, az] = this._absPositions[i];
                        const y = this._cachedHeights?.[i] ?? this._altitude;
                        if (ax < minX) minX = ax;
                        if (ax > maxX) maxX = ax;
                        if (y < minY) minY = y;
                        if (y > maxY) maxY = y;
                        if (az < minZ) minZ = az;
                        if (az > maxZ) maxZ = az;
                    }
                    if (!isFinite(minX)) return null;
                    const dx = maxX - minX, dy = maxY - minY, dz = maxZ - minZ;
                    c = this._bsCache = {
                        cx: (minX + maxX) / 2,
                        cy: (minY + maxY) / 2,
                        cz: (minZ + maxZ) / 2,
                        r: 0.5 * Math.sqrt(dx * dx + dy * dy + dz * dz),
                    };
                }
                const wgPos = map.worldGroup.position;
                return {
                    center: map.getVec3().set(c.cx + wgPos.x, c.cy + wgPos.y, c.cz + wgPos.z),
                    radius: c.r,
                };
            },
            onHover: this._onHover || null,
            onClick: this._onClick || null,
            getTooltip: this._tooltipText ? () => this._renderTemplate(this._tooltipText, this.getMetricProperties()) : null,
            isVisible: () => this._line?.visible ?? false,
        });
    }

    // =================================================================
    // Стиль
    // =================================================================

    setColor(color: string | number): this {
        this._color = color;
        if (this._material?.color) this._material.color.set(color as any);
        return this;
    }
    getColor(): string | number { return this._color; }

    /** Алиас `setColor` (допустимо для линий). */
    setStroke(color: string | number): this { return this.setColor(color); }
    getStroke(): string | number { return this.getColor(); }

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
            // transparent остаётся true: очередь transparent даёт порядок «поверх полигонов».
        }
        return this;
    }
    getOpacity(): number { return this._opacity; }

    // =================================================================
    // Dash
    // =================================================================

    setLineDasharray(dasharray: LineDasharray | null): this {
        this._lineDasharray = dasharray;
        if (!this._material) return this;

        const u = this._computeDashUniforms();
        this._material.dashed = u.dashed ?? false;
        if (u.dashSize !== undefined)   this._material.dashSize = u.dashSize;
        if (u.gapSize !== undefined)    this._material.gapSize = u.gapSize;
        if (u.dashOffset !== undefined) this._material.dashOffset = u.dashOffset;
        this._material.needsUpdate = true;
        return this;
    }

    getLineDasharray(): LineDasharray | null {
        if (this._lineDasharray == null) return null;
        return Array.isArray(this._lineDasharray)
            ? [this._lineDasharray[0], this._lineDasharray[1]]
            : this._lineDasharray;
    }

    setLineDashOffset(offset: number): this {
        if (!Number.isFinite(offset)) return this;
        this._lineDashOffset = offset;
        if (this._material) {
            this._material.dashOffset = offset;
            this._material.needsUpdate = true;
        }
        return this;
    }
    getLineDashOffset(): number { return this._lineDashOffset; }

    // =================================================================
    // Altitude / Depth
    // =================================================================

    setAltitudeMode(mode: PolylineAltitudeMode): this {
        this._altitudeMode = mode;
        this._onAltitudeChanged();
        return this;
    }
    getAltitudeMode(): PolylineAltitudeMode { return this._altitudeMode; }

    /** @deprecated Используйте унаследованный `setAltitude`. */
    setAltitudeOffset(offset: number): this { return this.setAltitude(offset); }
    /** @deprecated Используйте унаследованный `getAltitude`. */
    getAltitudeOffset(): number { return this.getAltitude(); }

    setDepthTest(depthTest: boolean): this {
        this._depthTest = !!depthTest;
        if (this._material) {
            this._material.depthTest = this._depthTest;
            this._material.needsUpdate = true;
        }
        return this;
    }
    getDepthTest(): boolean { return this._depthTest; }

    setDepthWrite(depthWrite: boolean): this {
        this._depthWrite = !!depthWrite;
        if (this._material) {
            this._material.depthWrite = this._depthWrite;
            this._material.needsUpdate = true;
        }
        return this;
    }
    getDepthWrite(): boolean { return this._depthWrite; }

      getCRS(): string | null { return this._crsCode; }

    // =================================================================
    // LOD (публичный API)
    // =================================================================

    setSimplify(on: boolean): this {
        this._simplify = !!on;
        this._simplifyCache.clear();
        this._currentSimplifyBucket = -1;
        this._pendingBucket = -1;
        this._pendingRebuild = false;
        if (this._rebuildTimer) {
            clearTimeout(this._rebuildTimer);
            this._rebuildTimer = null;
        }
        if (this._map) {
            const b = this._simplify
                ? Math.floor(this._map.currentDiscreteZoom / this._simplifyZoomBucket)
                : -1;
            this._doRebuildForBucket(b);
        }
        return this;
    }
    getSimplify(): boolean { return this._simplify; }

    setSimplifyTolerance(t: number): this {
        if (!(t >= 0) || !Number.isFinite(t)) return this;
        this._simplifyTolerance = t;
        this._simplifyCache.clear();
        this._currentSimplifyBucket = -1;
        if (this._map) {
            const b = this._simplify
                ? Math.floor(this._map.currentDiscreteZoom / this._simplifyZoomBucket)
                : -1;
            this._doRebuildForBucket(b);
        }
        return this;
    }
    getSimplifyTolerance(): number { return this._simplifyTolerance; }

    setSimplifyZoomBucket(n: number): this {
        if (!(n > 0) || !Number.isFinite(n)) return this;
        this._simplifyZoomBucket = n;
        this._simplifyCache.clear();
        this._currentSimplifyBucket = -1;
        if (this._map) {
            const b = this._simplify
                ? Math.floor(this._map.currentDiscreteZoom / this._simplifyZoomBucket)
                : -1;
            this._doRebuildForBucket(b);
        }
        return this;
    }
    getSimplifyZoomBucket(): number { return this._simplifyZoomBucket; }

    // =================================================================
    // Позиции
    // =================================================================

    setPositions(positions: PolylinePosition[]): this {
        if (!positions || positions.length < 2) return this;
        this._positions = positions;
        this._lengthCache = null;
        this._screenData.valid = false;
        this._labelPrefixSums = null;
        this._projectedCache = null;
        this._normalizedCache = null;
        this._fullLineData = null;
        this._localOriginValid = false;
        this._bsCache = null;

        if (this._rebuildTimer) {
            clearTimeout(this._rebuildTimer);
            this._rebuildTimer = null;
        }
        this._simplifyCache.clear();
        this._currentSimplifyBucket = -1;
        this._pendingBucket = -1;
        this._pendingRebuild = false;
        this._cachedHeights = null;
        this._heightsFinalized = false;
        this._lastHeightUpdateTime = 0;
        this._positionsDirty = true;

        if (!this._map) return this;

        const bucket = this._simplify
            ? Math.floor(this._map.currentDiscreteZoom / this._simplifyZoomBucket)
            : -1;
        this._doRebuildForBucket(bucket);

        return this;
    }

    getPositions(): PolylinePosition[] {
        return this._positions.map(p => [...p] as PolylinePosition);
    }

    // =================================================================
    // Геодезическая длина (м) — считается по исходным позициям WGS-84
    // =================================================================

    /** Длина полилинии, м (по большим кругам между соседними точками). */
    length(): number {
        if (this._lengthCache !== null) return this._lengthCache;
        const src = this._crs ?? (this._crsCode ? Projections.get(this._crsCode) : null);
        const pts: GeoLonLat[] = [];
        for (const p of this._positions) {
            const ll = this._toWgs84(p, src);
            if (ll) pts.push(ll);
        }
        this._lengthCache = pathLength(pts, false);
        return this._lengthCache;
    }

    /**
     * Вычисляемые метрики под префиксом `calc*` — для тултипов (`'{calcLength}'`)
     * и картограмм. Не конфликтует с исходными полями GeoJSON.
     */
    getMetricProperties(): Record<string, number> {
        return { calcLength: this.length() };
    }

    getCenter(): LonLat | null {
        const b = this.getBounds('EPSG:4326');
        if (!b) return null;
        return [(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2];
    }

    // =================================================================
    // Обновление на кадре
    // =================================================================

    _update(map: any): void {
        if (!this._map || !this._line) return;

        this._applyZoomInterpolations(map.continuousZoom);

        if (!this._isWithinView()) {
            this._line.visible = false;
            this._isVisible = false;
            this._screenData.valid = false;
            this._labelPrefixSums = null;
            return;
        }

        if (this._line.parent !== this._map.worldGroup) {
            this._line.parent?.remove(this._line);
            this._map.worldGroup.add(this._line);
        }

        const canvas = this._map.renderer.domElement;
        const res = this._material.resolution;
        if (res.x !== canvas.width || res.y !== canvas.height) {
            this._material.resolution.set(canvas.width, canvas.height);
        }

        if (this._pendingRebuild) {
            const bucket = this._simplify
                ? Math.floor(map.currentDiscreteZoom / this._simplifyZoomBucket)
                : -1;
            this._doRebuildForBucket(bucket);
        }

        this._applySimplification(map.currentDiscreteZoom);
        this._updateHeights();

        // ── Distance check (голые числа, без Vector3) ──
        if (map.objectRenderDistanceFactor > 0 && this._absPositions.length >= 2) {
            const wgPos = map.worldGroup.position;
            const cam = map.camera.position;
            const pts = this._absPositions;
            const heights = this._cachedHeights;
            const alt = this._altitude;

            let prevX = pts[0][0] + wgPos.x;
            let prevY = (heights ? heights[0] : alt) + wgPos.y;
            let prevZ = pts[0][1] + wgPos.z;
            let minDistSq = Infinity;

            for (let i = 1; i < pts.length; i++) {
                const curX = pts[i][0] + wgPos.x;
                const curY = (heights ? heights[i] : alt) + wgPos.y;
                const curZ = pts[i][1] + wgPos.z;

                const abx = curX - prevX, aby = curY - prevY, abz = curZ - prevZ;
                const apx = cam.x - prevX, apy = cam.y - prevY, apz = cam.z - prevZ;
                const abLenSq = abx * abx + aby * aby + abz * abz;
                let t = abLenSq > 0 ? (apx * abx + apy * aby + apz * abz) / abLenSq : 0;
                if (t < 0) t = 0; else if (t > 1) t = 1;

                const dx = prevX + abx * t - cam.x;
                const dy = prevY + aby * t - cam.y;
                const dz = prevZ + abz * t - cam.z;
                const dSq = dx * dx + dy * dy + dz * dz;
                if (dSq < minDistSq) minDistSq = dSq;

                prevX = curX; prevY = curY; prevZ = curZ;
            }

            if (Math.sqrt(minDistSq) > map.maxObjectDistance) {
                this._line.visible = false;
                this._isVisible = false;
                this._screenData.valid = false;
                this._labelPrefixSums = null;
                return;
            }
        }

        if (!this._applyPositions()) {
            this._isVisible = false;
            this._screenData.valid = false;
            this._labelPrefixSums = null;
            return;
        }
        if (this._title) {
            // Камера/мир/геометрия изменились → пересчёт в этом же кадре (как у маркера).
            // Троттлинг ~10 Гц — только когда камера стоит и данные уже валидны.
            const changed = this._labelNeedsRecompute();
            if (changed || !this._screenData.valid) {
                this._labelLastCompute = performance.now();
                this._computeScreenData();
            }
        }

        // Глобус: линия целиком за горизонтом (все вершины закрыты) — не рисуем.
        // Depth-теста нет, поэтому окклюзию обеспечиваем здесь, по координатам.
        // Проверяем до 12 равномерно выбранных вершин: полный перебор сотен точек
        // на кадр не нужен — достаточно понять, есть ли видимая часть.
        if (map.globe && typeof map.isWorldPointOccluded === 'function' && this._globeWorldPoints) {
            const pts = this._globeWorldPoints;
            const n = pts.length;
            const samples = Math.min(n, 12);
            let anyVisible = false;
            for (let s = 0; s < samples && !anyVisible; s++) {
                const i = samples === 1 ? 0 : Math.round(s * (n - 1) / (samples - 1));
                if (!map.isWorldPointOccluded(pts[i])) anyVisible = true;
            }
            if (!anyVisible) {
                this._line.visible = false;
                this._isVisible = false;
                this._screenData.valid = false;
                this._labelPrefixSums = null;
                return;
            }
        }

        this._line.visible = true;
        this._isVisible = true;
    }

    /** Подпись пересчитывается только при изменении камеры, сдвига мира или геометрии линии. */
    private _labelNeedsRecompute(): boolean {
        const map = this._map;
        if (!map) return false;
        const cam = map.camera;
        const wg = map.worldGroup.position;
        const sig = this._labelSig;
        const camX = cam.position.x, camY = cam.position.y, camZ = cam.position.z;
        const qx = cam.quaternion.x, qy = cam.quaternion.y, qz = cam.quaternion.z, qw = cam.quaternion.w;
        const changed =
            !sig ||
            sig.camX !== camX || sig.camY !== camY || sig.camZ !== camZ ||
            sig.qx !== qx || sig.qy !== qy || sig.qz !== qz || sig.qw !== qw ||
            sig.wgX !== wg.x || sig.wgY !== wg.y || sig.wgZ !== wg.z ||
            sig.geom !== this._geometry ||
            !this._screenData.valid;
        if (!changed) return false;
        this._labelSig = {
            camX, camY, camZ, qx, qy, qz, qw,
            wgX: wg.x, wgY: wg.y, wgZ: wg.z,
            geom: this._geometry,
        };
        return true;
    }

    /** Масштаб высоты вершины i (SpatialObject._verticalScale) по её WGS-84 широте. */
    private _vertexScale(i: number): number {
        const ll = this._vertexLonLat?.[i];
        return this._verticalScale(ll ?? null);
    }

    private _updateHeights(): void {
        if (!this._map) return;
        const isDynamic = this._map.hasElevation && this._altitudeMode === 'clampToGround';
        if (!isDynamic && this._heightsFinalized && this._cachedHeights) return;

        const now = performance.now();
        if (now - this._lastHeightUpdateTime < this._heightUpdateInterval && this._cachedHeights) return;

        const wgPos = this._map.worldGroup.position;
        const n = this._absPositions.length;
        const prev = this._cachedHeights;
        const heights = new Array<number>(n);
        const ensured = isDynamic ? new Set<string>() : null;
        let changed = !prev || prev.length !== n;

        for (let i = 0; i < n; i++) {
            const [absX, absZ] = this._absPositions[i];
            const nodeH = Number.isFinite(this._nodeHeights[i]) ? this._nodeHeights[i] : 0;
            let y: number;

            if (isDynamic) {
                const worldX = absX + wgPos.x;
                const worldZ = absZ + wgPos.z;
                if (ensured) {
                    const k = ((worldX / 500) | 0) + ',' + ((worldZ / 500) | 0);
                    if (!ensured.has(k)) {
                        ensured.add(k);
                        this._map.ensureTileForPoint?.(worldX, worldZ);
                    }
                }
                let surfaceY = this._map.getSurfaceHeightAt(worldX, worldZ);
                if (!Number.isFinite(surfaceY)) surfaceY = 0;
                y = surfaceY + (this._altitude + nodeH) * this._vertexScale(i);
            } else {
                y = (this._altitude + nodeH) * this._vertexScale(i);
            }

            const finalY = Number.isFinite(y) ? y : this._altitude;
            heights[i] = finalY;
            if (!changed && prev![i] !== finalY) changed = true;
        }

        this._cachedHeights = heights;
        this._lastHeightUpdateTime = now;
        if (!isDynamic) this._heightsFinalized = true;
        if (changed) {
            this._positionsDirty = true;
            this._bsCache = null;
        }
    }

    private _applySimplification(zoom: number): void {
        if (!this._simplify || !this._map) return;
        const bucket = Math.floor(zoom / this._simplifyZoomBucket);
        if (bucket === this._currentSimplifyBucket) return;

        if (this._map._zoomActive || this._map._cameraAnimation) {
            this._scheduleBucketChange(bucket);
            return;
        }
        this._doRebuildForBucket(bucket);
    }

    private _applyPositions(): boolean {
        if (!this._map || !this._cachedHeights) return false;
        if (!this._positionsDirty) {
            return (this._geometry?.attributes?.instanceStart?.count ?? 0) >= 1;
        }

        // Глобус: вершины на эллипсоиде через projectSurfaceVertex (как у полигона).
        const globeArr = this._buildGlobeArray();
        if (globeArr) {
            return this._setLineGeometry(globeArr);
        }

        this._ensureLocalOrigin();
        const ox = this._localOrigin.x;
        const oz = this._localOrigin.z;

        const n = this._absPositions.length;
        const arr = new Float32Array(n * 3);
        let k = 0;
        let lastFx = NaN, lastFy = NaN, lastFz = NaN;

        for (let i = 0; i < n; i++) {
            const p = this._absPositions[i];
            let x = p[0] - ox;
            let y = this._cachedHeights[i];
            let z = p[1] - oz;
            if (!Number.isFinite(x)) x = 0;
            if (!Number.isFinite(y)) y = this._altitude;
            if (!Number.isFinite(z)) z = 0;

            const fx = Math.fround(x);
            const fy = Math.fround(y);
            const fz = Math.fround(z);
            if (fx === lastFx && fy === lastFy && fz === lastFz) continue;

            arr[k] = fx;
            arr[k + 1] = fy;
            arr[k + 2] = fz;
            k += 3;
            lastFx = fx; lastFy = fy; lastFz = fz;
        }

        const finalArr = k === arr.length ? arr : arr.slice(0, k);
        return this._setLineGeometry(finalArr);
    }

    /** Глобус: мировые позиции вершин через projectSurfaceVertex; null, если глобус не активен. */
    private _buildGlobeArray(): Float32Array | null {
        const map = this._map as any;
        if (!map?.globe || !map.surface || typeof map.projectSurfaceVertex !== 'function') return null;
        const n = this._absPositions.length;
        if (n < 2 || this._vertexLonLat.length !== n) return null;

        const pts = new Array<{ x: number; y: number; z: number }>(n);
        const v = new THREE.Vector3();
        for (let i = 0; i < n; i++) {
            const ll = this._vertexLonLat[i];
            const h = (this._cachedHeights?.[i] ?? this._altitude);
            const p = ll ? map.projectSurfaceVertex(ll, 'EPSG:4326', Number.isFinite(h) ? h : 0, null, v) : null;
            if (!p) return null;
            pts[i] = { x: p.x, y: p.y, z: p.z };
        }

        // Мировые точки — для подписей (та же дуга, что у линии).
        this._globeWorldPoints = pts;

        // origin — среднее мировых позиций (для стабильной точности float32)
        let cx = 0, cy = 0, cz = 0;
        for (const p of pts) { cx += p.x; cy += p.y; cz += p.z; }
        cx /= n; cy /= n; cz /= n;
        this._localOrigin.set(cx, cy, cz);
        this._localOriginValid = true;
        if (this._line) this._line.position.copy(this._localOrigin);

        const arr = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) {
            arr[i * 3]     = pts[i].x - cx;
            arr[i * 3 + 1] = pts[i].y - cy;
            arr[i * 3 + 2] = pts[i].z - cz;
        }
        return arr;
    }

    private _setLineGeometry(finalArr: Float32Array): boolean {
        if (finalArr.length < 6) {
            // Новых позиций нет — старую геометрию оставляем на сцене, не скрываем её:
            // иначе линия пропадает на время, пока не появятся валидные данные.
            this._positionsDirty = false;
            return false;
        }
        // КРИТИЧНО: пересоздаём LineGeometry при обновлении буфера.
        // Иначе Three.js сохраняет старый geometry._maxInstanceCount через Math.min(...),
        // и при приближении рисует только то число сегментов, которое было на дальнем зуме.
        // Новую геометрию строим ДО освобождения старой: линия не должна пропадать.
        const next = new LineGeometry();
        next.setPositions(finalArr);
        const prev = this._geometry;
        this._geometry = next;
        this._line.geometry = next;
        this._line.computeLineDistances();
        if (prev && prev !== next) prev.dispose();
        this._positionsDirty = false;
        return true;
    }

    private _computeDashUniforms(): {
        dashed?: boolean;
        dashSize?: number;
        gapSize?: number;
        dashOffset?: number;
    } {
        const da = this._lineDasharray;
        if (da == null) return {};
        const [dashSize, gapSize] = typeof da === 'number'
            ? [da, da]
            : [da[0], da[1]];
        return { dashed: true, dashSize, gapSize, dashOffset: this._lineDashOffset };
    }

    // =================================================================
    // Экранные данные для подписи
    // =================================================================

    private _computeScreenData(): void {
        const map = this._map;
        if (!map) { this._screenData.valid = false; this._labelPrefixSums = null; return; }

        const wgPos = map.worldGroup.position;
        const camera = map.camera;
        const pts = this._absPositions;
        const n = pts.length;
        if (n < 2) { this._screenData.valid = false; this._labelPrefixSums = null; return; }

        const points3D: any[] = new Array(n);
        // Глобус: подписи должны идти по той же дуге, что и линия — берём мировые
        // точки глобуса (кэш из _applyPositions), а не плоские координаты.
        const globe = this._globeWorldPoints;
        const useGlobe = !!globe && globe.length === n;
        for (let i = 0; i < n; i++) {
            if (useGlobe) {
                const g = globe![i];
                points3D[i] = new THREE.Vector3(g.x, g.y, g.z);
                continue;
            }
            const [ax, az] = pts[i];
            let y = (this._altitude + (this._nodeHeights[i] ?? 0)) * this._vertexScale(i);
            if (this._cachedHeights) y = this._cachedHeights[i];
            points3D[i] = new THREE.Vector3(ax + wgPos.x, y + wgPos.y, az + wgPos.z);
        }

        const segLengths = new Array<number>(n - 1);
        const prefix = new Array<number>(n - 1);
        let totalLen = 0;
        for (let i = 0; i < n - 1; i++) {
            prefix[i] = totalLen;
            const d = points3D[i].distanceTo(points3D[i + 1]);
            segLengths[i] = d;
            totalLen += d;
        }
        if (totalLen < 1e-9) {
            this._screenData.valid = false;
            this._labelPrefixSums = null;
            return;
        }

        const world = this._tmpLabelWorld;
        const scr = this._tmpLabelScreen;

        const findSeg = (target: number): number => {
            let lo = 0, hi = segLengths.length - 1;
            while (lo < hi) {
                const mid = (lo + hi + 1) >> 1;
                if (prefix[mid] <= target) lo = mid; else hi = mid - 1;
            }
            return lo;
        };

        // Глобус: та же проверка горизонта, что у Marker/Polygon (isWorldPointOccluded).
        const horizonCheck: ((p: any) => boolean) | null =
            map.globe && typeof map.isWorldPointOccluded === 'function'
                ? (p: any) => map.isWorldPointOccluded(p)
                : null;

        // 32 сэмпла достаточно для видимого интервала подписи; точную позицию
        // подписи даёт getScreenPositionAt. 200 сэмплов × 282 линии при движении
        // камеры давали просадку до 30–40 fps.
        const samples = 32;
        const visibleTs: number[] = [];
        for (let i = 0; i < samples; i++) {
            const t = i / (samples - 1);
            const target = t * totalLen;
            const segIdx = findSeg(target);
            const segLen = segLengths[segIdx];
            const local = segLen > 0 ? (target - prefix[segIdx]) / segLen : 0;
            world.lerpVectors(points3D[segIdx], points3D[segIdx + 1], local);

            // Глобус: точка за горизонтом (обратная сторона) — не кандидат на подпись,
            // даже если попадает в экранный прямоугольник (как у Marker).
            if (horizonCheck && horizonCheck(world)) continue;

            scr.copy(world).project(camera);
            if (scr.z > 0 && scr.z < 1 &&
                scr.x >= -1 && scr.x <= 1 &&
                scr.y >= -1 && scr.y <= 1) {
                visibleTs.push(t);
            }
        }

        if (visibleTs.length === 0) {
            this._screenData.valid = false;
            this._labelPrefixSums = null;
            return;
        }

        const segments: Array<{ min: number; max: number }> = [];
        let start = visibleTs[0];
        let prev = start;
        const eps = 1.1 / (samples - 1);
        for (let i = 1; i < visibleTs.length; i++) {
            if (visibleTs[i] - prev > eps) {
                segments.push({ min: start, max: prev });
                start = visibleTs[i];
            }
            prev = visibleTs[i];
        }
        segments.push({ min: start, max: prev });

        let best = segments[0];
        for (const s of segments) {
            if (s.max - s.min > best.max - best.min) best = s;
        }

        this._screenData = {
            points3D, segLengths, totalLen,
            visibleInterval: best, camera, map, valid: true,
        };
        this._labelPrefixSums = prefix;

        if (this._labelT < best.min || this._labelT > best.max) {
            this._labelT = (best.min + best.max) / 2;
        }
    }

    // =================================================================
    // Подпись
    // =================================================================

    getVisibleInterval(): { min: number; max: number } | null {
        return this._screenData.valid ? this._screenData.visibleInterval : null;
    }

    getScreenPositionAt(t: number): { x: number; y: number } | null {
        const data = this._screenData;
        if (!data.valid || !data.map) return null;
        const prefix = this._labelPrefixSums;
        if (!prefix) return null;

        const target = t * data.totalLen;
        const segLengths = data.segLengths!;
        const points3D = data.points3D!;

        let lo = 0, hi = segLengths.length - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (prefix[mid] <= target) lo = mid; else hi = mid - 1;
        }
        const segLen = segLengths[lo];
        const local = segLen > 0 ? (target - prefix[lo]) / segLen : 0;

        const world = this._tmpLabelWorld;
        world.lerpVectors(points3D[lo], points3D[lo + 1], local);

        const scr = this._tmpLabelScreen.copy(world).project(data.camera);
        if (scr.z <= 0 || scr.z >= 1) return null;
        const canvas = data.map.renderer.domElement;
        return {
            x: (scr.x * 0.5 + 0.5) * canvas.clientWidth,
            y: (-scr.y * 0.5 + 0.5) * canvas.clientHeight,
        };
    }

    getScreenAngleAt(t: number): number {
        if (this._titlePlacement !== 'along') return 0;
        const data = this._screenData;
        if (!data.valid) return 0;

        const segIdx = this._getSegmentIndex(t);
        const points3D = data.points3D!;
        if (segIdx < 0 || segIdx >= points3D.length - 1) return 0;

        const p1 = points3D[segIdx];
        const p2 = points3D[segIdx + 1];
        const s1 = this._tmpLabelScreen.copy(p1).project(data.camera);
        const s2 = this._tmpLabelScreen2.copy(p2).project(data.camera);
        if (s1.z <= 0 || s2.z <= 0) return 0;

        const W = data.map.renderer.domElement.clientWidth;
        const H = data.map.renderer.domElement.clientHeight;
        const x1 = (s1.x * 0.5 + 0.5) * W;
        const y1 = (-s1.y * 0.5 + 0.5) * H;
        const x2 = (s2.x * 0.5 + 0.5) * W;
        const y2 = (-s2.y * 0.5 + 0.5) * H;
        let angle = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI;
        if (angle > 90) angle -= 180;
        else if (angle < -90) angle += 180;
        return angle;
    }

    private _getSegmentIndex(t: number): number {
        const data = this._screenData;
        if (!data.valid) return -1;
        const prefix = this._labelPrefixSums;
        if (!prefix) return -1;
        const target = t * data.totalLen;
        const segLengths = data.segLengths!;
        let lo = 0, hi = segLengths.length - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (prefix[mid] <= target) lo = mid; else hi = mid - 1;
        }
        return lo;
    }

    getLabelParameter(): number { return this._labelT; }

    setLabelParameter(t: number): void {
        const iv = this.getVisibleInterval();
        if (iv) this._labelT = Math.max(iv.min, Math.min(iv.max, t));
        else this._labelT = t;
    }

    getPlacement(): PolylineTitlePlacement { return this._titlePlacement; }

    // =================================================================
    // KrbMap#fitTo / getBounds
    // =================================================================

getBounds(crs: string | any = 'EPSG:4326'): [LonLat, LonLat] | null {
    if (!this._positions || !this._positions.length) return null;
    const src = this._crs
        ?? (this._crsCode ? Projections.get(this._crsCode) : Projections.get('EPSG:4326'));
    const dst = typeof crs === 'string' ? Projections.get(crs) : crs;
    if (!src || !dst) return null;
    const sameProjection = src === dst;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let count = 0;
    for (let i = 0; i < this._positions.length; i++) {
        const pt = this._positions[i];
        if (!pt || pt.length < 2) continue;
        // Нормализуем с src, а не с this._crs: getBounds может вызываться до attach.
        const nn = this._normalizePosition(pt, src);
        let x: number, y: number;
        if (nn.lonLat) {
            // ECEF: точные геодезические координаты, глобально
            const conv = dst.fromLonLat(nn.lonLat);
            x = conv[0]; y = conv[1];
        } else if (sameProjection) {
            x = nn.coord[0]; y = nn.coord[1];
        } else {
            const conv = dst.fromLonLat(src.toLonLat(nn.coord));
            x = conv[0]; y = conv[1];
        }
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        count++;
    }
    if (count === 0 || !isFinite(minX)) return null;
    return [[minX, minY], [maxX, maxY]];
}

    debugDump(): void {
        const map = this._map;
        const line = this._line;
        const geo = this._geometry;
        const mat = this._material;
        const abs = this._absPositions;

        // ── 1. LOD-состояние ──
        const lod = {
            simplify: this._simplify,
            tolerance: this._simplifyTolerance,
            zoomBucket: this._simplifyZoomBucket,
            currentBucket: this._currentSimplifyBucket,
            pendingBucket: this._pendingBucket,
            mapZoom: map?.currentDiscreteZoom,
            mapZoomContinuous: map?.continuousZoom,
            originalCount: this._positions.length,
            simplifiedCount: abs.length,
        };

        // ── 2. Проверка направления DP ──
        const dpCheck: Record<string, number> = {};
        const dpOrder: Record<string, string> = {};
        if (map && this._simplify) {
            const z0 = Math.max(0, Math.floor(map.currentDiscreteZoom) - 2);
            const full = this._getFullProjected();
            const isClosed =
                full.length >= 4 &&
                full[0][0] === full[full.length - 1][0] &&
                full[0][1] === full[full.length - 1][1];
            for (const b of [z0, z0 + 1, z0 + 2, z0 + 3, z0 + 4, z0 + 5, z0 + 6]) {
                const tolWorld = this._worldPerPixel(b * this._simplifyZoomBucket) * this._simplifyTolerance;
                const kept = isClosed
                    ? simplifyRingIndices(full, tolWorld)
                    : douglasPeuckerIndices(full, tolWorld);
                dpCheck['b' + b] = kept.length;
                dpOrder['b' + b] = kept.slice(0, 12).join(',') +
                    (kept.length > 12 ? ',…' : '') +
                    (kept.every((v, i) => i === 0 || v > kept[i - 1]) ? '  [mono✓]' : '  [МОНОТОННОСТЬ НАРУШЕНА ❌]');
            }
        }

        // ── 3. Здоровье _absPositions ──
        let nanAbs = 0, zeroAbsSeg = 0, minAbsSeg = Infinity, maxAbsSeg = 0, totalLen = 0;
        for (let i = 0; i < abs.length; i++) {
            if (!Number.isFinite(abs[i][0]) || !Number.isFinite(abs[i][1])) nanAbs++;
        }
        for (let i = 1; i < abs.length; i++) {
            const d = Math.hypot(abs[i][0] - abs[i - 1][0], abs[i][1] - abs[i - 1][1]);
            if (d < 1e-9) zeroAbsSeg++;
            if (d < minAbsSeg) minAbsSeg = d;
            if (d > maxAbsSeg) maxAbsSeg = d;
            totalLen += d;
        }

        // ── 4. Здоровье Line2-буфера ──
        let instCount = 0, geoNaN = 0, geoZero = 0, geoMinLen = Infinity;
        if (geo) {
            const sA = geo.attributes?.instanceStart, eA = geo.attributes?.instanceEnd;
            if (sA && eA) {
                instCount = sA.count;
                const s = sA.array as Float32Array, e = eA.array as Float32Array;
                for (let k = 0; k < instCount; k++) {
                    const sx = s[k * 3], sy = s[k * 3 + 1], sz = s[k * 3 + 2];
                    const ex = e[k * 3], ey = e[k * 3 + 1], ez = e[k * 3 + 2];
                    if (![sx, sy, sz, ex, ey, ez].every(Number.isFinite)) { geoNaN++; continue; }
                    const dx = ex - sx, dy = ey - sy, dz = ez - sz;
                    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
                    if (len === 0) geoZero++;
                    if (len < geoMinLen) geoMinLen = len;
                }
            }
        }

        // ── 5. Материал и объект ──
        const objInfo = line ? {
            visible: line.visible,
            inWorldGroup: line.parent === map?.worldGroup,
            position: [line.position.x.toFixed(1), line.position.y.toFixed(1), line.position.z.toFixed(1)],
            frustumCulled: line.frustumCulled,
            renderOrder: line.renderOrder,
        } : null;
        const matInfo = mat ? {
            opacity: mat.opacity, linewidth: mat.linewidth,
            dashed: mat.dashed, transparent: mat.transparent,
            depthTest: mat.depthTest, depthWrite: mat.depthWrite,
            resolution: mat.resolution ? [mat.resolution.x, mat.resolution.y] : null,
            visible: mat.visible,
        } : null;

        console.groupCollapsed(
            `%c[Polyline] z=${lod.mapZoom} bucket=${lod.currentBucket} ` +
            `orig=${lod.originalCount} simp=${lod.simplifiedCount} inst=${instCount}`,
            'color:#3af;font-weight:bold');

        console.log('%c1. LOD state', 'color:#3af;font-weight:bold', lod);
        console.log('%c2. DP при разных bucket (ОЖИДАНИЕ: с ростом bucket точек БОЛЬШЕ)', 'color:#3af;font-weight:bold', dpCheck);
        console.log('%c   Порядок индексов DP (первые 12):', 'color:#3af', dpOrder);
        console.log('%c3. _absPositions', 'color:#3af;font-weight:bold',
            { nanAbs, zeroAbsSeg, minAbsSeg: +minAbsSeg.toFixed(3), maxAbsSeg: +maxAbsSeg.toFixed(3), totalLen: +totalLen.toFixed(1) });
        console.log('%c4. Line2 буфер', 'color:#3af;font-weight:bold',
            {
                instances: instCount,
                maxInstanceCount: (geo as any)?._maxInstanceCount,
                expected: abs.length - 1,
                missing: (abs.length - 1) - instCount,
                geoNaN,
                geoZero,
                geoMinLen: +geoMinLen.toFixed(6),
            });
        console.log('%c5. Object', 'color:#3af;font-weight:bold', objInfo);
        console.log('%c6. Material', 'color:#3af;font-weight:bold', matInfo);

        // ── Автоматический вердикт ──
        if (geoNaN > 0) console.error(`❌ ${geoNaN} NaN-сегментов в Line2 — источник «крошек»`);
        if (geoZero > 0) console.error(`❌ ${geoZero} нулевых сегментов в Line2 → NaN в шейдере`);
        if (instCount !== abs.length - 1) console.error(`❌ Буфер Line2 рассинхронизирован с _absPositions (${instCount} vs ${abs.length - 1})`);
        const keys = Object.keys(dpCheck);
        if (keys.length >= 2) {
            const first = dpCheck[keys[0]], last = dpCheck[keys[keys.length - 1]];
            if (last < first) console.error(`❌ ИНВЕРСИЯ DP: b${keys[0]}→${first}, b${keys[keys.length - 1]}→${last}. Чем ближе, тем меньше точек.`);
            if (Object.values(dpOrder).some(v => v.includes('❌'))) console.error(`❌ DP возвращает индексы не по порядку`);
        }
        console.groupEnd();
    }

    debugToggleSimplify(on: boolean): void {
        this.setSimplify(on);
        console.log(`[Polyline] simplify = ${on}`);
    }

    debugSegmentRange(from: number, to: number): void {
        const geo = this._geometry;
        if (!geo) return console.log('no geometry');
        const sA = geo.attributes?.instanceStart, eA = geo.attributes?.instanceEnd;
        if (!sA || !eA) return console.log('no instance attributes');
        const s = sA.array as Float32Array, e = eA.array as Float32Array;
        const rows: any[] = [];
        for (let k = from; k < Math.min(to, sA.count); k++) {
            const sx = s[k * 3], sy = s[k * 3 + 1], sz = s[k * 3 + 2];
            const ex = e[k * 3], ey = e[k * 3 + 1], ez = e[k * 3 + 2];
            const len = Math.hypot(ex - sx, ey - sy, ez - sz);
            rows.push({
                i: k, len: +len.toFixed(4),
                start: [sx, sy, sz].map(v => v.toFixed(1)).join(','),
                end: [ex, ey, ez].map(v => v.toFixed(1)).join(','),
                bad: !Number.isFinite(len) || len === 0,
            });
        }
        console.table(rows);
    }

    toGeoJSONGeometry(targetCrs: CrsLike): GeoJSONGeometry | null {
        if (!this._positions || this._positions.length < 2) return null;

        const src = this._crs
            ?? (this._crsCode
                ? Projections.get(this._crsCode)
                : Projections.get('EPSG:4326'));
        if (!src) return null;
        const srcLike = src as unknown as CrsLike;

        const flat: [number, number][] = [];
        const zs: number[] = [];

        for (let i = 0; i < this._positions.length; i++) {
            const pt = this._positions[i];
            if (!pt || pt.length < 2) continue;

            const nn = this._normalizePosition(pt, src);

            // 1. XY: всегда через lon/lat. Для Geographic→Geographic это
            //    тождественное преобразование без потерь; для проекционных
            //    даёт корректный результат даже если src и target — один
            //    и тот же инстанс, но из разных реестров (raw vs world).
            let lon: number, lat: number;
            if (nn.lonLat) {
                lon = nn.lonLat[0];
                lat = nn.lonLat[1];
            } else {
                const ll = srcLike.toLonLat(nn.coord);
                if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1])) continue;
                lon = ll[0];
                lat = ll[1];
            }

            const proj = targetCrs.fromLonLat([lon, lat]);
            if (!proj || !Number.isFinite(proj[0]) || !Number.isFinite(proj[1])) continue;

            flat.push([proj[0], proj[1]]);
            zs.push(this._altitude + (nn.nodeHeight ?? 0));
        }

        if (flat.length < 2) return null;

        const allZeroZ = zs.every(z => z === 0);
        if (allZeroZ) {
            return { type: 'LineString', coordinates: flat };
        }
        const coords3d: [number, number, number][] = flat.map(
            (c, i) => [c[0], c[1], zs[i]],
        );
        return { type: 'LineString', coordinates: coords3d };
    }

    override getGeoJSONProperties(): Record<string, any> {
    const props = super.getGeoJSONProperties();

    // Поля пишем только если пользователь их не задал.
    if (props.color === undefined)    props.color = this._color;
    if (props.width === undefined)    props.width = this._width;
    if (props.opacity === undefined && this._opacity !== 1) {
        props.opacity = this._opacity;
    }
    if (props.lineDasharray === undefined && this._lineDasharray) {
        props.lineDasharray = Array.isArray(this._lineDasharray)
            ? [this._lineDasharray[0], this._lineDasharray[1]]
            : [this._lineDasharray, this._lineDasharray];
    }
    if (props.altitudeMode === undefined) {
        props.altitudeMode = this._altitudeMode;
    }
    return props;
}
}
