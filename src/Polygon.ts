/** Polygon — полигон с заливкой, обводкой, экструзией, паттерном и подписью. */
import { Projections } from './Projections.js';
import { THREE } from './js_TP/tpb.js';
import { SpatialObject, type NormalizedPosition } from './SpatialObject.js';
import type {
    GeoJSONExportable,
    GeoJSONGeometry,
    CrsLike,
} from './GeoJSONExportable.js';

import {
    type LonLat, type PolygonCoord, type PolygonRing, type PolygonOptions,
    type AltitudeMode, type FillPatternFit, type FillPatternSource, type RenderRing,
    DEFAULT_FILL_PATTERN_SCALE,
} from './PolygonUtils.js';

import { polygonArea, polygonPerimeter, type LonLat as GeoLonLat } from './Geodesy.js';
import { buildStraightLabels } from './PolygonLabelStraight.js';
import type { PolygonInsideLabelOptions } from './PolygonUtils.js';

/** Копирует только заданные (не undefined) поля: undefined не должен затирать умолчания. */
function pickDefined<T extends object>(o: T): Partial<T> {
    const out: Partial<T> = {};
    for (const k of Object.keys(o) as Array<keyof T>) {
        if (o[k] !== undefined) out[k] = o[k];
    }
    return out;
}

import { PolygonLODMixin, type PolygonLOD } from './PolygonLOD.js';
import { PolygonGeometryMixin, type PolygonGeometry } from './PolygonGeometry.js';
import { PolygonUpdateMixin, type PolygonUpdate } from './PolygonUpdate.js';

export * from './PolygonUtils.js';

/** ВРЕМЕННО: отключает LOD полигонов на глобусе (для сравнения FPS); вернуть в false. */
const DISABLE_GLOBE_LOD_TEMP = true;



export class Polygon extends SpatialObject implements GeoJSONExportable {
    // ── Кольца / CRS ──
    _rings: PolygonRing[];
    _crsCode: string | null;
    _crs: any | null;
    _ringStartIndices: number[] = [];

    // ── Оформление ──
    _fillColor: string | number;
    _fillOpacity: number;
    _fillPatternSource: FillPatternSource;
    _fillPatternScale: number;
    _fillPatternFit: FillPatternFit;
    _fillPatternTexture: any = null;
    _fillPatternGeneration = 0;
    _strokeColor: string | number;
    _strokeWidth: number;
    _strokeOpacity: number;
    _altitudeMode: AltitudeMode;
    _tooltipOnHover: boolean;

    // ── LOD ──
    _simplify = true;
    /** true, если simplify задан пользователем явно (тогда глобус его не переопределяет). */
    _simplifyExplicit = false;
    _simplifyTolerance = 0.5;
    _simplifyZoomBucket = 1;
    _simplifyCache = new Map<number, RenderRing[]>();
    /** Кэш результатов субдивизии глобуса по бакету LOD (пункт 3). */
    _subdivCache = new Map<number, {
        params: string;
        inputLength: number;
        indices: number[];
        world: Array<[number, number]>;
        lonLat: Array<[number, number] | null>;
        heights: number[];
    }>();
    /** ECEF-точки вершин по бакету (см. _ecefCache). */
    _ecefByBucket = new Map<number, { count: number; heights: number[]; ecef: Float64Array }>();
    /** Снимки состояния батча по бакету LOD (кэш пункта 1). */
    _batchSnapCache = new Map<number, {
        worldCoords: Array<[number, number]>;
        nodeHeights: number[];
        ringStartIndices: number[];
        vertexLonLat: Array<[number, number] | null>;
        contourVertexCount: number;
        topIndices: number[] | null;
    }>();
    _renderRings: RenderRing[] | null = null;
    _fullRenderRings: RenderRing[] | null = null;
    _currentSimplifyBucket = -1;
    _pendingBucket = -1;
    /** true, пока полигон стоит в очереди LOD (пункт 2). */
    _queuedForLOD = false;
    /** Незавершённая асинхронная сборка бакета (воркер упрощения). */
    _pendingRingJobs: { bucket: number; remaining: number; results: Array<Int32Array | null | undefined> } | null = null;
    _pendingRebuild = false;

    _centroidFromOriginal: { x: number; z: number } | null = null;
    _visualCenterCache: LonLat | null = null;
    /** Кэш геодезических метрик (м², м); сбрасывается при смене колец. */
    _metricsCache: { area: number; perimeter: number } | null = null;

    // ── Экструзия ──
    _extruded: boolean;
    _height: number;
    _minHeight: number;
    _depthTest: boolean;
    _depthWrite: boolean;
    /** true, если depthTest/depthWrite заданы пользователем явно. */
    _depthFlagsExplicit = false;
    _castShadow: boolean;
    _receiveShadow: boolean;
    _roughness: number;
    _metalness: number;
    _useSimpleStroke: boolean;
    _useWorkerForTriangulation: boolean;

    _unregisterInteraction: (() => void) | null = null;

    // ── 3D-объекты ──
    _group: any;
    _fillMesh: any = null;
    _fillGeometry: any = null;
    _fillMaterial: any = null;
    _bottomMesh: any = null;
    _bottomGeometry: any = null;
    _bottomMaterial: any = null;
    _sideMesh: any = null;
    _sideGeometry: any = null;
    _sideMaterial: any = null;
    _strokeLine: any = null;
    _strokeGeometry: any = null;
    _strokeMaterial: any = null;

    // ── Кэши ──
    _cachedHeights: number[] = [];
    _cachedStrokeHeights: number[] = [];
    _cachedTopIndices: number[] | null = null;
    /** Вершины LOD-бакета нужно пересчитать при следующей сборке батча. */
    _batchGeometryDirty = false;
    _nodeHeights: number[] = [];
    /** lon/lat каждой вершины кольца (индекс — как в `_worldCoords`); нужен глобусу. */
    _vertexLonLat: Array<[number, number] | null> = [];
    _strokeNodeHeights: number[] = [];
    _lastHeightUpdateTime = 0;
    _heightUpdateInterval = 500;
    _heightsFinalized = false;
    _invalidGeometry = false;

    _vertices2D: any[] = [];
    _centroidWorld: any;
    _cachedCentroidHeight = 0;
    _lastCentroidHeightUpdateTime = 0;
    _avgNodeHeight = 0;
    _avgNodeHeightValid = false;

    _worldCoords: Array<[number, number]> = [];
    /** Сколько первых вершин _worldCoords — контуры; дальше идут Steiner-точки. */
    _contourVertexCount = 0;
    _strokeWorldCoords: Array<[number, number]> = [];
    /** lon/lat вершин обводки (глобус: обводка ложится на эллипсоид). */
    _strokeVertexLonLat: Array<[number, number] | null> = [];

    _batch: any = null;

    _sideEdgeIJ: Array<[number, number]> = [];
    _sideEdgeLengths: number[] = [];
    _builtSideHeight = -1;

    _boundsCache = new Map<string, [LonLat, LonLat] | null>();

    _boundingSphereRadius = 0;
    _boundingSphereWorldCenter: any;
    // Глобус: временные объекты для мирового bounding sphere (без аллокаций на hit).
    _globeBox: any = null;
    /** Кэш мировой bounding sphere для глобуса (см. _globeWorldBoundingSphere). */
    _globeSphereCache: { center: any; radius: number } | null = null;
    /** Ключ кэша сферы: позиция группы + состав мешей (см. _globeWorldBoundingSphere). */
    _globeSphereKey: { x: number; y: number; z: number; n: number; first: any; last: any } | null = null;
    _globeSphereDirty = true;
    _globeCorners: any[] | null = null;
    /** Временная вершина для расчёта мировой сферы по реальным позициям. */
    _globeProbeVertex: any = null;
    _globeSize: any = null;
    _raycastMeshesCache: any[] | null = null;

    _heightsDirty = true;
    _lastWorldGroupPos: any;
    _lastDiscreteZoom = -1;

    _centroidScreenPos: { x: number; y: number } | null = null;

    // ── Подпись внутри полигона (labelMode 'inside') ──
    _labelMode: 'point' | 'inside' = 'point';
    _labelOptions: PolygonInsideLabelOptions | null = null;
    _polyLabelCache: { sig: string; layout: any } | null = null;
    /** Диагностика: контур (экранный), по которому строили подпись, и кривые полос. */
    _polyDebug: { ring: Array<{ x: number; y: number }>; curves: any[] | null } | null = null;

    /**
     * ДИАГНОСТИКА: контур полигона в экранных координатах и кривые, по которым
     * строятся буквы подписи (labelMode 'inside'). Кривые — массив полос, каждая
     * полоса — массив сегментов Безье {p0, c1, c2, p3}.
     */
    getPolygonLabelDebug(): { ring: Array<{ x: number; y: number }>; curves: any[] | null } | null {
        this.getPolygonCharLayout();
        return this._polyDebug;
    }

    /** ДИАГНОСТИКА: почему подпись полигона не выведена. */
    explainPolygonLabel(): any {
        const pairs = this.getScreenRingPairs(96);
        if (!pairs || pairs.length < 3) return { reason: 'полигон вне кадра или нет экранного контура' };
        const ring = pairs.map(p => ({ x: p.x, y: p.y }));
        const fs = this._polyFontSize();
        let res: any = { labels: [] };
        try {
            res = buildStraightLabels(ring, {
                text: this._displayTitle(),
                fontSize: fs,
                measureText: (ch: string) => this._polyMeasure(ch, fs),
                ...(this._labelOptions ?? {}),
                ...(this._polyObstacles ? { obstacles: this._polyObstacles } : {}),
            });
        } catch (err) {
            return { reason: 'ошибка раскладки', error: String(err) };
        }
        if (res.labels && res.labels.length) {
            return { ok: true, lines: res.labels.length, reason: null };
        }
        return { reason: res.failReason ?? 'строка не помещается внутрь полигона' };
    }
    /** Экранная позиция устарела — пересчитать при следующем getScreenPosition(). */
    _screenPosDirty = true;
    _strokePositionsArray: number[] = [];

    constructor(options: PolygonOptions) {
        super();

        this._properties = options.properties ?? {};
        this._userData = options.userData ?? {};

        if (!options.rings || !options.rings.length || !options.rings[0].length) {
            throw new Error('Polygon: options.rings required with at least one ring');
        }

        this._rings = options.rings;
        this._simplify = options.simplify ?? true;
        this._simplifyExplicit = options.simplify !== undefined;
        this._simplifyTolerance = options.simplifyTolerance ?? 0.5;
        this._simplifyZoomBucket = options.simplifyZoomBucket ?? 1;

this._crsCode = options.crs ?? null;
this._crs = this._crsCode ? Projections.get(this._crsCode) : null;

        const fillOpt = options.fill ?? options.fillColor;
        // Узор/изображение — объект (HTMLImageElement/Canvas); цвет — строка или число.
        const fillIsPattern = typeof fillOpt === 'object' && fillOpt !== null;
        const fillColorOpt: string | number | undefined = fillIsPattern ? undefined : fillOpt as string | number | undefined;
        this._fillColor = fillColorOpt ?? '#3388ff';
        this._fillOpacity = options.fillOpacity ?? 0.5;
        this._fillPatternSource = options.fillPattern ?? (fillIsPattern ? fillOpt as FillPatternSource : null);
        this._fillPatternScale = options.fillPatternScale ?? DEFAULT_FILL_PATTERN_SCALE;
        this._fillPatternFit = options.fillPatternFit ?? 'tile';
        this._strokeColor = options.stroke ?? options.strokeColor ?? '#000000';
        this._strokeWidth = options.width ?? options.strokeWidth ?? 2;
        this._strokeOpacity = options.strokeOpacity ?? 1;
        this._altitudeMode = options.altitudeMode ?? 'clampToGround';
        this._tooltipOnHover = options.tooltipOnHover ?? false;

        this._altitude = options.altitude ?? options.offset ?? options.altitudeOffset ?? 0;

        this._extruded = options.extruded ?? false;
        this._height = options.height ?? 0;
        this._minHeight = options.minHeight ?? 0;
        if (this._extruded && (typeof this._height !== 'number' || this._height <= 0)) {
            throw new Error('Polygon: options.height must be a positive number when extruded is true');
        }

        this._depthTest = options.depthTest ?? this._extruded;
        this._depthWrite = options.depthWrite ?? this._extruded;
        // Явно заданные пользователем флаги не трогаем; для глобуса
        // дефолт выставляется в _onAttached (там известна карта).
        this._depthFlagsExplicit = options.depthTest !== undefined || options.depthWrite !== undefined;

        this._minZoom = options.minZoom ?? -Infinity;
        this._maxZoom = options.maxZoom ?? Infinity;
        this._useSimpleStroke = options.useSimpleStroke ?? false;
        this._useWorkerForTriangulation = options.useWorkerForTriangulation ?? false;

        this._castShadow = options.castShadow ?? true;
        this._receiveShadow = options.receiveShadow ?? true;
        this._roughness = options.roughness ?? 0.8;
        this._metalness = options.metalness ?? 0.0;

        this._title = options.title ?? '';
        this._titleStyle = options.titleStyle ?? {};
        this._titleCaps = options.titleCaps ?? null;
        this._labelMode = options.labelMode === 'inside' ? 'inside' : 'point';
        this._labelOptions = options.labelOptions ? pickDefined(options.labelOptions) : null;
        this._titleMinZoom = options.titleMinZoom ?? -Infinity;
        this._titleMaxZoom = options.titleMaxZoom ?? Infinity;
        this._titleAlign = options.titleAlign ?? 'center';
        this._userTitleOffset = options.titleOffset ? [...options.titleOffset] : null;
        this._titleAllowOverflow = options.titleAllowOverflow ?? false;
        this._titlePriority = options.titlePriority ?? 0;

        this._onClick = options.onClick ?? null;
        this._onHover = options.onHover ?? null;
        this._tooltipText = options.tooltip ?? '';

        if (options.zoomInterpolate) this.setZoomInterpolations(options.zoomInterpolate);

        this._group = new THREE.Group();
        this._centroidWorld = new THREE.Vector3();
        this._boundingSphereWorldCenter = new THREE.Vector3();
        this._lastWorldGroupPos = new THREE.Vector3();

        const initialLen = this._rings[0]?.length ?? 0;
        this._cachedHeights = new Array(initialLen).fill(0);
        this._cachedStrokeHeights = new Array(initialLen).fill(0);
    }

    // =================================================================
    // SpatialObject hooks
    // =================================================================

    protected _onAttached(map: any): void {
        this._crs = this._crsCode ? Projections.get(this._crsCode) : map.inputCRS;
        // Глобус: полигоны должны проверять глубину, чтобы окклюдер
        // закрывал обратное полушарие. Явные флаги пользователя не трогаем.
        if (map.globe === true && !this._depthFlagsExplicit) {
            this._depthTest = true;
            this._depthWrite = true;
        }
        // Глобус: упрощение выключено, чтобы общие границы соседних полигонов
        // стыковались (каждый полигон иначе режется по своему контуру).
        // ВРЕМЕННО: LOD на глобусе отключён для сравнения производительности.
        // Вернуть: DISABLE_GLOBE_LOD_TEMP = false.
        if (map.globe === true && !this._simplifyExplicit && DISABLE_GLOBE_LOD_TEMP) {
            this._simplify = false;
        }
        this._loadFillPattern();

        this._currentSimplifyBucket = Math.floor(map.currentDiscreteZoom / this._simplifyZoomBucket);
        this._simplifyCache.clear();
        this._subdivCache.clear();
        this._batchSnapCache.clear();
        this._ecefByBucket.clear();
        this._renderRings = null;
        this._fullRenderRings = null;
        this._centroidFromOriginal = null;

        this._buildFillGeometry(map);
        this._buildStrokeGeometry(map);
        map.worldGroup.add(this._group);

        this._registerInteraction(map);

        this._lastWorldGroupPos.copy(map.worldGroup.position);
        this._lastDiscreteZoom = map.currentDiscreteZoom;
        this._heightsDirty = true;
        this._heightsFinalized = false;
        this._lastHeightUpdateTime = 0;
        this._lastCentroidHeightUpdateTime = 0;

        (this._layer as any)?._polygonBatcher?.markDirty?.();
    }

    protected _teardown(): void {
        this._fillPatternGeneration++;

        // Очередь LOD (PolygonLOD.processLODQueue) пропускает полигон без _map.
        this._pendingBucket = -1;
        this._pendingRebuild = false;

        if (this._batch) (this._layer as any)?._polygonBatcher?.markDirty?.();
        if (this._batch) {
            const b: any = this._batch;
            this._batch = null;
            b.__batcher?.markDirty?.();
        }

        if (this._unregisterInteraction) {
            this._unregisterInteraction();
            this._unregisterInteraction = null;
        }
        this._disposeMeshes();
        if (this._group.parent) this._group.parent.remove(this._group);

        if (this._fillPatternTexture) {
            try { this._fillPatternTexture.dispose?.(); } catch { /* swallow */ }
            this._fillPatternTexture = null;
        }

        this._worldCoords.length = 0;
        this._contourVertexCount = 0;
        this._strokeWorldCoords.length = 0;
        this._nodeHeights.length = 0;
        this._vertexLonLat.length = 0;
        this._strokeNodeHeights.length = 0;
        this._strokeVertexLonLat.length = 0;
        this._ringStartIndices.length = 0;
        this._cachedTopIndices = null;
        this._sideEdgeIJ.length = 0;
        this._sideEdgeLengths.length = 0;
        this._builtSideHeight = -1;
        this._vertices2D = [];
        this._boundingSphereRadius = 0;
        this._cachedHeights = [];
        this._cachedStrokeHeights = [];
        this._raycastMeshesCache = null;
        this._invalidGeometry = false;
        this._centroidScreenPos = null;
        this._avgNodeHeightValid = false;
        this._boundsCache.clear();
        this._simplifyCache.clear();
        this._subdivCache.clear();
        this._batchSnapCache.clear();
        this._ecefByBucket.clear();
        this._renderRings = null;
        this._fullRenderRings = null;
        this._currentSimplifyBucket = -1;
        this._centroidFromOriginal = null;
        this._crs = null;
    }

    protected _applyHidden(): void {
        if (this._group) this._group.visible = false;
        this._centroidScreenPos = null;
    }

    protected _onTooltipChanged(): void {
        if (this._map) this._registerInteraction(this._map);
    }

    protected _onAltitudeChanged(): void {
        this._heightsDirty = true;
        this._heightsFinalized = false;
        this._lastHeightUpdateTime = 0;
        this._lastCentroidHeightUpdateTime = 0;
    }

    getLabelType(): 'polygon' | 'polygon-curved' {
        return this._labelMode === 'point' ? 'polygon' : 'polygon-curved';
    }

    /** Текущий режим подписи: 'point' (в точке) или 'inside' (внутри полигона). */
    getLabelMode(): 'point' | 'inside' { return this._labelMode; }

    /** Переключает режим подписи на лету. */
    setLabelMode(mode: 'point' | 'inside'): this {
        if (this._labelMode === mode) return this;
        this._labelMode = mode;
        this._polyLabelCache = null;
        // Точка подписи 'point' считается заново при следующем спокойном кадре.
        this._labelAnchorLonLat = null;
        this._labelAnchorSig = null;
        this._reattachLabel();
        return this;
    }

    /** Перепривязывает подпись к TextManager (после смены типа источника). */
    _reattachLabel(): void {
        const map = (this as any)._map;
        const tm = map?.textManager;
        if (!tm || !this._title) return;
        if (this._textLabel) tm.removeLabel(this._textLabel);
        this._textLabel = tm.addLabel(this);
    }

    /**
     * Раскладка букв внутри полигона (labelMode 'inside'). Берётся из грубой экранной
     * проекции контура (getScreenPolygonRings), а не по узлам полигона. Кэшируется по
     * сигнатуре камеры; TextManager вызывает этот метод только в «тихом» состоянии.
     */
    /**
     * Экранные прямоугольники чужих подписей (выставляет TextManager перед раскладкой).
     * Раскладка inside обходит их, чтобы не перекрывать маркеры и линии.
     */
    _polyObstacles: Array<{ minX: number; minY: number; maxX: number; maxY: number }> | null = null;

    setPolygonObstacles(obstacles: Array<{ minX: number; minY: number; maxX: number; maxY: number }> | null): void {
        const next = obstacles && obstacles.length ? obstacles : null;
        // Сравниваем длину: TextManager передаёт НОВЫЙ массив на каждый проход, поэтому
        // по ссылке кэш раскладки сбрасывался каждый раз, хотя содержимое то же.
        // Отдельная проверка элементов — в сигнатуре (она округляет до пикселя).
        if (!next && !this._polyObstacles) return;
        if (!next || !this._polyObstacles || next.length !== this._polyObstacles.length) {
            // Другой набор — пересчитываем сигнатуру при следующей раскладке.
            this._polyObstacles = next;
            this._polyObstaclesSig = null;
            return;
        }
        // Тот же по длине: содержимое могло сдвинуться — обновляем числовой хэш.
        this._polyObstacles = next;
        this._polyObstaclesSig = this._hashObstacles(next);
    }

    /** Компактный 32-битный хэш реальных прямоугольников (целые пиксели). */
    _hashObstacles(list: Array<{ minX: number; minY: number; maxX: number; maxY: number }>): string {
        let h = 2166136261;
        for (let i = 0; i < list.length; i++) {
            const o = list[i];
            const v = [o.minX, o.minY, o.maxX, o.maxY];
            for (let k = 0; k < 4; k++) {
                h ^= (v[k] | 0);
                h = Math.imul(h, 16777619);
            }
        }
        return (h >>> 0).toString(36) + ':' + list.length;
    }

    /** Сигнатура препятствий, считается один раз на набор (не на каждый вызов раскладки). */
    _polyObstaclesSig: string | null = null;

    getPolygonCharLayout(): { lines: Array<Array<{ char: string; x: number; y: number; w: number; angle: number }>> } | null {
        if (this._labelMode === 'point' || !this._title) return null;
        const fs = this._polyFontSize();
        // Препятствия входят в сигнатуру: появление/уход чужой подписи пересчитывает раскладку.
        if (this._polyObstaclesSig == null) {
            this._polyObstaclesSig = this._polyObstacles
                ? this._hashObstacles(this._polyObstacles)
                : '';
        }
        const sig = this._polyCameraSignature() + '#' + this._polyObstaclesSig;
        if (this._polyLabelCache && this._polyLabelCache.sig === sig) {
            return this._polyLabelCache.layout;
        }
        // Раскладка строится по экранному контуру (как и раньше), но буквы
        // сохраняются в МИРОВЫХ координатах: каждая буква переводится обратно
        // через обратную проекцию экрана в мир. Затем TextManager каждый кадр
        // проецирует их заново (как line-curved), а не берёт кэш экранных точек.
        // Экран↔мир для вершин контура: мировая позиция буквы получается
        // интерполяцией по треугольнику кольца — без raycast по поверхности
        // (на глобусе это было главной стоимостью раскладки).
        const pairs = this.getScreenRingPairs(96);
        const ring = pairs ? pairs.map(p => ({ x: p.x, y: p.y })) : null;
        let layout: { lines: any[][] } | null = null;
        if (ring && ring.length >= 3) {
            const measure = (ch: string) => this._polyMeasure(ch, fs);
            let res: { labels: any[] } = { labels: [] };
            try {
                res = buildStraightLabels(ring, {
                    text: this._displayTitle(),
                    fontSize: fs,
                    measureText: measure,
                    ...(this._labelOptions ?? {}),
                    ...(this._polyObstacles ? { obstacles: this._polyObstacles } : {}),
                });
            } catch {
                res = { labels: [] };
            }
            if (res.labels && res.labels.length) {
                layout = {
                    lines: res.labels.map(l => l.chars.map(c => {
                        const world = this._screenToWorldOnPlane(c.x, c.y)
                            ?? this._interpolateWorldFromRing(pairs!, c.x, c.y);
                        return {
                            char: c.ch,
                            x: world ? world.x : c.x,
                            y: world ? world.y : c.y,
                            z: world ? world.z : 0,
                            // Ширину уже измерила build(); заново не меряем.
                            w: c.w ?? measure(c.ch),
                            angle: c.angle,
                            worldBase: !!world,
                        };
                    })),
                };
            }
            this._polyDebug = { ring, curves: (res as any).curves ?? null };
        } else {
            this._polyDebug = null;
        }
        this._polyLabelCache = { sig, layout };
        return layout;
    }

    /**
     * Обратная проекция экранной точки на горизонтальную плоскость полигона
     * (y = высота вершин контура ≈ центр полигона). Возвращает мировую точку
     * {x, y, z} или null. Нужна, чтобы привязать букву к миру.
     */
    _screenToWorldOnPlane(sx: number, sy: number): { x: number; y: number; z: number } | null {
        const map = (this as any)._map;
        if (!map) return null;
        const canvas = map.renderer?.domElement;
        if (!canvas) return null;
        const W = canvas.clientWidth, H = canvas.clientHeight;
        if (!(W > 0) || !(H > 0)) return null;
        const ndcX = (sx / W) * 2 - 1;
        const ndcY = -(sy / H) * 2 + 1;
        const cam = map.camera;
        const wp = map.worldGroup.position;

        // Глобус: точка лежит на эллипсоиде, плоскости y = const нет.
        // Пересекаем луч камеры с поверхностью глобуса через surface.raycast (как CoreInput).
        if (map.globe && map.surface && typeof map.surface.raycast === 'function') {
            const rc = this._globeRaycaster || (this._globeRaycaster = new THREE.Raycaster());
            rc.setFromCamera({ x: ndcX, y: ndcY } as any, cam);
            const hit = this._globeHitVec || (this._globeHitVec = new THREE.Vector3());
            const got = map.surface.raycast(rc, hit, map.worldGroup);
            if (!got) return null;
            // hit уже в мировых координатах (с учётом worldGroup) — переводим в относительные.
            return { x: hit.x - wp.x, y: hit.y - wp.y, z: hit.z - wp.z };
        }

        // Плоская карта: пересечение с горизонтальной плоскостью y = planeY.
        // Высота плоскости — один раз на проход (кэш по _polyLabelCache), без пересчёта на букву.
        let planeY = this._planeYCache;
        if (planeY == null || this._planeYCacheKey !== this._cachedHeights) {
            let hSum = 0, hK = 0;
            for (let i = 0; i < (this._cachedHeights?.length ?? 0); i++) {
                hSum += this._cachedHeights[i] ?? 0; hK++;
            }
            planeY = (hK ? hSum / hK : 0) + ((this as any)._altitude ?? 0);
            this._planeYCache = planeY;
            this._planeYCacheKey = this._cachedHeights;
        }
        const rc = this._planeRaycaster || (this._planeRaycaster = new THREE.Raycaster());
        rc.setFromCamera({ x: ndcX, y: ndcY } as any, cam);
        const o = rc.ray.origin, d = rc.ray.direction;
        if (Math.abs(d.y) < 1e-9) return null;
        const t = (planeY - o.y) / d.y;
        if (!(t > 0)) return null;
        return { x: o.x + d.x * t - wp.x, y: planeY, z: o.z + d.z * t - wp.z };
    }

    /**
     * Мировая позиция точки, заданной в экране, по кольцу «экран ↔ мир».
     * Перебор треугольников (веер от первой вершины) с барицентрическими
     * координатами — арифметика без raycast, дёшево для десятков букв.
     */
    _interpolateWorldFromRing(
        pairs: Array<{ x: number; y: number; wx: number; wy: number; wz: number }>,
        sx: number, sy: number,
    ): { x: number; y: number; z: number } | null {
        const n = pairs.length;
        let best: { x: number; y: number; z: number } | null = null;
        let bestScore = Infinity;
        const p0 = pairs[0];
        for (let i = 1; i < n - 1; i++) {
            const p1 = pairs[i], p2 = pairs[i + 1];
            const den = (p1.y - p2.y) * (p0.x - p2.x) + (p2.x - p1.x) * (p0.y - p2.y);
            if (Math.abs(den) < 1e-12) continue;
            const a = ((p1.y - p2.y) * (sx - p2.x) + (p2.x - p1.x) * (sy - p2.y)) / den;
            const b = ((p2.y - p0.y) * (sx - p2.x) + (p0.x - p2.x) * (sy - p2.y)) / den;
            const c = 1 - a - b;
            if (a < 0 || b < 0 || c < 0) continue;
            return {
                x: a * p0.wx + b * p1.wx + c * p2.wx,
                y: a * p0.wy + b * p1.wy + c * p2.wy,
                z: a * p0.wz + b * p1.wz + c * p2.wz,
            };
        }
        // Точка вне веера (выпуклость кольца): берём ближайшую вершину — лучше, чем без мира.
        for (let i = 0; i < n; i++) {
            const p = pairs[i];
            const d = (p.x - sx) ** 2 + (p.y - sy) ** 2;
            if (d < bestScore) {
                bestScore = d;
                best = { x: p.wx, y: p.wy, z: p.wz };
            }
        }
        return best;
    }

    /** Переиспользуемые объекты для обратной проекции букв (без аллокаций на каждую букву). */
    _planeRaycaster: any = null;
    _planeYCache: number | null = null;
    _planeYCacheKey: any = null;

    /** Переиспользуемый raycaster для глобуса (без аллокаций на каждую букву). */
    _globeRaycaster: any = null;
    /** Переиспользуемая точка попадания луча по глобусу. */
    _globeHitVec: any = null;

    /**
     * Проекция мировой точки буквы в экран для текущей камеры. Используется
     * TextManager каждый кадр для polygon-curved, чтобы буквы следовали за миром.
     */
    _worldCharToScreen(c: { x: number; y: number; z: number }): { x: number; y: number } | null {
        const map = (this as any)._map;
        if (!map) return null;
        const canvas = map.renderer?.domElement;
        if (!canvas) return null;
        const W = canvas.clientWidth, H = canvas.clientHeight;
        const wp = map.worldGroup.position;
        const v = new THREE.Vector3(c.x + wp.x, c.y + wp.y, c.z + wp.z).project(map.camera);
        if (!(v.z > -1 && v.z < 1)) return null;
        return { x: (v.x * 0.5 + 0.5) * W, y: (-v.y * 0.5 + 0.5) * H };
    }

    /** Точка отката для labelMode 'inside': обычная позиция подписи-точки. */
    getPolygonFallbackPosition(): { x: number; y: number } | null {
        return this.getScreenPosition();
    }

    /** Текст подписи для вывода и измерения: тот же, что у DOM (с учётом капителей). */
    _displayTitle(): string {
        const tm: any = (this as any)._map?.textManager;
        if (tm?._displayText) return tm._displayText(this);
        return this._title;
    }

    _polyFontSize(): number {
        const st: any = this._titleStyle ?? {};
        return parseFloat(st.fontSize ?? '') || 12;
    }

    _polyMeasure(ch: string, fs: number): number {
        const st: any = this._titleStyle ?? {};
        const font = `${st.fontStyle || 'normal'} ${st.fontWeight || 'normal'} ${fs}px ${st.fontFamily || 'sans-serif'}`;
        const cache = ((Polygon as any)._measureCache ??= new Map<string, number>());
        const key = font + '|' + ch;
        let w = cache.get(key);
        if (w === undefined) {
            const ctx = ((Polygon as any)._measureCtx ??= document.createElement('canvas').getContext('2d'));
            ctx.font = font;
            w = ctx.measureText(ch).width;
            cache.set(key, w);
        }
        return w;
    }

    _polyCameraSignature(): string {
        const map = (this as any)._map;
        if (!map) return '';
        const c = map.camera.position, q = map.camera.quaternion, wp = map.worldGroup.position;
        return [c.x, c.y, c.z, q.x, q.y, q.z, q.w, wp.x, wp.y, wp.z, map.continuousZoom,
            map.renderer.domElement.clientWidth, map.renderer.domElement.clientHeight]
            .map(v => Number(v).toFixed(3)).join('|');
    }

    /**
     * Диаграмма, привязанная к этому полигону (ставится слоем при создании).
     * Если она есть, подпись смещается от неё: диаграмма имеет приоритет.
     */
    _cartodiagram: any = null;

    setCartodiagram(d: any): this {
        this._cartodiagram = d ?? null;
        return this;
    }

    /**
     * Смещение подписи от её точки, px. Место подписи выбирает поиск по свободному
     * пространству (см. _updateLabelAnchorIfStable), а не фиксированный сдвиг от диаграммы —
     * поэтому здесь только пользовательское смещение.
     */
    getTitleOffset(): [number, number] {
        return this._userTitleOffset ?? [0, 0];
    }

    /** Не просим якоря: место подписи уже выбрано поиском. */
    getTitleVariableAnchor(): any[] | null { return null; }

    /** Экранная позиция ДИАГРАММЫ полигона (отдельная точка от подписи). */
    getDiagramScreenPosition(): { x: number; y: number } | null {
        if (!this._isVisible) return null;
        if (this._screenPosDirty) {
            this._updateLabelAnchorIfStable();
        }
        return this._projectLonLat(this._diagramAnchorLonLat);
    }

    /** WGS-84 → экранные координаты (с проверкой видимости). */
    _projectLonLat(ll: [number, number] | null): { x: number; y: number } | null {
        const map = (this as any)._map;
        if (!map || !ll) return null;
        if (map.globe && typeof map.projectSurfacePoint === 'function') {
            const v = map.getVec3();
            const surf = map.projectSurfacePoint(ll, 'EPSG:4326', 0, v);
            if (!surf) return null;
            if (typeof map.isWorldPointOccluded === 'function' && map.isWorldPointOccluded(surf)) return null;
            const s = map.getVec3().set(surf.x, surf.y, surf.z).project(map.camera);
            if (s.z > 1 || Math.abs(s.x) > 1 || Math.abs(s.y) > 1) return null;
            const c = map.renderer.domElement;
            return { x: (s.x * 0.5 + 0.5) * c.clientWidth, y: (-s.y * 0.5 + 0.5) * c.clientHeight };
        }
        // Плоская карта: lon/lat → мировые (x, z), затем проекция камеры.
        const xy = typeof map.project === 'function' ? map.project(ll, 'EPSG:4326') : null;
        if (!xy) return null;
        const wp = map.worldGroup.position;
        const h = ((this as any)._cachedHeights?.[0] ?? 0) + wp.y;
        const v = map.getVec3().set(xy[0] + wp.x, h, xy[1] + wp.z);
        const s = v.project(map.camera);
        if (s.z > 1 || Math.abs(s.x) > 1 || Math.abs(s.y) > 1) return null;
        const c = map.renderer.domElement;
        return { x: (s.x * 0.5 + 0.5) * c.clientWidth, y: (-s.y * 0.5 + 0.5) * c.clientHeight };
    }

    getScreenPosition(): { x: number; y: number } | null {
        if (!this._isVisible) return null;
        // Ленивый пересчёт: кадр, в котором позицию реально запросили.
        if (this._screenPosDirty) {
            // В режиме 'point' при спокойной камере точка подписи пересчитывается
            // по ВИДИМОЙ части полигона: иначе фиксированный центроид уезжает за кадр,
            // и подпись (или диаграмма) пропадает, хотя полигон виден.
            if (this._labelMode === 'point') this._updateLabelAnchorIfStable();
            this._updateCentroidScreenPos();
            this._screenPosDirty = false;
        }
        return this._centroidScreenPos;
    }

    /**
     * Точка подписи режима 'point' в WGS-84. Пока камера движется — хранится
     * последняя найденная (подпись не «прыгает»); в спокойном состоянии
     * пересчитывается заново по видимой части полигона.
     */
    /** Эпоха стабильности, на которой точки уже пересчитаны. */
    _labelAnchorEpoch = -1;
    _labelAnchorSig: string | null = null;
    /** Точка подписи (WGS-84), найденная на последней остановке камеры. */
    _labelAnchorLonLat: [number, number] | null = null;

    /** Пересчёт точек подписи и диаграммы — ТОЛЬКО на переходе камеры в спокойное состояние. */
    _updateLabelAnchorIfStable(): void {
        const map = (this as any)._map;
        if (!map) return;
        // Камера движется — держим последние точки, ничего не пересчитываем.
        const stats = map.textManager?.getDebugStats?.();
        if (!stats || !stats.isStable) return;
        // Уже пересчитали для этой остановки камеры — повторно не считаем.
        const stillToken = map.textManager?._stableEpoch ?? 0;
        if (this._labelAnchorEpoch === stillToken) return;
        this._labelAnchorEpoch = stillToken;

        const pairs = this.getScreenRingPairs(48) ?? [];
        const ring = pairs.map(p => ({ x: p.x, y: p.y }));

        // Оригинальный центроид проверяем ДО проверки контура: он не зависит от видимой
        // части, и если он в кадре — диаграмма должна встать на него, даже при обрезке.
        const origLL = this._centroidLonLat();
        const origScreen = origLL ? this._projectLonLat(origLL) : null;
        if (origLL && origScreen && ring.length >= 3
            && this._pointInRing(origScreen.x, origScreen.y, ring)) {
            this._diagramAnchorLonLat = origLL;
            this._placeLabelAround(this._screenGrid(ring, 24), pairs, origScreen, map);
            return;
        }
        if (pairs.length < 3) return;                    // видимой части нет — подпись не считаем

        // Сетка видимой части — нужна и диаграмме (fallback), и подписи в любом случае.
        const grid = this._screenGrid(ring, 24);
        if (grid.length === 0) {
            this._diagramAnchorLonLat = null;
            return;
        }

        // Приоритет диаграммы: оригинальный центроид (проверен выше), затем закреплённая
        // точка из прошлого расчёта, затем пересчёт по видимой части.
        const fixed = this._diagramAnchorLonLat;
        const fixedScreen = fixed ? this._projectLonLat(fixed) : null;
        if (fixedScreen && this._pointInRing(fixedScreen.x, fixedScreen.y, ring)) {
            this._placeLabelAround(grid, pairs, fixedScreen, map);
            return;
        }

        // Пересчёт: самая «глубокая» точка видимой части (максимум удалённости от края).
        let dia = grid[0];
        for (const g of grid) if (g.clear > dia.clear) dia = g;
        const diaCand = this._screenPointToCandidate(pairs, dia);
        if (!diaCand) {
            this._diagramAnchorLonLat = null;
            return;
        }
        this._diagramAnchorLonLat = diaCand.ll;
        this._placeLabelAround(grid, pairs, dia, map);
    }

    /**
     * Подпись: свободная точка внутри видимой части, не пересекающая диаграмму,
     * с предпочтением середины канваса. Пересчитывается на каждой остановке.
     */
    _placeLabelAround(
        grid: Array<{ x: number; y: number; clear: number }>,
        pairs: Array<{ x: number; y: number; wx: number; wy: number; wz: number }>,
        dia: { x: number; y: number },
        map: any,
    ): void {
        const fs = this._polyFontSize();
        const half = Math.hypot(fs * 4, fs * 1.2) / 2;
        const cw = map?.renderer?.domElement?.clientWidth ?? 0;
        const ch = map?.renderer?.domElement?.clientHeight ?? 0;
        const minSep = this._diagramRadius() + half + 4;

        let lab: { x: number; y: number } | null = null;
        let labScore = -Infinity;
        for (const g of grid) {
            const sep = Math.hypot(g.x - dia.x, g.y - dia.y);
            if (sep < minSep) continue;               // пересекается с диаграммой
            const clear = g.clear - half;             // запас от края с учётом подписи
            if (clear < 0) continue;                  // не помещается в контур
            // Штраф за близость к углам канваса: чем ближе к центру экрана, тем лучше.
            const nx = cw ? Math.abs(g.x - cw / 2) / (cw / 2) : 0;
            const ny = ch ? Math.abs(g.y - ch / 2) / (ch / 2) : 0;
            const centrality = 1 - Math.max(nx, ny);
            const score = Math.min(clear, sep) + 0.5 * centrality * Math.min(clear, sep);
            if (score > labScore) { labScore = score; lab = g; }
        }
        if (lab) {
            const labCand = this._screenPointToCandidate(pairs, lab);
            if (labCand) this._labelAnchorLonLat = labCand.ll;
        }
    }

    /** Точки сетки внутри экранного контура с запасом до его рёбер. */
    _screenGrid(
        ring: Array<{ x: number; y: number }>, steps: number,
    ): Array<{ x: number; y: number; clear: number }> {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const p of ring) {
            if (p.x < minX) minX = p.x;
            if (p.x > maxX) maxX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.y > maxY) maxY = p.y;
        }
        const out: Array<{ x: number; y: number; clear: number }> = [];
        for (let iy = 1; iy < steps; iy++) {
            const y = minY + (maxY - minY) * iy / steps;
            for (let ix = 1; ix < steps; ix++) {
                const x = minX + (maxX - minX) * ix / steps;
                if (!this._pointInRing(x, y, ring)) continue;
                out.push({ x, y, clear: this._distToRing(x, y, ring) });
            }
        }
        return out;
    }

    /** Радиус диаграммы полигона (px), 0 если диаграммы нет. */
    _diagramRadius(): number {
        const d = this._cartodiagram as any;
        return d ? (Number(d.getIconSize?.()?.[1]) || 0) / 2 : 0;
    }

    /** Экранная точка → кандидат с WGS-84, либо null, если точка вне полигона в WGS-84. */
    _screenPointToCandidate(
        pairs: Array<{ x: number; y: number; wx: number; wy: number; wz: number }>,
        p: { x: number; y: number },
    ): { screen: { x: number; y: number }; ll: [number, number] } | null {
        const ll = this._screenPointToLonLat(pairs, p);
        if (!ll || !this._lonLatInsidePolygon(ll)) return null;
        return { screen: { x: p.x, y: p.y }, ll };
    }

    /**
     * Точка (lon, lat) внутри исходного полигона в WGS-84.
     * Использует кольца вершин в градусах (even-odd: дыры учитываются).
     */
    _lonLatInsidePolygon(ll: [number, number]): boolean {
        const rings = this._vertexLonLatRings?.();
        if (!rings || !rings.length) return false;
        let inside = false;
        for (const ring of rings) {
            for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                const xi = ring[i][0], yi = ring[i][1];
                const xj = ring[j][0], yj = ring[j][1];
                if ((yi > ll[1]) !== (yj > ll[1])
                    && ll[0] < (xj - xi) * (ll[1] - yi) / (yj - yi) + xi) inside = !inside;
            }
        }
        return inside;
    }

    /** Кольца полигона в WGS-84 (градусы) — для точного теста «внутри». */
    _vertexLonLatRings(): Array<Array<[number, number]>> | null {
        const src = this._crs ?? (this._crsCode ? Projections.get(this._crsCode) : Projections.get('EPSG:4326'));
        if (!src || !this._rings) return null;
        return this._rings.map((r: any[]) => r.map((pt: any) => {
            const nn = this._normalizeCoord(pt, src);
            const ll = nn.lonLat ?? src.toLonLat(nn.coord);
            return [ll[0], ll[1]] as [number, number];
        }));
    }

    /** Экранная точка (внутри видимой части) → WGS-84 через мировую точку. */
    _screenPointToLonLat(
        pairs: Array<{ x: number; y: number; wx: number; wy: number; wz: number }>,
        s: { x: number; y: number },
    ): [number, number] | null {
        const map = (this as any)._map;
        const world = this._screenToWorldOnPlane(s.x, s.y)
            ?? this._interpolateWorldFromRing(pairs, s.x, s.y);
        if (!world || !map) return null;
        const wp = map.worldGroup.position;
        if (typeof map.surfacePointToLonLat !== 'function') return null;
        const ll = map.surfacePointToLonLat(new THREE.Vector3(world.x + wp.x, world.y + wp.y, world.z + wp.z));
        return ll && Number.isFinite(ll[0]) && Number.isFinite(ll[1]) ? ll : null;
    }

    /** Внутренняя точка, максимально удалённая от (cx, cy), с запасом от контура под подпись. */
    _farthestInsidePoint(
        ring: Array<{ x: number; y: number }>, cx: number, cy: number,
    ): { x: number; y: number } | null {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const p of ring) {
            if (p.x < minX) minX = p.x;
            if (p.x > maxX) maxX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.y > maxY) maxY = p.y;
        }
        // Запас от контура: подпись (высота ~ fontSize) не должна выходить за границу.
        const margin = Math.max(6, Math.min(maxX - minX, maxY - minY) * 0.12);
        let best: { x: number; y: number } | null = null;
        let bestD = -Infinity;
        const STEPS = 24;
        for (let iy = 1; iy < STEPS; iy++) {
            const y = minY + (maxY - minY) * iy / STEPS;
            for (let ix = 1; ix < STEPS; ix++) {
                const x = minX + (maxX - minX) * ix / STEPS;
                if (!this._pointInRing(x, y, ring)) continue;
                // Расстояние до контура: точка должна быть не ближе margin к границе.
                if (this._distToRing(x, y, ring) < margin) continue;
                const d = Math.hypot(x - cx, y - cy);
                if (d > bestD) { bestD = d; best = { x, y }; }
            }
        }
        return best;
    }

    /** Расстояние от точки до ближайшего ребра кольца. */
    _distToRing(x: number, y: number, ring: Array<{ x: number; y: number }>): number {
        let best = Infinity;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const ax = ring[j].x, ay = ring[j].y, bx = ring[i].x, by = ring[i].y;
            const dx = bx - ax, dy = by - ay;
            const len2 = dx * dx + dy * dy;
            let t = len2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / len2 : 0;
            t = Math.max(0, Math.min(1, t));
            const px = ax + t * dx - x, py = ay + t * dy - y;
            const d = Math.hypot(px, py);
            if (d < best) best = d;
        }
        return best;
    }

    /** Ближайшая внутренняя точка к (cx, cy) — для центра диаграммы. */
    _nearestInsidePointFar(
        ring: Array<{ x: number; y: number }>, cx: number, cy: number, minDist: number,
    ): { x: number; y: number } | null {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const p of ring) {
            if (p.x < minX) minX = p.x;
            if (p.x > maxX) maxX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.y > maxY) maxY = p.y;
        }
        let best: { x: number; y: number } | null = null;
        let bestD = Infinity;
        const STEPS = 16;
        for (let iy = 1; iy < STEPS; iy++) {
            const y = minY + (maxY - minY) * iy / STEPS;
            for (let ix = 1; ix < STEPS; ix++) {
                const x = minX + (maxX - minX) * ix / STEPS;
                if (!this._pointInRing(x, y, ring)) continue;
                const d = Math.hypot(x - cx, y - cy);
                if (d < minDist) continue;
                if (d < bestD) { bestD = d; best = { x, y }; }
            }
        }
        return best;
    }

    /** Точка диаграммы в WGS-84 (отдельная от подписи). */
    _diagramAnchorLonLat: [number, number] | null = null;


    /** Точка внутри кольца (even-odd). */
    _pointInRing(x: number, y: number, ring: Array<{ x: number; y: number }>): boolean {
        let inside = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const xi = ring[i].x, yi = ring[i].y;
            const xj = ring[j].x, yj = ring[j].y;
            if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
        }
        return inside;
    }

    /** Ближайшая к (cx, cy) внутренняя точка: поиск по сетке внутри bbox контура. */
    _nearestInsidePoint(
        ring: Array<{ x: number; y: number }>, cx: number, cy: number,
    ): { x: number; y: number } | null {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const p of ring) {
            if (p.x < minX) minX = p.x;
            if (p.x > maxX) maxX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.y > maxY) maxY = p.y;
        }
        let best: { x: number; y: number } | null = null;
        let bestD = Infinity;
        const STEPS = 16;
        for (let iy = 1; iy < STEPS; iy++) {
            const y = minY + (maxY - minY) * iy / STEPS;
            for (let ix = 1; ix < STEPS; ix++) {
                const x = minX + (maxX - minX) * ix / STEPS;
                if (!this._pointInRing(x, y, ring)) continue;
                const d = (x - cx) ** 2 + (y - cy) ** 2;
                if (d < bestD) { bestD = d; best = { x, y }; }
            }
        }
        return best;
    }

    // =================================================================
    // Batch hooks
    // =================================================================

    _getBatchStyleKey(): string | null {
        if (this._invalidGeometry) return null;
        if (this._tooltipText) return null;
        if (this._onHover) return null;
        if (this._fillPatternSource != null && typeof this._fillPatternSource !== 'string') return null;
        if (!this._useSimpleStroke && this._strokeWidth > 1 && this._strokeOpacity > 0) return null;

        // _fillColor намеренно НЕ входит в ключ: цвет заливки батча меняется
        // через вершинные цвета (PolygonBatcher.recolorAll), без пересборки.
        // Иначе смена картограммы (updateData) пересоздаёт все батчи.
        return [
            this._extruded ? 'E' : 'NE',
            this._fillOpacity,
            this._extruded ? this._roughness : '',
            this._extruded ? this._metalness : '',
            this._extruded ? (this._castShadow ? 1 : 0) : '',
            this._extruded ? (this._receiveShadow ? 1 : 0) : '',
            this._strokeColor, this._strokeWidth, this._strokeOpacity,
            this._useSimpleStroke ? 1 : 0,
            this._depthTest ? 1 : 0, this._depthWrite ? 1 : 0,
            this._minZoom, this._maxZoom,
            this._altitudeMode,
            // Группа «лежит в плоскости маски сетки / приподнят»: смешивать
            // поднятые и приземлённые полигоны в одном батче нельзя — у них
            // разное поведение stencil-маски (см. applyGapMaskToMaterial).
            (((this._altitude ?? 0) + (this._minHeight ?? 0)) > 1 ? 'LIFT' : 'FLAT'),
            this._fillPatternSource ?? 'nop',
            this._fillPatternScale, this._fillPatternFit,
            'b' + (this._simplify ? this._currentSimplifyBucket : 0),
        ].join('|');
    }

    /** @internal Лениво создаёт недостающие LOD/батч-кэши (для экземпляров до горячей перезагрузки). */
    _ensureCaches(): void {
        const self = this as any;
        if (!self._simplifyCache) self._simplifyCache = new Map();
        if (!self._subdivCache) self._subdivCache = new Map();
        if (!self._batchSnapCache) self._batchSnapCache = new Map();
        if (!self._ecefByBucket) self._ecefByBucket = new Map();
    }

    /** @internal ECEF-точки вершин бакета (кэш по бакету); null, если вершина не проецируется. */
    _ecefCache(bucket: number, n: number, heights: number[]): Float64Array | null {
        // Ленивая инициализация: экземпляры, созданные до применения правки
        // (горячая перезагрузка модуля), не получают поле из инициализатора класса.
        this._ensureCaches();
        const hit = this._ecefByBucket.get(bucket);
        if (hit && hit.count === n && hit.heights.length === n) {
            let same = true;
            for (let i = 0; i < n; i++) {
                if (hit.heights[i] !== heights[i]) { same = false; break; }
            }
            if (same) return hit.ecef;
        }
        const map = (this as any)._map;
        const surf = map?.surface;
        if (!surf) return null;
        const ecef = new Float64Array(n * 3);
        const tmp = new THREE.Vector3();
        for (let i = 0; i < n; i++) {
            const ll = this._vertexLonLat?.[i];
            if (!ll) return null;
            surf.position(ll[0], ll[1], heights[i], tmp);
            ecef[i * 3] = tmp.x;
            ecef[i * 3 + 1] = tmp.y;
            ecef[i * 3 + 2] = tmp.z;
        }
        this._ecefByBucket.set(bucket, { count: n, heights: heights.slice(), ecef });
        // Держим только текущий бакет и соседние (как у остальных LOD-кэшей).
        for (const key of Array.from(this._ecefByBucket.keys())) {
            if (Math.abs(key - bucket) > 2) this._ecefByBucket.delete(key);
        }
        return ecef;
    }

    /** Размах полигона в WGS-84 (градусы): true, если и по широте, и по долготе он меньше maxDeg. */
    _isSmallExtentDeg(maxDeg: number): boolean {
        let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
        for (const ll of this._vertexLonLat ?? []) {
            if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1])) continue;
            if (ll[0] < minLon) minLon = ll[0];
            if (ll[0] > maxLon) maxLon = ll[0];
            if (ll[1] < minLat) minLat = ll[1];
            if (ll[1] > maxLat) maxLat = ll[1];
        }
        if (!Number.isFinite(minLon)) return false;
        return (maxLon - minLon) < maxDeg && (maxLat - minLat) < maxDeg;
    }

    /** @internal */
    /** Центр полигона в WGS-84 [lon, lat] (среднее вершин). Для одного масштаба толщины экструзии. */
    _centroidLonLat(): [number, number] | null {
        let sx = 0, sy = 0, k = 0;
        for (const ll of this._vertexLonLat ?? []) {
            if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1])) continue;
            sx += ll[0]; sy += ll[1]; k++;
        }
        return k ? [sx / k, sy / k] : null;
    }

    /** Масштаб высоты вершины i (SpatialObject._verticalScale) по её WGS-84 широте. */
    _vertexScale(i: number): number {
        const ll = this._vertexLonLat?.[i];
        return this._verticalScale(ll ?? null);
    }

    _getBatchGeometryData(): any | null {
        if (this._invalidGeometry) return null;
        // Вершины текущего LOD-бакета готовим лениво, только когда батч реально
        // пересобирается (а не синхронно при каждом переходе бакета).
        if ((this as any)._batchGeometryDirty) {
            (this as any)._batchGeometryDirty = false;
            this._refreshWorldCoordsForBatch();
        }
        if (!this._worldCoords.length) return null;

        let indices: ArrayLike<number>;
        if (this._cachedTopIndices) {
            indices = this._cachedTopIndices;
        } else if (this._fillGeometry?.index) {
            const arr = this._fillGeometry.index.array as ArrayLike<number>;
            this._cachedTopIndices = Array.from(arr as any);
            indices = this._cachedTopIndices;
        } else {
            const computed = this._triangulateFromRings();
            if (!computed.length) return null;
            this._cachedTopIndices = computed;
            indices = computed;
        }

        const extrude = this._extruded ? this._height : 0;
        const base = this._altitude + this._minHeight + extrude;
        const heights = new Array(this._worldCoords.length);
        for (let i = 0; i < heights.length; i++) {
            // Все высоты (altitude, minHeight, экструзия, nodeHeight) — истинные метры: масштабируем на k вершины.
            heights[i] = (base + (this._nodeHeights[i] ?? 0)) * this._vertexScale(i);
        }

        // Глобус: у вершин разные X/Y/Z (точки эллипсоида). Батчер по
        // умолчанию строит плоскость (x, height, z) — отдаём ему готовые
        // мировые позиции, иначе полигоны ложатся в плоскость экватора.
        let worldPositions: Float64Array | null = null;
        // Дно экструзии (верх − height) — тоже на эллипсоиде, иначе батчер
        // строит его в плоскости y = const и объём схлопывается.
        let bottomWorldPositions: Float64Array | null = null;
        const map = (this as any)._map;
        // Глобус: ВСЕ полигоны идут одной ECEF-схемой (как тайлы VectorTile),
        // независимо от размера. Раньше малые (размах < FLAT_BATCH_MAX_DEG)
        // уходили в плоскую ветку — в смешанном батче их плоские (x, z)
        // считались относительно ECEF-якоря и улетали на радиус Земли,
        // из-за чего пропадал весь батч.
        if (map?.globe && map.surface && typeof map.projectSurfaceVertex === 'function') {
            const n = this._worldCoords.length;
            // Кэш ECEF-точек (до localToWorld). Геодезия lon/lat/h → ECEF не
            // зависит от положения карты, поэтому переживает панорамирование.
            // Ключ — бакет + высоты (высоты меняются вместе с экструзией/altitude).
            const bucket = this._currentSimplifyBucket;
            // Как у VectorTile: отдаём сырой ECEF (float64), без localToWorld.
            // Вершины не зависят от положения worldGroup; смещение задаёт батчер.
            const toWorld = (ecef: Float64Array): Float64Array => ecef.slice(0, n * 3);
            const ecef = this._ecefCache(bucket, n, heights);
            if (ecef) worldPositions = toWorld(ecef);
            // Не удалось спроецировать вершины — не отдаём полигон в батч
            // вовсе: иначе он запишет плоские (x, z) рядом с ECEF-вершинами
            // соседей, и весь меш батча улетит на радиус Земли (исчезновение).
            if (!worldPositions) return null;
            if (this._extruded && this._height > 0) {
                // Дно экструзии: высота вершины минус её собственная толщина
                // (height * kI, как в _updateHeights / _buildBottomAndSides).
                const bottomHeights = heights.map((h: number, i: number) => h - this._height * this._vertexScale(i));
                const ecefBot = this._ecefCache(bucket, n, bottomHeights);
                if (ecefBot) bottomWorldPositions = toWorld(ecefBot);
                // Дно не спроецировалось — полигон исключаем из батча целиком
                // (смешать плоское дно с ECEF-верхушкой в одном меше нельзя).
                if (!bottomWorldPositions) return null;
            }
        }

        // Обводка — отдельно, по КОНТУРНЫМ вершинам (без Steiner): последовательно
        // соединяем точки каждого кольца. Заливка с Steiner на обводку не влияет.
        const contourN = Math.min(this._contourVertexCount || this._worldCoords.length, this._worldCoords.length);
        const strokeCoords = this._worldCoords.slice(0, contourN);
        const strokeRingStarts = this._ringStartIndices.filter(s => s < contourN);
        // Обводка всегда в той же ECEF-системе, что и якорь батча (даже для
        // малых полигонов в эксперименте): иначе обводка и заливка окажутся
        // в разных системах относительно mesh.position и обводка пропадёт.
        let strokeWorldPositions: Float64Array | null = worldPositions
            ? worldPositions.slice(0, contourN * 3)
            : null;
        if (!strokeWorldPositions && map?.globe && map.surface && typeof map.projectSurfaceVertex === 'function') {
            const sn = contourN;
            const bucketS = this._currentSimplifyBucket;
            const ecefS = this._ecefCache(bucketS, this._worldCoords.length, heights);
            if (ecefS) strokeWorldPositions = ecefS.slice(0, sn * 3);
        }

        return {
            strokeWorldCoords: strokeCoords,
            strokeRingStarts,
            strokeWorldPositions,
            strokeHeights: heights.slice(0, contourN),
            worldCoords: this._worldCoords,
            worldPositions,
            bottomWorldPositions,
            heights,
            indices,
            zoomInterpolations: this._zoomInterpolations ?? null,
            ringStarts: this._ringStartIndices,
            extruded: this._extruded,
            height: this._extruded ? this._height * this._verticalScale(this._centroidLonLat()) : 0,
            fillColor: this._fillColor,
            fillOpacity: this._fillOpacity,
            strokeColor: this._strokeColor,
            strokeWidth: this._strokeWidth,
            strokeOpacity: this._strokeOpacity,
            useSimpleStroke: this._useSimpleStroke,
            depthTest: this._depthTest,
            depthWrite: this._depthWrite,
            castShadow: this._castShadow,
            receiveShadow: this._receiveShadow,
            roughness: this._roughness,
            metalness: this._metalness,
            fillPatternSource: typeof this._fillPatternSource === 'string'
                ? this._fillPatternSource : null,
            fillPatternScale: this._fillPatternScale,
            fillPatternFit: this._fillPatternFit,
            centroidX: this._centroidWorld.x,
            centroidZ: this._centroidWorld.z,
            minZoom: this._minZoom,
            maxZoom: this._maxZoom,
            altitudeMode: this._altitudeMode,
            baseElevation: (this._altitude ?? 0) + (this._minHeight ?? 0),
        };
    }

    /** @internal */
    _onBatchChange(batched: boolean, _batch: any): void {
        if (batched) {
            if (this._unregisterInteraction) {
                this._unregisterInteraction();
                this._unregisterInteraction = null;
            }
            if (this._group) this._group.visible = false;
            if (this._fillPatternTexture) {
                try { this._fillPatternTexture.dispose?.(); } catch { /* swallow */ }
                this._fillPatternTexture = null;
            }
            this._disposeMeshes();
            this._vertices2D = [];
            this._cachedHeights = [];
            this._cachedStrokeHeights = [];
            this._sideEdgeIJ.length = 0;
            this._sideEdgeLengths.length = 0;
            this._builtSideHeight = -1;
            this._heightsFinalized = false;
            this._avgNodeHeightValid = false;
        } else {
            if (!this._fillPatternTexture && this._fillPatternSource) this._loadFillPattern();
            if (this._map) this._rebuildGeometry();
            if (this._group) this._group.visible = true;
            if (this._map) this._registerInteraction(this._map);
            this._heightsDirty = true;
            this._heightsFinalized = false;
        }
    }

    _invalidateBatch(): void {
        if (!this._batch) return;
        // Геометрия изменилась: прогретые данные для батча больше не годятся.
        (this as any)._batchDataPrepared = false;
        const batcher = (this._layer as any)?._polygonBatcher;
        if (batcher && typeof batcher.markDirty === 'function') batcher.markDirty();
    }

    // =================================================================
    // Interaction
    // =================================================================

    _registerInteraction(map: any): void {
        if (!map.interaction || typeof map.interaction.register !== 'function') return;
        if (this._unregisterInteraction) {
            this._unregisterInteraction();
            this._unregisterInteraction = null;
        }
        if (this._invalidGeometry) return;

        const wantTooltip = !!this._tooltipText && this._tooltipOnHover;
        if (!this._onClick && !this._onHover && !wantTooltip) return;

        const callbacks: Record<string, any> = {
            getMeshes: () => this._getRaycastMeshes(),
            // Broad-phase по bounding sphere намеренно НЕ регистрируем.
            // Сфера полигона (особенно на глобусе, где крыша и стенки лежат
            // по нормали к эллипсоиду) систематически оказывалась меньше
            // реальной геометрии: луч пересекал меш, но сфера его отбрасывала,
            // и клики по крыше/стенкам не проходили. Raycaster и так отсекает
            // по самой геометрии, а число зарегистрированных полигонов умеренное.
            isVisible: () => this._isRaycastVisible(),
        };
        if (this._onHover) callbacks.onHover = (h: boolean) => this._onHover!(h);
        else if (wantTooltip) callbacks.getTooltip = () => this._renderTooltip();
        if (this._onClick) callbacks.onClick = (e: MouseEvent) => this._onClick!(e, this);

        this._unregisterInteraction = map.interaction.register(this, callbacks);
    }

    /** @internal Глобус: bounding sphere полигона в мировых координатах по геометрии мешей. */
    _globeWorldBoundingSphere(wgPos: any): { center: any; radius: number } | null {
        // Кэш сферы: пересчитываем, если сменилась позиция группы, состав мешей
        // или геометрия. Одного флага _globeSphereDirty недостаточно — он
        // ставится по сравнению позиций через equals(), и при неизменившемся
        // (в пределах float) якоре сфера оставалась от старого состояния,
        // из-за чего broad-phase отбрасывал луч и крыша не кликалась.
        const meshes = this._getRaycastMeshes();
        if (!meshes.length) return null;

        const gp = this._group?.position;
        const key = this._globeSphereKey
            || (this._globeSphereKey = { x: NaN, y: NaN, z: NaN, n: -1, first: null, last: null });
        if (this._globeSphereCache
            && !this._globeSphereDirty
            && key.x === gp.x && key.y === gp.y && key.z === gp.z
            && key.n === meshes.length
            && key.first === meshes[0]
            && key.last === meshes[meshes.length - 1]
            && key.first?.geometry === meshes[0]?.geometry) {
            return this._globeSphereCache;
        }

        // ВАЖНО: матрица мира группы могла устареть — _updateHeights переставляет
        // _group.position на ECEF-якорь, а updateMatrixWorld у меша пересчитывает
        // matrixWorld от РОДИТЕЛЬСКОЙ (ещё старой) матрицы. Без этого центра сферы
        // оказываются в старом месте, и broad-phase отбрасывает луч (hover не работает
        // ни по крыше, ни по стенам). Обновляем всю цепочку от группы.
        this._group.updateMatrixWorld(true);
        const box = this._globeBox || (this._globeBox = new THREE.Box3());
        box.makeEmpty();
        // По объекту, который кликается, видно, что сфера получалась маленькой:
        // бокс берётся по geometry.boundingBox, а он мог остаться от плоской
        // фазы (стенки переписываются позже). Считаем по РЕАЛЬНЫМ вершинам.
        const v = this._globeProbeVertex || (this._globeProbeVertex = new THREE.Vector3());
        for (const m of meshes) {
            if (!m || !m.geometry) continue;
            m.updateMatrixWorld(true);
            const attr = m.geometry.getAttribute?.('position');
            if (!attr || !attr.array) continue;
            const arr = attr.array as ArrayLike<number>;
            for (let i = 0; i + 2 < arr.length; i += 3) {
                v.set(arr[i], arr[i + 1], arr[i + 2]).applyMatrix4(m.matrixWorld);
                box.expandByPoint(v);
            }
        }
        if (box.isEmpty()) return null;

        const center = this._boundingSphereWorldCenter;
        box.getCenter(center);
        // Радиус — половина диагонали мирового бокса: сфера гарантированно
        // содержит все углы (а значит и всю геометрию полигона).
        const size = box.getSize(this._globeSize || (this._globeSize = new THREE.Vector3()));
        const radius = size.length() * 0.5;
        this._globeSphereCache = { center, radius };
        key.x = gp.x; key.y = gp.y; key.z = gp.z;
        key.n = meshes.length;
        key.first = meshes[0];
        key.last = meshes[meshes.length - 1];
        this._globeSphereDirty = false;
        return this._globeSphereCache;
    }

    /**
     * @internal Участвует ли полигон в hit-тесте сейчас.
     * Кроме видимости группы учитывает фактическую непрозрачность: объекты,
     * погашенные zoom-интерполяцией (fillOpacity → 0) или скрытые по min/maxZoom,
     * остаются в сцене, но кликаться не должны — иначе клик проходит «сквозь»
     * невидимое здание вместо помещений под ним.
     */
    _isRaycastVisible(): boolean {
        if (!this._group?.visible) return false;
        const map = (this as any)._map;
        if (map && typeof (this as any)._isWithinView === 'function') {
            if (!(this as any)._isWithinView()) return false;
        }
        // Заливка, стенки и дно — один стиль прозрачности. Достаточно заливки.
        const mat: any = this._fillMaterial;
        if (mat && typeof mat.opacity === 'number' && mat.opacity < 0.01) return false;
        return true;
    }

    /** @internal */
    _getRaycastMeshes(): any[] {
// Кэш НЕ используем: _sideMesh/_bottomMesh создаются позже заливки, и
        // закэшированный список оставался без стенок и дна — из-за этого hit-тест
        // не видел верхнюю часть здания, а broad-phase считал радиус по одной крыше.
        // Отсечение погашенных объектов делает isVisible (см. _registerInteraction),
        // здесь меши отдаём всегда, иначе крыша при наклоне выпадала из hit-теста.
        const meshes: any[] = [];
        if (this._fillMesh) meshes.push(this._fillMesh);
        if (this._sideMesh) meshes.push(this._sideMesh);
        if (this._bottomMesh) meshes.push(this._bottomMesh);
        return meshes;
    }

/** @internal Единая точка нормализации координаты для Polygon-миксинов. */
_normalizeCoord(pt: PolygonCoord, crs: any | null): NormalizedPosition {
    return this._normalizePosition(pt, crs);
}

    // =================================================================
    // Rings
    // =================================================================

    setRings(rings: PolygonRing[]): this {
        if (!rings || !rings.length || rings[0].length < 3) {
            console.warn('Polygon.setRings: need at least one ring with 3+ points');
            return this;
        }
        this._rings = rings;
        (this as any)._steinerCache = null;
        (this as any)._antimeridianWrapCache = undefined;
        this._boundsCache.clear();
        this._visualCenterCache = null;
        this._metricsCache = null;
        this._centroidFromOriginal = null;
        this._simplifyCache.clear();
        this._subdivCache.clear();
        this._batchSnapCache.clear();
        this._ecefByBucket.clear();
        this._renderRings = null;
        this._fullRenderRings = null;

        if (!this._map) { this._currentSimplifyBucket = -1; return this; }
        this._currentSimplifyBucket =
            Math.floor(this._map.currentDiscreteZoom / this._simplifyZoomBucket);
        this._rebuildGeometry();
        this._invalidateBatch();
        return this;
    }

    getRings(): PolygonRing[] {
        return this._rings.map(ring => ring.map(pt => [...pt] as PolygonCoord));
    }

    // =================================================================
    // Геодезические метрики (м², м) — считаются по исходным кольцам WGS-84
    // =================================================================

    /** Площадь полигона, м² (с учётом дыр). */
    area(): number {
        return this._getMetrics().area;
    }

    /** Периметр полигона, м (сумма всех колец). */
    perimeter(): number {
        return this._getMetrics().perimeter;
    }

    /**
     * Вычисляемые метрики под префиксом `calc*` — для шаблонов тултипов
     * (`'{calcArea}'`) и данных картограмм. Не смешивается с `getProperties()`,
     * поэтому не конфликтует с исходными полями GeoJSON (например, `area`).
     */
    getMetricProperties(): Record<string, number> {
        const m = this._getMetrics();
        return { calcArea: m.area, calcPerimeter: m.perimeter };
    }

    /** Текст тултипа с подставленными `{calcArea}`, `{calcPerimeter}` и полями properties. */
    _renderTooltip(): string {
        return this._renderTemplate(this._tooltipText, this.getMetricProperties());
    }

    /** Лениво считаемые и кэшируемые метрики; без карты — только по данным. */
    private _getMetrics(): { area: number; perimeter: number } {
        if (this._metricsCache) return this._metricsCache;
        const src = this._crs ?? (this._crsCode ? Projections.get(this._crsCode) : null);
        const lonLatRings: GeoLonLat[][] = this._rings.map(ring => {
            const out: GeoLonLat[] = [];
            for (const pt of ring) {
                const ll = this._toWgs84(pt, src);
                if (ll) out.push(ll);
            }
            return out;
        });
        this._metricsCache = {
            area: polygonArea(lonLatRings),
            perimeter: polygonPerimeter(lonLatRings),
        };
        return this._metricsCache;
    }

    /** CRS, в которой заданы кольца (null — CRS карты). */
    getCRS(): string | null {
        return this._crsCode;
    }

    /** Экспорт в GeoJSON из исходных `_rings` (не LOD-кэша); кольца замыкаются, при невалидном внешнем — null. */
toGeoJSONGeometry(targetCrs: CrsLike): GeoJSONGeometry | null {
    if (!this._rings || !this._rings.length) return null;

    const src = (this._crs
        ?? (this._crsCode
            ? Projections.get(this._crsCode)
            : Projections.get('EPSG:4326'))) as unknown as CrsLike;
    if (!src) return null;

    const ringsOut3d: Array<Array<[number, number, number]>> = [];

    for (let ringIdx = 0; ringIdx < this._rings.length; ringIdx++) {
        const ring = this._rings[ringIdx];
        if (!ring || ring.length < 3) continue;

        const ringCoords: Array<[number, number, number]> = [];

        for (const pt of ring) {
            if (!pt || pt.length < 2) continue;

            const nn = this._normalizeCoord(pt, this._crs);

            // lon/lat
            let lon: number, lat: number;
            if (nn.lonLat) {
                lon = nn.lonLat[0];
                lat = nn.lonLat[1];
            } else {
                const ll = src.toLonLat(nn.coord);
                if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1])) continue;
                lon = ll[0];
                lat = ll[1];
            }

            const proj = targetCrs.fromLonLat([lon, lat]);
            if (!proj || !Number.isFinite(proj[0]) || !Number.isFinite(proj[1])) continue;

            const z = this._altitude + (nn.nodeHeight ?? 0);
            ringCoords.push([proj[0], proj[1], z]);
        }

        if (ringCoords.length < 3) continue;

        // Замыкаем кольцо: GeoJSON требует совпадения первой и последней точек.
        const first = ringCoords[0];
        const last = ringCoords[ringCoords.length - 1];
        if (first[0] !== last[0] || first[1] !== last[1] || first[2] !== last[2]) {
            ringCoords.push([first[0], first[1], first[2]]);
        }

        // Внешнее кольцо: минимум 3 уникальные + замыкание = 4 точки.
        if (ringIdx === 0 && ringCoords.length < 4) return null;

        ringsOut3d.push(ringCoords);
    }

    if (ringsOut3d.length === 0) return null;

    // Проверяем, все ли Z нулевые.
    let allZero = true;
    for (const ring of ringsOut3d) {
        for (const c of ring) {
            if (c[2] !== 0) { allZero = false; break; }
        }
        if (!allZero) break;
    }

    if (allZero) {
        return {
            type: 'Polygon',
            coordinates: ringsOut3d.map(ring =>
                ring.map(c => [c[0], c[1]] as [number, number])
            ),
        };
    }

    return { type: 'Polygon', coordinates: ringsOut3d };
}

override getGeoJSONProperties(): Record<string, any> {
    const props = super.getGeoJSONProperties();

    if (props.fillColor === undefined)    props.fillColor = this._fillColor;
    if (props.fillOpacity === undefined && this._fillOpacity !== 0.5) {
        props.fillOpacity = this._fillOpacity;
    }
    if (props.strokeColor === undefined)  props.strokeColor = this._strokeColor;
    if (props.strokeWidth === undefined)  props.strokeWidth = this._strokeWidth;
    if (props.strokeOpacity === undefined && this._strokeOpacity !== 1) {
        props.strokeOpacity = this._strokeOpacity;
    }
    if (props.altitudeMode === undefined) props.altitudeMode = this._altitudeMode;

    if (this._extruded) {
        if (props.extruded === undefined) props.extruded = true;
        if (props.height === undefined)   props.height = this._height;
        if (props.minHeight === undefined && this._minHeight !== 0) {
            props.minHeight = this._minHeight;
        }
    }

    return props;
}

    _rebuildGeometry(): void {
        if (!this._map) return;
        this._pendingRebuild = false;
        (this as any)._batchDataPrepared = false;
        this._disposeMeshes();

        this._worldCoords.length = 0;
        this._contourVertexCount = 0;
        this._strokeWorldCoords.length = 0;
        this._nodeHeights.length = 0;
        this._vertexLonLat.length = 0;
        this._strokeNodeHeights.length = 0;
        this._ringStartIndices.length = 0;
        this._cachedTopIndices = null;
        this._sideEdgeIJ.length = 0;
        this._sideEdgeLengths.length = 0;
        this._builtSideHeight = -1;
        this._vertices2D = [];
        this._invalidGeometry = false;
        this._avgNodeHeightValid = false;
        this._boundsCache.clear();

        this._buildFillGeometry(this._map);
        this._buildStrokeGeometry(this._map);

        this._registerInteraction(this._map);

        this._lastWorldGroupPos.copy(this._map.worldGroup.position);
        this._lastDiscreteZoom = this._map.currentDiscreteZoom;
        this._heightsDirty = true;
        this._heightsFinalized = false;
        this._lastHeightUpdateTime = 0;
        this._lastCentroidHeightUpdateTime = 0;
        this._visualCenterCache = null;
    }

    // =================================================================
    // Style setters
    // =================================================================

    /** @param skipBatchRebuild не помечать батч «грязным» (для массовой перекраски через recolorAll). */
    setFillColor(color: string | number, skipBatchRebuild = false): this {
        this._fillColor = color;
        if (this._fillMaterial?.color) this._fillMaterial.color.set(color as any);
        if (this._bottomMaterial?.color) this._bottomMaterial.color.set(color as any);
        if (this._sideMaterial?.color) this._sideMaterial.color.set(color as any);
        if (!skipBatchRebuild) this._invalidateBatch();
        return this;
    }

    /** Канонический алиас `setFillColor` (цвет заливки с альфой). */
    setFill(color: string | number, skipBatchRebuild = false): this {
        return this.setFillColor(color, skipBatchRebuild);
    }
    getFill(): string | number { return this.getFillColor(); }

    /** Канонический алиас `setStrokeColor`. */
    setStroke(color: string | number): this { return this.setStrokeColor(color); }
    getStroke(): string | number { return this.getStrokeColor(); }

    /** Канонический алиас `setStrokeWidth`. */
    setWidth(width: number): this { return this.setStrokeWidth(width); }
    getWidth(): number { return this.getStrokeWidth(); }
    getFillColor(): string | number { return this._fillColor; }

    setFillOpacity(opacity: number): this {
        this._fillOpacity = Math.max(0, Math.min(1, opacity));
        const transparent = this._fillOpacity < 1;
        for (const mat of [this._fillMaterial, this._bottomMaterial, this._sideMaterial]) {
            if (!mat) continue;
            mat.opacity = this._fillOpacity;
            if (mat.transparent !== transparent) { mat.transparent = transparent; mat.needsUpdate = true; }
        }
        this._invalidateBatch();
        return this;
    }
    getFillOpacity(): number { return this._fillOpacity; }

    setFillPattern(source: FillPatternSource): this {
        if (this._fillPatternTexture) {
            try { this._fillPatternTexture.dispose?.(); } catch { /* swallow */ }
            this._fillPatternTexture = null;
        }
        this._fillPatternSource = source;
        if (!this._map) return this;
        this._loadFillPattern();
        this._applyFillPatternToMaterials();
        this._invalidateBatch();
        return this;
    }
    getFillPattern(): FillPatternSource { return this._fillPatternSource; }

    setFillPatternScale(scale: number): this {
        if (!(scale > 0)) return this;
        if (this._fillPatternScale === scale) return this;
        this._fillPatternScale = scale;
        if (this._map) this._updateFillUVs();
        this._invalidateBatch();
        return this;
    }
    getFillPatternScale(): number { return this._fillPatternScale; }

    setFillPatternFit(fit: FillPatternFit): this {
        if (this._fillPatternFit === fit) return this;
        this._fillPatternFit = fit;
        if (this._map) this._updateFillUVs();
        this._invalidateBatch();
        return this;
    }
    getFillPatternFit(): FillPatternFit { return this._fillPatternFit; }

    setStrokeColor(color: string | number): this {
        this._strokeColor = color;
        if (this._strokeMaterial?.color) this._strokeMaterial.color.set(color as any);
        this._invalidateBatch();
        return this;
    }
    getStrokeColor(): string | number { return this._strokeColor; }

    setStrokeWidth(width: number): this {
        if (!(width >= 0)) return this;
        this._strokeWidth = width;
        const mat = this._strokeMaterial;
        if (mat && 'linewidth' in mat) { mat.linewidth = width; mat.needsUpdate = true; }
        this._invalidateBatch();
        return this;
    }
    getStrokeWidth(): number { return this._strokeWidth; }

    setStrokeOpacity(opacity: number): this {
        this._strokeOpacity = Math.max(0, Math.min(1, opacity));
        const mat = this._strokeMaterial;
        if (mat) {
            mat.opacity = this._strokeOpacity;
            const transparent = this._strokeOpacity < 1;
            if (mat.transparent !== transparent) { mat.transparent = transparent; mat.needsUpdate = true; }
        }
        this._invalidateBatch();
        return this;
    }
    getStrokeOpacity(): number { return this._strokeOpacity; }

    // =================================================================
    // Altitude / extrusion / depth
    // =================================================================

    /** Канонический алиас: смещение высоты (`altitudeMode: 'clampToGround'`). */
    setOffset(offset: number): this { return this.setAltitude(offset); }
    getOffset(): number { return this.getAltitude(); }

    setAltitudeOffset(offset: number): this { return this.setAltitude(offset); }
    getAltitudeOffset(): number { return this.getAltitude(); }

    setCastShadow(on: boolean): this { this._castShadow = !!on; return this; }
    getCastShadow(): boolean { return this._castShadow; }
    setReceiveShadow(on: boolean): this { this._receiveShadow = !!on; return this; }
    getReceiveShadow(): boolean { return this._receiveShadow; }
    setRoughness(value: number): this { this._roughness = value; return this; }
    getRoughness(): number { return this._roughness; }
    setMetalness(value: number): this { this._metalness = value; return this; }
    getMetalness(): number { return this._metalness; }

    setAltitudeMode(mode: AltitudeMode): this {
        this._altitudeMode = mode;
        this._onAltitudeChanged();
        return this;
    }
    getAltitudeMode(): AltitudeMode { return this._altitudeMode; }

    setExtruded(extruded: boolean): this {
        const next = !!extruded;
        if (this._extruded === next) return this;
        this._extruded = next;
        if (next && this._height <= 0) {
            console.warn('Polygon.setExtruded: height is 0, side walls will be flat');
        }
        if (this._map) this._rebuildGeometry();
        this._invalidateBatch();
        return this;
    }
    getExtruded(): boolean { return this._extruded; }

    setHeight(height: number): this {
        if (!(height >= 0) || this._height === height) return this;
        this._height = height;
        if (this._extruded) { this._heightsDirty = true; this._heightsFinalized = false; }
        this._invalidateBatch();
        return this;
    }
    getHeight(): number { return this._height; }

    setMinHeight(height: number): this {
        if (!(height >= 0) || this._minHeight === height) return this;
        this._minHeight = height;
        this._heightsDirty = true;
        this._heightsFinalized = false;
        this._invalidateBatch();
        return this;
    }
    getMinHeight(): number { return this._minHeight; }

    setDepthTest(depthTest: boolean): this {
        this._depthTest = !!depthTest;
        this._applyDepthFlags();
        this._invalidateBatch();
        return this;
    }
    getDepthTest(): boolean { return this._depthTest; }

    setDepthWrite(depthWrite: boolean): this {
        this._depthWrite = !!depthWrite;
        this._applyDepthFlags();
        this._invalidateBatch();
        return this;
    }
    getDepthWrite(): boolean { return this._depthWrite; }

    private _applyDepthFlags(): void {
        for (const mat of [this._fillMaterial, this._bottomMaterial, this._sideMaterial, this._strokeMaterial]) {
            if (!mat) continue;
            let changed = false;
            if (mat.depthTest !== this._depthTest) { mat.depthTest = this._depthTest; changed = true; }
            if (mat.depthWrite !== this._depthWrite) { mat.depthWrite = this._depthWrite; changed = true; }
            if (changed) mat.needsUpdate = true;
        }
    }
}

export interface Polygon extends PolygonLOD, PolygonGeometry, PolygonUpdate {}

Object.assign(Polygon.prototype,
    PolygonLODMixin, PolygonGeometryMixin, PolygonUpdateMixin);
