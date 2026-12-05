/** Marker3D — 3D-маркер (примитив или GLB-модель); мутабелен после `addTo()`. */
import { THREE, GLTFLoader } from './js_TP/tpb.js';
import { Projections } from './Projections.js';
import { SpatialObject } from './SpatialObject.js';
import { createDracoLoader } from './Defaults.js';
const MARKER_RENDER_ORDER = 1000;
// =====================================================================
// Marker3D
// =====================================================================
export class Marker3D extends SpatialObject {
    // ── Данные позиции ──
    _coord;
    _crsCode;
    _crs;
    _lon = null;
    _lat = null;
    _positionSetAsLonLat = false;
    _nodeHeight = 0;
    // ── Оформление ── (altitude — в базе)
    _primitiveType;
    _size;
    _modelUrl;
    _altitudeMode;
    _rotation;
    /** Ориентация поверхности (нормаль на глобусе); пользовательский поворот накладывается поверх. */
    _surfaceQ = null;
    /** Temp-объекты базиса ENU (без аллокаций на кадр). */
    _enuEast = null;
    _enuSouth = null;
    _enuMatrix = null;
    _anchor;
    _playAnimation;
    _color;
    _depthTest;
    _depthWrite;
    // ── Подпись: размещение (влияет на offset и verticalAlign) ──
    _titlePlacement;
    // ── Интерактив / кластеризация ──
    _clusterable;
    _unregisterInteraction = null;
    // ── 3D-объекты ──
    _object3D = null;
    _modelRoot = null;
    _geometry = null;
    _material = null;
    _lastHeightUpdateTime = 0;
    _cachedWorldY = 0;
    _isModelLoading = false;
    _modelPromise = null;
    _worldPosition;
    _localBox = null;
    _originalModelSize = null;
    _originalModelScale = null;
    _originalModelPosition = null;
    _isModel;
    _sizeAnimation = null;
    _boundingRadius = 0;
    _boundingSphereOffset = null;
    _raycastMeshesCache = null;
    _height = 0;
    // ── Анимации GLB ──
    _mixer = null;
    _mixerClock = null;
    // ── Временные объекты ──
    _tempBox;
    _tempFrustum;
    _tempProjScreenMatrix;
    constructor(options) {
        super();
        if (options.zoomInterpolate)
            this.setZoomInterpolations(options.zoomInterpolate);
        this._properties = options.properties ?? {};
        this._userData = options.userData ?? {};
        if (!options.position || options.position.length < 2) {
            throw new Error('Marker3D: options.position is required [x, y] or [x, y, altitude]');
        }
        this._crsCode = options.crs ?? null;
        this._crs = this._crsCode ? Projections.get(this._crsCode) : null;
        const pos = this._normalizePosition(options.position, this._crs);
        this._coord = pos.coord;
        this._nodeHeight = pos.nodeHeight;
        if (pos.lonLat) {
            this._lon = pos.lonLat[0];
            this._lat = pos.lonLat[1];
        }
        this._primitiveType = options.primitiveType ?? 'box';
        this._size = options.size ?? null;
        this._modelUrl = options.modelUrl ?? null;
        this._altitude = options.altitude ?? 0;
        this._altitudeMode = options.altitudeMode ?? 'clampToGround';
        this._rotation = options.rotate ?? options.rotation ?? [0, 0, 0];
        this._anchor = options.anchor ?? [0.5, 0, 0.5];
        this._minZoom = options.minZoom ?? -Infinity;
        this._maxZoom = options.maxZoom ?? Infinity;
        this._playAnimation = options.playAnimation !== undefined ? options.playAnimation : true;
        this._color = options.color ?? 0x3388ff;
        this._depthTest = options.depthTest ?? true;
        this._depthWrite = options.depthWrite ?? true;
        this._isModel = !!this._modelUrl;
        this._title = options.title ?? '';
        this._titleStyle = options.titleStyle ?? {};
        this._titleCaps = options.titleCaps ?? null;
        this._titleMinZoom = options.titleMinZoom ?? -Infinity;
        this._titleMaxZoom = options.titleMaxZoom ?? Infinity;
        this._titlePlacement = options.titlePlacement ?? 'top';
        if (options.titleAlign !== undefined) {
            this._titleAlign = options.titleAlign;
        }
        else {
            switch (this._titlePlacement) {
                case 'left':
                    this._titleAlign = 'right';
                    break;
                case 'right':
                    this._titleAlign = 'left';
                    break;
                case 'top':
                case 'bottom':
                default:
                    this._titleAlign = 'center';
                    break;
            }
        }
        this._userTitleOffset = options.titleOffset
            ? [options.titleOffset[0], options.titleOffset[1]]
            : null;
        this._resolveTitleOffset();
        this._tooltipText = options.tooltip ?? '';
        this._onClick = options.onClick ?? null;
        this._onHover = options.onHover ?? null;
        this._clusterable = options.clusterable ?? false;
        this._worldPosition = new THREE.Vector3();
        this._tempBox = new THREE.Box3();
        this._tempFrustum = new THREE.Frustum();
        this._tempProjScreenMatrix = new THREE.Matrix4();
    }
    // =================================================================
    // Хуки SpatialObject
    // =================================================================
    _onAttached(map) {
        const newCrs = this._crsCode
            ? Projections.get(this._crsCode)
            : map.inputCRS;
        if (this._positionSetAsLonLat
            && this._lon !== null
            && this._lat !== null
            && newCrs
            && newCrs.code !== 'EPSG:4326') {
            const conv = newCrs.fromLonLat([this._lon, this._lat]);
            this._coord[0] = conv[0];
            this._coord[1] = conv[1];
        }
        this._positionSetAsLonLat = false;
        this._crs = newCrs;
        const ll = this._crs.toLonLat(this._coord);
        this._lon = ll[0];
        this._lat = ll[1];
        if (this._modelUrl) {
            this._object3D = new THREE.Group();
            this._isModelLoading = true;
            this._loadModel();
        }
        else {
            this._createPrimitive();
            this._applyUserRotation();
        }
        map.worldGroup.add(this._object3D);
        this._registerInteraction(map);
    }
    _teardown() {
        if (this._unregisterInteraction) {
            this._unregisterInteraction();
            this._unregisterInteraction = null;
        }
        if (this._mixer) {
            this._mixer.stopAllAction();
            this._mixer = null;
            this._mixerClock = null;
        }
        if (this._object3D) {
            if (this._object3D.parent)
                this._object3D.parent.remove(this._object3D);
            if (this._geometry)
                this._geometry.dispose();
            if (this._material)
                this._material.dispose();
            this._object3D = null;
            this._modelRoot = null;
            this._geometry = null;
            this._material = null;
        }
        this._crs = null;
        this._worldPosition.set(0, 0, 0);
        this._localBox = null;
        this._boundingRadius = 0;
        this._raycastMeshesCache = null;
        this._boundingSphereOffset = null;
        this._isModelLoading = false;
        this._modelPromise = null;
        this._sizeAnimation = null;
    }
    _applyHidden() {
        if (this._object3D)
            this._object3D.visible = false;
    }
    _defaultTitleOffset() {
        switch (this._titlePlacement) {
            case 'top': return [0, -10];
            case 'bottom': return [0, 10];
            case 'left': return [-10, 0];
            case 'right': return [10, 0];
            default: return [0, -10];
        }
    }
    /** Смена высоты — сбросить кэш рельефа. */
    _onAltitudeChanged() {
        this._lastHeightUpdateTime = 0;
    }
    _onTooltipChanged() {
        if (this._map)
            this._registerInteraction(this._map);
    }
    getLabelType() { return 'point'; }
    // =================================================================
    // Интерактив
    // =================================================================
    _registerInteraction(map) {
        if (!map.interaction || typeof map.interaction.register !== 'function')
            return;
        if (this._unregisterInteraction) {
            this._unregisterInteraction();
            this._unregisterInteraction = null;
        }
        if (!this._onClick && !this._onHover && !this._tooltipText)
            return;
        this._unregisterInteraction = map.interaction.register(this, {
            getMeshes: () => this._getRaycastMeshes(),
            getBoundingSphere: () => {
                if (this._boundingRadius <= 0)
                    return null;
                const center = this._map.getVec3().copy(this._worldPosition);
                if (this._boundingSphereOffset) {
                    const off = this._map.getVec3().copy(this._boundingSphereOffset);
                    if (this._object3D)
                        off.applyQuaternion(this._object3D.quaternion);
                    center.add(off);
                }
                return { center, radius: this._boundingRadius };
            },
            onHover: this._onHover || null,
            onClick: this._onClick || null,
            getTooltip: this._tooltipText ? () => this._tooltipText : null,
            isVisible: () => this._isVisible,
        });
    }
    _getRaycastMeshes() {
        if (this._raycastMeshesCache)
            return this._raycastMeshesCache;
        if (!this._object3D)
            return [];
        const meshes = [];
        if (!this._isModel) {
            meshes.push(this._object3D);
        }
        else {
            this._object3D.traverse((child) => {
                if (child.isMesh)
                    meshes.push(child);
            });
        }
        this._raycastMeshesCache = meshes;
        return meshes;
    }
    // =================================================================
    // Построение примитива / GLB
    // =================================================================
    /** WGS-84 [lon, lat] маркера для масштаба высоты. Проекционный _coord сюда не годится. */
    _lonLatForScale() {
        if (this._lon !== null && this._lat !== null && Number.isFinite(this._lon) && Number.isFinite(this._lat)) {
            return [this._lon, this._lat];
        }
        const crs = this._crs;
        if (!crs || typeof crs.toLonLat !== 'function')
            return null;
        const ll = crs.toLonLat(this._coord);
        return ll && Number.isFinite(ll[0]) && Number.isFinite(ll[1]) ? [ll[0], ll[1]] : null;
    }
    _createPrimitive() {
        const [w, h0, d] = this._normalizePrimitiveSize(this._size);
        // Единый масштаб высоты (SpatialObject._verticalScale): геометрия и _height
        // должны совпадать, иначе подпись окажется не над моделью.
        const h = h0 * this._verticalScale(this._lonLatForScale());
        this._height = h;
        let geometry;
        switch (this._primitiveType.toLowerCase()) {
            case 'sphere': {
                geometry = new THREE.SphereGeometry(0.5, 32, 32);
                geometry.scale(w, h, d);
                break;
            }
            case 'cylinder': {
                geometry = new THREE.CylinderGeometry(0.5, 0.5, 1, 32);
                geometry.scale(w, h, d);
                break;
            }
            case 'cone': {
                geometry = new THREE.ConeGeometry(0.5, 1, 32);
                geometry.scale(w, h, d);
                break;
            }
            case 'box':
            default:
                geometry = new THREE.BoxGeometry(w, h, d);
                break;
        }
        const material = new THREE.MeshStandardMaterial({
            color: this._color,
            roughness: 0.5,
            transparent: true,
            depthTest: this._depthTest,
            depthWrite: this._depthWrite,
        });
        const mesh = new THREE.Mesh(geometry, material);
        const offset = new THREE.Vector3((0.5 - this._anchor[0]) * w, (0.5 - this._anchor[1]) * h, (0.5 - this._anchor[2]) * d);
        geometry.translate(offset.x, offset.y, offset.z);
        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();
        this._localBox = geometry.boundingBox.clone();
        this._boundingRadius = geometry.boundingSphere
            ? geometry.boundingSphere.radius
            : 0.5 * Math.sqrt(w * w + h * h + d * d);
        this._boundingSphereOffset = geometry.boundingSphere
            ? geometry.boundingSphere.center.clone()
            : new THREE.Vector3();
        mesh.renderOrder = MARKER_RENDER_ORDER;
        // Фигуры отбрасывают и принимают тени (только при включённых тенях
        // карты: renderer.shadowMap.enabled и sunLight.castShadow).
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this._geometry = geometry;
        this._material = material;
        this._object3D = mesh;
        this._raycastMeshesCache = null;
    }
    _normalizePrimitiveSize(size) {
        if (!size)
            return [100, 100, 100];
        if (typeof size === 'number')
            return [size, size, size];
        if (Array.isArray(size)) {
            switch (size.length) {
                case 1: return [size[0], size[0], size[0]];
                case 2: return [size[0], size[1], size[0]];
                case 3: return [size[0], size[1], size[2]];
                default: throw new Error('Marker3D: size array must have 1, 2, or 3 elements');
            }
        }
        throw new Error('Marker3D: invalid size type');
    }
    _rebuildPrimitiveInPlace() {
        if (!this._object3D)
            return;
        const parent = this._object3D.parent;
        const oldPosition = this._object3D.position.clone();
        const oldRotation = this._object3D.rotation.clone();
        if (parent)
            parent.remove(this._object3D);
        if (this._geometry)
            this._geometry.dispose();
        if (this._material)
            this._material.dispose();
        this._geometry = null;
        this._material = null;
        this._createPrimitive();
        this._object3D.position.copy(oldPosition);
        this._object3D.rotation.copy(oldRotation);
        if (parent)
            parent.add(this._object3D);
        this._raycastMeshesCache = null;
    }
    async _loadModel() {
        if (this._modelPromise)
            return this._modelPromise;
        this._modelPromise = (async () => {
            try {
                const loader = new GLTFLoader();
                loader.setDRACOLoader(createDracoLoader());
                const gltf = await loader.loadAsync(this._modelUrl);
                const model = gltf.scene;
                if (this._playAnimation && gltf.animations && gltf.animations.length > 0) {
                    this._mixer = new THREE.AnimationMixer(model);
                    for (const clip of gltf.animations) {
                        this._mixer.clipAction(clip).play();
                    }
                    this._mixerClock = new THREE.Clock();
                }
                const originalBox = new THREE.Box3().setFromObject(model);
                this._originalModelSize = originalBox.getSize(new THREE.Vector3());
                this._originalModelScale = model.scale.clone();
                this._originalModelPosition = model.position.clone();
                this._applyModelSizeAndAnchor(model);
                model.traverse((child) => {
                    if (!child.isMesh)
                        return;
                    child.renderOrder = MARKER_RENDER_ORDER;
                    child.castShadow = true;
                    child.receiveShadow = true;
                    if (child.material) {
                        const mats = Array.isArray(child.material) ? child.material : [child.material];
                        for (const m of mats) {
                            m.depthTest = this._depthTest;
                            m.depthWrite = this._depthWrite;
                            const colorMaps = ['map', 'emissiveMap', 'specularColorMap', 'sheenColorMap'];
                            for (const key of colorMaps) {
                                const tex = m[key];
                                if (tex && tex.isTexture) {
                                    tex.colorSpace = THREE.SRGBColorSpace;
                                }
                            }
                            if (!m.transparent) {
                                m.transparent = true;
                            }
                            m.needsUpdate = true;
                        }
                    }
                });
                this._modelRoot = model;
                if (this._object3D)
                    this._object3D.add(model);
                this._isModelLoading = false;
                this._raycastMeshesCache = null;
            }
            catch (err) {
                console.warn('Marker3D: GLB model loading failed:', err);
                this._isModelLoading = false;
            }
        })();
        return this._modelPromise;
    }
    _applyModelSizeAndAnchor(model) {
        const prevParent = model.parent;
        if (prevParent)
            prevParent.remove(model);
        model.scale.copy(this._originalModelScale);
        model.position.copy(this._originalModelPosition);
        // _rotation задаётся в ГРАДУСАХ (как и в _applyUserRotation), а rotation.set
        // принимает радианы — без перевода модель поворачивалась в ~57 раз сильнее.
        model.rotation.set(this._rotation[0] * Math.PI / 180, this._rotation[1] * Math.PI / 180, this._rotation[2] * Math.PI / 180);
        if (this._size) {
            model.scale.copy(this._calculateModelScale(this._size, this._originalModelSize));
        }
        model.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        this._height = size.y;
        this._boundingRadius = 0.5 * size.length();
        const boxCenter = box.getCenter(new THREE.Vector3());
        const anchorPoint = new THREE.Vector3(box.min.x + this._anchor[0] * size.x, box.min.y + this._anchor[1] * size.y, box.min.z + this._anchor[2] * size.z);
        this._boundingSphereOffset = boxCenter.clone().sub(anchorPoint);
        model.position.sub(anchorPoint);
        model.updateMatrix();
        if (prevParent)
            prevParent.add(model);
    }
    _calculateModelScale(size, originalSize) {
        if (typeof size === 'number') {
            const currentMaxDim = Math.max(originalSize.x, originalSize.y, originalSize.z);
            const factor = size / currentMaxDim;
            return new THREE.Vector3(factor, factor, factor);
        }
        if (Array.isArray(size)) {
            switch (size.length) {
                case 1: {
                    const factor = size[0] / originalSize.y;
                    return new THREE.Vector3(factor, factor, factor);
                }
                case 2: {
                    const scaleX = size[0] / originalSize.x;
                    const scaleY = size[1] / originalSize.y;
                    const scaleZ = (scaleX + scaleY) / 2;
                    return new THREE.Vector3(scaleX, scaleY, scaleZ);
                }
                case 3:
                    return new THREE.Vector3(size[0] / originalSize.x, size[1] / originalSize.y, size[2] / originalSize.z);
                default:
                    throw new Error('Marker3D: size array must have 1, 2, or 3 elements');
            }
        }
        throw new Error('Marker3D: invalid size type');
    }
    // =================================================================
    // Позиция / CRS
    // =================================================================
    setLonLat(lonLat) {
        if (!lonLat || lonLat.length < 2)
            return this;
        this._lon = lonLat[0];
        this._lat = lonLat[1];
        if (this._map && this._crs) {
            const conv = this._crs.fromLonLat([lonLat[0], lonLat[1]]);
            this._coord[0] = conv[0];
            this._coord[1] = conv[1];
            this._positionSetAsLonLat = false;
        }
        else if (this._crsCode) {
            const crs = Projections.get(this._crsCode);
            const conv = crs.fromLonLat([lonLat[0], lonLat[1]]);
            this._coord[0] = conv[0];
            this._coord[1] = conv[1];
            this._positionSetAsLonLat = false;
        }
        else {
            this._coord[0] = lonLat[0];
            this._coord[1] = lonLat[1];
            this._positionSetAsLonLat = true;
        }
        if (lonLat.length >= 3 && Number.isFinite(lonLat[2])) {
            this._nodeHeight = lonLat[2];
        }
        this._lastHeightUpdateTime = 0;
        return this;
    }
    getLonLat() {
        if (this._lon !== null && this._lat !== null)
            return [this._lon, this._lat];
        if (this._crs) {
            const ll = this._crs.toLonLat(this._coord);
            return [ll[0], ll[1]];
        }
        if (this._crsCode) {
            const crs = Projections.get(this._crsCode);
            const ll = crs.toLonLat(this._coord);
            return [ll[0], ll[1]];
        }
        return null;
    }
    /** Возвращает исходные координаты в собственной СК маркера. */
    getPosition() { return [this._coord[0], this._coord[1]]; }
    /** Возвращает код СК маркера или null. */
    getCRS() { return this._crsCode; }
    /** Центр (по факту — позиция) в WGS84: `[lon, lat]`, либо `null`. */
    getCenter() {
        const ll = this.getLonLat();
        return ll ? [ll[0], ll[1]] : null;
    }
    // =================================================================
    // Altitude MODE (setAltitude/getAltitude — в базе)
    // =================================================================
    setAltitudeMode(mode) {
        this._altitudeMode = mode;
        this._onAltitudeChanged();
        return this;
    }
    getNodeHeight() {
        return this._nodeHeight;
    }
    setNodeHeight(height) {
        if (!Number.isFinite(height))
            return this;
        this._nodeHeight = height;
        this._lastHeightUpdateTime = 0;
        return this;
    }
    getAltitudeMode() { return this._altitudeMode; }
    // =================================================================
    // Rotation / anchor / size / color
    // =================================================================
    setRotation(rotation) {
        this._rotation = [rotation[0], rotation[1], rotation[2]];
        if (!this._object3D)
            return this;
        if (this._isModel) {
            if (this._modelRoot)
                this._applyModelSizeAndAnchor(this._modelRoot);
        }
        else {
            this._applyUserRotation();
        }
        return this;
    }
    /**
     * Однозначный базис ENU для точки на глобусе: X — восток, Y — нормаль
     * (вверх), Z — юг (THREE смотрит по −Z). В отличие от
     * `setFromUnitVectors(up, n)` поворот вокруг нормали здесь определён,
     * поэтому объект ориентирован одинаково на любой долготе.
     */
    _enuBasis(lon, lat, up, _upScratch) {
        const DEG = Math.PI / 180;
        const lonR = lon * DEG;
        const sinLon = Math.sin(lonR);
        const cosLon = Math.cos(lonR);
        // Оси мира глобуса: x = ECEF.X, y = ECEF.Z, z = −ECEF.Y.
        // Восток в этих осях: (−sin λ, 0, −cos λ).
        const east = this._enuEast || (this._enuEast = new THREE.Vector3());
        east.set(-sinLon, 0, -cosLon);
        east.addScaledVector(up, -east.dot(up));
        if (east.lengthSq() < 1e-12) {
            // Полюс: долгота не задаёт направление востока — берём любой
            // ортогональный вектор, чтобы базис остался правым.
            east.set(1, 0, 0).addScaledVector(up, -up.x);
            if (east.lengthSq() < 1e-12)
                east.set(0, 0, 1).addScaledVector(up, -up.z);
        }
        east.normalize();
        // Север = up × east; ось Z = −север.
        const south = this._enuSouth || (this._enuSouth = new THREE.Vector3());
        south.crossVectors(up, east).normalize().negate();
        const m = this._enuMatrix || (this._enuMatrix = new THREE.Matrix4());
        m.makeBasis(east, up, south);
        void lat;
        return m;
    }
    /**
     * Пользовательский поворот [x, y, z] в градусах — поверх ориентации поверхности.
     * Не перезаписывает quaternion по нормали (иначе на глобусе модель «уходит» набок).
     */
    _applyUserRotation() {
        if (!this._object3D)
            return;
        const [rx, ry, rz] = this._rotation.map(d => d * Math.PI / 180);
        const userQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ'));
        if (!this._surfaceQ)
            this._surfaceQ = new THREE.Quaternion();
        this._object3D.quaternion.copy(this._surfaceQ).multiply(userQ);
    }
    getRotation() {
        return [this._rotation[0], this._rotation[1], this._rotation[2]];
    }
    /** Канонический алиас `setRotation`. Поворот в градусах `[x, y, z]`. */
    setRotate(rotate) { return this.setRotation(rotate); }
    getRotate() { return this.getRotation(); }
    setPrimitiveType(type) {
        this._primitiveType = type;
        if (!this._object3D || this._isModel)
            return this;
        this._rebuildPrimitiveInPlace();
        return this;
    }
    getPrimitiveType() { return this._primitiveType; }
    setPlayAnimation(play) {
        this._playAnimation = !!play;
        return this;
    }
    getPlayAnimation() { return this._playAnimation; }
    setModelUrl(url) {
        this._modelUrl = url ?? null;
        this._isModel = !!this._modelUrl;
        // Сбрасываем кэш загрузки, иначе _loadModel вернёт предыдущий промис.
        this._modelPromise = null;
        if (!this._object3D)
            return this;
        if (this._isModel) {
            this._loadModel();
        }
        else {
            this._rebuildPrimitiveInPlace();
        }
        return this;
    }
    getModelUrl() { return this._modelUrl; }
    setAnchor(anchor) {
        this._anchor = [anchor[0], anchor[1], anchor[2]];
        if (!this._object3D)
            return this;
        if (this._isModel) {
            if (this._modelRoot)
                this._applyModelSizeAndAnchor(this._modelRoot);
        }
        else {
            this._rebuildPrimitiveInPlace();
        }
        return this;
    }
    getAnchor() {
        return [this._anchor[0], this._anchor[1], this._anchor[2]];
    }
    setSize(size) {
        this._size = size;
        if (!this._object3D)
            return this;
        if (this._isModel) {
            if (this._isModelLoading || !this._modelRoot)
                return this;
            this._applyModelSizeAndAnchor(this._modelRoot);
        }
        else {
            this._rebuildPrimitiveInPlace();
        }
        return this;
    }
    getSize() { return this._size; }
    setColor(color) {
        this._color = color;
        if (!this._object3D)
            return this;
        if (this._object3D.material) {
            if (this._object3D.material.color) {
                this._object3D.material.color.set(color);
            }
        }
        else {
            this._object3D.traverse((child) => {
                if (child.isMesh && child.material?.color) {
                    child.material.color.set(color);
                }
            });
        }
        return this;
    }
    getColor() { return this._color; }
    /** Участвует ли маркер в кластеризации. */
    getClusterable() { return this._clusterable; }
    // =================================================================
    // Depth
    // =================================================================
    setDepthTest(depthTest) {
        this._depthTest = !!depthTest;
        this._applyDepthFlags();
        return this;
    }
    getDepthTest() { return this._depthTest; }
    setDepthWrite(depthWrite) {
        this._depthWrite = !!depthWrite;
        this._applyDepthFlags();
        return this;
    }
    getDepthWrite() { return this._depthWrite; }
    _applyDepthFlags() {
        if (!this._object3D)
            return;
        const meshes = [];
        if (this._object3D.isMesh)
            meshes.push(this._object3D);
        else
            this._object3D.traverse((child) => { if (child.isMesh)
                meshes.push(child); });
        for (const m of meshes) {
            const mat = m.material;
            if (!mat)
                continue;
            const mats = Array.isArray(mat) ? mat : [mat];
            for (const mm of mats) {
                let changed = false;
                if (mm.depthTest !== this._depthTest) {
                    mm.depthTest = this._depthTest;
                    changed = true;
                }
                if (mm.depthWrite !== this._depthWrite) {
                    mm.depthWrite = this._depthWrite;
                    changed = true;
                }
                if (changed)
                    mm.needsUpdate = true;
            }
        }
    }
    // =================================================================
    // Анимация размера
    // =================================================================
    animateSize(newSize, duration = 1000, easing = 'linear') {
        let startSize = this._size ?? [100, 100, 100];
        if (this._size === null && this._isModel && this._originalModelSize) {
            startSize = Math.max(this._originalModelSize.x, this._originalModelSize.y, this._originalModelSize.z);
        }
        this._sizeAnimation = {
            startSize,
            endSize: newSize,
            startTime: performance.now(),
            duration,
            easing,
        };
        return this;
    }
    _updateSizeAnimation(now) {
        if (!this._sizeAnimation)
            return;
        const anim = this._sizeAnimation;
        const elapsed = now - anim.startTime;
        const t = Math.min(elapsed / anim.duration, 1);
        let progress;
        switch (anim.easing) {
            case 'easeIn':
                progress = t * t;
                break;
            case 'easeOut':
                progress = 1 - Math.pow(1 - t, 2);
                break;
            case 'easeInOut':
                progress = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
                break;
            case 'linear':
            default:
                progress = t;
                break;
        }
        this.setSize(this._lerpSize(anim.startSize, anim.endSize, progress));
        if (t >= 1) {
            this._sizeAnimation = null;
            this.setSize(anim.endSize);
        }
    }
    _lerpSize(start, end, t) {
        if (typeof start === 'number' && typeof end === 'number') {
            return start + (end - start) * t;
        }
        if (Array.isArray(start) && Array.isArray(end)) {
            const len = Math.min(start.length, end.length);
            const result = [];
            for (let i = 0; i < len; i++) {
                result.push(start[i] + (end[i] - start[i]) * t);
            }
            return result;
        }
        return end;
    }
    // =================================================================
    // Обновление на кадре
    // =================================================================
    _update(_map) {
        if (!this._map || !this._object3D)
            return;
        const map = this._map;
        this._applyZoomInterpolations(map.continuousZoom);
        if (!this._isWithinView()) {
            this._applyHidden();
            this._isVisible = false;
            return;
        }
        this._updateSizeAnimation(performance.now());
        if (this._mixer && this._mixerClock) {
            const delta = this._mixerClock.getDelta();
            this._mixer.update(delta);
        }
        // ВАЖНО: projectSurfacePoint возвращает МИРОВЫЕ координаты сцены
        // (на плоскости — уже с учётом сдвига worldGroup при панораме).
        // Именно мировой контракт ждут: getBoundingSphere у Interaction
        // (луч рейкаста живёт в мировом пространстве), getSurfaceHeightAt /
        // ensureTileForPoint (внутри сами вычитают сдвиг группы),
        // isWorldPointOccluded и сравнение с camera.position.
        // Локальную позицию меша вычитаем ниже, при установке position.
        const surfacePoint = map.projectSurfacePoint(this._coord, this._crs, 0, this._worldPosition);
        if (!surfacePoint) {
            this._applyHidden();
            this._isVisible = false;
            return;
        }
        let worldY = surfacePoint.y;
        if (this._altitudeMode === 'clampToGround') {
            const now = performance.now();
            if (now - this._lastHeightUpdateTime > 500) {
                map.ensureTileForPoint(this._worldPosition.x, this._worldPosition.z);
                this._cachedWorldY = map.getSurfaceHeightAt(this._worldPosition.x, this._worldPosition.z);
                this._lastHeightUpdateTime = now;
            }
            if (map.globe) {
                map.projectSurfacePoint(this._coord, this._crs, this._cachedWorldY + this._altitude, this._worldPosition);
                worldY = this._worldPosition.y;
            }
            else {
                worldY = this._cachedWorldY + this._altitude * this._verticalScale(this._lonLatForScale());
            }
        }
        else if (map.globe) {
            map.projectSurfacePoint(this._coord, this._crs, this._altitude + this._nodeHeight, this._worldPosition);
            worldY = this._worldPosition.y;
        }
        else {
            worldY = (this._altitude + this._nodeHeight) * this._verticalScale(this._lonLatForScale());
        }
        if (!map.globe) {
            // Плоский режим: высота узла аддитивна, модель стоит вдоль мировой Y.
            worldY += this._nodeHeight * this._verticalScale(this._lonLatForScale());
        }
        // Позиция МЕША — локальная (объект лежит в worldGroup, который сам
        // смещается при панораме), а _worldPosition остаётся МИРОВОЙ.
        const wgPos = map.worldGroup ? map.worldGroup.position : null;
        this._object3D.position.set(surfacePoint.x - (wgPos ? wgPos.x : 0), worldY - (wgPos ? wgPos.y : 0), surfacePoint.z - (wgPos ? wgPos.z : 0));
        this._worldPosition.set(surfacePoint.x, worldY, surfacePoint.z);
        // На глобусе модель должна «стоять» вдоль МЕСТНОЙ нормали, а не мировой Y.
        if (map.globe && map.surface) {
            const crs = this._crsCode ? Projections.get(this._crsCode) : null;
            const ll = crs ? crs.toLonLat([this._coord[0], this._coord[1]])
                : [this._coord[0], this._coord[1]];
            if (ll && Number.isFinite(ll[0]) && Number.isFinite(ll[1])) {
                const n = map.getVec3().set(0, 0, 0);
                map.surface.normal(ll[0], ll[1], n);
                if (map.worldGroup)
                    n.transformDirection(map.worldGroup.matrixWorld);
                n.normalize();
                const up = map.getVec3().set(0, 1, 0);
                if (!this._surfaceQ)
                    this._surfaceQ = new THREE.Quaternion();
                // ВАЖНО: setFromUnitVectors даёт КРАТЧАЙШИЙ поворот, поэтому поворот
                // вокруг нормали (азимут объекта) произволен и зависит от долготы —
                // 3D-диаграммы и модели на глобусе оказывались «закручены» по-разному
                // в разных точках. Строим однозначный базис ENU: X — восток,
                // Y — нормаль, Z — юг (THREE смотрит по −Z).
                this._surfaceQ.setFromRotationMatrix(this._enuBasis(ll[0], ll[1], n, up));
                this._applyUserRotation();
            }
        }
        if (map.view.objectRenderDistanceFactor > 0) {
            const dist = map.camera.position.distanceTo(this._worldPosition);
            if (dist > map.maxObjectDistance) {
                this._applyHidden();
                this._isVisible = false;
                return;
            }
        }
        // Глобус: модель на обратной стороне Земли не показываем — ни меш,
        // ни подпись (TextManager ориентируется на isVisible()).
        if (map.globe && typeof map.isWorldPointOccluded === 'function'
            && map.isWorldPointOccluded(this._worldPosition)) {
            this._applyHidden();
            this._isVisible = false;
            return;
        }
        this._tempProjScreenMatrix.multiplyMatrices(map.camera.projectionMatrix, map.camera.matrixWorldInverse);
        this._tempFrustum.setFromProjectionMatrix(this._tempProjScreenMatrix);
        if (this._isModel) {
            this._tempBox.setFromObject(this._object3D);
        }
        else if (this._localBox) {
            this._object3D.updateWorldMatrix(true, false);
            this._tempBox.copy(this._localBox).applyMatrix4(this._object3D.matrixWorld);
        }
        else {
            this._applyHidden();
            this._isVisible = false;
            return;
        }
        if (!this._tempFrustum.intersectsBox(this._tempBox)) {
            this._applyHidden();
            this._isVisible = false;
            return;
        }
        this._object3D.visible = true;
        this._isVisible = true;
    }
    // =================================================================
    // TextManager-специфика Marker3D
    // =================================================================
    getTitleVerticalAlign() {
        switch (this._titlePlacement) {
            case 'bottom': return 'top';
            case 'left':
            case 'right': return 'center';
            case 'top':
            default: return 'bottom';
        }
    }
    getScreenPosition() {
        if (!this._isVisible || !this._object3D || !this._map)
            return null;
        const map = this._map;
        const canvas = map.renderer.domElement;
        if (!this._isModel && !this._localBox) {
            const localTop = map.getVec3().set(0, this._height * (1 - this._anchor[1]), 0);
            this._object3D.updateWorldMatrix(false, false);
            localTop.applyMatrix4(this._object3D.matrixWorld);
            const screenPos = map.getVec3().copy(localTop).project(map.camera);
            if (screenPos.z > 1 || Math.abs(screenPos.x) > 1 || Math.abs(screenPos.y) > 1)
                return null;
            return {
                x: (screenPos.x * 0.5 + 0.5) * canvas.clientWidth,
                y: (-screenPos.y * 0.5 + 0.5) * canvas.clientHeight,
            };
        }
        let box;
        if (this._isModel) {
            box = this._tempBox.setFromObject(this._object3D);
        }
        else {
            this._object3D.updateWorldMatrix(true, false);
            box = this._tempBox.copy(this._localBox).applyMatrix4(this._object3D.matrixWorld);
        }
        const corners = [];
        const { min, max } = box;
        for (let i = 0; i < 8; i++) {
            const corner = map.getVec3().set((i & 1) ? max.x : min.x, (i & 2) ? max.y : min.y, (i & 4) ? max.z : min.z);
            corner.project(map.camera);
            if (corner.z > 1 || corner.z < -1)
                continue;
            corners.push({
                x: (corner.x * 0.5 + 0.5) * canvas.clientWidth,
                y: (-corner.y * 0.5 + 0.5) * canvas.clientHeight,
            });
        }
        if (corners.length === 0)
            return null;
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const c of corners) {
            if (c.x < minX)
                minX = c.x;
            if (c.x > maxX)
                maxX = c.x;
            if (c.y < minY)
                minY = c.y;
            if (c.y > maxY)
                maxY = c.y;
        }
        const centerX = (minX + maxX) / 2;
        const centerY = (minY + maxY) / 2;
        switch (this._titlePlacement) {
            case 'bottom': return { x: centerX, y: maxY };
            case 'left': return { x: minX, y: centerY };
            case 'right': return { x: maxX, y: centerY };
            case 'top':
            default: return { x: centerX, y: minY };
        }
    }
    // =================================================================
    // PopupManager: точка привязки тултипа (не подписи!)
    // =================================================================
    /** Проецирует произвольную world-точку в экранные координаты. */
    _projectWorldPoint(map, canvas, x, y, z) {
        const v = map.getVec3().set(x, y, z);
        v.project(map.camera);
        if (v.z > 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1)
            return null;
        return {
            x: (v.x * 0.5 + 0.5) * canvas.clientWidth,
            y: (-v.y * 0.5 + 0.5) * canvas.clientHeight,
        };
    }
    /** Точка привязки тултипа — центр грани bbox (по умолчанию верхняя). */
    getPopupAnchor() {
        if (!this._isVisible || !this._object3D || !this._map)
            return null;
        const map = this._map;
        const canvas = map.renderer.domElement;
        let box;
        if (this._isModel) {
            box = this._tempBox.setFromObject(this._object3D);
        }
        else if (this._localBox) {
            this._object3D.updateWorldMatrix(true, false);
            box = this._tempBox.copy(this._localBox).applyMatrix4(this._object3D.matrixWorld);
        }
        else {
            return null;
        }
        const cx = (box.min.x + box.max.x) / 2;
        const cz = (box.min.z + box.max.z) / 2;
        const cy = (box.min.y + box.max.y) / 2;
        switch (this._titlePlacement) {
            case 'bottom': return this._projectWorldPoint(map, canvas, cx, box.min.y, cz);
            case 'left': return this._projectWorldPoint(map, canvas, box.min.x, cy, cz);
            case 'right': return this._projectWorldPoint(map, canvas, box.max.x, cy, cz);
            case 'top':
            default: return this._projectWorldPoint(map, canvas, cx, box.max.y, cz);
        }
    }
    // =================================================================
    // KrbMap#fitTo / getBounds
    // =================================================================
    getBounds(crs = 'EPSG:4326') {
        const src = this._crs
            ?? (this._crsCode ? Projections.get(this._crsCode) : Projections.get('EPSG:4326'));
        const dst = typeof crs === 'string' ? Projections.get(crs) : crs;
        if (!src || !dst)
            return null;
        let x, y;
        if (src === dst) {
            x = this._coord[0];
            y = this._coord[1];
        }
        else {
            const lonLat = src.toLonLat(this._coord);
            const conv = dst.fromLonLat(lonLat);
            x = conv[0];
            y = conv[1];
        }
        return [[x, y], [x, y]];
    }
}
// =====================================================================
// Экспортируемый конструктор примитивов (переиспользуется, например,
// в PathFollower.ts как «машинка» на маршруте). Логика идентична
// _createPrimitive() у Marker3D, но без инкапсуляции в SpatialObject:
// возвращает чистый THREE.Mesh — его можно вставить в чужую группу.
// =====================================================================
export function createPrimitiveMesh(opts = {}) {
    const { primitiveType = 'box', size = 1, color = 0x3388ff, depthTest = true, depthWrite = true, anchor = [0.5, 0, 0.5], } = opts;
    const [w, h, d] = normalizePrimitiveSizeForMesh(size);
    let geometry;
    switch (primitiveType) {
        case 'sphere': {
            geometry = new THREE.SphereGeometry(0.5, 32, 32);
            geometry.scale(w, h, d);
            break;
        }
        case 'cylinder': {
            geometry = new THREE.CylinderGeometry(0.5, 0.5, 1, 32);
            geometry.scale(w, h, d);
            break;
        }
        case 'cone': {
            geometry = new THREE.ConeGeometry(0.5, 1, 32);
            geometry.scale(w, h, d);
            break;
        }
        case 'box':
        default:
            geometry = new THREE.BoxGeometry(w, h, d);
            break;
    }
    const offX = (0.5 - anchor[0]) * w;
    const offY = (0.5 - anchor[1]) * h;
    const offZ = (0.5 - anchor[2]) * d;
    geometry.translate(offX, offY, offZ);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    const material = new THREE.MeshBasicMaterial({
        color,
        depthTest,
        depthWrite,
        transparent: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = MARKER_RENDER_ORDER;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
}
function normalizePrimitiveSizeForMesh(size) {
    if (size == null)
        return [1, 1, 1];
    if (typeof size === 'number')
        return [size, size, size];
    if (Array.isArray(size)) {
        switch (size.length) {
            case 1: return [size[0], size[0], size[0]];
            case 2: return [size[0], size[1], size[0]];
            case 3: return [size[0], size[1], size[2]];
        }
    }
    return [1, 1, 1];
}
