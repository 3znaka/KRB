// VectorTileLoading.ts
import { THREE } from './js_TP/tpb.js';
import { fetchVectorTileBytes } from './PMTiles.js';
export const VectorTileLoadingMixin = {
    _prefetchNextZoom(z) {
        const map = this._map;
        if (!map)
            return;
        if (this._disposed)
            return;
        if (z < this.minNativeZoom || z > this.maxNativeZoom)
            return;
        const maxPrefetch = this._maxPrefetchInFlight
            ?? Math.min(this._maxConcurrent ?? 4, 2);
        for (const key of this._getVisibleTileKeys(z)) {
            if (this._prefetchInFlight.size >= maxPrefetch)
                break;
            const c1 = key.indexOf(',');
            const c2 = key.indexOf(',', c1 + 1);
            const pz = +key.slice(0, c1);
            const px = +key.slice(c1 + 1, c2);
            const py = +key.slice(c2 + 1);
            const dataKey = `${pz}/${px}/${py}`;
            if (this._tileDataCache.has(dataKey))
                continue;
            if (this._prefetchInFlight.has(dataKey))
                continue;
            const promise = fetchVectorTileBytes(this.url, pz, px, py)
                .then((buf) => {
                if (buf && this._map && !this._disposed) {
                    this._setTileDataCache(dataKey, buf); // без slice — владение буфером уходит в кэш
                }
                return buf;
            })
                .catch(() => null)
                .finally(() => this._prefetchInFlight.delete(dataKey));
            this._prefetchInFlight.set(dataKey, promise);
        }
    },
    _processQueue() {
        if (this._queueProcessing)
            return;
        if (!this.visible || this._disposed)
            return;
        if (this._activeLoads >= this._maxConcurrent)
            return;
        if (this._sortedLoadQueue.length === 0)
            return;
        this._queueProcessing = true;
        try {
            while (this._activeLoads < this._maxConcurrent && this._sortedLoadQueue.length > 0) {
                const key = this._sortedLoadQueue.shift();
                const [z, x, y] = key.split(',').map(Number);
                this._loadTile(z, x, y);
            }
        }
        finally {
            this._queueProcessing = false;
        }
        if (this._sortedLoadQueue.length > 0 && !this._queueTimer) {
            this._queueTimer = setTimeout(() => {
                this._queueTimer = null;
                this._processQueue();
            }, this._queueInterval);
        }
    },
    async _loadTile(z, xSlippy, ySlippy) {
        const key = `${z},${xSlippy},${ySlippy}`;
        if (this._pendingLoads.has(key) || this._tileCache.has(key))
            return;
        if (this._settledKeys.has(key))
            return;
        const map = this._map;
        if (!map)
            return;
        if (this._disposed)
            return;
        const requestGeneration = this._generation;
        const requestStyleZoom = this._transitionStyleZoom;
        const requestSourceZoom = this._lastSourceZoom;
        const isCurrent = () => !this._disposed
            && this._isTileRequestCurrent(map, requestGeneration, z, requestStyleZoom)
            && requestSourceZoom === z;
        if (!isCurrent())
            return;
        let countedAsActive = false;
        const beginLoad = () => {
            this._pendingLoads.add(key);
            this._pendingLoadGenerations.set(key, requestGeneration);
            this._activeLoads++;
            countedAsActive = true;
        };
        const finishLoad = () => {
            if (countedAsActive && this._generation === requestGeneration) {
                this._activeLoads--;
            }
            if (this._pendingLoadGenerations.get(key) === requestGeneration) {
                this._pendingLoads.delete(key);
                this._pendingLoadGenerations.delete(key);
            }
            this._processQueue();
        };
        try {
            const fallback = this._oldTileGroups?.get(key);
            if (fallback
                && fallback.userData.is3d === this._is3dNow()
                && fallback.userData.styleZoom === requestStyleZoom) {
                this._oldTileGroups.delete(key);
                const adopted = this._adoptTile(key, fallback, fallback.visible, requestGeneration, requestStyleZoom);
                if (!adopted)
                    this._disposeTile(fallback);
                return;
            }
            if (this._groupCache.has(key)) {
                const group = this._groupCache.get(key);
                this._groupCache.delete(key);
                const is3dNow = this._is3dNow();
                const compatible = group
                    && group.userData.is3d === is3dNow
                    && group.userData.styleZoom === requestStyleZoom;
                if (compatible) {
                    const adopted = this._adoptTile(key, group, false, requestGeneration, requestStyleZoom);
                    if (!adopted)
                        this._disposeTile(group);
                    return;
                }
                const dataCacheKey = `${z}/${xSlippy}/${ySlippy}`;
                const cached = this._getTileDataCache(dataCacheKey);
                if (cached) {
                    beginLoad();
                    const rebuilt = await this._sendToWorker(cached.slice(0), z, xSlippy, ySlippy, is3dNow, group, requestGeneration, requestStyleZoom);
                    if (!rebuilt) {
                        this._disposeTile(group);
                        return;
                    }
                    if (!isCurrent()) {
                        this._disposeTile(rebuilt);
                        return;
                    }
                    this._adoptTile(key, rebuilt, false, requestGeneration, requestStyleZoom);
                    return;
                }
                this._disposeTile(group);
            }
            beginLoad();
            const dataCacheKey = `${z}/${xSlippy}/${ySlippy}`;
            let buffer = this._getTileDataCache(dataCacheKey);
            if (buffer) {
                buffer = buffer.slice(0);
            }
            else {
                const prefetchPromise = this._prefetchInFlight.get(dataCacheKey);
                if (prefetchPromise) {
                    buffer = await prefetchPromise ?? undefined;
                    if (buffer)
                        buffer = buffer.slice(0);
                    if (!isCurrent())
                        return;
                }
                if (!buffer) {
                    const fetched = await fetchVectorTileBytes(this.url, z, xSlippy, ySlippy);
                    if (!isCurrent())
                        return;
                    if (!fetched) {
                        // PMTiles: тайла нет в архиве — это штатно, фиксируем пустой тайл.
                        this._settledKeys.add(key);
                        this._coverageDirty = true;
                        return;
                    }
                    buffer = fetched;
                    this._setTileDataCache(dataCacheKey, buffer.slice(0));
                }
            }
            if (!buffer || !isCurrent())
                return;
            const is3dNow = this._is3dNow();
            const group = await this._sendToWorker(buffer, z, xSlippy, ySlippy, is3dNow, null, requestGeneration, requestStyleZoom);
            if (!group)
                return;
            if (!isCurrent()) {
                this._disposeTile(group);
                return;
            }
            this._adoptTile(key, group, false, requestGeneration, requestStyleZoom);
        }
        catch (err) {
            if (isCurrent()) {
                this._settledKeys.add(key);
                this._coverageDirty = true;
                if (this._debug)
                    console.warn('[VectorTile] Tile load failed:', key, err);
            }
        }
        finally {
            finishLoad();
        }
    },
    _getVisibleTileKeys(z) {
        const map = this._map;
        if (map.globe === true && map.surface)
            return this._getVisibleTileKeysGlobe(z);
        const camera = map.camera;
        const numTiles = 1 << z;
        const maxTile = numTiles - 1;
        const off = map.worldGroup.position;
        const ray = this._raycaster;
        const ndc = this._raycastNDC;
        camera.updateMatrixWorld();
        const camX = camera.position.x - off.x;
        const camZ = camera.position.z - off.z;
        const target = map.controls.target;
        const tX = target.x - off.x;
        const tZ = target.z - off.z;
        const camTargetDist = camera.position.distanceTo(target);
        // maxDist — в map-world (hull тоже в map-world).
        const factor = this.maxTileDistanceFactor ?? 4;
        const sizeHintMap = (2 * (map.MAX_MERCATOR ?? map.WORLD_SIZE / 2)) / numTiles;
        const maxDist = Math.max(camTargetDist * factor, sizeHintMap * 2);
        const pts = [camX, camZ];
        const addRay = (nx, ny) => {
            ndc.set(nx, ny);
            ray.setFromCamera(ndc, camera);
            const o = ray.ray.origin;
            const d = ray.ray.direction;
            let px, pz;
            if (d.y < -1e-6) {
                const t = -o.y / d.y;
                px = o.x + d.x * t - off.x;
                pz = o.z + d.z * t - off.z;
                const ddx = px - camX, ddz = pz - camZ;
                const dist = Math.hypot(ddx, ddz);
                if (dist > maxDist) {
                    const s = maxDist / dist;
                    px = camX + ddx * s;
                    pz = camZ + ddz * s;
                }
            }
            else {
                const hLen = Math.hypot(d.x, d.z);
                if (hLen < 1e-9)
                    return;
                px = camX + (d.x / hLen) * maxDist;
                pz = camZ + (d.z / hLen) * maxDist;
            }
            pts.push(px, pz);
        };
        const steps = 8;
        for (let i = 0; i <= steps; i++) {
            const t = -1 + (2 * i) / steps;
            addRay(t, -1);
            addRay(t, 1);
            addRay(-1, t);
            addRay(1, t);
        }
        // Выпуклая оболочка (CCW).
        const P = [];
        for (let i = 0; i < pts.length; i += 2)
            P.push([pts[i], pts[i + 1]]);
        P.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
        const lower = [];
        for (const p of P) {
            while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0)
                lower.pop();
            lower.push(p);
        }
        const upper = [];
        for (let i = P.length - 1; i >= 0; i--) {
            const p = P[i];
            while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0)
                upper.pop();
            upper.push(p);
        }
        upper.pop();
        lower.pop();
        const hull = lower.concat(upper);
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (const [x, zz] of hull) {
            if (x < minX)
                minX = x;
            if (x > maxX)
                maxX = x;
            if (zz < minZ)
                minZ = zz;
            if (zz > maxZ)
                maxZ = zz;
        }
        const distToHull = (x, zz) => {
            const n = hull.length;
            if (n < 3)
                return Math.hypot(x - tX, zz - tZ);
            let inside = true;
            let best = Infinity;
            for (let i = 0; i < n; i++) {
                const a = hull[i], b = hull[(i + 1) % n];
                const ex = b[0] - a[0], ez = b[1] - a[1];
                if (ex * (zz - a[1]) - ez * (x - a[0]) < 0)
                    inside = false;
                const len2 = ex * ex + ez * ez || 1e-12;
                let t = ((x - a[0]) * ex + (zz - a[1]) * ez) / len2;
                t = t < 0 ? 0 : t > 1 ? 1 : t;
                const qx = a[0] + ex * t - x, qz = a[1] + ez * t - zz;
                const d = qx * qx + qz * qz;
                if (d < best)
                    best = d;
            }
            return inside ? 0 : Math.sqrt(best);
        };
        const found = new Map();
        const limit = this.maxVisibleTiles ?? 96;
        // ── Mercator→Mercator: hull в map-world === hull в tile-CRS ────
        if (!this._isDeformed) {
            const tileSize = map.WORLD_SIZE / numTiles;
            const maxMerc = map.MAX_MERCATOR;
            const margin = tileSize * 0.5;
            const reach = tileSize * Math.SQRT1_2 + margin;
            let xMin = Math.floor((minX - margin + maxMerc) / tileSize);
            let xMax = Math.floor((maxX + margin + maxMerc) / tileSize);
            if (xMax - xMin + 1 > numTiles)
                xMax = xMin + numTiles - 1;
            const yMin = Math.max(0, Math.floor((minZ - margin + maxMerc) / tileSize));
            const yMax = Math.min(maxTile, Math.floor((maxZ + margin + maxMerc) / tileSize));
            for (let y = yMin; y <= yMax; y++) {
                const cz = -maxMerc + (y + 0.5) * tileSize;
                for (let x = xMin; x <= xMax; x++) {
                    const cx = -maxMerc + (x + 0.5) * tileSize;
                    if (distToHull(cx, cz) > reach)
                        continue;
                    const wx = ((x % numTiles) + numTiles) % numTiles;
                    const key = `${z},${wx},${y}`;
                    const d = (cx - tX) * (cx - tX) + (cz - tZ) * (cz - tZ);
                    const prev = found.get(key);
                    if (prev === undefined || d < prev)
                        found.set(key, d);
                }
            }
            const sorted = Array.from(found.entries()).sort((a, b) => a[1] - b[1]);
            if (sorted.length > limit)
                sorted.length = limit;
            return new Set(sorted.map(([k]) => k));
        }
        const tileHalfX = this._tileCrs.halfExtentX;
        const tileHalfY = this._tileCrs.halfExtentY;
        const tileSizeTCX = (2 * tileHalfX) / numTiles;
        const tileSizeTCY = (2 * tileHalfY) / numTiles;
        let tMinX = Infinity, tMaxX = -Infinity, tMinZ = Infinity, tMaxZ = -Infinity;
        const feedPoint = (mx, mz) => {
            const t = this._mapToTile(mx, mz);
            if (!t || !Number.isFinite(t.x) || !Number.isFinite(t.z))
                return;
            if (t.x < tMinX)
                tMinX = t.x;
            if (t.x > tMaxX)
                tMaxX = t.x;
            if (t.z < tMinZ)
                tMinZ = t.z;
            if (t.z > tMaxZ)
                tMaxZ = t.z;
        };
        // 1. Плотное сэмплирование рёбер hull.
        const SUBDIV = 8;
        const n = hull.length;
        for (let i = 0; i < n; i++) {
            const a = hull[i], b = hull[(i + 1) % n];
            for (let k = 0; k <= SUBDIV; k++) {
                const tt = k / SUBDIV;
                feedPoint(a[0] + (b[0] - a[0]) * tt, a[1] + (b[1] - a[1]) * tt);
            }
        }
        // 2. Сетка по bbox hull.
        const GRID = 6;
        for (let i = 0; i <= GRID; i++) {
            for (let j = 0; j <= GRID; j++) {
                feedPoint(minX + (maxX - minX) * (i / GRID), minZ + (maxZ - minZ) * (j / GRID));
            }
        }
        // 3. Target и камера.
        feedPoint(tX, tZ);
        feedPoint(camX, camZ);
        let reachMap = sizeHintMap * Math.SQRT1_2;
        const targetTC = this._mapToTile(tX, tZ);
        if (targetTC) {
            const pX = this._tileToMap(targetTC.x + tileSizeTCX, targetTC.z);
            const pZ = this._tileToMap(targetTC.x, targetTC.z + tileSizeTCY);
            const lenX = pX ? Math.hypot(pX.x - tX, pX.z - tZ) : 0;
            const lenZ = pZ ? Math.hypot(pZ.x - tX, pZ.z - tZ) : 0;
            const side = Math.max(lenX, lenZ);
            if (side > 0)
                reachMap = side * Math.SQRT1_2;
        }
        const reach = reachMap * 1.5 + sizeHintMap * 0.25;
        if (Number.isFinite(tMinX)) {
            const padX = tileSizeTCX;
            const padY = tileSizeTCY;
            const xMinT = Math.max(0, Math.floor((tMinX - padX + tileHalfX) / tileSizeTCX));
            const xMaxT = Math.min(maxTile, Math.ceil((tMaxX + padX + tileHalfX) / tileSizeTCX));
            const yMinT = Math.max(0, Math.floor((tMinZ - padY + tileHalfY) / tileSizeTCY));
            const yMaxT = Math.min(maxTile, Math.ceil((tMaxZ + padY + tileHalfY) / tileSizeTCY));
            for (let y = yMinT; y <= yMaxT; y++) {
                const cz = -tileHalfY + (y + 0.5) * tileSizeTCY;
                for (let x = xMinT; x <= xMaxT; x++) {
                    const cx = -tileHalfX + (x + 0.5) * tileSizeTCX;
                    const m = this._tileToMap(cx, cz);
                    if (!m)
                        continue;
                    if (distToHull(m.x, m.z) > reach)
                        continue;
                    const key = `${z},${x},${y}`;
                    const d = (m.x - tX) * (m.x - tX) + (m.z - tZ) * (m.z - tZ);
                    const prev = found.get(key);
                    if (prev === undefined || d < prev)
                        found.set(key, d);
                }
            }
        }
        if (found.size === 0) {
            // Просто 5×5 вокруг target в tile-CRS
            const t = this._mapToTile(tX, tZ);
            if (t) {
                const cx = Math.floor((t.x + tileHalfX) / tileSizeTCX);
                const cy = Math.floor((t.z + tileHalfY) / tileSizeTCY);
                for (let dy = -2; dy <= 2; dy++)
                    for (let dx = -2; dx <= 2; dx++) {
                        const x = cx + dx, y = cy + dy;
                        if (x < 0 || y < 0 || x > maxTile || y > maxTile)
                            continue;
                        found.set(`${z},${x},${y}`, 0);
                    }
            }
        }
        const sorted = Array.from(found.entries()).sort((a, b) => a[1] - b[1]);
        if (sorted.length > limit)
            sorted.length = limit;
        return new Set(sorted.map(([k]) => k));
    },
    /**
     * Глобус: тайлы z-уровня, покрывающие видимый сегмент эллипсоида.
     * Тот же алгоритм, что у растра (WorldSurface.visibleTileRanges + конус
     * взгляда) — векторы и растр выбирают один и тот же набор тайлов.
     */
    _getVisibleTileKeysGlobe(z) {
        const map = this._map;
        const surface = map.surface;
        const tileCrs = this._tileCrs;
        const worldGroup = map.worldGroup;
        const camera = map.camera;
        camera.updateMatrixWorld();
        const camLocal = this._tmpCamLocal || (this._tmpCamLocal = new THREE.Vector3());
        camLocal.copy(camera.position);
        if (worldGroup)
            worldGroup.worldToLocal(camLocal);
        const viewDir = this._tmpViewDir || (this._tmpViewDir = new THREE.Vector3());
        camera.getWorldDirection(viewDir);
        if (worldGroup) {
            this._tmpInv = this._tmpInv || new THREE.Matrix4();
            this._tmpInv.copy(worldGroup.matrixWorld).invert();
            viewDir.transformDirection(this._tmpInv).normalize();
        }
        // pad: 0 — без лишнего тайла по краям (растр по-прежнему с pad=1).
        const view = { dir: viewDir, fovY: camera.fov, aspect: camera.aspect, pad: 0 };
        const ranges = surface.visibleTileRanges(camLocal, z, tileCrs, view);
        const found = new Map();
        // Полюсные ряды добавляются ТОЛЬКО если их реально захватил конус взгляда
        // (как у растра). Раньше они вставлялись всегда — это и давало дальность
        // отрисовки дальше, чем у растра при том же наклоне.
        if (!ranges || !ranges.length)
            return new Set(found.keys());
        // Frustum-отсечение по сфере тайла (как у растра).
        const frustum = this._tmpFrustum || (this._tmpFrustum = new THREE.Frustum());
        const pv = this._tmpPV || (this._tmpPV = new THREE.Matrix4());
        pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        frustum.setFromProjectionMatrix(pv);
        const sphere = this._tmpSphere || (this._tmpSphere = new THREE.Sphere());
        const tmp = this._tmpVec || (this._tmpVec = new THREE.Vector3());
        const n = 1 << z;
        const radius = map.R * (Math.PI / n) * 1.5;
        const maxTile = n - 1;
        // Дальность как у плоской ветки: тайлы дальше maxDist от камеры не берём.
        // maxDist = дистанция камера→цель × maxTileDistanceFactor (по умолчанию 4),
        // но не меньше минимума, чтобы при очень близком зуме не терять тайлы.
        const camTargetDist = camera.position.distanceTo(map.controls.target);
        // Глобус ужесточён относительно плоской ветки (там 4): по умолчанию 2.
        const factor = this.maxTileDistanceFactor ?? 2;
        const maxDistGlobe = Math.max(camTargetDist * factor, map.R * 0.02);
        const maxDistSq = maxDistGlobe * maxDistGlobe;
        const camWorld = camera.position;
        for (const rg of ranges) {
            for (let y = Math.max(0, rg.yMin); y <= Math.min(maxTile, rg.yMax); y++) {
                for (let vx = Math.max(0, rg.xMin); vx <= Math.min(maxTile, rg.xMax); vx++) {
                    const cx = ((vx + 0.5) / n) * 2 * tileCrs.halfExtentX - tileCrs.halfExtentX;
                    const cy = tileCrs.halfExtentY - ((y + 0.5) / n) * 2 * tileCrs.halfExtentY;
                    const ll = tileCrs.toLonLat([cx, cy]);
                    if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1]))
                        continue;
                    surface.position(ll[0], ll[1], 0, tmp);
                    if (worldGroup)
                        worldGroup.localToWorld(tmp);
                    // Отсечение по дальности до центра тайла (в мировых координатах).
                    const ddx = tmp.x - camWorld.x, ddy = tmp.y - camWorld.y, ddz = tmp.z - camWorld.z;
                    if (ddx * ddx + ddy * ddy + ddz * ddz > maxDistSq)
                        continue;
                    sphere.center.copy(tmp);
                    sphere.radius = radius;
                    if (!frustum.intersectsSphere(sphere))
                        continue;
                    const wx = ((vx % n) + n) % n;
                    const key = `${z},${wx},${y}`;
                    const dx = vx + 0.5 - rg.cxTile, dy = y + 0.5 - rg.cyTile;
                    found.set(key, dx * dx + dy * dy);
                }
            }
        }
        // Ограничение бюджета: ближайшие к центру экрана тайлы.
        // Глобус: лимит не выше maxVisibleTiles и не больше 24 — дальние тайлы
        // здесь только дорогие (геометрия на сфере + воркер).
        const limit = Math.min(this.maxVisibleTiles ?? 50, 24);
        const sorted = Array.from(found.entries()).sort((a, b) => a[1] - b[1]);
        if (sorted.length > limit)
            sorted.length = limit;
        return new Set(sorted.map(([k]) => k));
    },
    _setTileDataCache(key, buffer) {
        const existing = this._tileDataCache.get(key);
        let bytes = this._tileDataCacheBytes ?? 0;
        if (existing) {
            bytes -= existing.byteLength;
            this._tileDataCache.delete(key);
        }
        this._tileDataCache.set(key, buffer);
        bytes += buffer.byteLength;
        const maxSize = this._tileDataCacheMaxSize ?? 200;
        const maxBytes = this._tileDataCacheMaxBytes ?? 100 * 1024 * 1024;
        while ((this._tileDataCache.size > maxSize || bytes > maxBytes)
            && this._tileDataCache.size > 1) {
            const oldestKey = this._tileDataCache.keys().next().value;
            const removed = this._tileDataCache.get(oldestKey);
            if (removed)
                bytes -= removed.byteLength;
            this._tileDataCache.delete(oldestKey);
        }
        this._tileDataCacheBytes = bytes;
    },
    _getTileDataCache(key) {
        const value = this._tileDataCache.get(key);
        if (value === undefined)
            return undefined;
        this._tileDataCache.delete(key);
        this._tileDataCache.set(key, value);
        return value;
    },
    _clearAllTiles() {
        this._map?.textManager?.pruneStaleLabels(new Set(), this);
        this._generation++;
        this._tileCache.forEach((g) => this._disposeTile(g));
        this._tileCache.clear();
        this._pendingLoads.clear();
        this._pendingLoadGenerations.clear();
        this._sortedLoadQueue = [];
        this._clearOldTilesNow();
        this._settledKeys.clear();
        this._requiredKeys = new Set();
        this._retiredOldKeys.clear();
        this._coverageDirty = false;
        this._labelsDirty = true;
    },
    _clearGroupCache() {
        this._groupCache.forEach((g) => this._disposeTile(g));
        this._groupCache.clear();
    },
    _clearOldTilesNow() {
        if (this._oldTileGroups) {
            this._oldTileGroups.forEach((g) => this._disposeTile(g));
            this._oldTileGroups = null;
        }
        this._retiredOldKeys.clear();
    },
    _disposeTile(group) {
        if (!group)
            return;
        this._removeTextLabelsForGroup(group);
        group.traverse((child) => {
            if (child === group)
                return;
            if (child.geometry && !this._managedGeometries.has(child.geometry))
                child.geometry.dispose();
            if (child.material) {
                const mats = Array.isArray(child.material) ? child.material : [child.material];
                for (const m of mats) {
                    if (m && !this._managedMaterials.has(m))
                        m.dispose?.();
                }
            }
        });
        if (typeof group.clear === 'function') {
            group.clear();
        }
        else {
            while (group.children.length)
                group.remove(group.children[0]);
        }
        this._rootGroup.remove(group);
    },
    _invalidateAllTiles() {
        this._clearAllTiles();
        this._clearGroupCache();
        this._tileDataCache.clear();
        this._tileDataCacheBytes = 0;
        this._prefetchInFlight.clear();
        this._lastSourceZoom = -1;
        this._lastDiscreteZoom = -1;
        this._transitionStyleZoom = NaN;
        this._lastIs3d = undefined;
        this._lastPrefetchZoom = -1;
        this._labelsDirty = true;
        this._lastLabelState = undefined;
        this._lastCheckInit = false;
    },
};
