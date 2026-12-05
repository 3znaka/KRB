/**
 * Area3D — 3D-объект, привязанный к площадной геометрии (полигону).
 * После `addTo()` мутабелен: кольца, размер, fit, поворот, anchor,
 * цвет, видимость, подпись, тултип, границы видимости меняются без
 * пересоздания объекта.
 *
 * Наследует SpatialObject: zoom bounds, видимость, tooltip, onClick/onHover,
 * подпись, altitude и TextManager-контракт берутся из базового класса.
 * Здесь остаётся специфика Area3D: кольца, полигон-геометрия, GLTF,
 * fit/rotate/anchor, bbox/frustum, `_titlePlacement`.
 *
 * @module Area3D
 */

import { THREE, GLTFLoader, DRACOLoader } from './js_TP/tpb.js';
import { Projections } from './Projections.js';
import { SpatialObject, TitleAlignH, TitleAlignV, ZoomInterpolation, SpatialPosition, NormalizedPosition } from './SpatialObject.js';

import { createDracoLoader } from './Defaults.js';

// =====================================================================
// Типы
// =====================================================================

export type LonLat = [number, number];
export type Area3DCoord = SpatialPosition;
export type Area3DRing = Area3DCoord[];
export type SizeSpec = number | number[];
export type PrimitiveType = 'box' | 'sphere' | 'cylinder' | 'cone';
export type Area3DFit = 'stretch' | 'contain';
export type AltitudeMode = 'clampToGround' | 'absolute';
export type TitlePlacement = 'top' | 'bottom' | 'left' | 'right';
export type Anchor = [number, number, number];


export interface Area3DOptions {
    rings: Area3DRing[];
    crs?: string;
    modelUrl?: string | null;
    primitiveType?: PrimitiveType;
    size?: SizeSpec | null;
    fit?: Area3DFit;
    /** Поворот в четвертях оборота (0..3). */
    turns?: number;
    /** @deprecated Используйте `turns`. */
    rotate?: number;
    altitude?: number;
    altitudeMode?: AltitudeMode;
    anchor?: Anchor;
    minZoom?: number;
    maxZoom?: number;
    playAnimation?: boolean;
    color?: string | number;
    depthTest?: boolean;
    depthWrite?: boolean;
    title?: string;
    titleStyle?: Record<string, string | number>;
    titleCaps?: boolean;
    titleMinZoom?: number;
    titleMaxZoom?: number;
    titlePlacement?: TitlePlacement;
    titleAlign?: TitleAlignH;
    titleOffset?: [number, number];
    tooltip?: string;
    onClick?: (event: MouseEvent, area: Area3D) => void;
    onHover?: (hovered: boolean) => void;
    properties?: Record<string, any>;
userData?: Record<string, any>;
    zoomInterpolate?: ZoomInterpolation | null;
}

const AREA3D_RENDER_ORDER = 1000;

// =====================================================================
// Area3D
// =====================================================================

export class Area3D extends SpatialObject {
    // ── Данные ──
    private _rings: Area3DRing[];
    private _crsCode: string | null;
    private _crs: any | null;

    // ── Оформление ── (altitude — в базе)
    private _modelUrl: string | null;
    private _primitiveType: PrimitiveType;
    private _size: SizeSpec | null;
    private _fit: Area3DFit;
    private _rotate: number; // 0..3
    private _altitudeMode: AltitudeMode;
    private _anchor: Anchor;
    private _playAnimation: boolean;
    private _color: string | number;
    private _depthTest: boolean;
    private _depthWrite: boolean;

    // ── Подпись: размещение (влияет на offset и verticalAlign) ──
    private _titlePlacement: TitlePlacement;

    // ── Интерактив ──
    private _unregisterInteraction: (() => void) | null = null;

    // ── 3D-иерархия ──
    private _group: any;
    private _modelContainer: any;
    private _object3D: any = null;

    // ── Анимации ──
    private _mixer: any = null;
    private _mixerClock: any = null;

    // ── Загрузка ──
    private _isModelLoading = false;
    private _modelPromise: Promise<void> | null = null;
    private _originalModelSize: any = null;
    private _originalModelScale: any = null;
    private _originalModelPosition: any = null;

    // ── Геометрия полигона (мировые метры) ──
    private _centroidWorld: any;
    private _polygonAngle = 0;
    private _polygonWidth = 0;
    private _polygonDepth = 0;
    private _worldCoords: Array<[number, number]> = [];

    /** Нормализованное внешнее кольцо (кэш до setRings / re-attach). */
private _normalizedOuter: NormalizedPosition[] | null = null;
/** Средняя высота узлов внешнего кольца (для ECEF — h над эллипсоидом). */
private _nodeHeight = 0;

    // ── Кэш рельефа ──
    private _cachedSurfaceHeight = 0;
    private _lastHeightUpdateTime = 0;
    private _heightUpdateInterval = 500;
    private _lastWorldGroupPos: any;

    // ── Подпись (экран) ──
    private _centroidScreenPos: { x: number; y: number } | null = null;

    // ── Bounding sphere (для interaction) ──
    private _boundingRadius = 0;
    private _boundingCenterYLocal = 0;
    private _boundingSphereWorldCenter: any;
    private _raycastMeshesCache: any[] | null = null;
    private _tempBox: any;

    // ── Глобус: скретч-векторы (без аллокаций на кадр) ──
    private _worldPosScratch: any = new THREE.Vector3();
    private _worldWorldScratch: any = new THREE.Vector3();
    private _worldUp: any = new THREE.Vector3();
    private _globeBox: any = null;
    private _globeCorners: any[] | null = null;
    private _globeSize: any = null;

    constructor(options: Area3DOptions) {
        super();

        if (options.zoomInterpolate) this.setZoomInterpolations(options.zoomInterpolate);

        this._properties = options.properties ?? {};
this._userData = options.userData ?? {};

        if (!options.rings || !options.rings.length || options.rings[0].length < 3) {
            throw new Error('Area3D: options.rings is required with at least one ring of 3+ points');
        }

        this._rings = options.rings;
        this._crsCode = options.crs ?? null;
        this._crs = this._crsCode ? Projections.get(this._crsCode) : null;

        this._modelUrl = options.modelUrl ?? null;
        this._primitiveType = options.primitiveType ?? 'box';
        this._size = options.size ?? null;
        this._fit = options.fit ?? 'stretch';
        this._rotate = options.turns ?? options.rotate ?? 0;
        this._altitude = options.altitude ?? 0;
        this._altitudeMode = options.altitudeMode ?? 'clampToGround';
        this._anchor = options.anchor ?? [0.5, 0, 0.5];
        this._minZoom = options.minZoom ?? -Infinity;
        this._maxZoom = options.maxZoom ?? Infinity;
        this._playAnimation = options.playAnimation !== undefined ? options.playAnimation : true;
        this._color = options.color ?? 0x3388ff;
        this._depthTest = options.depthTest ?? true;
        this._depthWrite = options.depthWrite ?? true;

        this._title = options.title ?? '';
        this._titleStyle = options.titleStyle ?? {};
        this._titleCaps = options.titleCaps ?? null;
        this._titleMinZoom = options.titleMinZoom ?? -Infinity;
        this._titleMaxZoom = options.titleMaxZoom ?? Infinity;
        this._titlePlacement = options.titlePlacement ?? 'top';

        this._titleAlign = options.titleAlign !== undefined
            ? options.titleAlign
            : this._defaultTitleAlign();

        this._userTitleOffset = options.titleOffset
            ? [options.titleOffset[0], options.titleOffset[1]]
            : null;
        this._resolveTitleOffset();

        this._tooltipText = options.tooltip ?? '';
        this._onClick = options.onClick ?? null;
        this._onHover = options.onHover ?? null;

        this._group = new THREE.Group();
        this._modelContainer = new THREE.Group();
        this._group.add(this._modelContainer);

        this._centroidWorld = new THREE.Vector3();
        this._lastWorldGroupPos = new THREE.Vector3();
        this._boundingSphereWorldCenter = new THREE.Vector3();
        this._tempBox = new THREE.Box3();

        this._rotate = Math.min(3, Math.max(0, Math.floor(this._rotate)));
    }

    private _defaultTitleAlign(): TitleAlignH {
        switch (this._titlePlacement) {
            case 'top':
            case 'bottom': return 'center';
            case 'left':   return 'right';
            case 'right':  return 'left';
            default:       return 'center';
        }
    }

    // =================================================================
    // Хуки SpatialObject
    // =================================================================

    protected _onAttached(map: any): void {
        this._crs = this._crsCode
            ? Projections.get(this._crsCode)
            : map.inputCRS;
this._normalizedOuter = null;
        this._calculatePolygonParams();
        // На глобусе позиция группы пересчитывается в _update (через эллипсоид).
        this._group.position.set(this._centroidWorld.x, 0, this._centroidWorld.z);
        this._group.quaternion.identity();
        map.worldGroup.add(this._group);

        if (this._modelUrl) {
            this._isModelLoading = true;
            this._loadModel();
        } else {
            this._createPrimitive();
        }

        this._registerInteraction(map);
        this._lastWorldGroupPos.copy(map.worldGroup.position);
         this._isVisible = false;
    }

    protected _teardown(): void {
        if (this._unregisterInteraction) {
            this._unregisterInteraction();
            this._unregisterInteraction = null;
        }
        if (this._mixer) {
            this._mixer.stopAllAction();
            this._mixer = null;
            this._mixerClock = null;
        }
        if (this._group) {
            this._group.parent?.remove(this._group);
            if (this._object3D) {
                this._object3D.traverse((child: any) => {
                    if (child.isMesh) {
                        child.geometry?.dispose();
                        if (Array.isArray(child.material)) {
                            child.material.forEach((m: any) => m.dispose());
                        } else {
                            child.material?.dispose();
                        }
                    }
                });
                this._object3D = null;
            }
        }
        this._crs = null;
        this._normalizedOuter = null;
        this._raycastMeshesCache = null;
        this._globeBox = null;
        this._globeCorners = null;
        this._globeSize = null;
        this._boundingRadius = 0;
        this._boundingCenterYLocal = 0;
        this._centroidScreenPos = null;
        this._isModelLoading = false;
        this._modelPromise = null;
    }

    protected _applyHidden(): void {
        if (this._group) this._group.visible = false;
    }

    protected _defaultTitleOffset(): [number, number] {
        switch (this._titlePlacement) {
            case 'top':    return [0, -10];
            case 'bottom': return [0, 10];
            case 'left':   return [-10, 0];
            case 'right':  return [10, 0];
            default:       return [0, -10];
        }
    }

    protected _onTooltipChanged(): void {
        if (this._map) this._registerInteraction(this._map);
    }

    protected _onAltitudeChanged(): void {
        this._lastHeightUpdateTime = 0;
    }

    getLabelType(): 'area3d' { return 'area3d'; }



    override getTitleVerticalAlign(): TitleAlignV {
        switch (this._titlePlacement) {
            case 'bottom': return 'top';
            case 'left':
            case 'right':  return 'center';
            case 'top':
            default:       return 'bottom';
        }
    }

    override getScreenPosition(): { x: number; y: number } | null {
        this._updateScreenPosition();
        return this._centroidScreenPos;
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

        const callbacks: Record<string, any> = {
            getMeshes: () => this._getRaycastMeshes(),
            getBoundingSphere: () => {
                // Глобус: объект лежит на эллипсоиде, плоский центр/радиус
                // неверны — берём bounding sphere реальных мировых мешей.
                if (map.globe === true) {
                    const bs = this._globeWorldBoundingSphere();
                    if (bs) return bs;
                }
                if (this._boundingRadius <= 0) return null;
                const wgPos = map.worldGroup.position;
                this._boundingSphereWorldCenter.set(
                    this._group.position.x + wgPos.x,
                    this._group.position.y + wgPos.y + this._boundingCenterYLocal,
                    this._group.position.z + wgPos.z
                );
                return {
                    center: this._boundingSphereWorldCenter,
                    radius: this._boundingRadius,
                };
            },
            isVisible: () => this._group.visible,
        };

        if (this._onHover) {
            callbacks.onHover = (isHovered: boolean) => this._onHover!(isHovered);
        } else if (this._tooltipText) {
            callbacks.getTooltip = () => this._tooltipText;
        }

        if (this._onClick) {
            callbacks.onClick = (event: MouseEvent) => this._onClick!(event, this);
        }

        this._unregisterInteraction = map.interaction.register(this, callbacks);
    }

    /**
     * Глобус: bounding sphere по мировым углам AABB всех мешей объекта.
     * Сфера гарантированно содержит всю геометрию (радиус — половина
     * диагонали мирового бокса), в отличие от плоского _boundingRadius.
     */
    private _globeWorldBoundingSphere(): { center: any; radius: number } | null {
        const meshes = this._getRaycastMeshes();
        if (!meshes.length) return null;

        const box = this._globeBox || (this._globeBox = new THREE.Box3());
        box.makeEmpty();
        const corners = this._globeCorners
            || (this._globeCorners = new Array(8).fill(0).map(() => new THREE.Vector3()));
        for (const m of meshes) {
            if (!m || !m.geometry) continue;
            if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
            const gb = m.geometry.boundingBox;
            if (!gb) continue;
            m.updateMatrixWorld(true);
            let k = 0;
            for (const x of [gb.min.x, gb.max.x])
                for (const y of [gb.min.y, gb.max.y])
                    for (const z of [gb.min.z, gb.max.z]) {
                        corners[k++].set(x, y, z).applyMatrix4(m.matrixWorld);
                    }
            for (const c of corners) box.expandByPoint(c);
        }
        if (box.isEmpty()) return null;

        const center = this._boundingSphereWorldCenter;
        box.getCenter(center);
        const size = box.getSize(this._globeSize || (this._globeSize = new THREE.Vector3()));
        return { center, radius: size.length() * 0.5 };
    }

    private _getRaycastMeshes(): any[] {
        if (this._raycastMeshesCache) return this._raycastMeshesCache;
        if (!this._object3D) return [];
        const meshes: any[] = [];
        if (this._object3D.isMesh) {
            meshes.push(this._object3D);
        } else {
            this._object3D.traverse((child: any) => {
                if (child.isMesh) meshes.push(child);
            });
        }
        this._raycastMeshesCache = meshes;
        return meshes;
    }

    // =================================================================
    // Расчёт полигона
    // =================================================================

    /** Нормализация внешнего кольца один раз до инвалидации. */
private _getNormalizedOuter(): NormalizedPosition[] {
    if (this._normalizedOuter) return this._normalizedOuter;
    const outer = this._rings[0] ?? [];
    this._normalizedOuter = outer.map(p => this._normalizePosition(p, this._crs));
    return this._normalizedOuter;
}

private _calculatePolygonParams(): void {
    const norm = this._getNormalizedOuter();
    this._worldCoords.length = 0;
    let sumX = 0, sumZ = 0;
    let sumH = 0, countH = 0;
    const uniquePoints: Array<[number, number]> = [];

    // Глобус: Меркатор НЕ конформный по метрике широты — 100 м по широте
    // дают в проекции ~178 «метров», поэтому width/depth и угол получались
    // неверными, а объект растягивался и садился не на свой footprint.
    // Footprint на глобусе считаем в истинных метрах в ENU центроида.
    const globe = (this as any)._map?.globe === true && !!(this as any)._map?.surface;

    for (let i = 0; i < norm.length; i++) {
        const nn = norm[i];
        // ВАЖНО: для ECEF проецируем точные lon/lat напрямую, а не nn.coord:
        // round-trip через 2D-проекцию ECEF ограничен видимой полусферой,
        // а footprint должен строиться по всему глобусу.
        const [absX, absZ] = nn.lonLat
            ? this._map.project(nn.lonLat, 'EPSG:4326')
            : this._map.project(nn.coord, this._crs);

        if (i > 0 && absX === uniquePoints[0]?.[0] && absZ === uniquePoints[0]?.[1]) continue;
        uniquePoints.push([absX, absZ]);
        this._worldCoords.push([absX, absZ]);
        sumX += absX;
        sumZ += absZ;
        sumH += nn.nodeHeight;
        countH++;
    }

    this._nodeHeight = countH > 0 ? sumH / countH : 0;

    const centroidX = sumX / this._worldCoords.length;
    const centroidZ = sumZ / this._worldCoords.length;
    // _centroidWorld всегда в плоских (проекционных) координатах: он нужен
    // остальному коду (подписи, плоский режим, хит-тесты).
    this._centroidWorld.set(centroidX, 0, centroidZ);
    if (this._worldCoords.length < 3) return;

    // Глобус: для width/depth/угла нужны ИСТИННЫЕ метры в касательной
    // плоскости центроида, а не меркаторные (там 100 м по широте ≈ 178).
    const footprint: Array<[number, number]> = globe && this._map?.surface
        ? this._footprintEnu(norm, uniquePoints)
        : this._worldCoords;

    // ── Дальше без изменений: самое длинное ребро → угол, bbox → width/depth ──
    // На глобусе работаем по ENU-метрам (footprint), на плоскости — по проекции.
    let maxLenSq = -1;
    let dirX = 0, dirZ = 0;
    for (let i = 0; i < footprint.length; i++) {
        const j = (i + 1) % footprint.length;
        const dx = footprint[j][0] - footprint[i][0];
        const dz = footprint[j][1] - footprint[i][1];
        const lenSq = dx * dx + dz * dz;
        if (lenSq > maxLenSq) { maxLenSq = lenSq; dirX = dx; dirZ = dz; }
    }
    if (maxLenSq === 0) return;
    this._polygonAngle = Math.atan2(dirZ, dirX);
    const cos = Math.cos(-this._polygonAngle);
    const sin = Math.sin(-this._polygonAngle);
    // Центр bbox — в той же системе, что и footprint.
    let fpX = 0, fpZ = 0;
    for (const [x, z] of footprint) { fpX += x; fpZ += z; }
    fpX /= footprint.length; fpZ /= footprint.length;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of footprint) {
        const localX = x - fpX;
        const localZ = z - fpZ;
        const rotatedX = localX * cos - localZ * sin;
        const rotatedZ = localX * sin + localZ * cos;
        if (rotatedX < minX) minX = rotatedX;
        if (rotatedX > maxX) maxX = rotatedX;
        if (rotatedZ < minZ) minZ = rotatedZ;
        if (rotatedZ > maxZ) maxZ = rotatedZ;
    }
    this._polygonWidth = maxX - minX;
    this._polygonDepth = maxZ - minZ;
}

    /**
     * Глобус: координаты кольца в истинных метрах в ENU-базисе центроида.
     * Возвращает [восток, юг] — как локальные (x, z) группы после
     * _applyEnuBasis (ось Z там смотрит на юг).
     */
    private _footprintEnu(
        norm: NormalizedPosition[],
        projected: Array<[number, number]>,
    ): Array<[number, number]> {
        const map = (this as any)._map;
        const surf = map?.surface;
        const out: Array<[number, number]> = [];
        if (!surf) return this._worldCoords;

        // Центроид в lon/lat — по тем же точкам, что попали в footprint.
        let sLon = 0, sLat = 0, cnt = 0;
        for (const nn of norm) {
            const ll = nn.lonLat ?? (this._crs ? this._crs.toLonLat(nn.coord) : null);
            if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1])) continue;
            sLon += ll[0]; sLat += ll[1]; cnt++;
        }
        if (!cnt) return this._worldCoords;
        const lon0 = sLon / cnt, lat0 = sLat / cnt;

        const DEG = Math.PI / 180;
        const a = surf.a ?? 6378137;
        const e2 = surf.ellipsoid?.e2 ?? 0.00669437999014;
        const sin0 = Math.sin(lat0 * DEG), cos0 = Math.cos(lat0 * DEG);
        const N0 = a / Math.sqrt(1 - e2 * sin0 * sin0);
        const M0 = a * (1 - e2) / Math.pow(1 - e2 * sin0 * sin0, 1.5);

        for (const nn of norm) {
            const ll = nn.lonLat ?? (this._crs ? this._crs.toLonLat(nn.coord) : null);
            if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1])) {
                out.push(this._worldCoords[out.length] ?? [0, 0]);
                continue;
            }
            // Локальная метрика эллипсоида в центроиде: восток = Δλ·N·cosφ,
            // север = Δφ·M. Достаточно точно для площадок в сотни метров.
            const dLon = (ll[0] - lon0) * DEG;
            const dLat = (ll[1] - lat0) * DEG;
            const east = dLon * N0 * cos0;
            const north = dLat * M0;
            // Ось Z группы смотрит на юг → берём −north.
            out.push([east, -north]);
        }
        void projected;
        return out;
    }

    // =================================================================
    // Построение примитива / загрузка модели
    // =================================================================

    private _createPrimitive(): void {
        let [w, h, d] = this._normalizeSize(this._size);
        // Плоская карта: горизонталь в проекционных метрах растянута на k = 1/cos(lat),
        // вертикаль (истинные метры) — нет. Масштабируем высоту на k в центроиде объекта,
        // иначе куб выглядит приплюснутым (100 м → ~56 м по виду).
        if (this._fit === 'stretch') {
            w = this._polygonWidth;
            d = this._polygonDepth;
            if (this._size !== null) {
                [, h] = this._normalizeSize(this._size);
            }
        } else if (this._fit === 'contain') {
            const scale = Math.min(this._polygonWidth / w, this._polygonDepth / d);
            w *= scale;
            d *= scale;
            h *= scale;
        }
        // Масштаб высоты — ПОСЛЕ выбора размеров: блок stretch перезаписывает h из size,
        // и более раннее умножение терялось. Плоская карта: вертикаль 1/cos(lat) к горизонтали.
        h *= this._verticalScale(this._centroidWorldLonLat());

        let geometry: any;
        switch (this._primitiveType.toLowerCase() as PrimitiveType) {
            case 'sphere':   geometry = new THREE.SphereGeometry(w / 2, 32, 32); break;
            case 'cylinder': geometry = new THREE.CylinderGeometry(w / 2, w / 2, h, 32); break;
            case 'cone':     geometry = new THREE.ConeGeometry(w / 2, h, 32); break;
            case 'box':
            default:         geometry = new THREE.BoxGeometry(w, h, d); break;
        }
        const material = new THREE.MeshStandardMaterial({
            color: this._color,
            roughness: 0.5,
            depthTest: this._depthTest,
            depthWrite: this._depthWrite,
        });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.renderOrder = AREA3D_RENDER_ORDER;
        this._object3D = mesh;
        this._modelContainer.add(mesh);
        this._applyModelTransform();
        this._raycastMeshesCache = null;
    }

    private async _loadModel(): Promise<void> {
        if (this._modelPromise) return this._modelPromise;
        this._modelPromise = (async () => {
            try {
               const loader = new GLTFLoader();
loader.setDRACOLoader(createDracoLoader());

                const gltf = await (loader as any).loadAsync(this._modelUrl!);
                const model = gltf.scene;

                if (this._playAnimation && gltf.animations?.length) {
                    this._mixer = new THREE.AnimationMixer(model);
                    for (const clip of gltf.animations) {
                        this._mixer.clipAction(clip).play();
                    }
                    this._mixerClock = new THREE.Clock();
                }

                const box = new THREE.Box3().setFromObject(model);
                this._originalModelSize = box.getSize(new THREE.Vector3());
                this._originalModelScale = model.scale.clone();
                this._originalModelPosition = model.position.clone();

                model.traverse((child: any) => {
                    if (child.isMesh) {
                        child.renderOrder = AREA3D_RENDER_ORDER;
                        child.castShadow = true;
                        child.receiveShadow = true;
                        if (child.material) {
                            const mats = Array.isArray(child.material) ? child.material : [child.material];
                            for (const m of mats) {
                                m.depthTest = this._depthTest;
                                m.depthWrite = this._depthWrite;
                                m.needsUpdate = true;
                            }
                        }
                    }
                });
                this._object3D = model;
                this._modelContainer.add(model);
                this._applyModelTransform();
                this._isModelLoading = false;
                this._raycastMeshesCache = null;
            } catch (err) {
                console.warn('Area3D: GLB loading failed:', err);
                this._isModelLoading = false;
            }
        })();
        return this._modelPromise;
    }

    private _applyModelTransform(): void {
        if (!this._object3D) return;

        const model = this._object3D;
        const parent = model.parent;

        model.position.set(0, 0, 0);
        model.scale.set(1, 1, 1);
        model.rotation.set(0, 0, 0);
        model.updateMatrixWorld(true);

        if (parent) parent.remove(model);
        model.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        if (parent) parent.add(model);

        const rotate = this._rotate;
        const widthModel = (rotate % 2 === 0) ? size.x : size.z;
        const depthModel = (rotate % 2 === 0) ? size.z : size.x;

        let targetW: number, targetH: number, targetD: number;
        if (this._fit === 'stretch') {
            targetW = this._polygonWidth;
            targetD = this._polygonDepth;
            if (this._size) {
                const [, hFromSize] = this._normalizeSize(this._size);
                // Тот же масштаб высоты k, что и в геометрии (_createPrimitive): иначе scaleY = targetH/size.y
                // гасит коэффициент и высота остаётся 100 м вместо 177.7.
                targetH = hFromSize * this._verticalScale(this._centroidWorldLonLat());
            } else {
                const containScale = Math.min(
                    this._polygonWidth / widthModel,
                    this._polygonDepth / depthModel
                );
                targetH = size.y * containScale;
            }
        } else if (this._fit === 'contain') {
            const containScale = Math.min(
                this._polygonWidth / widthModel,
                this._polygonDepth / depthModel
            );
            targetW = widthModel * containScale;
            targetH = size.y * containScale;
            targetD = depthModel * containScale;
        } else {
            if (this._size) {
                [targetW, targetH, targetD] = this._normalizeSize(this._size);
            } else {
                targetW = size.x;
                targetH = size.y;
                targetD = size.z;
            }
        }

        let scaleX: number, scaleZ: number;
        if (rotate % 2 === 0) {
            scaleX = targetW / size.x;
            scaleZ = targetD / size.z;
        } else {
            scaleX = targetD / size.x;
            scaleZ = targetW / size.z;
        }
        const scaleY = targetH / size.y;

        model.scale.set(scaleX, scaleY, scaleZ);

        const totalAngle = this._polygonAngle + rotate * Math.PI / 2;
        model.rotation.y = totalAngle;

        model.updateMatrixWorld(true);

        if (parent) parent.remove(model);
        model.updateMatrixWorld(true);
        const transformedBox = new THREE.Box3().setFromObject(model);
        const transformedSize = transformedBox.getSize(new THREE.Vector3());
        const transformedMin = transformedBox.min.clone();
        if (parent) parent.add(model);

        const anchorPoint = new THREE.Vector3(
            transformedMin.x + this._anchor[0] * transformedSize.x,
            transformedMin.y + this._anchor[1] * transformedSize.y,
            transformedMin.z + this._anchor[2] * transformedSize.z
        );

        model.position.sub(anchorPoint);
        model.updateMatrixWorld(true);

        this._recomputeBoundingRadius();
    }

    private _recomputeBoundingRadius(): void {
        if (!this._object3D) {
            this._boundingRadius = 0;
            this._boundingCenterYLocal = 0;
            return;
        }
        const parent = this._object3D.parent;
        if (parent) parent.remove(this._object3D);
        this._object3D.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(this._object3D);
        if (parent) parent.add(this._object3D);

        const size = box.getSize(new THREE.Vector3());
        this._boundingRadius = 0.5 * size.length();
        this._boundingCenterYLocal = box.min.y + size.y / 2;
    }

    

    /** Центр полигона в WGS-84 [lon, lat] (среднее вершин). Нужен для масштаба высоты. */
    private _centroidWorldLonLat(): [number, number] | null {
        const norm = this._getNormalizedOuter();
        let sx = 0, sy = 0, k = 0;
        for (const nn of norm) {
            // this._crs — уже объект CRS (см. конструктор); код-строка только если объекта нет.
            const ll = nn.lonLat ?? (this._crs ? this._crs.toLonLat(nn.coord) : null);
            if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1])) continue;
            sx += ll[0]; sy += ll[1]; k++;
        }
        return k ? [sx / k, sy / k] : null;
    }

    private _normalizeSize(size: SizeSpec | null): [number, number, number] {
        if (!size) return [100, 100, 100];
        if (typeof size === 'number') return [size, size, size];
        if (Array.isArray(size)) {
            if (size.length === 1) return [size[0], size[0], size[0]];
            if (size.length === 2) return [size[0], size[1], size[0]];
            if (size.length === 3) return [size[0], size[1], size[2]];
            throw new Error('Area3D: size array must have 1, 2, or 3 elements');
        }
        throw new Error('Area3D: invalid size type');
    }

    // =================================================================
    // Позиция / CRS
    // =================================================================

/** Центроид внешнего кольца в СК Area3D. */
getPosition(): [number, number] {
    const norm = this._getNormalizedOuter();
    if (!norm.length) return [0, 0];
    let sx = 0, sy = 0;
    for (const nn of norm) { sx += nn.coord[0]; sy += nn.coord[1]; }
    return [sx / norm.length, sy / norm.length];
}

    /** WGS84-центр bbox — алиас `getCenter()`. */
    getLonLat(): LonLat | null {
        return this.getCenter();
    }

    getCRS(): string | null { return this._crsCode; }

    /** Центр bbox в WGS84: `[lon, lat]`, либо `null`. */
    getCenter(): LonLat | null {
        const b = this.getBounds('EPSG:4326');
        if (!b) return null;
        return [
            (b[0][0] + b[1][0]) / 2,
            (b[0][1] + b[1][1]) / 2,
        ];
    }

    // =================================================================
    // Кольца
    // =================================================================

    /** Меняет кольца. Пересобирает параметры полигона и трансформации. */
    setRings(rings: Area3DRing[]): this {
        if (!rings || !rings.length || rings[0].length < 3) {
            console.warn('Area3D.setRings: need at least one ring with 3+ points');
            return this;
        }
        this._rings = rings;
        if (!this._map) return this;
this._normalizedOuter = null;
        this._calculatePolygonParams();
        if (!(this._map.globe && this._map.surface)) {
            this._group.position.x = this._centroidWorld.x;
            this._group.position.z = this._centroidWorld.z;
        }
        this._lastHeightUpdateTime = 0; // пересчитать высоту/позицию на следующем кадре
        this._applyModelTransform();
        return this;
    }

    getRings(): Area3DRing[] {
        return this._rings.map(r => r.map(p => [...p] as Area3DCoord));
    }

    // =================================================================
    // Размер / fit / rotate / anchor
    // =================================================================

    setSize(size: SizeSpec | null): this {
        this._size = size;
        if (this._object3D) this._applyModelTransform();
        return this;
    }

    getSize(): SizeSpec | null { return this._size; }

    setFit(fit: Area3DFit): this {
        this._fit = fit;
        if (this._object3D) this._applyModelTransform();
        return this;
    }

    getFit(): Area3DFit { return this._fit; }

    setRotate(rotate: number): this {
        this._rotate = Math.min(3, Math.max(0, Math.floor(rotate)));
        if (this._object3D) this._applyModelTransform();
        return this;
    }

    getRotate(): number { return this._rotate; }

    /** Канонический алиас `setRotate`. Четверти оборота (0..3). */
    setTurns(turns: number): this { return this.setRotate(turns); }
    getTurns(): number { return this.getRotate(); }

    setPrimitiveType(type: PrimitiveType): this {
        this._primitiveType = type;
        if (this._object3D && !this._modelUrl) {
            this._applyModelTransform();
        }
        return this;
    }

    getPrimitiveType(): PrimitiveType { return this._primitiveType; }

    setModelUrl(url: string | null): this {
        this._modelUrl = url ?? null;
        // Сбрасываем кэш, иначе _loadModel вернёт предыдущий промис.
        this._modelPromise = null;
        this._isModelLoading = false;
        if (this._modelUrl && this._object3D) {
            this._isModelLoading = true;
            this._loadModel();
        } else if (this._object3D) {
            this._applyModelTransform();
        }
        return this;
    }

    getModelUrl(): string | null { return this._modelUrl; }

    setAnchor(anchor: Anchor): this {
        this._anchor = [anchor[0], anchor[1], anchor[2]];
        if (this._object3D) this._applyModelTransform();
        return this;
    }

    getAnchor(): Anchor {
        return [this._anchor[0], this._anchor[1], this._anchor[2]];
    }

    // =================================================================
    // Altitude MODE (setAltitude/getAltitude — в базе)
    // =================================================================

    setAltitudeMode(mode: AltitudeMode): this {
        this._altitudeMode = mode;
        this._onAltitudeChanged();
        return this;
    }

    getAltitudeMode(): AltitudeMode { return this._altitudeMode; }

    // =================================================================
    // Цвет / depth
    // =================================================================

    setColor(color: string | number): this {
        this._color = color;
        if (!this._object3D) return this;
        if (this._object3D.material) {
            if (this._object3D.material.color) {
                this._object3D.material.color.set(color as any);
            }
        } else {
            this._object3D.traverse((child: any) => {
                if (child.isMesh && child.material?.color) {
                    child.material.color.set(color as any);
                }
            });
        }
        return this;
    }

    getColor(): string | number { return this._color; }

    setDepthTest(depthTest: boolean): this {
        this._depthTest = !!depthTest;
        this._applyDepthFlag('depthTest', this._depthTest);
        return this;
    }

    getDepthTest(): boolean { return this._depthTest; }

    setDepthWrite(depthWrite: boolean): this {
        this._depthWrite = !!depthWrite;
        this._applyDepthFlag('depthWrite', this._depthWrite);
        return this;
    }

    getDepthWrite(): boolean { return this._depthWrite; }

    private _applyDepthFlag(field: 'depthTest' | 'depthWrite', value: boolean): void {
        if (!this._object3D) return;
        const meshes: any[] = [];
        if (this._object3D.isMesh) meshes.push(this._object3D);
        else this._object3D.traverse((child: any) => { if (child.isMesh) meshes.push(child); });
        for (const m of meshes) {
            const mat = m.material;
            if (!mat) continue;
            const mats = Array.isArray(mat) ? mat : [mat];
            for (const mm of mats) {
                if (mm[field] !== value) {
                    mm[field] = value;
                    mm.needsUpdate = true;
                }
            }
        }
    }

    /** Участвует ли объект в кластеризации (информационный геттер). */
    getClusterable(): boolean { return false; }

    // =================================================================
    // Обновление на кадре
    // =================================================================

    _update(map: any): void {
        if (!this._map || !this._group) return;
        this._applyZoomInterpolations(map.continuousZoom);

        if (!this._isWithinView()) {
            this._applyHidden();
            this._isVisible = false;
            return;
        }

        if (map.maxObjectDistance !== Infinity && this._object3D) {
            const worldPos = map.getVec3()
                .copy(this._group.position)
                .add(map.worldGroup.position);
            const dist = map.camera.position.distanceTo(worldPos);
            if (dist > map.maxObjectDistance) {
                this._applyHidden();
                this._isVisible = false;
                return;
            }
        }

        this._group.visible = true;
        this._isVisible = true;

        if (map.globe && map.surface) {
            this._updateGlobePlacement(map);
        } else {
            this._updateFlatPlacement(map);
        }

        // Глобус: объект на обратной стороне Земли не показываем — ни меш,
        // ни подпись (TextManager ориентируется на isVisible()).
        if (map.globe && typeof map.isWorldPointOccluded === 'function'
            && map.isWorldPointOccluded(this._group.getWorldPosition(this._worldWorldScratch))) {
            this._applyHidden();
            this._isVisible = false;
            return;
        }

        if (this._mixer && this._mixerClock) {
            const delta = this._mixerClock.getDelta();
            this._mixer.update(delta);
        }
    }

    /** Плоский режим: как раньше — центроид в мире, высота по Y. */
    private _updateFlatPlacement(map: any): void {
        // Группа лежит в worldGroup: её позиция — локальная (без сдвига мира).
        this._group.quaternion.identity();
        // Высоты (altitude, nodeHeight) — истинные метры: масштаб по широте центроида.
        const kA = this._verticalScale(this._centroidWorldLonLat());
        if (this._altitudeMode === 'clampToGround') {
            const now = performance.now();
            if (now - this._lastHeightUpdateTime > this._heightUpdateInterval ||
                !this._lastWorldGroupPos.equals(map.worldGroup.position)) {
                const worldX = this._centroidWorld.x + map.worldGroup.position.x;
                const worldZ = this._centroidWorld.z + map.worldGroup.position.z;
                map.ensureTileForPoint?.(worldX, worldZ);
                this._cachedSurfaceHeight = map.getSurfaceHeightAt(worldX, worldZ);
                this._lastHeightUpdateTime = now;
                this._lastWorldGroupPos.copy(map.worldGroup.position);
            }
            this._group.position.y = this._cachedSurfaceHeight + (this._altitude + this._nodeHeight) * kA;
        } else {
            this._group.position.y = (this._altitude + this._nodeHeight) * kA;
        }
        this._group.updateMatrixWorld(true);
    }

    /**
     * Глобус: центроид кладётся на эллипсоид (локальные координаты worldGroup),
     * высота откладывается вдоль местной нормали, а сама группа
     * ориентируется «вверх» по нормали — как Marker3D / Polygon на глобусе.
     */
    private _updateGlobePlacement(map: any): void {
        const crs = this._crs ?? (this._crsCode ? Projections.get(this._crsCode) : null);
        const ll = this._centroidLonLat(crs);
        if (!ll) return;

        let lift = this._altitude + this._nodeHeight;
        if (this._altitudeMode === 'clampToGround') {
            // Рельеф на глобусе: высота поверхности в точке центроида.
            const now = performance.now();
            if (now - this._lastHeightUpdateTime > this._heightUpdateInterval) {
                const sp = this._surfaceWorldPoint(map, ll, 0);
                if (sp) {
                    map.ensureTileForPoint?.(sp.x, sp.z);
                    this._cachedSurfaceHeight = map.getSurfaceHeightAt(sp.x, sp.z);
                }
                this._lastHeightUpdateTime = now;
            }
            lift += this._cachedSurfaceHeight;
        }

        // Группа живёт внутри worldGroup → нужна ЛОКАЛЬНАЯ позиция:
        // переводим мировую точку эллипсоида обратно в систему worldGroup.
        const p = this._surfaceWorldPoint(map, ll, lift);
        if (!p) return;
        if (map.worldGroup) map.worldGroup.worldToLocal(p);
        this._group.position.copy(p);

        // Местная нормаль → ориентация группы (up = нормаль).
        // ВАЖНО: setFromUnitVectors даёт КРАТЧАЙШИЙ поворот, и ориентация
        // группы вокруг нормали (а значит и «север» объекта) оказывалась
        // произвольной — объект поворачивался на случайный угол (на широте
        // Москвы ~45°), и соседние модели «слипались» в одном направлении.
        // Строим полноценный базис ENU: X — восток, Y — вверх (нормаль),
        // Z — юг (THREE смотрит по −Z, поэтому север = −Z). Тогда rotation.y
        // внутри группы означает поворот от севера, как на плоской карте.
        const n = map.getVec3().set(0, 0, 0);
        map.surface.normal(ll[0], ll[1], n);
        if (map.worldGroup) n.transformDirection(map.worldGroup.matrixWorld);
        n.normalize();
        this._applyEnuBasis(map, ll, n);

        this._group.updateMatrixWorld(true);
    }

    /**
     * Ориентирует группу по местному базису ENU в мировых осях глобуса.
     *
     * Базис: Y — геодезическая нормаль (вверх), Z — противоположность северу
     * (THREE смотрит по −Z), X = Y × Z — восток. В отличие от
     * `setFromUnitVectors(up, n)` такая ориентация ОДНОЗНАЧНА: поворот вокруг
     * нормали не произволен, и `rotation.y` внутри группы = азимут от севера.
     *
     * Нормаль передаётся уже в осях worldGroup; восток восстанавливается из
     * её горизонтальной части с помощью lon, поэтому результат не зависит от
     * того, как именно посчитана нормаль.
     */
    private _applyEnuBasis(map: any, ll: [number, number], upWorld: any): void {
        const DEG = Math.PI / 180;
        const lonR = ll[0] * DEG;
        const sinLon = Math.sin(lonR);
        const cosLon = Math.cos(lonR);

        // Оси мира глобуса: x = ECEF.X, y = ECEF.Z, z = −ECEF.Y.
        // Восток в этих осях: (−sin λ, 0, −cos λ).
        const east = (this as any)._enuEast || ((this as any)._enuEast = new THREE.Vector3());
        east.set(-sinLon, 0, -cosLon);
        // Проецируем на касательную плоскость (на эллипсоиде поправка мала,
        // но на полюсах/аномалиях защищает от вырождения).
        east.addScaledVector(upWorld, -east.dot(upWorld));
        if (east.lengthSq() < 1e-12) {
            // Полюс: широта ±90°, долгота не определяет восток — берём любой
            // ортогональный вектор, чтобы базис остался правым.
            east.set(1, 0, 0).addScaledVector(upWorld, -upWorld.x);
            if (east.lengthSq() < 1e-12) east.set(0, 0, 1).addScaledVector(upWorld, -upWorld.z);
        }
        east.normalize();

        // Север = up × east (правая тройка: east × north = up).
        const north = (this as any)._enuNorth || ((this as any)._enuNorth = new THREE.Vector3());
        north.crossVectors(upWorld, east).normalize();

        // THREE: объект «смотрит» по −Z, поэтому ось Z базиса = −север.
        const south = (this as any)._enuSouth || ((this as any)._enuSouth = new THREE.Vector3());
        south.copy(north).negate();

        const m = (this as any)._enuMatrix || ((this as any)._enuMatrix = new THREE.Matrix4());
        m.makeBasis(east, upWorld, south);
        this._group.quaternion.setFromRotationMatrix(m);
    }

    /** Мировая точка эллипсоида над [lon, lat] на высоте `h` (без сдвига origin). */
    private _surfaceWorldPoint(map: any, ll: [number, number], h: number): any | null {
        return map.projectSurfacePoint(ll, 'EPSG:4326', h, this._worldPosScratch, null);
    }

    /** Lon/lat центроида внешнего кольца в WGS84. */
    private _centroidLonLat(crs: any): [number, number] | null {
        const norm = this._getNormalizedOuter();
        if (!norm.length) return null;
        let sx = 0, sy = 0, n = 0;
        for (const nn of norm) {
            const ll = nn.lonLat
                ?? (crs ? crs.toLonLat(nn.coord) : null);
            if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1])) continue;
            sx += ll[0]; sy += ll[1]; n++;
        }
        if (!n) return null;
        return [sx / n, sy / n];
    }

    private _updateScreenPosition(): void {
        if (!this._map || !this._object3D) {
            this._centroidScreenPos = null;
            return;
        }
        this._object3D.updateWorldMatrix(true, true);
        const box = this._tempBox.setFromObject(this._object3D);
        const canvas = this._map.renderer.domElement;
        const camera = this._map.camera;
        const corners: Array<{ x: number; y: number }> = [];
        const { min, max } = box;
        for (let i = 0; i < 8; i++) {
            const corner = this._map.getVec3().set(
                (i & 1) ? max.x : min.x,
                (i & 2) ? max.y : min.y,
                (i & 4) ? max.z : min.z
            );
            corner.project(camera);
            if (corner.z < -1 || corner.z > 1) continue;
            corners.push({
                x: (corner.x * 0.5 + 0.5) * canvas.clientWidth,
                y: (-corner.y * 0.5 + 0.5) * canvas.clientHeight,
            });
        }
        if (!corners.length) {
            this._centroidScreenPos = null;
            return;
        }
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const c of corners) {
            if (c.x < minX) minX = c.x;
            if (c.x > maxX) maxX = c.x;
            if (c.y < minY) minY = c.y;
            if (c.y > maxY) maxY = c.y;
        }
        const centerX = (minX + maxX) / 2;
        const centerY = (minY + maxY) / 2;
        let x: number, y: number;
        switch (this._titlePlacement) {
            case 'bottom': x = centerX; y = maxY; break;
            case 'left':   x = minX;    y = centerY; break;
            case 'right':  x = maxX;    y = centerY; break;
            case 'top':
            default:       x = centerX; y = minY; break;
        }
        this._centroidScreenPos = { x, y };
    }

    // =================================================================
    // KrbMap#fitTo / getBounds
    // =================================================================

getBounds(crs: string | any = 'EPSG:4326'): [LonLat, LonLat] | null {
    if (!this._rings || !this._rings.length) return null;
    const src = this._crs
        ?? (this._crsCode ? Projections.get(this._crsCode) : Projections.get('EPSG:4326'));
    const dst = typeof crs === 'string' ? Projections.get(crs) : crs;
    if (!src || !dst) return null;
    const sameProjection = src === dst;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let count = 0;
    for (const ring of this._rings) {
        if (!ring) continue;
        for (let i = 0; i < ring.length; i++) {
            const pt = ring[i];
            if (!pt || pt.length < 2) continue;
            const nn = this._normalizePosition(pt, src);
            let x: number, y: number;
            if (nn.lonLat) {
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
    }
    if (count === 0 || !isFinite(minX)) return null;
    return [[minX, minY], [maxX, maxY]];
}
}