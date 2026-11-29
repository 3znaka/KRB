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
import { Graticule } from './Graticule.js';
import { GeoJSONExporter } from './GeoJSONExporter.js';
import { Downloader } from './Downloader.js';
import { createWorldSurface } from './WorldSurface.js';
import { GlobeInertia } from './GlobeInertia.js';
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
// КЛАСС КАРТЫ
// =====================================================================
/**
 * Основной класс карты.
 *
 * Все "тяжёлые" группы методов разнесены по примесям:
 *   - CoreElevation   — рельеф, сэмплирование высот, калибровка BASE_DISTANCE
 *   - CoreCamera      — управление камерой, анимации, fitTo / fitToBounds
 *   - CoreCoordinates — проекции, тайловые индексы, URL-ы
 *   - CoreLayers      — порядок и видимость слоёв, tileManager, статичный фон
 *   - CoreInput       — мышь, тач, resize
 *   - CoreLifecycle   — pause/resume, dispose, animation loop, инерция
 *
 * Класс ниже содержит только свойства, конструктор и несколько
 * самодостаточных вспомогательных методов (инициализация Three.js,
 * освещение, пул временных векторов).
 */
export class KrbMap {
    debug;
    // --- Публичные свойства ---
    targetElement;
    sprite;
    layers;
    view;
    projection;
    inputCRS;
    hasTileLayers;
    R;
    WORLD_SIZE;
    _globeDragStartPoint = null;
    MAX_MERCATOR;
    WORLD_EXTENT;
    TILE_PIXELS;
    SEGMENTS;
    ANIM_DURATION;
    MIN_ZOOM;
    MAX_ZOOM;
    ZOOM_SENSITIVITY;
    /** Глобус: при отдалении с зума ≤ этого значения zoom-out идёт из центра, а не из курсора. */
    GLOBE_CENTER_ZOOM_OUT_MAX;
    /** Глобус: при приближении с зума ≤ этого значения zoom-in идёт из центра, а не из курсора. */
    GLOBE_CENTER_ZOOM_IN_MAX;
    /**
     * Глобус: множитель дистанции камеры для совпадения обзорности с плоской картой
     * (при том же zoom). Эталон: 2^-0.8 — глобус при z=8 давал обзорность как z≈8.8,
     * т.е. был шире плоской карты, и дистанцию нужно УМЕНЬШИТЬ.
     */
    GLOBE_VIEW_SCALE;
    TILE_MARGIN;
    TILE_MARGIN_BG;
    VISIBLE_UPDATE_THROTTLE;
    MAX_WORKER_REQUESTS;
    BASE_ZOOM;
    BASE_DISTANCE;
    objectRenderDistanceFactor;
    staticBgZoom;
    antialias;
    tileLighting;
    tileLightingRoughness;
    tileLightingMetalness;
    tileLightingEmissive;
    CAMERA_TERRAIN_CLEARANCE;
    continuousZoom;
    targetContinuousZoom;
    currentDiscreteZoom;
    tileCRS;
    deformedTiles;
    /** Глобус-режим (см. KrbMapOptions.globe). */
    globe;
    /** Поверхность мира: плоскость или эллипсоид. Создаётся в конструкторе. */
    surface;
    dragRuler;
    _rulerDragging = false;
    allowRotate;
    allowPitch;
    globalElevCache;
    // --- Инерция ---
    panInertia;
    panFriction;
    _panVelX;
    _panVelZ;
    _panLastMoveTime;
    _panLastWorldX;
    _panLastWorldZ;
    // ── Инерция вращения глобуса (MapLibre-подобная, см. GlobeInertia.ts) ──
    _globeInertia;
    _globeOrbitLastMoveTime;
    /** Последний шаг орбиты попал в диск глобуса (оба луча). */
    _globeLastPickedHit;
    // ── события ──
    _eventHandlers;
    _lastCamState;
    _moveActive;
    _zoomActive;
    _rotateActive;
    _pitchActive;
    _lastMoveTime;
    _lastMoveEndTime;
    _idleFired;
    _firstRenderDone;
    _padding = null;
    _maxBounds = null;
    _lastBoundsCheck = null;
    _uiHandle = null;
    _globeGrabActive = false;
    _globeGrabDir;
    // --- Three.js объекты (пока any, т.к. THREE из tpb.js) ---
    scene;
    camera;
    renderer;
    controls;
    worldGroup;
    staticBgGroup;
    ambientLight;
    sunLight;
    groundPlane;
    raycasterDragger;
    mouse;
    intersection;
    touchMouse;
    touchDragLocalPoint;
    dragLocalPoint;
    clock;
    // --- Временные векторы (кэш) ---
    _tempVec3a;
    _tempVec3b;
    _tempVec3c;
    _tempDir;
    _tempTarget;
    _tempPlacementOut;
    _tempRaycaster;
    _tempMouse;
    _tempPool;
    // --- Менеджеры (пока any, т.к. они не типизированы) ---
    textManager;
    popupManager;
    interaction;
    // --- Внутреннее состояние ---
    _rasterLayers;
    _elevationLayer;
    _tileLayer;
    _elevationProvider;
    _tileManagers;
    _dynamicLayers;
    _surfaceMaxHeightCache;
    _surfaceMaxHeightCacheMaxSize;
    lastVisibleUpdateTime;
    _defaultZoomOffset;
    _defaultMinReliefZ;
    _defaultMaxReliefZ;
    _disposed;
    _paused;
    _pauseReasons;
    _autoPauseDisabled;
    _onVisChange;
    _io;
    _rafId;
    _abortController;
    _cameraAnimation;
    _cameraAnimations;
    _cameraAnimFrame;
    _controlsDampingWasEnabled;
    _lastWrapCheck;
    _currentDeltaTime;
    touchDragActive;
    isDragging;
    _mouseDownX;
    _mouseDownY;
    _globeLastX;
    _globeLastY;
    _mouseMoved;
    touchState;
    _zoomPivotActive;
    _zoomPivotX;
    _zoomPivotY;
    // ── Глобус: поворот (bearing) и наклон (pitch) ──
    /** Наклон камеры, рад (0 = строго сверху). Действует с зума ≥ 5–6. */
    _globePitch;
    /** Азимут вида, рад (0 = север сверху). */
    _globeBearing;
    /** Куда плавно доводится pitch/bearing (setPitch/setBearing/rotateToNorth). */
    _globePitchTarget;
    _globeBearingTarget;
    /** Якорь правого драга на глобусе: точка поверхности под курсором. */
    _globeRotateAnchor;
    _globeRotateAnchorX;
    _globeRotateAnchorY;
    /** Billboard-окклюдер глобуса (depth-only), см. GlobeSurface.createOccluder. */
    _globeOccluder = null;
    _rotatePivotActive;
    _rotatePivot;
    _rotatePivotX;
    _rotatePivotY;
    _rotateLastX;
    _rotateLastY;
    _defaultBackgroundColor = 0xffffff;
    _backgroundColor = null;
    _backgroundExplicit = false;
    _downloader = null;
    _refreshExtents() {
        this.WORLD_SIZE = 2 * this.projection.halfExtentX;
        this.MAX_MERCATOR = this.projection.halfExtentX;
        this.WORLD_EXTENT = this.WORLD_SIZE;
    }
    _geoJSONExporter = null;
    get geoJSONExporter() {
        if (!this._geoJSONExporter) {
            this._geoJSONExporter = new GeoJSONExporter(this.projection);
        }
        return this._geoJSONExporter;
    }
    /* Extent MAP-проекции (мир, в котором живут worldGroup-меши) */
    get mapHalfExtentX() { return this.projection.halfExtentX; }
    get mapHalfExtentY() { return this.projection.halfExtentY; }
    get ellipsoid() { return this.projection.ellipsoid; }
    get meanRadius() { return this.projection.meanRadius; }
    get authalicRadius() { return this.projection.authalicRadius; }
    /* Extent TILE-CRS (домен сетки z/x/y, определяется layer.crs) */
    get tileHalfExtentX() { return this.tileCRS.halfExtentX; }
    get tileHalfExtentY() { return this.tileCRS.halfExtentY; }
    get downloader() {
        if (!this._downloader) {
            this._downloader = new Downloader(this.geoJSONExporter);
        }
        return this._downloader;
    }
    constructor(options) {
        if (!options)
            throw new Error('Map constructor: options object is required');
        const el = document.getElementById(options.target);
        if (!el)
            throw new Error('Target element not found');
        this.targetElement = el;
        this.debug = options.debug ?? false;
        this.sprite = options.sprite ?? null;
        this.layers = options.layers || [];
        if (!options.view)
            throw new Error('View required');
        this.globalElevCache = new Map();
        this.view = options.view;
        this.hasTileLayers = this.layers.some((layer) => !!(isRasterLayer(layer) || layer.elevation) ||
            (typeof layer?.addTo === 'function' &&
                (layer?.isTileLayer === true || layer?.constructor?.name?.includes?.('Tile'))));
        this.allowRotate = this.view.allowRotate ?? true;
        this.allowPitch = this.view.allowPitch ?? true;
        this.dragRuler = options.dragRuler ?? true;
        if (options.crs && options.projection && options.crs !== options.projection) {
            console.warn(`KrbMap: заданы и crs='${options.crs}', и projection='${options.projection}'; использую crs.`);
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
            console.warn('KrbMap: заданы и options.zoomOffset, и zoomOffset у тайлового слоя; ' +
                'использую значение слоя. Уберите options.zoomOffset.');
        }
        if (options.minReliefZ !== undefined) {
            console.warn('KrbMap: опция minReliefZ устарела, используйте Tile.minElevationNativeZoom.');
            if (this._elevationLayer) {
                this._elevationLayer.minElevationNativeZoom = options.minReliefZ;
            }
            else {
                this._defaultMinReliefZ = options.minReliefZ;
            }
        }
        if (options.maxReliefZ !== undefined) {
            console.warn('KrbMap: опция maxReliefZ устарела, используйте Tile.maxElevationNativeZoom.');
            if (this._elevationLayer) {
                this._elevationLayer.maxElevationNativeZoom = options.maxReliefZ;
            }
            else {
                this._defaultMaxReliefZ = options.maxReliefZ;
            }
        }
        this.R = options.R ?? this.projection.meanRadius;
        if (options.R !== undefined && Math.abs(options.R - this.projection.meanRadius) > 1) {
            console.warn(`KrbMap: options.R=${options.R} не совпадает со средним радиусом ` +
                `${this.projection.code} в world-единицах ` +
                `(${this.projection.meanRadius.toFixed(1)}). ` +
                `R влияет только на калибровку камеры; extent тайлов берётся из проекции.`);
        }
        this._refreshExtents();
        this.TILE_PIXELS = 256;
        this.SEGMENTS = options.segments ?? DEFAULTS.SEGMENTS;
        this.ANIM_DURATION = options.animDuration ?? DEFAULTS.ANIM_DURATION;
        this.MIN_ZOOM = this.view.minZoom;
        if (this.globe)
            this.MIN_ZOOM = Math.min(this.MIN_ZOOM, -3);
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
        this.tileLighting = options.tileLighting ?? false;
        this.tileLightingRoughness = options.tileLightingRoughness ?? 0.7;
        this.tileLightingMetalness = options.tileLightingMetalness ?? 0.0;
        this.tileLightingEmissive = options.tileLightingEmissive ?? 0.5;
        this.CAMERA_TERRAIN_CLEARANCE =
            options.cameraTerrainClearance
                ?? options.minCameraHeightOffset
                ?? 5;
        this.continuousZoom = this.view.zoom;
        this.targetContinuousZoom = this.view.zoom;
        this.currentDiscreteZoom = this.view.zoom;
        // ── инерция ──
        this.panInertia = options.panInertia ?? true;
        this.panFriction = options.panFriction ?? 0.002;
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
        const [cx, cz] = this.view.center;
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
        }
        else {
            // Старый плоский путь
            this.controls.target.set(cx, 0, cz);
            const dist = this.getTargetDistanceForZoom(this.view.zoom);
            const sinP = Math.sin(initialPitchRad);
            const cosP = Math.cos(initialPitchRad);
            this.camera.position.set(cx - dist * sinP * Math.sin(initialBearingRad), dist * cosP, cz + dist * sinP * Math.cos(initialBearingRad));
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
            if (this._globeOccluder)
                this.worldGroup.add(this._globeOccluder);
        }
        this._cameraAnimation = null;
        this._cameraAnimations = { pitch: null, bearing: null };
        this._cameraAnimFrame = null;
        this._controlsDampingWasEnabled = true;
        this._dynamicLayers = [];
        this.textManager = new TextManager(this);
        this.popupManager = new PopupManager(this);
        this.interaction = new InteractionManager(this);
        this._tileManagers = this._rasterLayers.map((layer) => new TileManager(this, layer));
        this._rasterLayers.forEach((layer) => { layer._map = this; });
        for (const mgr of this._tileManagers) {
            mgr.onTileHeightAppliedCallbacks.push(() => {
                if (this._surfaceMaxHeightCache)
                    this._surfaceMaxHeightCache.clear();
                if (this.staticBgGroup && this.staticBgGroup.visible) {
                    this.staticBgGroup.visible = false;
                }
                // === ДОБАВИТЬ ЭТУ СТРОКУ ===
                mgr._staticBgAllowed = false;
            });
        }
        const objectsToAdd = new Set();
        const isTileConfig = (l) => !!l && (isRasterLayer(l) || !!l.elevation);
        const isObjectLayer = (l) => !!l && !isTileConfig(l) && typeof l.addTo === 'function';
        // 1) из layers[]
        for (const layer of this.layers) {
            if (isObjectLayer(layer))
                objectsToAdd.add(layer);
        }
        // 2) из objectLayers[]
        if (options.objectLayers) {
            for (const l of options.objectLayers) {
                if (isObjectLayer(l))
                    objectsToAdd.add(l);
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
            if (layer._map === this)
                continue;
            try {
                layer.addTo(this);
                this._tryApplyLayerBackground(layer);
                this._dynamicLayers.push(layer);
            }
            catch (err) {
                console.warn('KrbMap: object layer addTo() failed', layer, err);
            }
        }
        // ── END NEW ────────────────────────────────────────────────────────
        this._rebuildLayerStack();
        if (this._elevationLayer && !this._rasterLayers.includes(this._elevationLayer)) {
            const primary = this._tileManagers[0];
            if (primary)
                primary.setElevationProvider(this._elevationLayer);
        }
        const demoElevLayer = this.layers.find((l) => l.elevation === 'demo');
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
            if (this._disposed)
                return;
            this._uiHandle = initUI(this);
        });
    }
    /* ================================================================
       Three.js: сцена, камера, рендерер, свет
       ================================================================ */
    initThree() {
        this.scene = new THREE.Scene();
        const initialBg = this._backgroundExplicit
            ? this._backgroundColor
            : this._defaultBackgroundColor;
        this.scene.background = new THREE.Color(initialBg);
        this.camera = new THREE.PerspectiveCamera(45, this.targetElement.clientWidth / this.targetElement.clientHeight, 1, 200000000);
        this.renderer = new THREE.WebGLRenderer({ antialias: this.antialias, powerPreference: 'high-performance', logarithmicDepthBuffer: true, preserveDrawingBuffer: true, stencil: true, });
        this.renderer.autoClear = false;
        this.renderer.setSize(this.targetElement.clientWidth, this.targetElement.clientHeight);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        this.targetElement.appendChild(this.renderer.domElement);
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        this.ambientLight = new THREE.AmbientLight(0xffffff, 0.8);
        this.scene.add(this.ambientLight);
        this.sunLight = new THREE.DirectionalLight(0xffffff, 3);
        this.sunLight.position.set(1, 2, 3);
        this.scene.add(this.sunLight);
    }
    /**
     * Устанавливает цвет фона сцены.
     * Если передан options.backgroundColor при создании карты — этот
     * вызов его перезапишет (но тема слоёв больше не будет перебивать).
     */
    setBackgroundColor(color) {
        if (!this.scene)
            return;
        if (color == null)
            color = this._defaultBackgroundColor;
        this.scene.background = new THREE.Color(color);
        this._backgroundColor = color;
    }
    addObjectLayer(layer) {
        if (this._disposed)
            return;
        if (!layer)
            return;
        if (layer._map === this)
            return;
        try {
            layer.addTo(this);
            this._tryApplyLayerBackground(layer);
            this._dynamicLayers.push(layer);
            this._rebuildLayerStack();
            this.maybeUpdateVisibleTiles(true);
        }
        catch (err) {
            console.warn('KrbMap.addObjectLayer: addTo() failed', layer, err);
        }
    }
    removeObjectLayer(layer) {
        if (!layer)
            return;
        const idx = this._dynamicLayers.indexOf(layer);
        if (idx < 0)
            return;
        try {
            layer.removeFromMap();
        }
        catch (err) {
            console.warn('KrbMap.removeObjectLayer: removeFromMap() failed', err);
        }
        this._dynamicLayers.splice(idx, 1);
        if (!this._disposed) {
            this._rebuildLayerStack();
            this.maybeUpdateVisibleTiles(true);
        }
    }
    getObjectLayers() {
        return [...this._dynamicLayers];
    }
    _tryApplyLayerBackground(layer) {
        if (this._backgroundExplicit)
            return; // явный override приоритетнее
        const bg = typeof layer?.getThemeBackground === 'function'
            ? layer.getThemeBackground()
            : null;
        if (bg != null)
            this.setBackgroundColor(bg);
    }
    setAmbientLight(color, intensity = 0.8) {
        if (!this.ambientLight) {
            console.warn('Ambient light is not initialized.');
            return;
        }
        this.ambientLight.color.set(color);
        this.ambientLight.intensity = intensity;
    }
    setSunLight(color, intensity = 1.3, position = null) {
        if (!this.sunLight) {
            console.warn('Directional (sun) light is not initialized.');
            return;
        }
        this.sunLight.color.set(color);
        this.sunLight.intensity = intensity;
        if (position) {
            if (position instanceof THREE.Vector3) {
                this.sunLight.position.copy(position);
            }
            else if (Array.isArray(position) && position.length >= 3) {
                this.sunLight.position.set(position[0], position[1], position[2]);
            }
            else if (typeof position === 'object' && 'x' in position && 'y' in position && 'z' in position) {
                this.sunLight.position.set(position.x, position.y, position.z);
            }
            else {
                console.warn('Invalid position argument for setSunLight.');
            }
        }
    }
    setLighting({ ambientColor, ambientIntensity, sunColor, sunIntensity, sunPosition } = {}) {
        if (ambientColor !== undefined) {
            this.setAmbientLight(ambientColor, ambientIntensity);
        }
        else if (ambientIntensity !== undefined) {
            this.setAmbientLight(this.ambientLight ? this.ambientLight.color.getHex() : 0xffffff, ambientIntensity);
        }
        if (sunColor !== undefined) {
            this.setSunLight(sunColor, sunIntensity, sunPosition);
        }
        else if (sunIntensity !== undefined) {
            this.setSunLight(this.sunLight ? this.sunLight.color.getHex() : 0xffffff, sunIntensity, sunPosition);
        }
        else if (sunPosition !== undefined) {
            this.setSunLight(this.sunLight ? this.sunLight.color.getHex() : 0xffffff, this.sunLight ? this.sunLight.intensity : 1.3, sunPosition);
        }
    }
    getAmbientLight() { return this.ambientLight || null; }
    getSunLight() { return this.sunLight || null; }
    /* ================================================================
       Пул временных векторов
       ================================================================ */
    getVec3() { return this._tempPool.v3[this._tempPool.idx++ & 15]; }
    getVec2() { return this._tempPool.v2[this._tempPool.idx++ & 15]; }
    queryRenderedFeatures(point) {
        return this.interaction.queryRenderedFeatures(point);
    }
    loadImage(url, options) {
        return new Promise((resolve, reject) => {
            const img = document.createElement('img');
            const co = options?.crossOrigin ?? 'anonymous';
            if (co != null)
                img.crossOrigin = co;
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
            img.src = url;
        });
    }
}
function applyMixin(target, mixin) {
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
