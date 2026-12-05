/**
 * Направленный 3D-вектор (ломаная со стрелкой) с опциональной анимацией.
 * @module Vector3D
 */
import { Projections } from './Projections.js';
import { SpatialObject } from './SpatialObject.js';
import { THREE, Line2, LineMaterial, LineGeometry, LineSegments2, LineSegmentsGeometry, } from './js_TP/tpb.js';
import { douglasPeuckerIndices, simplifyRingIndices } from './Simplify.js';
const CONE_RADIUS_RATIO = 0.35;
const FLOW_MAX_CONES = 50;
const MAX_DASH_SEGMENTS = 500;
const MAX_HEAD_CONES = 100;
const REBUILD_DEBOUNCE_MS = 60;
// =====================================================================
// Vector3D
// =====================================================================
export class Vector3D extends SpatialObject {
    // ── Данные ──
    _positions;
    _crsCode;
    _crs;
    // ── Оформление ── (altitude — в базе)
    _color;
    _width;
    _arrowSize;
    _arrowSizeMode;
    _opacity;
    _depthTest;
    _depthWrite;
    _heightScale;
    _altitudeMode;
    // ── Две подписи ──
    _titles;
    _pathRebuildListeners = new Set();
    _pathDestroyListeners = new Set();
    // ── Интерактив ──
    _unregisterInteraction = null;
    // ── 3D-объекты ──
    _group;
    _line = null;
    _material = null;
    _geometry = null;
    _cone = null;
    _lastSegLen = 0;
    _labels = [];
    _worldPoints = [];
    /** Глобус: lon/lat вершин (для пересчёта высот и точных позиций). */
    _vertexLonLat = [];
    // ── Анимации ──
    _animList = [];
    _animPolyline = null;
    _lastUpdateTime = 0;
    // ── clampToGround ──
    _lastSurfaceUpdateTime = 0;
    _lastWorldGroupPos;
    // ── LOD ──
    _simplify = true;
    _simplifyTolerance = 0.5;
    _simplifyZoomBucket = 1;
    _simplifyCache = new Map();
    _simplifiedPoints = [];
    _currentSimplifyBucket = -1;
    _pendingBucket = -1;
    _rebuildTimer = null;
    _pendingRebuild = false;
    // ── Кэши / перфоманс ──
    _positionsDirty = true;
    _bsCache = null;
    /**
     * Локальный origin геометрии. Line2 / LineSegments2 хранят вершины во
     * Float32 — абсолютные world-координаты (~1e9) теряют точность,
     * соседние вершины после DP-упрощения на высоком зуме коллапсируют
     * в одну → NaN в шейдере. Считаем origin один раз от ПОЛНОГО набора.
     */
    _localOrigin = new THREE.Vector3(0, 0, 0);
    _localOriginValid = false;
    // ── Временные ──
    _tempVecA;
    _tempVecB;
    _Y_AXIS;
    constructor(options) {
        super();
        if (options.zoomInterpolate)
            this.setZoomInterpolations(options.zoomInterpolate);
        this._titleCaps = options.titleCaps ?? null;
        this._properties = options.properties ?? {};
        this._userData = options.userData ?? {};
        if (!options.positions || options.positions.length < 2) {
            throw new Error('Vector3D: options.positions required, at least 2 points');
        }
        this._positions = options.positions;
        this._crsCode = options.crs ?? null;
        this._crs = this._crsCode ? Projections.get(this._crsCode) : null;
        this._color = options.color ?? '#3388ff';
        this._width = options.width ?? 2;
        this._arrowSize = options.size ?? options.arrowSize ?? 10;
        this._arrowSizeMode = (options.sizeMode ?? options.arrowSizeMode) === 'world' ? 'world' : 'px';
        this._opacity = options.opacity ?? 1;
        this._depthTest = options.depthTest ?? false;
        this._depthWrite = options.depthWrite ?? this._depthTest;
        this._minZoom = options.minZoom ?? -Infinity;
        this._maxZoom = options.maxZoom ?? Infinity;
        this._heightScale = options.heightScale ?? 1;
        this._altitude = options.altitude ?? options.altitudeOffset ?? 0;
        this._altitudeMode = options.altitudeMode ?? 'absolute';
        this._simplify = options.simplify ?? true;
        this._simplifyTolerance = options.simplifyTolerance ?? 0.5;
        this._simplifyZoomBucket = options.simplifyZoomBucket ?? 1;
        this._titles = {
            start: this._parseTitleOptions(options, 'start'),
            end: this._parseTitleOptions(options, 'end'),
        };
        this._tooltipText = options.tooltip ?? '';
        this._onClick = options.onClick ?? null;
        this._onHover = options.onHover ?? null;
        this._group = new THREE.Group();
        this._tempVecA = new THREE.Vector3();
        this._tempVecB = new THREE.Vector3();
        this._Y_AXIS = new THREE.Vector3(0, 1, 0);
        this._lastWorldGroupPos = new THREE.Vector3();
        this._parseAnimationsInto(options.animation);
    }
    // =================================================================
    // Хуки SpatialObject
    // =================================================================
    _onAttached(map) {
        this._crs = this._crsCode ? Projections.get(this._crsCode) : map.inputCRS;
        this._recomputeWorldPoints();
        if (this._worldPoints.length < 2)
            return;
        this._localOriginValid = false;
        this._ensureLocalOrigin();
        this._simplifyCache.clear();
        this._currentSimplifyBucket = -1;
        this._pendingBucket = -1;
        this._pendingRebuild = false;
        if (this._rebuildTimer) {
            clearTimeout(this._rebuildTimer);
            this._rebuildTimer = null;
        }
        const initialBucket = this._simplify
            ? Math.floor(map.currentDiscreteZoom / this._simplifyZoomBucket)
            : -1;
        this._doRebuildForBucket(initialBucket);
        this._buildLine(map);
        this._buildStaticCone();
        if (this._animList.length)
            this._setupAnimations(map);
        map.worldGroup.add(this._group);
        this._registerInteraction(map);
        this._attachLabels(map);
        this._lastWorldGroupPos.copy(map.worldGroup.position);
        this._lastSurfaceUpdateTime = 0;
        this._lastUpdateTime = 0;
        this._positionsDirty = true;
    }
    _teardown() {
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
        if (this._map?.textManager) {
            for (const { handle } of this._labels) {
                this._map.textManager.removeLabel(handle);
            }
        }
        this._labels = [];
        this._teardownAnimations();
        if (this._group.parent)
            this._group.parent.remove(this._group);
        for (const child of [...this._group.children]) {
            if (child.geometry && typeof child.geometry.dispose === 'function') {
                child.geometry.dispose();
            }
            if (child.material) {
                const mats = Array.isArray(child.material) ? child.material : [child.material];
                for (const m of mats)
                    if (m && typeof m.dispose === 'function')
                        m.dispose();
            }
            this._group.remove(child);
        }
        this._line = null;
        this._material = null;
        this._geometry = null;
        this._cone = null;
        this._lastSegLen = 0;
        this._lastUpdateTime = 0;
        this._lastSurfaceUpdateTime = 0;
        this._crs = null;
        this._worldPoints = [];
        this._simplifiedPoints = [];
        this._simplifyCache.clear();
        this._currentSimplifyBucket = -1;
        this._localOriginValid = false;
        this._positionsDirty = true;
        this._bsCache = null;
        this._animPolyline = null;
        for (const cb of this._pathDestroyListeners)
            cb();
    }
    _applyHidden() {
        if (this._group)
            this._group.visible = false;
    }
    _onTooltipChanged() {
        if (this._map)
            this._registerInteraction(this._map);
    }
    _onAltitudeChanged() {
        if (!this._map) {
            this._positionsDirty = true;
            return;
        }
        this._recomputeWorldPoints();
        this._localOriginValid = false;
        this._ensureLocalOrigin();
        this._invalidateGeometryAndAnimations();
    }
    getLabelType() { return 'point'; }
    /** Точки в локальных координатах worldGroup. Считать immutable. */
    getPathPoints() {
        return this._worldPoints;
    }
    getPathLength() {
        return this._animPolyline?.total ?? 0;
    }
    /** Публичная обёртка над `_getPointAtT`. */
    samplePathAt(t, outPos, outTangent) {
        return this._getPointAtT(t, outPos, outTangent);
    }
    onPathRebuild(cb) {
        this._pathRebuildListeners.add(cb);
        return () => this._pathRebuildListeners.delete(cb);
    }
    onPathDestroy(cb) {
        this._pathDestroyListeners.add(cb);
        return () => this._pathDestroyListeners.delete(cb);
    }
    _emitPathDestroy() {
        if (this._pathDestroyListeners.size === 0)
            return;
        const cbs = [...this._pathDestroyListeners];
        this._pathDestroyListeners.clear();
        for (const cb of cbs) {
            try {
                cb();
            }
            catch (e) {
                console.error('[Vector3D] pathDestroy listener threw', e);
            }
        }
    }
    _emitPathRebuild() {
        if (this._pathRebuildListeners.size === 0)
            return;
        for (const cb of [...this._pathRebuildListeners]) {
            try {
                cb();
            }
            catch (e) {
                console.error('[Vector3D] pathRebuild listener threw', e);
            }
        }
    }
    // =================================================================
    // Подписи: start/end через фасады
    // =================================================================
    setTitle(text) { return this.setTitleStart(text); }
    getText() { return this._titles.start.text; }
    getTextStyle() {
        return Object.assign({
            fontFamily: 'sans-serif',
            color: '#ffffff',
            fontSize: '12px',
            fontWeight: 'bold',
            textShadow: '1px 1px 2px rgba(0,0,0,0.9), -1px -1px 2px rgba(0,0,0,0.9)',
        }, this._titles.start.style);
    }
    getTextZoomBounds() {
        return { min: this._titles.start.minZoom, max: this._titles.start.maxZoom };
    }
    getTitleAlign() { return this._titles.start.align; }
    getTitleVerticalAlign() { return this._titles.start.verticalAlign; }
    getTitleOffset() { return this._titles.start.offset; }
    getAllowOverflow() { return this._titles.start.allowOverflow; }
    getPriority() { return this._titles.start.priority; }
    getScreenPosition() {
        return this._getScreenPositionAt('start');
    }
    _parseTitleOptions(options, role) {
        const isStart = role === 'start';
        const sfx = isStart ? 'Start' : 'End';
        const placement = options.titlePlacement;
        let text;
        if (isStart) {
            text = options.titleStart ?? (placement === 'end' ? '' : (options.title ?? ''));
        }
        else {
            text = options.titleEnd ?? (placement === 'end' ? (options.title ?? '') : '');
        }
        const pick = (common, specific, def) => options[specific] ?? options[common] ?? def;
        return {
            text,
            style: pick('titleStyle', `title${sfx}Style`, {}),
            minZoom: pick('titleMinZoom', `title${sfx}MinZoom`, -Infinity),
            maxZoom: pick('titleMaxZoom', `title${sfx}MaxZoom`, Infinity),
            align: pick('titleAlign', `title${sfx}Align`, 'center'),
            verticalAlign: pick('titleVerticalAlign', `title${sfx}VerticalAlign`, isStart ? 'bottom' : 'top'),
            offset: pick('titleOffset', `title${sfx}Offset`, isStart ? [0, -10] : [0, 10]),
            allowOverflow: pick('titleAllowOverflow', `title${sfx}AllowOverflow`, false),
            priority: pick('titlePriority', `title${sfx}Priority`, 0),
        };
    }
    _makeLabelFacade(role) {
        const v = this;
        const t = () => v._titles[role];
        return {
            getText: () => t().text,
            getTextStyle: () => Object.assign({
                fontFamily: 'sans-serif',
                color: '#ffffff',
                fontSize: '12px',
                fontWeight: 'bold',
                textShadow: '1px 1px 2px rgba(0,0,0,0.9), -1px -1px 2px rgba(0,0,0,0.9)',
            }, t().style),
            getTextZoomBounds: () => ({ min: t().minZoom, max: t().maxZoom }),
            getLabelType: () => 'point',
            isVisible: () => {
                if (!v._layer || !v._layer.visible)
                    return false;
                if (!v._map)
                    return false;
                const z = v._map.continuousZoom;
                return z >= t().minZoom && z <= t().maxZoom;
            },
            getScreenPosition: () => v._getScreenPositionAt(role),
            getTitleAlign: () => t().align,
            getTitleVerticalAlign: () => t().verticalAlign,
            getTitleOffset: () => t().offset,
            getAllowOverflow: () => t().allowOverflow,
            getPriority: () => t().priority,
        };
    }
    _getScreenPositionAt(role) {
        if (!this._map || this._worldPoints.length < 2)
            return null;
        const pt = role === 'end'
            ? this._worldPoints[this._worldPoints.length - 1]
            : this._worldPoints[0];
        const map = this._map;
        const wgPos = map.worldGroup.position;
        const vec = map.getVec3().set(pt[0] + wgPos.x, pt[1] + wgPos.y, pt[2] + wgPos.z);
        vec.project(map.camera);
        if (vec.z > 1)
            return null;
        const canvas = map.renderer.domElement;
        return {
            x: (vec.x * 0.5 + 0.5) * canvas.clientWidth,
            y: (-vec.y * 0.5 + 0.5) * canvas.clientHeight,
        };
    }
    setTitleStart(text) { return this._setTitleText('start', text ?? ''); }
    setTitleEnd(text) { return this._setTitleText('end', text ?? ''); }
    getTitleStart() { return this._titles.start.text; }
    getTitleEnd() { return this._titles.end.text; }
    _setTitleText(role, text) {
        this._titles[role].text = text;
        const tm = this._map?.textManager;
        if (!tm)
            return this;
        const entry = this._labels.find(l => l.role === role);
        if (entry) {
            if (text) {
                if (typeof tm.updateLabel === 'function')
                    tm.updateLabel(entry.handle);
            }
            else {
                tm.removeLabel(entry.handle);
                this._labels = this._labels.filter(l => l !== entry);
            }
        }
        else if (text) {
            const facade = this._makeLabelFacade(role);
            const handle = tm.addLabel(facade);
            this._labels.push({ role, handle, facade });
        }
        return this;
    }
    _attachLabels(map) {
        if (!map.textManager)
            return;
        for (const role of ['start', 'end']) {
            const title = this._titles[role];
            if (!title.text)
                continue;
            const facade = this._makeLabelFacade(role);
            const handle = map.textManager.addLabel(facade);
            this._labels.push({ role, handle, facade });
        }
    }
    // =================================================================
    // Разбор анимаций
    // =================================================================
    _parseAnimationsInto(anim) {
        this._animList = [];
        if (!anim)
            return;
        const arr = Array.isArray(anim) ? anim : [anim];
        for (const a of arr) {
            const cfg = this._parseOneAnimation(a);
            if (cfg)
                this._animList.push({ config: cfg, time: 0 });
        }
    }
    _parseOneAnimation(anim) {
        if (!anim)
            return null;
        const src = (typeof anim === 'string') ? { type: anim } : anim;
        const type = src.type ?? 'none';
        if (type === 'none')
            return null;
        const base = {
            type,
            period: src.period ?? 3,
            speed: src.speed ?? 1,
            paused: src.paused ?? false,
            reverse: src.reverse ?? false,
            fadeRatio: Math.min(0.5, Math.max(0, src.fadeRatio ?? 0)),
            color: src.color ?? null,
            size: src.size ?? null,
            sizeMode: src.sizeMode ?? null,
            opacity: src.opacity ?? null,
        };
        if (type === 'movingArrow') {
            base.easing = src.easing ?? 'sine';
            base.hideStaticArrow = src.hideStaticArrow ?? true;
        }
        if (type === 'flowArrows') {
            base.count = src.count ?? 3;
            base.spacing = src.spacing ?? null;
            base.hideStaticArrow = src.hideStaticArrow ?? true;
        }
        if (type === 'pulse') {
            base.minScale = src.minScale ?? 0.4;
            base.maxScale = src.maxScale ?? 1.2;
            base.easing = src.easing ?? 'sine';
            base.hideStaticArrow = src.hideStaticArrow ?? false;
        }
        if (type === 'part') {
            base.mode = src.mode ?? 'extend';
            let defaultEasing;
            switch (base.mode) {
                case 'dash':
                    defaultEasing = 'linear';
                    break;
                case 'extend':
                    defaultEasing = 'linear';
                    break;
                case 'boomerang':
                    defaultEasing = 'easeInOut';
                    break;
                case 'center':
                default:
                    defaultEasing = 'sine';
                    break;
            }
            base.easing = src.easing ?? defaultEasing;
            base.dashLength = src.dashLength ?? 20;
            base.dashLengthMode = src.dashLengthMode ?? 'world';
            base.gapRatio = src.gapRatio ?? 1;
            base.offsetStep = src.offsetStep ?? 1;
            base.headCone = src.headCone ?? false;
            base.headConeSize = src.headConeSize ?? null;
            base.headConeColor = src.headConeColor ?? null;
            base.width = src.width ?? null;
            base.hideBaseLine = src.hideBaseLine ?? true;
            base.fadeEdges = src.fadeEdges ?? false;
            base.hideStaticArrow = src.hideStaticArrow ?? true;
        }
        return base;
    }
    _applyEasing(easing, phase) {
        if (easing === 'linear')
            return phase;
        if (easing === 'easeIn')
            return phase * phase;
        if (easing === 'easeOut')
            return 1 - (1 - phase) * (1 - phase);
        if (easing === 'easeInOut') {
            return phase < 0.5 ? 2 * phase * phase : 1 - 2 * (1 - phase) * (1 - phase);
        }
        return 0.5 - 0.5 * Math.cos(phase * Math.PI * 2);
    }
    // =================================================================
    // Путь анимации — ВСЕГДА полный (не-LOD)
    // =================================================================
    _computePolylineData() {
        const pts = this._worldPoints;
        if (!pts || pts.length < 2)
            return null;
        const lengths = [0];
        let total = 0;
        for (let i = 1; i < pts.length; i++) {
            const dx = pts[i][0] - pts[i - 1][0];
            const dy = pts[i][1] - pts[i - 1][1];
            const dz = pts[i][2] - pts[i - 1][2];
            total += Math.sqrt(dx * dx + dy * dy + dz * dz);
            lengths.push(total);
        }
        if (total <= 0)
            return null;
        return { lengths, total };
    }
    _getPointAtT(t, outPos, outTangent) {
        const poly = this._animPolyline;
        if (!poly || poly.total <= 0)
            return false;
        const len = (((t % 1) + 1) % 1) * poly.total;
        let i = 1;
        while (i < poly.lengths.length && poly.lengths[i] < len)
            i++;
        if (i >= poly.lengths.length)
            i = poly.lengths.length - 1;
        const segStart = poly.lengths[i - 1];
        const segLen = poly.lengths[i] - segStart;
        const localT = segLen > 0 ? (len - segStart) / segLen : 0;
        const p0 = this._worldPoints[i - 1];
        const p1 = this._worldPoints[i];
        outPos.set(p0[0] + (p1[0] - p0[0]) * localT, p0[1] + (p1[1] - p0[1]) * localT, p0[2] + (p1[2] - p0[2]) * localT);
        outTangent.set(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
        if (outTangent.lengthSq() < 1e-12)
            outTangent.set(0, 1, 0);
        else
            outTangent.normalize();
        return true;
    }
    _emitRangeSegments(t0, t1, out) {
        const poly = this._animPolyline;
        if (!poly)
            return;
        const L = poly.total;
        const a = Math.max(0, Math.min(1, t0)) * L;
        const b = Math.max(0, Math.min(1, t1)) * L;
        if (b <= a)
            return;
        let i = 1;
        while (i < poly.lengths.length && poly.lengths[i] <= a)
            i++;
        if (i >= poly.lengths.length)
            return;
        while (i < poly.lengths.length && poly.lengths[i - 1] < b) {
            const segStart = poly.lengths[i - 1];
            const segEnd = poly.lengths[i];
            const segLen = segEnd - segStart;
            if (segLen <= 0) {
                i++;
                continue;
            }
            const u0 = Math.max(0, (a - segStart) / segLen);
            const u1 = Math.min(1, (b - segStart) / segLen);
            if (u1 > u0) {
                const pA = this._worldPoints[i - 1];
                const pB = this._worldPoints[i];
                out.push(pA[0] + (pB[0] - pA[0]) * u0, pA[1] + (pB[1] - pA[1]) * u0, pA[2] + (pB[2] - pA[2]) * u0, pA[0] + (pB[0] - pA[0]) * u1, pA[1] + (pB[1] - pA[1]) * u1, pA[2] + (pB[2] - pA[2]) * u1);
            }
            i++;
        }
    }
    // =================================================================
    // LOD
    // =================================================================
    _worldPerPixel(z) {
        return this._map.WORLD_SIZE / (Math.pow(2, z) * this._map.TILE_PIXELS);
    }
    _getSimplifiedData(bucket) {
        if (!this._simplify || !this._map || bucket < 0)
            return this._worldPoints;
        const hit = this._simplifyCache.get(bucket);
        if (hit)
            return hit;
        const pts = this._worldPoints;
        const n = pts.length;
        if (n < 3) {
            this._simplifyCache.set(bucket, pts);
            return pts;
        }
        const z = bucket * this._simplifyZoomBucket;
        const tolWorld = this._worldPerPixel(z) * this._simplifyTolerance;
        const pts2D = new Array(n);
        for (let i = 0; i < n; i++)
            pts2D[i] = [pts[i][0], pts[i][2]];
        const isClosed = n >= 4 &&
            pts2D[0][0] === pts2D[n - 1][0] &&
            pts2D[0][1] === pts2D[n - 1][1];
        const keptIdx = isClosed
            ? simplifyRingIndices(pts2D, tolWorld)
            : douglasPeuckerIndices(pts2D, tolWorld);
        if ((isClosed && keptIdx.length < 3) || keptIdx.length < 2 || keptIdx.length === n) {
            this._simplifyCache.set(bucket, pts);
            return pts;
        }
        const simplified = new Array(keptIdx.length);
        for (let k = 0; k < keptIdx.length; k++)
            simplified[k] = pts[keptIdx[k]];
        this._simplifyCache.set(bucket, simplified);
        return simplified;
    }
    _doRebuildForBucket(bucket, data) {
        if (!this._map)
            return;
        this._pendingRebuild = false;
        this._currentSimplifyBucket = bucket;
        this._ensureLocalOrigin();
        const resolved = data ?? this._getSimplifiedData(bucket);
        this._simplifiedPoints = resolved;
        this._positionsDirty = true;
        this._bsCache = null;
    }
    _onSimplifyBucketChange(bucket) {
        if (bucket === this._currentSimplifyBucket)
            return;
        const prevCount = this._simplifiedPoints.length;
        const data = this._getSimplifiedData(bucket);
        if (prevCount > 0 && data.length === prevCount && this._currentSimplifyBucket >= 0) {
            this._currentSimplifyBucket = bucket;
            return;
        }
        if (!this._isVisible) {
            this._pendingRebuild = true;
            return;
        }
        this._doRebuildForBucket(bucket, data);
    }
    _scheduleBucketChange(bucket) {
        if (this._rebuildTimer) {
            this._pendingBucket = bucket;
            return;
        }
        this._pendingBucket = bucket;
        this._rebuildTimer = setTimeout(() => {
            this._rebuildTimer = null;
            if (!this._map)
                return;
            const b = this._pendingBucket;
            this._pendingBucket = -1;
            if (b >= 0 && b !== this._currentSimplifyBucket)
                this._onSimplifyBucketChange(b);
        }, REBUILD_DEBOUNCE_MS);
    }
    _applySimplification(zoom) {
        if (!this._simplify || !this._map)
            return;
        const bucket = Math.floor(zoom / this._simplifyZoomBucket);
        if (bucket === this._currentSimplifyBucket)
            return;
        if (this._map._zoomActive || this._map._cameraAnimation) {
            this._scheduleBucketChange(bucket);
            return;
        }
        this._doRebuildForBucket(bucket);
    }
    // =================================================================
    // Локальный origin
    // =================================================================
    _ensureLocalOrigin() {
        if (this._localOriginValid)
            return;
        const pts = this._worldPoints;
        if (!pts.length) {
            this._localOrigin.set(0, 0, 0);
            this._localOriginValid = true;
            return;
        }
        let sx = 0, sy = 0, sz = 0;
        for (let i = 0; i < pts.length; i++) {
            sx += pts[i][0];
            sy += pts[i][1];
            sz += pts[i][2];
        }
        // Глобус: точки лежат на сфере, Y у них большой и меняется —
        // origin должен быть центром всех трёх осей (точность Float32).
        // На плоскости Y ≈ высоте узла, сохраняем прежнее поведение (0).
        const oy = this._map?.globe ? sy / pts.length : 0;
        this._localOrigin.set(sx / pts.length, oy, sz / pts.length);
        this._localOriginValid = true;
    }
    // =================================================================
    // Интерактив
    // =================================================================
    _registerInteraction(map) {
        if (!map.interaction)
            return;
        if (this._unregisterInteraction) {
            this._unregisterInteraction();
            this._unregisterInteraction = null;
        }
        if (!this._onClick && !this._onHover && !this._tooltipText)
            return;
        this._unregisterInteraction = map.interaction.register(this, {
            getMeshes: () => {
                const meshes = [];
                if (this._line && this._line.visible)
                    meshes.push(this._line);
                if (this._cone && this._cone.visible)
                    meshes.push(this._cone);
                for (const anim of this._animList) {
                    if (anim.config.type === 'flowArrows' && anim.cones) {
                        for (const c of anim.cones)
                            if (c.visible)
                                meshes.push(c);
                    }
                    if (anim.config.type === 'movingArrow' && anim.cone && anim.cone.visible) {
                        meshes.push(anim.cone);
                    }
                    if (anim.config.type === 'part' && anim.headConePool) {
                        for (const c of anim.headConePool)
                            if (c.visible)
                                meshes.push(c);
                    }
                }
                return meshes;
            },
            getBoundingSphere: () => {
                if (this._worldPoints.length < 2)
                    return null;
                let c = this._bsCache;
                if (!c) {
                    let minX = Infinity, minY = Infinity, minZ = Infinity;
                    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
                    for (const p of this._worldPoints) {
                        if (p[0] < minX)
                            minX = p[0];
                        if (p[0] > maxX)
                            maxX = p[0];
                        if (p[1] < minY)
                            minY = p[1];
                        if (p[1] > maxY)
                            maxY = p[1];
                        if (p[2] < minZ)
                            minZ = p[2];
                        if (p[2] > maxZ)
                            maxZ = p[2];
                    }
                    if (!isFinite(minX))
                        return null;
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
            onClick: this._onClick || null,
            onHover: this._onHover || null,
            getTooltip: this._tooltipText ? () => this._tooltipText : null,
            isVisible: () => this._isVisible,
        });
    }
    // =================================================================
    // Setup / teardown анимаций
    // =================================================================
    _setupAnimations(map) {
        this._animPolyline = this._computePolylineData();
        this._emitPathRebuild();
        if (!this._animPolyline)
            return;
        for (const anim of this._animList) {
            anim.time = 0;
            this._setupOneAnimation(anim, map);
        }
        if (this._cone) {
            const hide = this._animList.some(a => a.config.hideStaticArrow);
            if (hide)
                this._cone.visible = false;
        }
    }
    _setupOneAnimation(anim, map) {
        const o = anim.config;
        if (o.type === 'movingArrow') {
            const geo = new THREE.ConeGeometry(CONE_RADIUS_RATIO, 1, 12);
            geo.translate(0, 0.5, 0);
            const opacity = o.opacity ?? this._opacity;
            const mat = new THREE.MeshBasicMaterial({
                color: o.color ?? this._color,
                opacity,
                transparent: opacity < 1,
                depthTest: this._depthTest,
                depthWrite: this._depthWrite,
            });
            const cone = new THREE.Mesh(geo, mat);
            cone.renderOrder = 999;
            cone.visible = false;
            this._group.add(cone);
            anim.cone = cone;
        }
        if (o.type === 'flowArrows') {
            const group = new THREE.Group();
            this._group.add(group);
            anim.group = group;
            anim.cones = [];
            let count = o.count;
            if (o.spacing != null && o.spacing > 0 && this._animPolyline && this._animPolyline.total > 0) {
                count = Math.round(this._animPolyline.total / o.spacing);
            }
            count = Math.max(1, Math.min(FLOW_MAX_CONES, count));
            const color = o.color ?? this._color;
            const opacity = o.opacity ?? this._opacity;
            for (let i = 0; i < count; i++) {
                const g = new THREE.ConeGeometry(CONE_RADIUS_RATIO, 1, 12);
                g.translate(0, 0.5, 0);
                const m = new THREE.MeshBasicMaterial({
                    color, opacity,
                    transparent: opacity < 1,
                    depthTest: this._depthTest,
                    depthWrite: this._depthWrite,
                });
                const c = new THREE.Mesh(g, m);
                c.renderOrder = 999;
                group.add(c);
                anim.cones.push(c);
            }
        }
        if (o.type === 'part') {
            const geo = new LineSegmentsGeometry();
            geo.setPositions(new Float32Array(0));
            const opacity = o.opacity ?? this._opacity;
            const mat = new LineMaterial({
                color: o.color ?? this._color,
                linewidth: o.width ?? this._width,
                opacity,
                transparent: opacity < 1,
                depthTest: this._depthTest,
                depthWrite: this._depthWrite,
                resolution: new THREE.Vector2(map.renderer.domElement.width, map.renderer.domElement.height),
            });
            const overlay = new LineSegments2(geo, mat);
            overlay.renderOrder = 999;
            overlay.visible = false;
            overlay.frustumCulled = false;
            overlay.position.copy(this._localOrigin);
            this._group.add(overlay);
            anim.overlay = overlay;
            anim.overlayGeo = geo;
            anim.overlayMat = mat;
            if (o.hideBaseLine && this._line)
                this._line.visible = false;
            if (o.headCone) {
                anim.headConeGroup = new THREE.Group();
                this._group.add(anim.headConeGroup);
                anim.headConePool = [];
            }
        }
    }
    _teardownAnimations() {
        for (const anim of this._animList) {
            const o = anim.config;
            if (o.type === 'movingArrow' && anim.cone) {
                anim.cone.geometry.dispose();
                anim.cone.material.dispose();
                if (anim.cone.parent)
                    anim.cone.parent.remove(anim.cone);
                anim.cone = undefined;
            }
            if (o.type === 'flowArrows' && anim.group) {
                for (const c of anim.cones || []) {
                    c.geometry.dispose();
                    c.material.dispose();
                }
                if (anim.group.parent)
                    anim.group.parent.remove(anim.group);
                anim.group = undefined;
                anim.cones = undefined;
            }
            if (o.type === 'part') {
                if (anim.overlay) {
                    anim.overlay.geometry.dispose();
                    anim.overlay.material.dispose();
                    if (anim.overlay.parent)
                        anim.overlay.parent.remove(anim.overlay);
                    anim.overlay = undefined;
                    anim.overlayGeo = undefined;
                    anim.overlayMat = undefined;
                }
                if (anim.headConeGroup) {
                    for (const c of anim.headConePool || []) {
                        c.geometry.dispose();
                        c.material.dispose();
                    }
                    if (anim.headConeGroup.parent) {
                        anim.headConeGroup.parent.remove(anim.headConeGroup);
                    }
                    anim.headConeGroup = undefined;
                    anim.headConePool = undefined;
                }
                if (o.hideBaseLine && this._line)
                    this._line.visible = true;
            }
        }
        this._animPolyline = null;
        if (this._cone) {
            this._cone.visible = true;
            this._cone.material.opacity = this._opacity;
            this._cone.material.transparent = this._opacity < 1;
            if (this._map && this._worldPoints.length >= 2) {
                this._resetStaticConePosition();
            }
        }
    }
    // =================================================================
    // Шаг анимаций
    // =================================================================
    _stepAllAnimations(map, deltaTime) {
        for (const anim of this._animList) {
            const o = anim.config;
            if (!o.paused)
                anim.time += deltaTime * o.speed;
            const period = Math.max(0.05, o.period);
            let phase = (anim.time / period) % 1;
            if (phase < 0)
                phase += 1;
            if (o.type === 'movingArrow')
                this._stepMovingArrow(anim, map, phase);
            else if (o.type === 'flowArrows')
                this._stepFlowArrows(anim, map, phase);
            else if (o.type === 'pulse')
                this._stepPulse(anim, map, phase);
            else if (o.type === 'part')
                this._stepPart(anim, map, phase);
        }
    }
    _stepMovingArrow(anim, map, phase) {
        const o = anim.config;
        if (!anim.cone)
            return;
        anim.cone.visible = true;
        const t = o.reverse ? 1 - phase : phase;
        if (!this._getPointAtT(t, this._tempVecA, this._tempVecB))
            return;
        anim.cone.position.copy(this._tempVecA);
        if (o.reverse)
            this._tempVecB.negate();
        anim.cone.quaternion.setFromUnitVectors(this._Y_AXIS, this._tempVecB);
        const baseOpacity = o.opacity ?? this._opacity;
        let finalOpacity = baseOpacity;
        if (o.fadeRatio > 0) {
            const edge = Math.min(t, 1 - t) / o.fadeRatio;
            finalOpacity = baseOpacity * Math.max(0, Math.min(1, edge));
        }
        anim.cone.material.opacity = finalOpacity;
        anim.cone.material.transparent = finalOpacity < 1;
        this._applyConeScale(map, anim.cone, o.size, o.sizeMode);
    }
    _stepFlowArrows(anim, map, phase) {
        if (!anim.cones || !anim.cones.length)
            return;
        const o = anim.config;
        const n = anim.cones.length;
        const baseOpacity = o.opacity ?? this._opacity;
        for (let i = 0; i < n; i++) {
            const cone = anim.cones[i];
            let t = (phase + i / n) % 1;
            if (o.reverse)
                t = 1 - t;
            if (!this._getPointAtT(t, this._tempVecA, this._tempVecB)) {
                cone.visible = false;
                continue;
            }
            cone.visible = true;
            cone.position.copy(this._tempVecA);
            if (o.reverse)
                this._tempVecB.negate();
            cone.quaternion.setFromUnitVectors(this._Y_AXIS, this._tempVecB);
            let finalOpacity = baseOpacity;
            if (o.fadeRatio > 0) {
                const edge = Math.min(t, 1 - t) / o.fadeRatio;
                finalOpacity = baseOpacity * Math.max(0, Math.min(1, edge));
            }
            cone.material.opacity = finalOpacity;
            cone.material.transparent = finalOpacity < 1;
            this._applyConeScale(map, cone, o.size, o.sizeMode);
        }
    }
    _stepPulse(anim, map, phase) {
        const o = anim.config;
        if (!this._cone || !this._cone.visible)
            return;
        let s;
        if (o.easing === 'linear') {
            s = phase < 0.5 ? phase * 2 : 2 - phase * 2;
        }
        else if (o.easing === 'sine' || !o.easing) {
            s = 0.5 - 0.5 * Math.cos(phase * Math.PI * 2);
        }
        else {
            const tri = 1 - Math.abs(2 * phase - 1);
            s = this._applyEasing(o.easing, tri);
        }
        const mult = o.minScale + (o.maxScale - o.minScale) * s;
        const base = o.size ?? this._arrowSize;
        this._applyConeScale(map, this._cone, base * mult, o.sizeMode);
    }
    _stepPart(anim, map, phase) {
        const o = anim.config;
        if (!anim.overlay)
            return;
        let ranges = [];
        if (o.mode === 'extend') {
            const f = this._applyEasing(o.easing, phase);
            ranges = [o.reverse ? [1 - f, 1] : [0, f]];
        }
        else if (o.mode === 'center') {
            const f = this._applyEasing(o.easing, phase);
            ranges = [[0.5 - f / 2, 0.5 + f / 2]];
        }
        else if (o.mode === 'boomerang') {
            const tri = 1 - Math.abs(2 * phase - 1);
            const f = this._applyEasing(o.easing, tri);
            ranges = [o.reverse ? [1 - f, 1] : [0, f]];
        }
        else if (o.mode === 'dash') {
            const f = this._applyEasing(o.easing, phase);
            ranges = this._computeDashRanges(o, f);
        }
        ranges = ranges.filter(([a, b]) => b > a);
        this._rebuildOverlay(anim, map, ranges);
        if (o.headCone)
            this._rebuildHeadCones(anim, map, ranges);
    }
    _computeDashRanges(o, phase) {
        if (!this._animPolyline)
            return [];
        const L = this._animPolyline.total;
        const dashLen = o.dashLengthMode === 'fraction' ? o.dashLength * L : o.dashLength;
        const gapLen = dashLen * (o.gapRatio ?? 1);
        const step = dashLen + gapLen;
        if (step <= 0)
            return [];
        const count = Math.min(MAX_DASH_SEGMENTS, Math.ceil(L / step) + 2);
        let shift = phase * step * (o.offsetStep ?? 1);
        if (o.reverse)
            shift = -shift;
        const ranges = [];
        for (let i = -1; i < count; i++) {
            const startLen = i * step + shift;
            const endLen = startLen + dashLen;
            const cs = Math.max(0, startLen);
            const ce = Math.min(L, endLen);
            if (ce > cs)
                ranges.push([cs / L, ce / L]);
        }
        return ranges;
    }
    _rebuildOverlay(anim, map, ranges) {
        const positions = [];
        for (const [t0, t1] of ranges) {
            this._emitRangeSegments(t0, t1, positions);
            if (positions.length / 6 > MAX_DASH_SEGMENTS)
                break;
        }
        if (positions.length === 0) {
            anim.overlay.visible = false;
            return;
        }
        // Сдвигаем в локальный origin (Float32-стабильность LineSegments2).
        this._ensureLocalOrigin();
        const ox = this._localOrigin.x;
        const oy = this._localOrigin.y;
        const oz = this._localOrigin.z;
        for (let i = 0; i < positions.length; i += 3) {
            positions[i] -= ox;
            positions[i + 1] -= oy;
            positions[i + 2] -= oz;
        }
        anim.overlay.position.copy(this._localOrigin);
        const instanceCount = positions.length / 6;
        anim.overlayGeo.setPositions(positions);
        anim.overlayGeo._maxInstanceCount = undefined;
        anim.overlayGeo.instanceCount = instanceCount;
        anim.overlayGeo.computeBoundingSphere();
        anim.overlay.visible = true;
    }
    _rebuildHeadCones(anim, map, ranges) {
        if (!anim.headConeGroup || !anim.headConePool)
            return;
        const o = anim.config;
        const pool = anim.headConePool;
        const n = Math.min(ranges.length, MAX_HEAD_CONES);
        const coneColor = o.headConeColor ?? o.color ?? this._color;
        const coneOpacity = o.opacity ?? this._opacity;
        const headSize = o.headConeSize ?? o.size ?? this._arrowSize;
        const headSizeMode = o.sizeMode ?? this._arrowSizeMode;
        while (pool.length < n) {
            const g = new THREE.ConeGeometry(CONE_RADIUS_RATIO, 1, 12);
            g.translate(0, 0.5, 0);
            const m = new THREE.MeshBasicMaterial({
                color: coneColor,
                opacity: coneOpacity,
                transparent: coneOpacity < 1,
                depthTest: this._depthTest,
                depthWrite: this._depthWrite,
            });
            const c = new THREE.Mesh(g, m);
            c.renderOrder = 999;
            anim.headConeGroup.add(c);
            pool.push(c);
        }
        for (let i = 0; i < pool.length; i++) {
            const cone = pool[i];
            if (i >= n) {
                cone.visible = false;
                continue;
            }
            const [t0, t1] = ranges[i];
            const tHead = o.reverse ? t0 : t1;
            if (!this._getPointAtT(tHead, this._tempVecA, this._tempVecB)) {
                cone.visible = false;
                continue;
            }
            cone.visible = true;
            cone.position.copy(this._tempVecA);
            if (o.reverse)
                this._tempVecB.negate();
            cone.quaternion.setFromUnitVectors(this._Y_AXIS, this._tempVecB);
            cone.material.color.set(coneColor);
            cone.material.opacity = coneOpacity;
            cone.material.transparent = coneOpacity < 1;
            this._applyConeScale(map, cone, headSize, headSizeMode);
        }
    }
    _resetStaticConePosition() {
        if (!this._cone || !this._map || this._worldPoints.length < 2)
            return;
        const last = this._worldPoints.length - 1;
        const pFrom = new THREE.Vector3(...this._worldPoints[last - 1]);
        const pTo = new THREE.Vector3(...this._worldPoints[last]);
        const dir = new THREE.Vector3().subVectors(pTo, pFrom);
        const len = dir.length();
        if (len < 1e-6)
            return;
        this._cone.position.copy(pTo);
        this._cone.quaternion.setFromUnitVectors(this._Y_AXIS, dir.normalize());
        this._lastSegLen = len;
        this._applyConeScale(this._map);
    }
    // =================================================================
    // Публичное API анимации
    // =================================================================
    setAnimation(animation) {
        this._teardownAnimations();
        this._parseAnimationsInto(animation);
        if (this._map && this._line)
            this._setupAnimations(this._map);
        return this;
    }
    pauseAnimation(index = -1) {
        if (index < 0)
            this._animList.forEach(a => (a.config.paused = true));
        else if (this._animList[index])
            this._animList[index].config.paused = true;
        return this;
    }
    resumeAnimation(index = -1) {
        if (index < 0)
            this._animList.forEach(a => (a.config.paused = false));
        else if (this._animList[index])
            this._animList[index].config.paused = false;
        return this;
    }
    setAnimationSpeed(speed, index = -1) {
        if (index < 0)
            this._animList.forEach(a => (a.config.speed = speed));
        else if (this._animList[index])
            this._animList[index].config.speed = speed;
        return this;
    }
    // =================================================================
    // Точки / геометрия
    // =================================================================
    /** Пересчитывает `_worldPoints` из `_positions` (требует `_map`). */
    _recomputeWorldPoints() {
        if (!this._map)
            return;
        const map = this._map;
        if (map.globe && map.surface) {
            this._recomputeGlobeWorldPoints();
            return;
        }
        const worldPts = [];
        const wgPos = this._map.worldGroup.position;
        const clamp = this._altitudeMode === 'clampToGround';
        for (let i = 0; i < this._positions.length; i++) {
            const p = this._positions[i];
            if (!Array.isArray(p) || p.length < 2)
                continue;
            // Единая нормализация из SpatialObject:
            // ECEF [X,Y,Z] → точные lonLat + h; обычный вход → coord + высота узла.
            const n = this._normalizePosition(p, this._crs);
            // ВАЖНО: для ECEF проецируем точные геодезические lon/lat напрямую,
            // НЕ через n.coord → toLonLat: 2D-проекция ECEF ограничена видимой
            // полусферой, а Vector3D должен работать по всему глобусу.
            const xy = n.lonLat
                ? this._map.projectSafe(n.lonLat, 'EPSG:4326')
                : this._map.projectSafe(n.coord, this._crs);
            if (!xy)
                continue;
            let surfaceY = 0;
            if (clamp) {
                surfaceY = this._map.getSurfaceHeightAt(xy[0] + wgPos.x, xy[1] + wgPos.z);
            }
            // Высоты (nodeHeight, altitude) — истинные метры: масштаб по широте вершины (как у Polyline/Polygon).
            const kV = this._verticalScale(this._lonLatOfNormalized(n));
            const worldY = surfaceY + (n.nodeHeight * this._heightScale + this._altitude) * kV;
            worldPts.push([xy[0], worldY, xy[1]]);
        }
        this._worldPoints = worldPts;
        this._vertexLonLat = this._collectVertexLonLat();
    }
    /**
     * Глобус: каждая вершина — точка эллипсоида над своими lon/lat, высота
     * узла откладывается вдоль местной нормали (как у Polyline/Polygon).
     * `_worldPoints` остаётся в координатах worldGroup, поэтому переводим
     * мировую точку в локальную через worldToLocal.
     */
    _recomputeGlobeWorldPoints() {
        const map = this._map;
        const worldPts = [];
        const lonLats = [];
        const v = new THREE.Vector3();
        const clamp = this._altitudeMode === 'clampToGround';
        for (let i = 0; i < this._positions.length; i++) {
            const p = this._positions[i];
            if (!Array.isArray(p) || p.length < 2)
                continue;
            const n = this._normalizePosition(p, this._crs);
            const ll = this._lonLatOfNormalized(n);
            if (!ll)
                continue;
            let surfaceH = 0;
            if (clamp) {
                // Рельеф в точке узла: поверхность эллипсоида → высота рельефа.
                const sp = map.projectSurfacePoint(ll, 'EPSG:4326', 0, v, null);
                if (sp)
                    surfaceH = map.getSurfaceHeightAt(sp.x, sp.z);
            }
            const h = surfaceH + n.nodeHeight * this._heightScale + this._altitude;
            const wp = map.projectSurfaceVertex(ll, 'EPSG:4326', h, null, v);
            if (!wp)
                continue;
            // projectSurfaceVertex без origin отдаёт мировые координаты сцены;
            // переводим в систему worldGroup, как и остальные точки Vector3D.
            if (map.worldGroup)
                map.worldGroup.worldToLocal(wp);
            worldPts.push([wp.x, wp.y, wp.z]);
            lonLats.push(ll);
        }
        this._worldPoints = worldPts;
        this._vertexLonLat = lonLats;
    }
    /** lon/lat вершин в WGS84 (для глобуса) — по нормализованным позициям. */
    _collectVertexLonLat() {
        const out = [];
        for (const p of this._positions) {
            if (!Array.isArray(p) || p.length < 2)
                continue;
            out.push(this._lonLatOfNormalized(this._normalizePosition(p, this._crs)));
        }
        return out;
    }
    /** lon/lat нормализованной позиции (ECEF → точный lonLat, иначе через CRS). */
    _lonLatOfNormalized(n) {
        if (n.lonLat)
            return [n.lonLat[0], n.lonLat[1]];
        const crs = this._crs ?? this._map?.inputCRS;
        if (!crs)
            return null;
        const ll = crs.toLonLat(n.coord);
        if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1]))
            return null;
        return [ll[0], ll[1]];
    }
    _buildLine(map) {
        this._geometry = new LineGeometry();
        const canvas = map.renderer.domElement;
        this._material = new LineMaterial({
            color: this._color,
            linewidth: this._width,
            opacity: this._opacity,
            transparent: this._opacity < 1,
            depthTest: this._depthTest,
            depthWrite: this._depthWrite,
            resolution: new THREE.Vector2(canvas.width, canvas.height),
        });
        this._line = new Line2(this._geometry, this._material);
        this._line.position.copy(this._localOrigin);
        this._line.renderOrder = 999;
        this._group.add(this._line);
    }
    _buildStaticCone() {
        const pts = this._worldPoints;
        const last = pts.length - 1;
        const pFrom = new THREE.Vector3(...pts[last - 1]);
        const pTo = new THREE.Vector3(...pts[last]);
        const dir = new THREE.Vector3().subVectors(pTo, pFrom);
        const len = dir.length();
        if (len <= 1e-6)
            return;
        const cGeo = new THREE.ConeGeometry(CONE_RADIUS_RATIO, 1, 12);
        cGeo.translate(0, 0.5, 0);
        this._cone = new THREE.Mesh(cGeo, new THREE.MeshBasicMaterial({
            color: this._color,
            opacity: this._opacity,
            transparent: this._opacity < 1,
            depthTest: this._depthTest,
            depthWrite: this._depthWrite,
        }));
        this._cone.renderOrder = 999;
        this._cone.position.copy(pTo);
        this._cone.quaternion.setFromUnitVectors(this._Y_AXIS, dir.normalize());
        this._lastSegLen = len;
        this._applyConeScale(this._map);
        this._group.add(this._cone);
    }
    _applyConeScale(map, cone = this._cone, size = null, sizeMode = null) {
        if (!cone)
            return;
        const s = size ?? this._arrowSize;
        const mode = sizeMode ?? this._arrowSizeMode;
        let h;
        if (mode === 'world') {
            h = s;
            if (this._lastSegLen > 0)
                h = Math.min(h, this._lastSegLen * 0.4);
        }
        else {
            const wgPos = map.worldGroup.position;
            const pos = cone.position;
            const dist = map.camera.position.distanceTo(map.getVec3().set(pos.x + wgPos.x, pos.y + wgPos.y, pos.z + wgPos.z));
            const canvas = map.renderer.domElement;
            const fovRad = map.camera.fov * Math.PI / 180;
            const hPixels = Math.max(1, canvas.clientHeight);
            const worldPerPixel = (2 * dist * Math.tan(fovRad / 2)) / hPixels;
            h = s * worldPerPixel;
        }
        if (!isFinite(h) || h <= 0)
            h = 1e-6;
        cone.scale.setScalar(h);
    }
    // =================================================================
    // Обновление на кадре
    // =================================================================
    _update(map, deltaTime) {
        if (!this._map || !this._line)
            return;
        this._applyZoomInterpolations(map.continuousZoom);
        if (!this._isWithinView()) {
            this._applyHidden();
            this._isVisible = false;
            return;
        }
        // ── deltaTime ──
        if (typeof deltaTime !== 'number' || !isFinite(deltaTime) || deltaTime < 0) {
            const now = performance.now();
            deltaTime = this._lastUpdateTime
                ? Math.min((now - this._lastUpdateTime) / 1000, 0.1)
                : 0;
        }
        if (deltaTime > 0.1)
            deltaTime = 0.1;
        this._lastUpdateTime = performance.now();
        // ── group в worldGroup ──
        if (this._group.parent !== map.worldGroup) {
            this._group.parent?.remove(this._group);
            map.worldGroup.add(this._group);
        }
        // ── resolution ──
        const cv = map.renderer.domElement;
        if (this._material) {
            const res = this._material.resolution;
            if (res.x !== cv.width || res.y !== cv.height)
                res.set(cv.width, cv.height);
        }
        for (const anim of this._animList) {
            if (anim.config.type === 'part' && anim.overlayMat) {
                const res = anim.overlayMat.resolution;
                if (res.x !== cv.width || res.y !== cv.height)
                    res.set(cv.width, cv.height);
            }
        }
        // ── отложенный ребілд для невидимых ──
        if (this._pendingRebuild) {
            const bucket = this._simplify
                ? Math.floor(map.currentDiscreteZoom / this._simplifyZoomBucket)
                : -1;
            this._doRebuildForBucket(bucket);
        }
        // ── LOD ──
        this._applySimplification(map.currentDiscreteZoom);
        // ── clampToGround: периодически обновляем высоты ──
        if (this._altitudeMode === 'clampToGround' && this._worldPoints.length >= 2) {
            const now = performance.now();
            const posChanged = !this._lastWorldGroupPos.equals(map.worldGroup.position);
            if (now - this._lastSurfaceUpdateTime > 500 || posChanged) {
                this._recomputeWorldPoints();
                this._localOriginValid = false;
                this._ensureLocalOrigin();
                this._simplifyCache.clear();
                this._currentSimplifyBucket = -1; // force re-simplify for new points
                this._doRebuildForBucket(this._simplify
                    ? Math.floor(map.currentDiscreteZoom / this._simplifyZoomBucket)
                    : -1);
                this._lastSurfaceUpdateTime = now;
                this._lastWorldGroupPos.copy(map.worldGroup.position);
            }
        }
        // ── distance check ──
        if (map.objectRenderDistanceFactor > 0 && this._worldPoints.length >= 2) {
            const wgPos = map.worldGroup.position;
            const cam = map.camera.position;
            const pts = this._worldPoints;
            let minDistSq = Infinity;
            let prevX = pts[0][0] + wgPos.x;
            let prevY = pts[0][1] + wgPos.y;
            let prevZ = pts[0][2] + wgPos.z;
            for (let i = 1; i < pts.length; i++) {
                const curX = pts[i][0] + wgPos.x;
                const curY = pts[i][1] + wgPos.y;
                const curZ = pts[i][2] + wgPos.z;
                const abx = curX - prevX, aby = curY - prevY, abz = curZ - prevZ;
                const apx = cam.x - prevX, apy = cam.y - prevY, apz = cam.z - prevZ;
                const abLenSq = abx * abx + aby * aby + abz * abz;
                let t = abLenSq > 0 ? (apx * abx + apy * aby + apz * abz) / abLenSq : 0;
                if (t < 0)
                    t = 0;
                else if (t > 1)
                    t = 1;
                const dx = prevX + abx * t - cam.x;
                const dy = prevY + aby * t - cam.y;
                const dz = prevZ + abz * t - cam.z;
                const dSq = dx * dx + dy * dy + dz * dz;
                if (dSq < minDistSq)
                    minDistSq = dSq;
                prevX = curX;
                prevY = curY;
                prevZ = curZ;
            }
            if (Math.sqrt(minDistSq) > map.maxObjectDistance) {
                this._applyHidden();
                this._isVisible = false;
                return;
            }
        }
        // ── глобус: вектор полностью за горизонтом — скрываем ──
        // Видимость — по самой «ближней» к камере вершине: если хотя бы одна
        // точка пути видна, линия (и её подписи) остаются.
        if (map.globe && typeof map.isWorldPointOccluded === 'function'
            && this._worldPoints.length >= 2) {
            const wgPos = map.worldGroup.position;
            const tmp = map.getVec3();
            let anyVisible = false;
            for (const p of this._worldPoints) {
                tmp.set(p[0] + wgPos.x, p[1] + wgPos.y, p[2] + wgPos.z);
                if (!map.isWorldPointOccluded(tmp)) {
                    anyVisible = true;
                    break;
                }
            }
            if (!anyVisible) {
                this._applyHidden();
                this._isVisible = false;
                return;
            }
        }
        // ── apply positions (rebuild Line2 if dirty) ──
        if (!this._applyPositions()) {
            this._isVisible = false;
            return;
        }
        this._group.visible = true;
        this._isVisible = true;
        // ── анимации ──
        if (this._animList.length > 0 && this._animPolyline) {
            this._stepAllAnimations(map, deltaTime);
        }
        // ── cone scale для px-режима (если не управляется pulse) ──
        const hasPulse = this._animList.some(a => a.config.type === 'pulse');
        if (!hasPulse && this._arrowSizeMode === 'px' && this._cone && this._cone.visible) {
            this._applyConeScale(map);
        }
    }
    /**
     * Пересоздаёт Line2-геометрию из `_simplifiedPoints`, сдвигая вершины
     * в локальный origin. КРИТИЧНО: dispose+new LineGeometry, иначе three.js
     * сохраняет `_maxInstanceCount` через `Math.min(...)` и не перерисовывает
     * больше сегментов, чем было на дальнем зуме.
     */
    _applyPositions() {
        if (!this._map || !this._line)
            return false;
        if (!this._positionsDirty)
            return this._line.visible;
        this._ensureLocalOrigin();
        this._line.position.copy(this._localOrigin);
        const pts = this._simplifiedPoints;
        const ox = this._localOrigin.x;
        const oy = this._localOrigin.y;
        const oz = this._localOrigin.z;
        const n = pts.length;
        const arr = new Float32Array(n * 3);
        let k = 0;
        let lastFx = NaN, lastFy = NaN, lastFz = NaN;
        for (let i = 0; i < n; i++) {
            const p = pts[i];
            let x = p[0] - ox;
            let y = p[1] - oy;
            let z = p[2] - oz;
            if (!Number.isFinite(x))
                x = 0;
            if (!Number.isFinite(y))
                y = 0;
            if (!Number.isFinite(z))
                z = 0;
            const fx = Math.fround(x);
            const fy = Math.fround(y);
            const fz = Math.fround(z);
            if (fx === lastFx && fy === lastFy && fz === lastFz)
                continue;
            arr[k] = fx;
            arr[k + 1] = fy;
            arr[k + 2] = fz;
            k += 3;
            lastFx = fx;
            lastFy = fy;
            lastFz = fz;
        }
        if (k < 6) {
            this._line.visible = false;
            this._positionsDirty = false;
            return false;
        }
        const finalArr = k === arr.length ? arr : arr.slice(0, k);
        if (this._geometry)
            this._geometry.dispose();
        this._geometry = new LineGeometry();
        this._geometry.setPositions(finalArr);
        this._line.geometry = this._geometry;
        this._line.computeLineDistances();
        this._line.visible = true;
        this._resetStaticConePosition();
        this._animPolyline = this._computePolylineData();
        this._emitPathRebuild();
        this._positionsDirty = false;
        return true;
    }
    /** Помечает геометрию грязной и пересоздаёт анимации. */
    _invalidateGeometryAndAnimations() {
        this._positionsDirty = true;
        this._bsCache = null;
        if (!this._map || !this._line)
            return;
        this._teardownAnimations();
        if (this._animList.length)
            this._setupAnimations(this._map);
    }
    // =================================================================
    // Мутабельность
    // =================================================================
    setColor(color) {
        this._color = color;
        if (this._material?.color)
            this._material.color.set(color);
        if (this._cone?.material?.color)
            this._cone.material.color.set(color);
        for (const anim of this._animList) {
            const o = anim.config;
            if (o.color == null) {
                if (anim.cone?.material?.color)
                    anim.cone.material.color.set(color);
                if (anim.cones)
                    for (const c of anim.cones)
                        c.material.color.set(color);
                if (anim.overlayMat?.color)
                    anim.overlayMat.color.set(color);
                if (anim.headConePool && o.headConeColor == null) {
                    for (const c of anim.headConePool)
                        c.material.color.set(color);
                }
            }
        }
        return this;
    }
    getColor() { return this._color; }
    // ── LOD ──
    setSimplify(on) {
        this._simplify = on;
        this._simplifyCache.clear();
        this._currentSimplifyBucket = -1;
        if (this._map) {
            const b = on
                ? Math.floor(this._map.currentDiscreteZoom / this._simplifyZoomBucket)
                : -1;
            this._doRebuildForBucket(b);
        }
        return this;
    }
    getSimplify() { return this._simplify; }
    setSimplifyTolerance(t) {
        if (!(t >= 0) || !Number.isFinite(t))
            return this;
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
    getSimplifyTolerance() { return this._simplifyTolerance; }
    setSimplifyZoomBucket(n) {
        if (!(n > 0) || !Number.isFinite(n))
            return this;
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
    getSimplifyZoomBucket() { return this._simplifyZoomBucket; }
    setWidth(width) {
        if (!(width >= 0))
            return this;
        this._width = width;
        if (this._material) {
            this._material.linewidth = width;
            this._material.needsUpdate = true;
        }
        for (const anim of this._animList) {
            if (anim.config.type === 'part' && anim.overlayMat && anim.config.width == null) {
                anim.overlayMat.linewidth = width;
                anim.overlayMat.needsUpdate = true;
            }
        }
        return this;
    }
    getWidth() { return this._width; }
    setOpacity(opacity) {
        const v = Math.max(0, Math.min(1, opacity));
        this._opacity = v;
        const applyOpacity = (mat) => {
            mat.opacity = v;
            const t = v < 1;
            if (mat.transparent !== t) {
                mat.transparent = t;
                mat.needsUpdate = true;
            }
        };
        if (this._material)
            applyOpacity(this._material);
        if (this._cone?.material)
            applyOpacity(this._cone.material);
        for (const anim of this._animList) {
            if (anim.config.opacity != null)
                continue;
            if (anim.cone?.material)
                applyOpacity(anim.cone.material);
            if (anim.cones)
                for (const c of anim.cones)
                    applyOpacity(c.material);
            if (anim.overlayMat)
                applyOpacity(anim.overlayMat);
            if (anim.headConePool)
                for (const c of anim.headConePool)
                    applyOpacity(c.material);
        }
        return this;
    }
    getOpacity() { return this._opacity; }
    setArrowSize(size) {
        if (!(size > 0))
            return this;
        this._arrowSize = size;
        if (this._cone && this._map)
            this._applyConeScale(this._map);
        return this;
    }
    getArrowSize() { return this._arrowSize; }
    setArrowSizeMode(mode) {
        this._arrowSizeMode = mode;
        if (this._cone && this._map)
            this._applyConeScale(this._map);
        return this;
    }
    getArrowSizeMode() { return this._arrowSizeMode; }
    /** Канонические алиасы: `size` и `sizeMode` (единицы — пиксели по умолчанию). */
    setSize(size) { return this.setArrowSize(size); }
    getSize() { return this.getArrowSize(); }
    setSizeMode(mode) { return this.setArrowSizeMode(mode); }
    getSizeMode() { return this.getArrowSizeMode(); }
    setDepthTest(depthTest) {
        this._depthTest = !!depthTest;
        for (const m of this._collectAllMaterials()) {
            if (m.depthTest !== this._depthTest) {
                m.depthTest = this._depthTest;
                m.needsUpdate = true;
            }
        }
        return this;
    }
    getDepthTest() { return this._depthTest; }
    setDepthWrite(depthWrite) {
        this._depthWrite = !!depthWrite;
        for (const m of this._collectAllMaterials()) {
            if (m.depthWrite !== this._depthWrite) {
                m.depthWrite = this._depthWrite;
                m.needsUpdate = true;
            }
        }
        return this;
    }
    getDepthWrite() { return this._depthWrite; }
    _collectAllMaterials() {
        const all = [];
        if (this._material)
            all.push(this._material);
        if (this._cone?.material)
            all.push(this._cone.material);
        for (const anim of this._animList) {
            if (anim.cone?.material)
                all.push(anim.cone.material);
            if (anim.cones)
                for (const c of anim.cones)
                    all.push(c.material);
            if (anim.overlayMat)
                all.push(anim.overlayMat);
            if (anim.headConePool)
                for (const c of anim.headConePool)
                    all.push(c.material);
        }
        return all;
    }
    // =================================================================
    // HeightScale / altitudeMode
    // =================================================================
    setHeightScale(scale) {
        this._heightScale = scale;
        if (!this._map) {
            this._positionsDirty = true;
            return this;
        }
        this._recomputeWorldPoints();
        this._localOriginValid = false;
        this._ensureLocalOrigin();
        this._simplifyCache.clear();
        this._currentSimplifyBucket = -1;
        this._doRebuildForBucket(this._simplify
            ? Math.floor(this._map.currentDiscreteZoom / this._simplifyZoomBucket)
            : -1);
        this._invalidateGeometryAndAnimations();
        return this;
    }
    getHeightScale() { return this._heightScale; }
    setAltitudeMode(mode) {
        this._altitudeMode = mode;
        this._onAltitudeChanged();
        return this;
    }
    getAltitudeMode() { return this._altitudeMode; }
    /** @deprecated Используйте унаследованный `setAltitude`. */
    setAltitudeOffset(offset) { return this.setAltitude(offset); }
    /** @deprecated Используйте унаследованный `getAltitude`. */
    getAltitudeOffset() { return this.getAltitude(); }
    // =================================================================
    // Позиции
    // =================================================================
    setPositions(positions) {
        if (!positions || positions.length < 2)
            return this;
        this._positions = positions;
        this._positionsDirty = true;
        this._bsCache = null;
        this._simplifyCache.clear();
        this._currentSimplifyBucket = -1;
        this._pendingBucket = -1;
        this._pendingRebuild = false;
        if (this._rebuildTimer) {
            clearTimeout(this._rebuildTimer);
            this._rebuildTimer = null;
        }
        if (!this._map)
            return this;
        this._recomputeWorldPoints();
        if (this._worldPoints.length < 2)
            return this;
        this._localOriginValid = false;
        this._ensureLocalOrigin();
        const bucket = this._simplify
            ? Math.floor(this._map.currentDiscreteZoom / this._simplifyZoomBucket)
            : -1;
        this._doRebuildForBucket(bucket);
        this._teardownAnimations();
        if (this._animList.length)
            this._setupAnimations(this._map);
        return this;
    }
    getPositions() {
        return this._positions.map(p => [p[0], p[1], p[2]]);
    }
    /** Центр bbox в WGS84: `[lon, lat]`, либо `null`. */
    getCenter() {
        const b = this.getBounds('EPSG:4326');
        if (!b)
            return null;
        return [(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2];
    }
    // =================================================================
    // KrbMap#fitTo / getBounds
    // =================================================================
    getBounds(crs = 'EPSG:4326') {
        let mnx = Infinity, mnz = Infinity, mxx = -Infinity, mxz = -Infinity;
        for (const p of this._worldPoints) {
            if (p[0] < mnx)
                mnx = p[0];
            if (p[0] > mxx)
                mxx = p[0];
            if (p[2] < mnz)
                mnz = p[2];
            if (p[2] > mxz)
                mxz = p[2];
        }
        if (!isFinite(mnx))
            return null;
        if (this._map) {
            const a = this._map.unproject([mnx, mnz], crs);
            const b = this._map.unproject([mxx, mxz], crs);
            return [[a[0], a[1]], [b[0], b[1]]];
        }
        return [[mnx, mnz], [mxx, mxz]];
    }
    // =================================================================
    // Debug
    // =================================================================
    debugDump() {
        const map = this._map;
        const line = this._line;
        const geo = this._geometry;
        const mat = this._material;
        const full = this._worldPoints;
        const simp = this._simplifiedPoints;
        const lod = {
            simplify: this._simplify,
            tolerance: this._simplifyTolerance,
            zoomBucket: this._simplifyZoomBucket,
            currentBucket: this._currentSimplifyBucket,
            pendingBucket: this._pendingBucket,
            mapZoom: map?.currentDiscreteZoom,
            mapZoomContinuous: map?.continuousZoom,
            originalCount: this._positions.length,
            worldCount: full.length,
            simplifiedCount: simp.length,
        };
        // Line2 buffer health
        let instCount = 0, geoNaN = 0, geoZero = 0, geoMinLen = Infinity;
        if (geo) {
            const sA = geo.attributes?.instanceStart, eA = geo.attributes?.instanceEnd;
            if (sA && eA) {
                instCount = sA.count;
                const s = sA.array, e = eA.array;
                for (let k = 0; k < instCount; k++) {
                    const sx = s[k * 3], sy = s[k * 3 + 1], sz = s[k * 3 + 2];
                    const ex = e[k * 3], ey = e[k * 3 + 1], ez = e[k * 3 + 2];
                    if (![sx, sy, sz, ex, ey, ez].every(Number.isFinite)) {
                        geoNaN++;
                        continue;
                    }
                    const dx = ex - sx, dy = ey - sy, dz = ez - sz;
                    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
                    if (len === 0)
                        geoZero++;
                    if (len < geoMinLen)
                        geoMinLen = len;
                }
            }
        }
        const objInfo = line ? {
            visible: line.visible,
            inGroup: line.parent === this._group,
            groupInWorld: this._group.parent === map?.worldGroup,
            linePosition: [line.position.x.toFixed(1), line.position.y.toFixed(1), line.position.z.toFixed(1)],
            localOrigin: [this._localOrigin.x.toFixed(1), this._localOrigin.y.toFixed(1), this._localOrigin.z.toFixed(1)],
            frustumCulled: line.frustumCulled,
            renderOrder: line.renderOrder,
        } : null;
        const matInfo = mat ? {
            opacity: mat.opacity, linewidth: mat.linewidth,
            transparent: mat.transparent,
            depthTest: mat.depthTest, depthWrite: mat.depthWrite,
            resolution: mat.resolution ? [mat.resolution.x, mat.resolution.y] : null,
            visible: mat.visible,
        } : null;
        console.groupCollapsed(`%c[Vector3D] z=${lod.mapZoom} bucket=${lod.currentBucket} ` +
            `orig=${lod.originalCount} world=${lod.worldCount} simp=${lod.simplifiedCount} inst=${instCount}`, 'color:#3af;font-weight:bold');
        console.log('%c1. LOD state', 'color:#3af;font-weight:bold', lod);
        console.log('%c2. Line2 буфер', 'color:#3af;font-weight:bold', {
            instances: instCount,
            maxInstanceCount: geo?._maxInstanceCount,
            expected: simp.length - 1,
            missing: (simp.length - 1) - instCount,
            geoNaN, geoZero,
            geoMinLen: +geoMinLen.toFixed(6),
        });
        console.log('%c3. Object', 'color:#3af;font-weight:bold', objInfo);
        console.log('%c4. Material', 'color:#3af;font-weight:bold', matInfo);
        console.log('%c5. Animations', 'color:#3af;font-weight:bold', this._animList.map(a => ({ type: a.config.type, paused: a.config.paused })));
        if (geoNaN > 0)
            console.error(`❌ ${geoNaN} NaN-сегментов в Line2 — источник «крошек»`);
        if (geoZero > 0)
            console.error(`❌ ${geoZero} нулевых сегментов в Line2 → NaN в шейдере`);
        if (instCount !== simp.length - 1) {
            console.error(`❌ Буфер Line2 рассинхронизирован (${instCount} vs ${simp.length - 1})`);
        }
        if (this._positionsDirty)
            console.warn('⚠ _positionsDirty = true, буфер не пересобран');
        console.groupEnd();
    }
    debugToggleSimplify(on) {
        this.setSimplify(on);
        console.log(`[Vector3D] simplify = ${on}`);
    }
    debugSegmentRange(from, to) {
        const geo = this._geometry;
        if (!geo)
            return console.log('no geometry');
        const sA = geo.attributes?.instanceStart, eA = geo.attributes?.instanceEnd;
        if (!sA || !eA)
            return console.log('no instance attributes');
        const s = sA.array, e = eA.array;
        const rows = [];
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
}
