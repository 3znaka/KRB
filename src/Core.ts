// Core.ts
import { THREE } from './js_TP/tpb.js';
import { DEFAULTS } from './Defaults.js';
import { Projections } from './Projections.js';
import { TileManager, isRasterLayer } from './Tiles.js';
import { TextManager } from './TextManager.js';
import { initUI } from './Ui.js';
import { PopupManager } from './PopupManager.js';
import { InteractionManager } from './Interaction.js';
import { NoiseElevationProvider } from './NoiseElevation.js';
import { View } from './View.js';
import { Graticule, GraticuleOptions } from './Graticule.js';
import { GeoJSONExporter } from './GeoJSONExporter.js';  
import { Downloader } from './Downloader.js';
import { createWorldSurface } from './WorldSurface.js';
import { GlobeInertia } from './GlobeInertia.js';
import type { FlatSurface, GlobeSurface } from './WorldSurface.js';


// Примеси
import { CoreElevationMixin } from './CoreElevation.js';
import { CoreCameraMixin } from './CoreCamera.js';
import { CoreCoordinatesMixin } from './CoreCoordinates.js';
import { CoreLayersMixin } from './CoreLayers.js';
import { CoreInputMixin } from './CoreInput.js';
import { CoreLifecycleMixin } from './CoreLifecycle.js';
import { CoreEventsMixin } from './CoreEvents.js';
import { CoreCrsMixin } from './CoreCrs.js';

// =====================================================================
// ИНТЕРФЕЙСЫ
// =====================================================================

export interface KrbMapOptions {
    target: string;
    sprite?: any;

    view: View;
    crs?: string;
    projection?: string;
    inputCRS?: string;
    zoomOffset?: number;
    minReliefZ?: number;
    maxReliefZ?: number;
    /** Радиус Земли в world-единицах (для калибровки камеры и дистанций). */
radius?: number;
    /** @deprecated Используйте `radius`. */
    R?: number;
    segments?: number;
    
    animDuration?: number;
    tileMargin?: number;
    tileMarginBg?: number;
    visibleUpdateThrottle?: number;
    maxWorkerRequests?: number;
    baseZoom?: number;
    baseDistance?: number;
    objectRenderDistanceFactor?: number;
    /** Глобус: зум, до которого (включительно) отдаление идёт из центра. По умолчанию 5. */
    globeCenterZoomOutMax?: number;
    /** Глобус: зум, до которого (включительно) приближение идёт из центра. По умолчанию 4. */
    globeCenterZoomInMax?: number;
    /** Глобус: множитель дистанции для совпадения обзорности с плоской картой (по умолчанию 2^-0.8). */
    globeViewScale?: number;
    staticBgZoom?: number;
    antialias?: boolean;
    tileLighting?: boolean;
    tileLightingRoughness?: number;
    tileLightingMetalness?: number;
    tileLightingEmissive?: number;
    /** Включить тени от солнца (renderer.shadowMap + sunLight.castShadow). По умолчанию false. */
    shadows?: boolean;
    /** Размер карты теней (px). По умолчанию 2048. */
    shadowMapSize?: number;
    /** Мягкость края тени 0…10. По умолчанию 3. */
    shadowRadius?: number;
    /** Размытие PCF 0…10. По умолчанию 2. */
    shadowBlur?: number;
    cameraTerrainClearance?: number;
    minCameraHeightOffset?: number;
    autoPause?: boolean;
     layers?: any[];                     // только тайловые конфиги 
    objectLayers?: MapObjectLayer[];    // явный список объектных слоёв
    graticule?: Graticule | GraticuleOptions | false;  // удобство для сетки
    /** Капители: все подписи карты выводятся заглавными буквами. По умолчанию false. */
    titleCaps?: boolean;

dragRuler?: boolean;
    panInertia?: boolean;

    panFriction?: number;
    backgroundColor?: string | number;
    debug?: boolean;
    globe?: boolean;
maxBounds?: [[number, number], [number, number]];
}

interface TouchState {
    isPinching: boolean;
    startDist: number;
    startZoom: number;
    accumulatedLineAngle: number;
    id0: number | null;
    id1: number | null;
    prevDist: number;
    prevAngle: number;
    prevMidX: number;
    prevMidY: number;
    prevAzimuth: number;
    prevPitch: number;

    // NEW: для классификации жеста
    startAngle: number;
    startMidX: number;
    startMidY: number;
    startPitch: number;
    activeGesture: 'zoomRotate' | 'tilt' | null;
}

export interface MapObjectLayer {
    addTo(map: KrbMap): void;
    removeFromMap(): void;
    _postUpdate?(map: KrbMap): void;
    _applyRenderOrder?(base: number): void;
    _map?: KrbMap | null;
    getBounds?(crs?: string): [[number, number], [number, number]] | null;
    getThemeBackground?(): string | number | null;
    setVisible?(v: boolean): void;
    isVisible?(): boolean;
}

// =====================================================================
// КЛАСС КАРТЫ
// =====================================================================

/** Основной класс карты; группы методов вынесены в примеси CoreElevation, CoreCamera, CoreCoordinates, CoreLayers, CoreInput, CoreLifecycle. */
export class KrbMap {
    debug: boolean;
    // --- Публичные свойства ---
    targetElement: HTMLElement;
    sprite: any;
    layers: any[];
    view: View;
    projection: any;
    inputCRS: any;
    hasTileLayers: boolean;
    R: number;
    WORLD_SIZE: number;
    _globeDragStartPoint: any = null; 
    MAX_MERCATOR: number;
    WORLD_EXTENT: number;
    TILE_PIXELS: number;
    SEGMENTS: number;
    ANIM_DURATION: number;
    MIN_ZOOM: number;
    MAX_ZOOM: number;
    ZOOM_SENSITIVITY: number;
    /** Глобус: зум, до которого (включительно) отдаление идёт из центра. */
    GLOBE_CENTER_ZOOM_OUT_MAX: number;
    /** Глобус: зум, до которого (включительно) приближение идёт из центра. */
    GLOBE_CENTER_ZOOM_IN_MAX: number;
    /** Глобус: множитель дистанции камеры для совпадения обзорности с плоской картой (эталон 2^-0.8). */
    GLOBE_VIEW_SCALE: number;
    TILE_MARGIN: number;
    TILE_MARGIN_BG: number;
    VISIBLE_UPDATE_THROTTLE: number;
    MAX_WORKER_REQUESTS: number;
    BASE_ZOOM: number;
    BASE_DISTANCE: number;
    objectRenderDistanceFactor: number;
    staticBgZoom: number;
    antialias: boolean;
    tileLighting: boolean;
    tileLightingRoughness: number;
    tileLightingMetalness: number;
    tileLightingEmissive: number;
    /** Тени от солнца включены. */
    shadows: boolean;
    shadowMapSize: number;
    shadowRadius: number;
    shadowBlur: number;
    /** Камера теней уже инициализирована (иначе первый кадр без теней). */
    _shadowCamInit = false;
    CAMERA_TERRAIN_CLEARANCE: number;
    continuousZoom: number;
    targetContinuousZoom: number;
    currentDiscreteZoom: number;
    tileCRS: any;
    deformedTiles: boolean;
    /** Глобус-режим (см. KrbMapOptions.globe). */
    globe: boolean;
    /** Поверхность мира: плоскость или эллипсоид. Создаётся в конструкторе. */
    surface: FlatSurface | GlobeSurface;

dragRuler: boolean;
    _rulerDragging: boolean = false; 
    

    allowRotate: boolean;
    allowPitch: boolean;

    globalElevCache: Map<any, any>;

    // --- Инерция ---
    panInertia: boolean;
    panFriction: number;

    _panVelX: number;
    _panVelZ: number;
    _panLastMoveTime: number;
    _panLastWorldX: number;
    _panLastWorldZ: number;

    // ── Инерция вращения глобуса (MapLibre-подобная, см. GlobeInertia.ts) ──
    _globeInertia: GlobeInertia;
    _globeOrbitLastMoveTime: number;
    /** Последний шаг орбиты попал в диск глобуса (оба луча). */
    _globeLastPickedHit: boolean;

    // ── события ──
_eventHandlers: Map<string, Set<(payload?: any) => void>>;
_lastCamState: { centerX: number; centerZ: number; zoom: number; pitch: number; bearing: number } | null;
_moveActive: boolean;
_zoomActive: boolean;
_rotateActive: boolean;
_pitchActive: boolean;
_lastMoveTime: number;
_lastMoveEndTime: number;
_idleFired: boolean;
_firstRenderDone: boolean;
_padding: { top: number; right: number; bottom: number; left: number } | null = null;
_maxBounds: { minLon: number; maxLon: number; minLat: number; maxLat: number } | null = null;
_lastBoundsCheck: { tx: number; tz: number; wx: number; wz: number } | null = null;
_uiHandle: { destroy: () => void } | null = null;

_globeGrabActive: boolean = false;
_globeGrabDir: any;

    // --- Three.js объекты (пока any, т.к. THREE из tpb.js) ---
    scene: any;
    camera: any;
    renderer: any;
    controls: any;
    worldGroup: any;
    staticBgGroup: any;
    ambientLight: any;
    sunLight: any;
    /** Сохранённое положение Солнца (setSun / setSunTime). */
    _sunAzimuth: number | null = null;
    _sunAltitude: number | null = null;
    _sunLonLat: [number, number] | null = null;
    _sunApplied = false;
    _sunDir: any = null;
    _sunUp: any = null;
    _sunEast: any = null;
    _sunSouth: any = null;
    groundPlane: any;
    raycasterDragger: any;
    mouse: any;
    intersection: any;
    touchMouse: any;
    touchDragLocalPoint: any;
    dragLocalPoint: any;
    clock: any;

    // --- Временные векторы (кэш) ---
    _tempVec3a: any;
    _tempVec3b: any;
    _tempVec3c: any;
    _tempDir: any;
    _tempTarget: any;
    _tempPlacementOut: any;
    _tempRaycaster: any;
    _tempMouse: any;
    _tempPool: {
        v3: any[];
        v2: any[];
        idx: number;
    };

    // --- Менеджеры (пока any, т.к. они не типизированы) ---
    textManager: any;
    popupManager: any;
    interaction: any;

    // --- Внутреннее состояние ---
    _rasterLayers: any[];
    _elevationLayer: any;
    _tileLayer: any;
    _elevationProvider: any;
    _tileManagers: any[];
    _dynamicLayers: any[];

    _surfaceMaxHeightCache: Map<string, number>;
    _surfaceMaxHeightCacheMaxSize: number;
    lastVisibleUpdateTime: number;
    _defaultZoomOffset: number;
    _defaultMinReliefZ: number | undefined;
    _defaultMaxReliefZ: number | undefined;

    _disposed: boolean;
    _paused: boolean;
    _pauseReasons: Set<string>;
    _autoPauseDisabled: boolean;
    _onVisChange: (() => void) | null;
    _io: IntersectionObserver | null;
    _rafId: number | null;
    _abortController: AbortController | null;

    _cameraAnimation: any;
    _cameraAnimations: { pitch: any, bearing: any };
    _cameraAnimFrame: number | null;
    _controlsDampingWasEnabled: boolean;
    _lastWrapCheck: number;
    _currentDeltaTime: number;

    touchDragActive: boolean;
    isDragging: boolean;
    _mouseDownX: number;
    _mouseDownY: number;
    _globeLastX: number;
    _globeLastY: number;
    _mouseMoved: boolean;
    touchState: TouchState;

    _zoomPivotActive: boolean;
    _zoomPivotX: number;
    _zoomPivotY: number;

    // ── Глобус: поворот (bearing) и наклон (pitch) ──
    /** Наклон камеры, рад (0 = строго сверху); действует с зума ≥ 5–6. */
    _globePitch: number;
    /** Азимут вида, рад (0 = север сверху). */
    _globeBearing: number;
    /** Куда плавно доводится pitch/bearing (setPitch/setBearing/rotateToNorth). */
    _globePitchTarget: number;
    _globeBearingTarget: number;
    /** Якорь правого драга на глобусе: точка поверхности под курсором. */
    _globeRotateAnchor: any;
    _globeRotateAnchorX: number;
    _globeRotateAnchorY: number;
    /** Billboard-окклюдер глобуса (depth-only), см. GlobeSurface.createOccluder. */
    _globeOccluder: any = null;

    _rotatePivotActive: boolean;
    _rotatePivot: any;
    _rotatePivotX: number;
    _rotatePivotY: number;
    _rotateLastX: number;
    _rotateLastY: number;

    private _defaultBackgroundColor: any = 0xffffff;
private _backgroundColor: any = null;
private _backgroundExplicit = false;

private _downloader: Downloader | null = null;

private _refreshExtents(): void {
    this.WORLD_SIZE    = 2 * this.projection.halfExtentX;
    this.MAX_MERCATOR  = this.projection.halfExtentX;
    this.WORLD_EXTENT  = this.WORLD_SIZE;
}

private _geoJSONExporter: GeoJSONExporter | null = null;

get geoJSONExporter(): GeoJSONExporter {
    if (!this._geoJSONExporter) {
        this._geoJSONExporter = new GeoJSONExporter(this.projection);
    }
    return this._geoJSONExporter;
}

/* Extent MAP-проекции (мир, в котором живут worldGroup-меши) */
get mapHalfExtentX() { return this.projection.halfExtentX; }
get mapHalfExtentY() { return this.projection.halfExtentY; }

get ellipsoid()      { return this.projection.ellipsoid; }
get meanRadius()     { return this.projection.meanRadius; }
get authalicRadius() { return this.projection.authalicRadius; }

/* Extent TILE-CRS (домен сетки z/x/y, определяется layer.crs) */
get tileHalfExtentX() { return this.tileCRS.halfExtentX; }
get tileHalfExtentY() { return this.tileCRS.halfExtentY; }

get downloader(): Downloader {
    if (!this._downloader) {
        this._downloader = new Downloader(this.geoJSONExporter);
    }
    return this._downloader;
}

    constructor(options: KrbMapOptions) {
        if (!options) throw new Error('Map constructor: options object is required');

        const el = document.getElementById(options.target);
        if (!el) throw new Error('Target element not found');
        this.targetElement = el;
        el.classList.add('krb-map');

this.debug = options.debug ?? false;
        this.sprite = options.sprite ?? null; 
        this.layers = options.layers || [];
        if (!options.view) throw new Error('View required');
        this.globalElevCache = new Map();
        this.view = options.view;
this.hasTileLayers = this.layers.some((layer: any) =>
    !!(isRasterLayer(layer) || layer.elevation) ||
    (typeof layer?.addTo === 'function' &&
     (layer?.isTileLayer === true || layer?.constructor?.name?.includes?.('Tile')))
);

this.allowRotate = this.view.allowRotate ?? true;
this.allowPitch  = this.view.allowPitch  ?? true;

this.dragRuler = options.dragRuler ?? true;

        if (options.crs && options.projection && options.crs !== options.projection) {
            console.warn(
                `KrbMap: заданы и crs='${options.crs}', и projection='${options.projection}'; использую crs.`
            );
        }
        this.projection = Projections.getWorld(options.crs ?? options.projection ?? 'EPSG:3857');
        this.globe = options.globe === true;
this.surface = createWorldSurface(this.projection, this.globe);
        this._resolveViewCenter();

        this.inputCRS = options.inputCRS
    ? Projections.getRaw(options.inputCRS)
    : Projections.getRaw('EPSG:4326');

     this._elevationProvider = null;
this._rebuildRasterRegistry();

        this._surfaceMaxHeightCache = new Map();
        this._surfaceMaxHeightCacheMaxSize = 500;
        this.lastVisibleUpdateTime = 0;

        this._globeGrabDir = new THREE.Vector3();

        this._defaultZoomOffset = options.zoomOffset ?? 0;
        this._defaultMinReliefZ = undefined;
        this._defaultMaxReliefZ = undefined;

        if (options.zoomOffset !== undefined && this._tileLayer?.zoomOffset !== undefined) {
            console.warn(
                'KrbMap: заданы и options.zoomOffset, и zoomOffset у тайлового слоя; ' +
                'использую значение слоя. Уберите options.zoomOffset.'
            );
        }

        if (options.minReliefZ !== undefined) {
            console.warn('KrbMap: опция minReliefZ устарела, используйте Tile.minElevationNativeZoom.');
            if (this._elevationLayer) {
                this._elevationLayer.minElevationNativeZoom = options.minReliefZ;
            } else {
                this._defaultMinReliefZ = options.minReliefZ;
            }
        }
        if (options.maxReliefZ !== undefined) {
            console.warn('KrbMap: опция maxReliefZ устарела, используйте Tile.maxElevationNativeZoom.');
            if (this._elevationLayer) {
                this._elevationLayer.maxElevationNativeZoom = options.maxReliefZ;
            } else {
                this._defaultMaxReliefZ = options.maxReliefZ;
            }
        }




const radiusOpt = options.radius ?? options.R;
this.R = radiusOpt ?? this.projection.meanRadius;
if (radiusOpt !== undefined && Math.abs(radiusOpt - this.projection.meanRadius) > 1) {
    console.warn(
        `KrbMap: radius=${radiusOpt} не совпадает со средним радиусом ` +
        `${this.projection.code} в world-единицах ` +
        `(${this.projection.meanRadius.toFixed(1)}). ` +
        `radius влияет только на калибровку камеры; extent тайлов берётся из проекции.`
    );
}

this._refreshExtents();

        this.TILE_PIXELS = 256;
        this.SEGMENTS = options.segments ?? DEFAULTS.SEGMENTS;
        this.ANIM_DURATION = options.animDuration ?? DEFAULTS.ANIM_DURATION;
        this.MIN_ZOOM = this.view.minZoom;
        if (this.globe) this.MIN_ZOOM = Math.min(this.MIN_ZOOM, -3);
        this.MAX_ZOOM = this.view.maxZoom;
        this.ZOOM_SENSITIVITY = this.view.zoomSensitivity;
        this.GLOBE_CENTER_ZOOM_OUT_MAX = options.globeCenterZoomOutMax ?? 5;
        this.GLOBE_CENTER_ZOOM_IN_MAX = options.globeCenterZoomInMax ?? 4;
        this.GLOBE_VIEW_SCALE = options.globeViewScale ?? Math.pow(2, -0.8);
        this.TILE_MARGIN = options.tileMargin ?? DEFAULTS.TILE_MARGIN;
        this.TILE_MARGIN_BG = options.tileMarginBg ?? DEFAULTS.TILE_MARGIN_BG;
        this.VISIBLE_UPDATE_THROTTLE = options.visibleUpdateThrottle ?? DEFAULTS.VISIBLE_UPDATE_THROTTLE;
        this.MAX_WORKER_REQUESTS = options.maxWorkerRequests ?? DEFAULTS.MAX_WORKER_REQUESTS;
        this.BASE_ZOOM = options.baseZoom ?? DEFAULTS.BASE_ZOOM;
        this.BASE_DISTANCE = options.baseDistance ?? DEFAULTS.BASE_DISTANCE;
        this.objectRenderDistanceFactor = options.objectRenderDistanceFactor ?? DEFAULTS.OBJECT_RENDER_DISTANCE_FACTOR;
        this.staticBgZoom = options.staticBgZoom ?? DEFAULTS.STATIC_BG_ZOOM;
        this.antialias = options.antialias ?? true;

        this.tileLighting          = options.tileLighting          ?? false;
        this.tileLightingRoughness = options.tileLightingRoughness ?? 0.7;
        this.tileLightingMetalness = options.tileLightingMetalness ?? 0.0;
        this.tileLightingEmissive  = options.tileLightingEmissive  ?? 0.5;

        this.shadows        = options.shadows ?? false;
        this.shadowMapSize  = options.shadowMapSize ?? 4096;
        this.shadowRadius   = options.shadowRadius ?? 1;
        this.shadowBlur     = options.shadowBlur ?? 4;

        this.CAMERA_TERRAIN_CLEARANCE =
            options.cameraTerrainClearance
            ?? options.minCameraHeightOffset
            ?? 5;

        this.continuousZoom = this.view.zoom;
        this.targetContinuousZoom = this.view.zoom;
        this.currentDiscreteZoom = this.view.zoom;

        // ── инерция ──
        this.panInertia     = options.panInertia    ?? true;
        this.panFriction    = options.panFriction   ?? 0.002;

        this._panVelX = 0;
        this._panVelZ = 0;
        this._panLastMoveTime = 0;
        this._panLastWorldX = 0;
        this._panLastWorldZ = 0;
        this._globeInertia = new GlobeInertia();
        this._globeOrbitLastMoveTime = 0;
        this._globeLastPickedHit = false;

        this._disposed = false;
        this._paused = false;
        this._pauseReasons = new Set();
        this._autoPauseDisabled = options.autoPause === false;
        this._onVisChange = null;
        this._io = null;
        this._rafId = null;
        this._abortController = null;
this._initEvents(); 

        this._backgroundColor = options.backgroundColor ?? null;
this._backgroundExplicit = options.backgroundColor !== undefined;
        this.initThree();
        this.initControls();
        if (this.globe) {
    // Дистанция на глобусе — до цели на поверхности (высота над ней).
    this.controls.minDistance = 1;
    this.controls.maxDistance = 1e9;
    // Для глобуса панорамирование обычно отключают (или меняют на вращение)
    this.controls.enablePan = false; 
}
        this.initDragTools();
        this.touchDragActive = false;
        this.touchDragLocalPoint = new THREE.Vector3();
        this.touchMouse = new THREE.Vector2();
        this.initTouchState();
        this._zoomPivotActive = false;
        this._zoomPivotX = 0;
        this._zoomPivotY = 0;
        this._globePitch = 0;
        this._globeBearing = 0;
        this._globePitchTarget = 0;
        this._globeBearingTarget = 0;
        this._globeRotateAnchor = null;
        this._globeRotateAnchorX = 0;
        this._globeRotateAnchorY = 0;

        this._rotatePivotActive = false;
        this._rotatePivot = null;
        this._rotatePivotX = 0;
        this._rotatePivotY = 0;
        this._rotateLastX = 0;
        this._rotateLastY = 0;
                this._globeLastX = 0;
        this._globeLastY = 0;

        this._tempVec3a = new THREE.Vector3();
        this._tempVec3b = new THREE.Vector3();
        this._tempVec3c = new THREE.Vector3();
        this._tempDir = new THREE.Vector3();
        this._tempTarget = new THREE.Vector3();
        this._tempPlacementOut = new THREE.Vector3();
        this._tempRaycaster = new THREE.Raycaster();
        this._tempMouse = new THREE.Vector2();

        this._tempPool = {
            v3: Array.from({ length: 16 }, () => new THREE.Vector3()),
            v2: Array.from({ length: 16 }, () => new THREE.Vector2()),
            idx: 0
        };

const [cx, cz] = this.view.center!;
const initialPitchRad = (this.view.pitch ?? 0) * Math.PI / 180;
const initialBearingRad = (this.view.bearing ?? 0) * Math.PI / 180;

if (this.globe) {
    this.controls.enablePan = false;
    this.controls.enableRotate = false;
    // Дистанция теперь считается до ЦЕЛИ на поверхности, а не до центра
    // Земли, поэтому лимиты — «высота над поверхностью».
    this.controls.minDistance = 1;
    this.controls.maxDistance = 1e9;
    this.camera.up.set(0, 1, 0);

    // Камера на орбите над view.center.
    // ВАЖНО: view.center хранит ПЛОСКИЕ world-координаты [x, z], где
    // z = -y (см. _resolveViewCenter/projectLonLat). Поэтому в toLonLat
    // y надо передавать как -cz; старый вызов toLonLat([cx, cz])
    // переворачивал широту (Москва → 56.75° ю.ш.). Берём канонический
    // центр, который _resolveViewCenter всегда заполняет.
    const [lon0, lat0] = this.view.centerLonLat
        ?? this.projection.toLonLat([cx, -cz]);

    // Цель — точка поверхности в центре экрана; поза — строго сверху,
    // север сверху (pitch/bearing = 0; гейт всё равно обнулит их ниже z=5).
    this.controls.target.copy(this.surface.position(lon0, lat0, 0, this._tempVec3a));
    this._globeApplyPose(this.getTargetDistanceForZoom(this.view.zoom, lat0), 0, 0);
} else {
    // Старый плоский путь
    this.controls.target.set(cx, 0, cz);
    const dist = this.getTargetDistanceForZoom(this.view.zoom);
    const sinP = Math.sin(initialPitchRad);
    const cosP = Math.cos(initialPitchRad);
    this.camera.position.set(
        cx - dist * sinP * Math.sin(initialBearingRad),
        dist * cosP,
        cz + dist * sinP * Math.cos(initialBearingRad)
    );
}
this.controls.update();

        this.worldGroup = new THREE.Group();
        this.worldGroup.position.set(0, 0, 0);
        this.scene.add(this.worldGroup);

        // Глобус: невидимый billboard-окклюдер (depth-only) в центре эллипсоида.
        // Скрывает обратное полушарие для полигонов и тайлов без батч-хаков.
        this._globeOccluder = null;
        if (this.globe && this.surface && typeof this.surface.createOccluder === 'function') {
            this._globeOccluder = this.surface.createOccluder();
            if (this._globeOccluder) this.worldGroup.add(this._globeOccluder);
        }

        this._cameraAnimation = null;
        this._cameraAnimations = { pitch: null, bearing: null };
        this._cameraAnimFrame = null;
        this._controlsDampingWasEnabled = true;
        this._dynamicLayers = [];

        this.textManager = new TextManager(this);
        // Капители: глобально для всех подписей карты (по умолчанию выключены).
        if (options.titleCaps) this.textManager.setTitleCaps(true);
        this.popupManager = new PopupManager(this);
        this.interaction = new InteractionManager(this);

        this._tileManagers = this._rasterLayers.map((layer: any) => new TileManager(this, layer));

        this._rasterLayers.forEach((layer: any) => { layer._map = this; });

for (const mgr of this._tileManagers) {
    mgr.onTileHeightAppliedCallbacks.push(() => {
        if (this._surfaceMaxHeightCache) this._surfaceMaxHeightCache.clear();
        if (this.staticBgGroup && this.staticBgGroup.visible) {
            this.staticBgGroup.visible = false;
        }
        // === ДОБАВИТЬ ЭТУ СТРОКУ ===
        mgr._staticBgAllowed = false; 
    });
}

const objectsToAdd = new Set<MapObjectLayer>();

const isTileConfig = (l: any): boolean =>
    !!l && (isRasterLayer(l) || !!l.elevation);

const isObjectLayer = (l: any): boolean =>
    !!l && !isTileConfig(l) && typeof l.addTo === 'function';

// 1) из layers[]
for (const layer of this.layers) {
    if (isObjectLayer(layer)) objectsToAdd.add(layer);
}

// 2) из objectLayers[]
if (options.objectLayers) {
    for (const l of options.objectLayers) {
        if (isObjectLayer(l)) objectsToAdd.add(l);
    }
}

// 3) из options.graticule
if (options.graticule) {
    const g = (options.graticule instanceof Graticule)
        ? options.graticule
        : new Graticule(options.graticule);
    objectsToAdd.add(g);
}

for (const layer of objectsToAdd) {
    if (layer._map === this) continue;
    try {
        layer.addTo(this);
        this._tryApplyLayerBackground(layer);
        this._dynamicLayers.push(layer);
    } catch (err) {
        console.warn('KrbMap: object layer addTo() failed', layer, err);
    }
}
        // ── END NEW ────────────────────────────────────────────────────────

        this._rebuildLayerStack();

        if (this._elevationLayer && !this._rasterLayers.includes(this._elevationLayer)) {
            const primary = this._tileManagers[0];
            if (primary) primary.setElevationProvider(this._elevationLayer);
        }

        const demoElevLayer = this.layers.find((l: any) => l.elevation === 'demo');
        if (demoElevLayer) {
            const provider = new NoiseElevationProvider({
                ...(demoElevLayer.noise || {}),
                heightScale: demoElevLayer.heightScale ?? 1,
            });
            this.setElevationProvider(provider);
        }

        this.staticBgGroup = new THREE.Group();
        this.worldGroup.add(this.staticBgGroup);
if (!this.globe && this._rasterLayers.length > 0 && this.staticBgZoom > 0) {
    this.createStaticBackgroundLayer();
}

        this._calibrateBaseDistance();

        this._lastWrapCheck = 0;
        this.clock = new THREE.Clock();

        this.bindEvents();
        this.maybeUpdateVisibleTiles(true);

        this._setupAutoPause();

        const maxBounds = options.maxBounds ?? this.view.maxBounds;
if (maxBounds) {
    this.setMaxBounds(maxBounds);  
}


        this.animate();
      requestAnimationFrame(() => {
    if (this._disposed) return;
    this._uiHandle = initUI(this);              
});
    }

    /* ================================================================
       Three.js: сцена, камера, рендерер, свет
       ================================================================ */

    initThree(): void {
this.scene = new THREE.Scene();
const initialBg = this._backgroundExplicit
    ? this._backgroundColor
    : this._defaultBackgroundColor;
this.scene.background = new THREE.Color(initialBg);
        this.camera = new THREE.PerspectiveCamera(
            45,
            this.targetElement.clientWidth / this.targetElement.clientHeight,
            1,
            200000000
        );
        this.renderer = new THREE.WebGLRenderer({ antialias: this.antialias, powerPreference: 'high-performance',  logarithmicDepthBuffer: true, preserveDrawingBuffer: true,  stencil: true,   });
        this.renderer.autoClear = false;  
        this.renderer.setSize(this.targetElement.clientWidth, this.targetElement.clientHeight);
        this._applyDrawingBuffer(this.targetElement.clientWidth, this.targetElement.clientHeight);
        this.targetElement.appendChild(this.renderer.domElement);
        this._bindContextRecovery();

        this.renderer.outputColorSpace = THREE.SRGBColorSpace;

        // Тени от солнца. Без этих трёх настроек castShadow/receiveShadow
        // у объектов — мёртвый код: Three не отрисовывает shadow map вообще.
        // Тип теней: PCFSoftShadowMap = 2 (числовая константа — в bundled-сборке
        // Three константы типов теней на объект THREE не экспортируются).
        // PCFSoft даёт ровный край без полос (VSM их давал из-за 16-битного
        // variance), поэтому основная мягкость достигается разрешением карты.
        if (this.shadows) {
            this.renderer.shadowMap.enabled = true;
            this.renderer.shadowMap.type = 2;
            this.renderer.shadowMap.autoUpdate = true;
        }

        this.ambientLight = new THREE.AmbientLight(0xffffff, 0.8);
        this.scene.add(this.ambientLight);

        this.sunLight = new THREE.DirectionalLight(0xffffff, 3);
        this.sunLight.position.set(1, 2, 3);
        this.scene.add(this.sunLight);
        if (this.shadows) this._configureSunShadow();
    }


/** Устанавливает цвет фона сцены; перезаписывает options.backgroundColor из конструктора. */
setBackgroundColor(color: string | number | null): void {
    if (!this.scene) return;
    if (color == null) color = this._defaultBackgroundColor;
    this.scene.background = new THREE.Color(color);
    this._backgroundColor = color;
}

addObjectLayer(layer: MapObjectLayer): void {
    if (this._disposed) return;
    if (!layer) return;
    if (layer._map === this) return;

    try {
        layer.addTo(this);
        this._tryApplyLayerBackground(layer);
        this._dynamicLayers.push(layer);
        this._rebuildLayerStack();
        this.maybeUpdateVisibleTiles(true);
    } catch (err) {
        console.warn('KrbMap.addObjectLayer: addTo() failed', layer, err);
    }
}

removeObjectLayer(layer: MapObjectLayer): void {
    if (!layer) return;
    const idx = this._dynamicLayers.indexOf(layer);
    if (idx < 0) return;

    try { layer.removeFromMap(); }
    catch (err) { console.warn('KrbMap.removeObjectLayer: removeFromMap() failed', err); }

    this._dynamicLayers.splice(idx, 1);
    if (!this._disposed) {
        this._rebuildLayerStack();
        this.maybeUpdateVisibleTiles(true);
    }
}

getObjectLayers(): MapObjectLayer[] {
    return [...this._dynamicLayers];
}

private _tryApplyLayerBackground(layer: any): void {
    if (this._backgroundExplicit) return;  // явный override приоритетнее
    const bg = typeof layer?.getThemeBackground === 'function'
        ? layer.getThemeBackground()
        : null;
    if (bg != null) this.setBackgroundColor(bg);
}

    /** Включает/выключает тени от солнца на лету. */
    setShadows(on: boolean): void {
        this.shadows = !!on;
        if (!this.renderer) return;
        this.renderer.shadowMap.enabled = !!on;
        // Материалы кэшируют USE_SHADOWMAP — после смены режима их нужно пересобрать.
        this.renderer.shadowMap.needsUpdate = true;
        if (on) this._configureSunShadow();
        else if (this.sunLight) this.sunLight.castShadow = false;

        // Уже созданные тайлы получили receiveShadow при построении —
        // проставляем флаг и им, иначе тень не на что будет падать.
        if (on && this._tileManagers) {
            for (const mgr of this._tileManagers as any[]) {
                try {
                    mgr.tiles?.forEach?.((inst: any) => {
                        if (inst?.mesh) inst.mesh.receiveShadow = true;
                    });
                } catch { /* swallow */ }
            }
        }

        const seen = new Set<any>();
        this.scene?.traverse((o: any) => {
            if (!o.material) return;
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            for (const m of mats) {
                if (!m || seen.has(m)) continue;
                seen.add(m);
                m.needsUpdate = true;
            }
        });
    }

    /** true, если тени включены. */
    getShadows(): boolean { return this.shadows === true; }

    /**
     * Настраивает `sunLight` как источник теней.
     *
     * Ортокамера теней охватывает область вокруг центра вида размером
     * `shadowMapSize`/… — в мировых единицах это сотни метров на городе и
     * масштабируется с высотой камеры, иначе на глобусе тени пропадают.
     */
    _configureSunShadow(): void {
        const light = this.sunLight;
        if (!light) return;
        light.castShadow = true;
        // Разрешение карты теней: выше по умолчанию — точнее край и меньше
        // «отрыва» тени от объекта.
        const size = Math.max(256, Math.min(4096, Math.round(this.shadowMapSize || 4096)));
        light.shadow.mapSize.set(size, size);
        // PCFSoft: край мягкий за счёт PCF-ядра. normalBias мал (он в метрах и
        // сдвигает тень ОТ объекта), bias борется с ака-полосами.
        light.shadow.bias = -0.0001;
        light.shadow.normalBias = 0.02;
        // В PCFSoft radius невелик — большой размывал бы карту неравномерно.
        light.shadow.radius = Math.max(0, Math.min(10, this.shadowRadius ?? 1));
        light.shadow.blurSamples = Math.max(1, Math.min(32, Math.round(this.shadowBlur ?? 4)));

        const cam = light.shadow.camera as any;
        const half = this._shadowExtent();
        cam.left = -half; cam.right = half;
        cam.top = half; cam.bottom = -half;
        // Узкий диапазон near..far: точность глубины shadow map обратно
        // пропорциональна его ширине, а на широком диапазоне тень «отрывается»
        // от объекта на метры.
        const R = this._sunLightDistance();
        cam.near = Math.max(1e-3, R - half * 1.15);
        cam.far = R + half * 1.15;
        cam.updateProjectionMatrix();
        this._shadowCamInit = true;

        if (!light.target) {
            light.target = new THREE.Object3D();
            this.scene?.add(light.target);
        }
        light.shadow.needsUpdate = true;
    }

    /** Расстояние от цели до источника света: всегда за пределами области теней. */
    _sunLightDistance(): number {
        // Свет ставим чуть дальше самой дальней точки области, не больше.
        // Лишний запас (прежние +1000) расширял диапазон near..far и ронял
        // точность глубины shadow map — тень съезжала с объекта.
        return this._shadowExtent() * 2.2;
    }

    /**
     * Полуразмер области теней в мировых единицах: растёт с отдалением камеры,
     * чтобы на глобусе тень оставалась видимой, а вблизи была детальной.
     */
    _shadowExtent(): number {
        const cam = this.camera;
        const tgt = this.controls?.target;
        let dist = 1000;
        if (cam && tgt) dist = cam.position.distanceTo(tgt);
        if (!Number.isFinite(dist) || dist <= 0) dist = 1000;
        // Область теней — окрестность цели. Делаем её тесной относительно
        // дистанции: чем плотнее карта теней, тем точнее край и меньше отрыва.
        // Квантуем по степени двойки, иначе размер «дышит» на каждом кадре
        // и тень дрожит при зуме.
        const raw = Math.max(120, Math.min(4.0e6, dist * 1.2));
        const pow = Math.pow(2, Math.ceil(Math.log2(raw / 120)));
        return 120 * Math.max(1, pow);
    }

    setAmbientLight(color: any, intensity: number = 0.8): void {
        if (!this.ambientLight) { console.warn('Ambient light is not initialized.'); return; }
        this.ambientLight.color.set(color);
        this.ambientLight.intensity = intensity;
    }

    setSunLight(color: any, intensity: number = 1.3, position: any = null): void {
        if (!this.sunLight) { console.warn('Directional (sun) light is not initialized.'); return; }
        this.sunLight.color.set(color);
        this.sunLight.intensity = intensity;
        if (position) {
            if (position instanceof THREE.Vector3) {
                this.sunLight.position.copy(position);
            } else if (Array.isArray(position) && position.length >= 3) {
                this.sunLight.position.set(position[0], position[1], position[2]);
            } else if (typeof position === 'object' && 'x' in position && 'y' in position && 'z' in position) {
                this.sunLight.position.set(position.x, position.y, position.z);
            } else {
                console.warn('Invalid position argument for setSunLight.');
            }
            // Позицию задали напрямую — сохранённые азимут/высота от setSun
            // больше не описывают освещение, и getSun() не должен врать.
            this._sunApplied = false;
            this._sunAzimuth = null;
            this._sunAltitude = null;
            this._sunLonLat = null;
        }
        if (!this.sunLight.target) {
            this.sunLight.target = new THREE.Object3D();
            this.scene?.add(this.sunLight.target);
        }
        this.sunLight.target.position.set(0, 0, 0);
        this.sunLight.target.updateMatrixWorld(true);
        this.sunLight.updateMatrixWorld(true);
    }

    setLighting({ ambientColor, ambientIntensity, sunColor, sunIntensity, sunPosition }: any = {}): void {
        if (ambientColor !== undefined) {
            this.setAmbientLight(ambientColor, ambientIntensity);
        } else if (ambientIntensity !== undefined) {
            this.setAmbientLight(this.ambientLight ? this.ambientLight.color.getHex() : 0xffffff, ambientIntensity);
        }

        if (sunColor !== undefined) {
            this.setSunLight(sunColor, sunIntensity, sunPosition);
        } else if (sunIntensity !== undefined) {
            this.setSunLight(this.sunLight ? this.sunLight.color.getHex() : 0xffffff, sunIntensity, sunPosition);
        } else if (sunPosition !== undefined) {
            this.setSunLight(
                this.sunLight ? this.sunLight.color.getHex() : 0xffffff,
                this.sunLight ? this.sunLight.intensity : 1.3,
                sunPosition
            );
        }
    }

    getAmbientLight(): any { return this.ambientLight || null; }
    getSunLight(): any { return this.sunLight || null; }

    /* ================================================================
       Солнце: азимут/высота и положение по времени
       ================================================================ */

    /**
     * Ставит Солнце по азимуту и высоте над горизонтом (градусы).
     *
     * `azimuth` — от севера по часовой стрелке (0 = север, 90 = восток).
     * `altitude` — высота над горизонтом (0 = горизонт, 90 = зенит, < 0 — под ним).
     *
     * Направление переводится из локального ENU в мировые оси карты:
     * на плоской карте — это мировой Y как «вверх», на глобусе — местная нормаль
     * эллипсоида в точке `lonLat` (если она не задана, берётся центр вида).
     * Позиция `sunLight` пересчитывается сразу.
     */
    setSun(azimuth: number, altitude: number, lonLat?: [number, number] | null): void {
        if (!this.sunLight) { console.warn('Directional (sun) light is not initialized.'); return; }
        if (!Number.isFinite(azimuth) || !Number.isFinite(altitude)) {
            console.warn('setSun: azimuth and altitude must be finite numbers.');
            return;
        }
        this._sunAzimuth = azimuth;
        this._sunAltitude = altitude;
        this._sunLonLat = lonLat && Number.isFinite(lonLat[0]) && Number.isFinite(lonLat[1])
            ? [lonLat[0], lonLat[1]] : null;
        this._sunApplied = true;
        this._applySun();
    }

    /**
     * Ставит Солнце по дате/времени и точке наблюдения.
     *
     * Упрощённая модель (NOAA): солнечное склонение и часовой угол по
     * эклиптическим координатам, затем перевод в азимут/высоту:
     *   sin h = sin φ·sin δ + cos φ·cos δ·cos H
     *   A = atan2(−sin H, tan δ·cos φ − sin φ·cos H)  (от севера, по часовой).
     * Точность ~0.5° — достаточно для освещения, без SPA-таблиц.
     *
     * @param date   момент времени (UTC).
     * @param lonLat точка наблюдения [lon, lat] в градусах; по умолчанию — центр карты.
     */
    setSunTime(date: Date | number | string, lonLat?: [number, number] | null): { azimuth: number; altitude: number } {
        const d = date instanceof Date ? date : new Date(date as any);
        if (Number.isNaN(d.getTime())) {
            console.warn('setSunTime: invalid date.');
            return { azimuth: this._sunAzimuth ?? 0, altitude: this._sunAltitude ?? 45 };
        }
        const ll = lonLat ?? this._sunDefaultLonLat();
        const lon = ll ? ll[0] : 0;
        const lat = ll ? ll[1] : 0;
        const { azimuth, altitude } = KrbMap._solarPosition(d, lon, lat);
        this.setSun(azimuth, altitude, ll);
        return { azimuth, altitude };
    }

    /** Текущие азимут/высота Солнца (градусы); null, если setSun не вызывался. */
    getSun(): { azimuth: number; altitude: number; lonLat: [number, number] | null } | null {
        if (!this._sunApplied) return null;
        return {
            azimuth: this._sunAzimuth ?? 0,
            altitude: this._sunAltitude ?? 0,
            lonLat: this._sunLonLat ? [this._sunLonLat[0], this._sunLonLat[1]] : null,
        };
    }

    /** Точка наблюдения по умолчанию — центр текущего вида в WGS84. */
    _sunDefaultLonLat(): [number, number] | null {
        try {
            const c = this.getCenter?.();
            if (c && Number.isFinite(c[0]) && Number.isFinite(c[1])) return [c[0], c[1]];
        } catch { /* swallow */ }
        return null;
    }

    /**
     * Применяет сохранённые азимут/высоту к `sunLight.position`.
     * На глобусе «вверх» — нормаль эллипсоида в точке наблюдения, поэтому
     * направление переводится через локальный базис ENU → мировые оси.
     */
    _applySun(): void {
        const light = this.sunLight;
        if (!light || this._sunAzimuth == null || this._sunAltitude == null) return;

        const DEG = Math.PI / 180;
        const az = this._sunAzimuth * DEG;
        const alt = Math.max(-90, Math.min(90, this._sunAltitude)) * DEG;
        const cosAlt = Math.cos(alt);

        // Локальные оси поверхности: x — восток, y — вверх, z — юг.
        const dEast  = cosAlt * Math.sin(az);
        const dSouth = -cosAlt * Math.cos(az);
        const dUp    = Math.sin(alt);

        const dir = this._sunDir || (this._sunDir = new THREE.Vector3());
        const up = this._sunUp || (this._sunUp = new THREE.Vector3());
        const east = this._sunEast || (this._sunEast = new THREE.Vector3());
        const south = this._sunSouth || (this._sunSouth = new THREE.Vector3());

        const globe = this.globe === true && this.surface;
        const ll = this._sunLonLat ?? this._sunDefaultLonLat();
        if (globe && ll) {
            // Оси мира глобуса: x = ECEF.X, y = ECEF.Z, z = −ECEF.Y.
            this.surface.normal(ll[0], ll[1], up).normalize();

            // Восток: для ECEF в мировых осях (−sin λ, 0, −cos λ),
            // спроецированный на касательную плоскость и нормированный.
            const lonR = ll[0] * DEG;
            east.set(-Math.sin(lonR), 0, -Math.cos(lonR));
            east.addScaledVector(up, -east.dot(up));
            if (east.lengthSq() < 1e-12) {
                // Полюс: долгота не задаёт восток — берём любой ортогональный.
                east.set(1, 0, 0).addScaledVector(up, -up.x);
                if (east.lengthSq() < 1e-12) east.set(0, 0, 1).addScaledVector(up, -up.z);
            }
            east.normalize();

            // Север = up × east. Юг — противоположный.
            south.crossVectors(up, east).normalize().negate();

            // Вектор НА Солнце: cos(alt)·(sin(az)·восток + cos(az)·север) + sin(alt)·вверх.
            // В базисе группы ось Z смотрит на юг, поэтому север = −south,
            // и составляющая по югу равна −cos(az)·cos(alt).
            dir.set(0, 0, 0)
                .addScaledVector(east, dEast)
                .addScaledVector(south, dSouth)
                .addScaledVector(up, dUp);
        } else {
            // Плоская карта: восток = +X, вверх = +Y, юг = +Z.
            dir.set(dEast, dUp, dSouth);
        }
        if (dir.lengthSq() < 1e-12) return;
        dir.normalize();

        // `dir` — единичный вектор НА Солнце. DirectionalLight светит из своей
        // позиции в target, то есть лучи идут в направлении −dir.
        // Значит позиция света лежит В направлении на Солнце (+dir).
        // Смещаем и позицию, и цель к текущему центру вида: ортокамера теней
        // охватывает только окрестность цели, и без этого тень «пропадала»
        // при уходе камеры от мирового нуля.
        const center = this.controls?.target ?? null;
        const cx = center ? center.x : 0;
        const cy = center ? center.y : 0;
        const cz = center ? center.z : 0;
        const R = this._sunLightDistance();
        light.position.set(cx + dir.x * R, cy + dir.y * R, cz + dir.z * R);
        if (!light.target) {
            light.target = new THREE.Object3D();
            this.scene?.add(light.target);
        }
        light.target.position.set(cx, cy, cz);
        light.target.updateMatrixWorld(true);
        light.updateMatrixWorld(true);

        // Ортокамера теней пересчитывается под текущую дистанцию камеры.
        if (light.castShadow) {
            const cam = light.shadow.camera as any;
            const half = this._shadowExtent();
            const nearWanted = Math.max(1e-3, R - half * 1.15);
            const farWanted = R + half * 1.15;
            if (Math.abs(cam.right - half) > half * 0.05
                || Math.abs(cam.far - farWanted) > farWanted * 0.05) {
                cam.left = -half; cam.right = half;
                cam.top = half; cam.bottom = -half;
                // Узкий диапазон near..far — залог точной глубины теней.
                cam.near = nearWanted;
                cam.far = farWanted;
                cam.updateProjectionMatrix();
                light.shadow.needsUpdate = true;
            }
        }
    }

    /**
     * Упрощённая астрономия: азимут/высота Солнца для момента `date` и точки
     * (lon, lat). Модель NOAA без поправки на рефракцию.
     */
    static _solarPosition(date: Date, lon: number, lat: number): { azimuth: number; altitude: number } {
        const DEG = Math.PI / 180;
        const RAD = 180 / Math.PI;

        // Доли суток UTC.
        const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60
            + date.getUTCSeconds() / 3600 + date.getUTCMilliseconds() / 3600000;
        // Юлианская дата.
        const jd = date.getTime() / 86400000 + 2440587.5;
        const n = jd - 2451545.0;                       // дни от J2000
        // Средняя долгота Солнца и средняя аномалия.
        const L = (280.460 + 0.9856474 * n) % 360;
        const g = ((357.528 + 0.9856003 * n) % 360) * DEG;
        // Эклиптическая долгота.
        const lambda = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * DEG;
        // Склонение.
        const epsilon = (23.439 - 0.0000004 * n) * DEG;
        const sinDec = Math.sin(epsilon) * Math.sin(lambda);
        const dec = Math.asin(Math.max(-1, Math.min(1, sinDec)));
        // Часовой угол: истинное солнечное время через уравнение времени.
        const eqTimeMin = 4 * RAD * (
            0.17 * Math.sin(2 * g) - 0.13 * Math.sin(g) - 0.01 * Math.sin(3 * g)
        );
        // Среднее солнечное время точки, мин.
        const solarTimeMin = utcHours * 60 + lon * 4 - eqTimeMin;
        let hourAngle = (solarTimeMin / 4 - 180) * DEG;
        // Нормализуем в [−180°, 180°].
        while (hourAngle > Math.PI) hourAngle -= 2 * Math.PI;
        while (hourAngle < -Math.PI) hourAngle += 2 * Math.PI;

        const latR = lat * DEG;
        const sinAlt = Math.sin(latR) * Math.sin(dec) + Math.cos(latR) * Math.cos(dec) * Math.cos(hourAngle);
        const altitude = Math.asin(Math.max(-1, Math.min(1, sinAlt))) * RAD;
        // Азимут от севера по часовой.
        const az = Math.atan2(
            -Math.sin(hourAngle),
            Math.tan(dec) * Math.cos(latR) - Math.sin(latR) * Math.cos(hourAngle),
        );
        let azimuth = az * RAD;
        if (azimuth < 0) azimuth += 360;
        return { azimuth, altitude };
    }

    /* ================================================================
       Пул временных векторов
       ================================================================ */

    getVec3(): any { return this._tempPool.v3[this._tempPool.idx++ & 15]; }
    getVec2(): any { return this._tempPool.v2[this._tempPool.idx++ & 15]; }
    queryRenderedFeatures(point: { x: number; y: number }) {
    return this.interaction.queryRenderedFeatures(point);
}
loadImage(
    url: string,
    options?: { crossOrigin?: string | null },
): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const img = document.createElement('img');
        const co = options?.crossOrigin ?? 'anonymous';
        if (co != null) img.crossOrigin = co;
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
        img.src = url;
    });
}
}


function applyMixin(target: any, mixin: any): void {
    const descriptors = Object.getOwnPropertyDescriptors(mixin);
    delete descriptors.constructor;
    Object.defineProperties(target, descriptors);
}

applyMixin(KrbMap.prototype, CoreElevationMixin);
applyMixin(KrbMap.prototype, CoreCameraMixin);
applyMixin(KrbMap.prototype, CoreCoordinatesMixin);
applyMixin(KrbMap.prototype, CoreLayersMixin);
applyMixin(KrbMap.prototype, CoreInputMixin);
applyMixin(KrbMap.prototype, CoreLifecycleMixin);
applyMixin(KrbMap.prototype, CoreEventsMixin); 
applyMixin(KrbMap.prototype, CoreCrsMixin);