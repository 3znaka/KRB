// VectorTile.ts
import { THREE, LineMaterial } from './js_TP/tpb.js';
import { DEFAULT_STYLES, resolveStyle } from './styles/resolve.js';
import { OPENMAPTILES_SPEC } from './styles/spec.openmaptiles.js';
import { LIGHT_THEME } from './styles/theme.light.js';
import { Sprite } from './Sprite.js';

import type {
    VectorTileOptions,
    WidthSpec,
    WorkerLine,
    WorkerTextPoint,
    PoiLabelPosition,  
} from './VectorTileTypes.js';


export type {
    VectorTileOptions, Stops, WidthSpec,
    WorkerLine, WorkerTextPoint, WorkerTextLine,
    PoiLabelPosition, 
} from './VectorTileTypes.js';

import { VectorTileMaterialsMixin } from './VectorTileMaterials.js';
import { VectorTileLabelsMixin } from './VectorTileLabels.js';
import { VectorTileWorkerMixin, getDefaultWorkerScripts } from './VectorTileWorker.js';
import { VectorTileCoverageMixin } from './VectorTileCoverage.js';
import { VectorTileLoadingMixin } from './VectorTileLoading.js';
import { VectorTileLifecycleMixin } from './VectorTileLifecycle.js';
import { assetUrl } from './assets.js';
import { IS_BUNDLE_BUILD } from './build-flag.js';
import { isTileJsonUrl, getTileJson } from './TileJSON.js';

let _nextVectorLabelLayerId = 1;
const _MODULE_DIR = IS_BUNDLE_BUILD ? '' : new URL('.', import.meta.url).href; // только для пользовательских workerScripts

export class VectorTile {
    /** Признак векторного слоя (для isRasterLayer в Tiles.ts). */
    readonly isVectorTile = true;
    // Config
    url?: string;
    private _tileJsonUrl: string | null = null;
    private _tileJsonPending = false;
    name?: string;
    private _metaVectorLayers: any[] | null = null;
    private _userStyles: Record<string, any> = {};
    private _userStyleOverrides = false;
    attributionTitle: string;
    attributionUrl: string;
    visible: boolean;
    minZoom: number;
    maxZoom: number;
    labelPosition: PoiLabelPosition;
    minNativeZoom: number;
    maxNativeZoom: number;
    lineWidthMultiplier: number;
    fillOpacity: number;
    depthTest: boolean;
    visibleLayers: string[] | null;
    invisibleLayers: string[] | null;
     
    zoomOffset: number;
    extend: boolean;
    buildings3d: boolean;
    buildings3dMinZoom: number;
    buildingEdges: boolean;
    buildings3dOpacity: number;
    buildings3dEdgeOpacity: number;
    maxTextLabels: number;
    maxTextPointsPerTile: number;
    maxTextLinesPerTile: number;
    labelDistanceSortZoom: number;
    labelMaxPerTileClose: number;
    labelCullMargin: number;
    labelMaxCameraDistance: number;
    labelScreenGridSize: number;
    labelMaxPerCell: number;
    lineLabelTracking: number;
    lineLabelPriorityMode: string;
    lineLabelHysteresisPx: number;
    lineLabelPlacement: string;
sprite;
    _needsDefaultSprite;
    
    // Internals
    private _debug: boolean;
    private _styles: Record<string, any>;
private _crsCode: string | null;
/** CRS тайловой сетки (z/x/y в URL). Для VT всегда Mercator (pbf-спека), по умолчанию EPSG:3857. */
private _tileCrs: any = null;
/** CRS пользовательского GeoJSON в addExclusionArea. По умолчанию map.inputCRS (обычно EPSG:4326). */
private _exclusionCrs: any = null;
    private _labelIdPrefix: string;
    private _themeRef: any = null;

    private _queueProcessing = false;

    private _tileGroupRenderOrder: number;
    private _map: any = null;
    private _rootGroup: THREE.Group;

    private _tileCache = new Map<string, THREE.Group>();
    private _oldTileGroups: Map<string, THREE.Group> | null = null;
    private _retiredOldKeys = new Set<string>();
    private _groupCache = new Map<string, THREE.Group>();
    private _groupCacheMaxSize: number;

    private _pendingLoads = new Set<string>();
    private _pendingLoadGenerations = new Map<string, number>();
    private _sortedLoadQueue: string[] = [];
    private _activeLoads = 0;
    private _maxConcurrent: number;
    private _queueInterval: number;
    private _queueTimer: ReturnType<typeof setTimeout> | null = null;

    private _lastSourceZoom = -1;
    private _lastDiscreteZoom = -1;
    private _lastUpdateTime = 0;
    private _throttle: number;
    private _generation = 0;
    private _transitionStyleZoom = NaN;

    private _tileDataCache = new Map<string, ArrayBuffer>();
    private _tileDataCacheMaxSize: number;

    private _fillMaterialCache = new Map<string, THREE.Material>();
    private _lineMaterialCache = new Map<string, THREE.Material>();
    private _lineMaterialsSet = new Set<LineMaterial>();
    private _dynamicLineMaterialsSet = new Set<LineMaterial>();
    private _managedMaterials = new WeakSet<THREE.Material>();
    private _managedGeometries = new WeakSet<THREE.BufferGeometry>();
    private _pointGeometryCache = new Map<string, THREE.BufferGeometry>();

    private _exclusionAreas: Array<Array<{ x: number; z: number }>> = [];
    private _exclusionLayers = new Set<string>();

    private _lastCanvasSize = { width: -1, height: -1 };
    private _lastWorldPos = new THREE.Vector3();
    private _lastMovementTime = 0;
    private _lastLabelUpdateTime = 0;
    private _lastCheckCamPos = new THREE.Vector3();
    private _lastCheckZoom = -1;
    private _lastCheckInit = false;
    private _labelsDirty = false;

    private _settledKeys = new Set<string>();
    private _requiredKeys = new Set<string>();
    private _coverageDirty = false;
    private _lastIs3d: boolean | undefined = undefined;
    private _lastStyleZoom = NaN;
    private _lastDashDiscreteZoom = -1; 

    private _lastPrefetchZoom = -1;
    private _prefetchInFlight = new Map<string, Promise<ArrayBuffer | null>>();

    private _raycaster = new THREE.Raycaster();
    private _raycastNDC = new THREE.Vector2();
    private _raycastPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    private _raycastHit = new THREE.Vector3();
    private _tempVec3 = new THREE.Vector3();
    private _canvasSizeVec = new THREE.Vector2();

    private _workerScriptUrls: string[];
    private _worker: Worker | null = null;
    private _workerReady: Promise<void>;
    private _requestId = 0;
    private _pendingWorkerRequests = new Map<number, any>();
    private _lastSelectedLabelIds = new Set<string>();

  constructor(options: VectorTileOptions = {}) {

        this.url = options.url;
        // tiles.json: url остаётся ссылкой на документ, пока не разрешён (см. addTo).
        this._tileJsonPending = isTileJsonUrl(options.url);
        this._tileJsonUrl = this._tileJsonPending ? options.url! : null;
        const rawScripts = options.workerScripts ?? getDefaultWorkerScripts();

this._crsCode = options.crs ?? null;
this._tileCrs = null;
this._exclusionCrs = null;
        this._labelIdPrefix = `vt:${_nextVectorLabelLayerId++}:`;

        this.attributionTitle = options.attributionTitle || '';
        this.attributionUrl = options.attributionUrl || '';

        this.visible = options.visible ?? true;
        this.minZoom = options.minZoom ?? 0;
        this.maxZoom = options.maxZoom ?? Infinity;
        this._themeRef = options.theme ?? LIGHT_THEME;
this.labelPosition = options.labelPosition ?? 'bottom';
        if (options.maxSourceZoom !== undefined && options.maxNativeZoom === undefined) {
            console.warn('VectorTile: опция maxSourceZoom устарела, используйте maxNativeZoom. ' +
                'Значение maxSourceZoom будет использовано как maxNativeZoom.');
        }
        if (options.minSourceZoom !== undefined && options.minNativeZoom === undefined) {
            console.warn('VectorTile: опция minSourceZoom устарела, используйте minNativeZoom. ' +
                'Значение minSourceZoom будет использовано как minNativeZoom.');
        }

 if (options.sprite !== undefined) {
            this.sprite = options.sprite; // null отключит иконки, Sprite - использует его
            this._needsDefaultSprite = false;
        } else {
            this.sprite = null;
            this._needsDefaultSprite = true;
        }


        this.minNativeZoom = options.minNativeZoom ?? options.minSourceZoom ?? 0;
        this.maxNativeZoom = options.maxNativeZoom ?? options.maxSourceZoom ?? 14;
        this.lineWidthMultiplier = options.lineWidthMultiplier ?? 1.0;
        this.fillOpacity = options.fillOpacity ?? 1.0;
this.depthTest = options.depthTest ?? true;
        this.visibleLayers = options.visibleLayers || null;
        this.invisibleLayers = options.invisibleLayers || null;
        this.zoomOffset = options.zoomOffset ?? -1;
        // extend: полярные тайлы тянем до полюса на глобусе (по умолчанию true).
        this.extend = (options as any).extend ?? true;
        this.buildings3d = options.buildings3d ?? true;
        this.buildings3dMinZoom = options.buildings3dMinZoom ?? 17;
        this.buildingEdges = options.buildingEdges ?? true;

        this.maxVisibleTiles = (options as any).maxVisibleTiles ?? 50;
this.maxTileDistanceFactor = (options as any).maxTileDistanceFactor ?? 4;

this._tileDataCacheMaxSize = options.tileDataCacheMaxSize
    ?? Math.max(200, this.maxVisibleTiles * 2);
this._groupCacheMaxSize = options.groupCacheMaxSize
    ?? Math.max(100, Math.ceil(this.maxVisibleTiles * 1.5));

        this.maxTextLabels = options.maxTextLabels ?? 150;
        this.maxTextPointsPerTile = options.maxTextPointsPerTile ?? 500;
        this.maxTextLinesPerTile = options.maxTextLinesPerTile ?? 500;
        this.labelDistanceSortZoom = options.labelDistanceSortZoom ?? 17;
        this.labelMaxPerTileClose = options.labelMaxPerTileClose ?? 20;
        this.labelCullMargin = options.labelCullMargin ?? 250;
        this.labelMaxCameraDistance = options.labelMaxCameraDistance ?? 0;

        // Ограничение плотности подписей по экранной сетке
        this.labelScreenGridSize = options.labelScreenGridSize ?? 128;
        this.labelMaxPerCell = Math.max(1, options.labelMaxPerCell ?? 2);
        this._lastSelectedLabelIds = new Set<string>();

        this.lineLabelTracking = options.lineLabelTracking ?? 1.35;
        this.lineLabelPriorityMode = options.lineLabelPriorityMode ?? 'tile';
        this.lineLabelHysteresisPx = options.lineLabelHysteresisPx ?? 40;
        this.lineLabelPlacement = options.lineLabelPlacement ?? 'auto';

        this._debug = options.debug ?? false;
const baseStyles =
    (options.tileSpec || options.theme)
        ? resolveStyle(options.tileSpec ?? OPENMAPTILES_SPEC, options.theme ?? LIGHT_THEME)
        : DEFAULT_STYLES;
this._styles = this._mergeStyles(baseStyles, options.styles || {});
        // Явно заданные стили/спецификация отключают авто-подстройку под схему TileJSON.
        this._userStyles = options.styles || {};
        this._userStyleOverrides = !!(options.tileSpec || options.theme || options.styles);
        this._tileGroupRenderOrder = options.tileGroupRenderOrder ?? 1_000_000;
        this._rootGroup = new THREE.Group();
        this._rootGroup.visible = this.visible;
        this._rootGroup.renderOrder = this._tileGroupRenderOrder;

        this._maxConcurrent = options.maxConcurrent ?? 4;
        this._queueInterval = options.queueInterval ?? 250;
        this._throttle = options.updateThrottle ?? 150;

        this._tileDataCacheMaxSize = options.tileDataCacheMaxSize ?? 200;
        this._groupCacheMaxSize = options.groupCacheMaxSize ?? 100;

        this.buildings3dOpacity = options.buildings3dOpacity ?? 0.8;
        this.buildings3dEdgeOpacity = options.buildings3dEdgeOpacity ?? this.buildings3dOpacity;

        this._workerScriptUrls = rawScripts.map((s) => {
            if (/^https?:\/\//i.test(s) || s.startsWith('/')) return s;
            if (!_MODULE_DIR) return assetUrl(s);
            try { return new URL(s, _MODULE_DIR).href; }
            catch (e) { console.error('Invalid worker script URL:', s, e); return s; }
        });

        if (this._workerScriptUrls.length < 2) {
            console.warn('VectorTile: workerScripts должен содержать два URL (tpb.js и earcut.js).');
        }

        this._workerReady = this._initWorker();
    }

        getThemeBackground(): string | null {
  return this._themeRef?.backgroundColor ?? null;
}

    async _initDefaultSprite() {
        try {
            // Резолвим пути относительно папки, где лежит сам VectorTile.js (то есть js/)
            const jsonUrl = assetUrl('sprite/sprite.json');
            const pngUrl = assetUrl('sprite/sprite.png');

            const s = new Sprite(jsonUrl, pngUrl);
            await s.load();
            
            this.sprite = s;
            this._labelsDirty = true;
            if (this._map && this._map.textManager) {
                this._refreshTextLabelsForVisibleTiles();
            }
        } catch (err) {
            console.warn('VectorTile: Не удалось загрузить дефолтный спрайт. Иконки будут отключены.', err);
        }
    }

    // ========================================================================
    // Проекционные хелперы (tile-CRS ↔ map-CRS)
    // ========================================================================

    /**
     * Нужна ли деформация геометрии из tile-CRS в map-CRS.
     *
     * Возвращает `false`, если проекции эквивалентны:
     *  • один и тот же объект проекции;
     *  • обе проекции принадлежат Mercator-семейству (численно совпадают
     *    на уровне world-координат, деформация не требуется).
     *
     * В сценарии Mercator→Mercator (по умолчанию) деформация НЕ включается —
     * вся ветка `if (this._isDeformed)` пропускается целиком, нулевая
     * стоимость по сравнению с текущим поведением.
     */
get _isDeformed(): boolean {
    const map = this._map;
    const tileCrs = this._tileCrs;
    if (!map || !tileCrs || !map.projection) return false;
    if (tileCrs === map.projection) return false;
    return tileCrs.code !== map.projection.code;
}
    /**
     * Проецирует точку из tile-CRS в map-CRS.
     *
     * Обе системы — world-координаты Three.js, где Z-ось направлена «вниз»
     * (юг), а внутренние проекционные координаты используют Y-вверх. То есть
     * `projY = -worldZ`.
     *
     * @param wx tile-CRS world X
     * @param wz tile-CRS world Z (Z-вниз)
     * @returns `{x, z}` в map-CRS world или `null`, если точка вне домена
     *          проекции (например, полюс в Mercator).
     */
    _tileToMap(wx: number, wz: number): { x: number; z: number } | null {
        const map = this._map;
        const tileCrs = this._tileCrs;
        if (!map || !tileCrs) return null;

        const lonLat = tileCrs.toLonLat([wx, -wz]);
        if (!lonLat || !Number.isFinite(lonLat[0]) || !Number.isFinite(lonLat[1])) return null;

        const p = typeof map.projection.fromLonLatSafe === 'function'
            ? map.projection.fromLonLatSafe(lonLat)
            : map.projection.fromLonLat(lonLat);
        if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null;

        return { x: p[0], z: -p[1] };
    }

    /**
     * Обратное к {@link _tileToMap}: map-CRS world → tile-CRS world.
     * Нужно для `identify` (проекция клика) и для сортировки загрузки
     * новых тайлов по расстоянию до цели камеры.
     */
    _mapToTile(mx: number, mz: number): { x: number; z: number } | null {
        const map = this._map;
        const tileCrs = this._tileCrs;
        if (!map || !tileCrs) return null;

        const lonLat = map.projection.toLonLat([mx, -mz]);
        if (!lonLat || !Number.isFinite(lonLat[0]) || !Number.isFinite(lonLat[1])) return null;

        const p = typeof tileCrs.fromLonLatSafe === 'function'
            ? tileCrs.fromLonLatSafe(lonLat)
            : tileCrs.fromLonLat(lonLat);
        if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null;

        return { x: p[0], z: -p[1] };
    }
}

// ============================================================================
// Declaration merging — методы, приходящие из миксинов
// ============================================================================

export interface VectorTile {

    // --- labels ---
    _forEachShownGroup(cb: (group: THREE.Group) => void): void;
    _getPointLabelId(pt: WorkerTextPoint, group: THREE.Group): string;
    _removeTextLabelsForGroup(group: THREE.Group | null | undefined): void;
    _refreshTextLabelsForVisibleTiles(): void;
    _collectLabelCandidates(): { candidates: any[]; isClose: boolean };
    _selectCandidatesByScreenGrid(candidates: any[]): any[];

    // --- materials ---
    _getFillMaterial(styleKey: string): THREE.Material;
    _getFillMaterialFromData(layerName: string, color: number, opacity: number | undefined): THREE.Material;
    _getLineMaterial(styleKey: string, dash?: number[]): LineMaterial;
    _getLineMaterialFromData(layerName: string, color: number, width: number, dash: number[] | undefined): LineMaterial;
    _getDynamicLineMaterial(line: WorkerLine): LineMaterial | null;
    _evalCurve(c: WidthSpec, z: number): number;
    _updateDynamicLineMaterials(continuousZoom: number, discreteZoom: number): void;
    _getPointGeometry(radius: number): THREE.BufferGeometry;
    _concatF32(arrays: Float32Array[]): Float32Array;
    _getBuildingMaterial(color: number, opacity?: number): THREE.Material;
    _getBuildingDepthMaterial(): THREE.Material;
    _getBuildingEdgeMaterial(color: number, opacity?: number): THREE.Material;

    // --- worker ---
    _initWorker(): Promise<void>;
    _onWorkerMessage(data: any): void;
    _buildGroupFromWorkerResult(group: THREE.Group, result: any): void;
    _populateGroup(group: THREE.Group, result: any, df: any): boolean;
    _isGlobeMode(): boolean;
    _globeWorkerParams(): { a: number; e2: number; halfX: number; halfY: number; maxLatDeg: number | null };
    _getVisibleTileKeysGlobe(z: number): Set<string>;
    _fatLineSegmentsFromPositions(positions: Float32Array | ArrayLike<number> | undefined): Float32Array | null;
    _addFatLineFromPositions(group: THREE.Group, positions: any, material: any, renderOrder: number | undefined): void;
    _sendToWorker(buffer: ArrayBuffer, z: number, x: number, y: number, is3d: boolean,
        existingGroup?: THREE.Group | null, generation?: number, styleZoom?: number): Promise<THREE.Group | null>;
    identify(sceneX: number, sceneZ: number, opts?: { tolerance?: number }): Promise<any>;

    // --- coverage ---
    _is3dNow(): boolean;
    _getCurrentTileStyleZoom(map?: any): number;
    _pickSourceZoom(map: any): number;
    _isTileRequestCurrent(map: any, generation: number, sourceZoom: number, styleZoom: number): boolean;
    _adoptTile(key: string, group: THREE.Group | null | undefined, visible?: boolean, generation?: number, styleZoom?: number): boolean;
    _stashGroup(key: string, group: THREE.Group | null | undefined): void;
    _beginTransition(newZ: number, styleZoom: number): void;
    _resolveCoverage(): void;
    maxVisibleTiles: number;
maxTileDistanceFactor: number;

    // --- loading ---
    _prefetchNextZoom(z: number): void;
    _processQueue(): void;
    _loadTile(z: number, xSlippy: number, ySlippy: number): Promise<void>;
    _getVisibleTileKeys(z: number): Set<string>;
    _setTileDataCache(key: string, buffer: ArrayBuffer): void;
    _getTileDataCache(key: string): ArrayBuffer | undefined;
    _clearAllTiles(): void;
    _clearGroupCache(): void;
    _clearOldTilesNow(): void;
    _disposeTile(group: THREE.Group | null | undefined): void;
    _invalidateAllTiles(): void;

    // --- lifecycle ---
    setVisible(visible: boolean): void;
    _applyRenderOrder(baseOrder: number): void;
    _mergeStyles(base: Record<string, any>, overrides: Record<string, any>): Record<string, any>;
    addTo(map: any): this;
    removeFromMap(): void;
    addExclusionArea(collection: any, layers: string[]): this;
    _postUpdate(map: any): void;



}

// ============================================================================
// Mixins
// ============================================================================

function applyMixin(target: any, mixin: any): void {
    const descriptors = Object.getOwnPropertyDescriptors(mixin);
    delete descriptors.constructor;
    Object.defineProperties(target, descriptors);
}

applyMixin(VectorTile.prototype, VectorTileMaterialsMixin);
applyMixin(VectorTile.prototype, VectorTileLabelsMixin);
applyMixin(VectorTile.prototype, VectorTileWorkerMixin);
applyMixin(VectorTile.prototype, VectorTileCoverageMixin);
applyMixin(VectorTile.prototype, VectorTileLoadingMixin);
applyMixin(VectorTile.prototype, VectorTileLifecycleMixin);

// Backward compatibility.
export const VectorTileLayer = VectorTile;