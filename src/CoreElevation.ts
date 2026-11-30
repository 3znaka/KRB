// CoreElevation.ts
import { THREE } from './js_TP/tpb.js';
import { DEFAULTS } from './Defaults.js';
import { getVirtKey } from './TileKey.js';
import type { KrbMap } from './Core.js';

export interface CoreElevationMethods {
    readonly hasElevation: boolean;
    readonly elevationProvider: any;
    setElevationProvider(provider: any): void;
    enableGeotiffElevation(layer: any): void;
    disableGeotiffElevation(): void;
    _calibrateBaseDistance(): void;
    _measureTileScreenSize(z: number, worldX: number, worldZ: number, crs: any): { width: number; height: number; size: number } | null;
    _setSurfaceMaxHeight(key: string, value: number): void;
    getSurfaceMaxHeight(worldX: number, worldZ: number): number;
    _sampleMaxHeightFromManager(mgrIdx: number, mgr: any, worldX: number, worldZ: number): number;
    getSurfaceHeightAt(worldX: number, worldZ: number): number;
    /** Рельеф по геодезическим координатам (глобус): сам переводит lon/lat в плоские worldX/Z тайловой сетки. */
    getSurfaceHeightAtLonLat(lon: number, lat: number): number;
    _sampleHeightFromManager(mgr: any, worldX: number, worldZ: number): number | null;
    _sampleHeightAtZoom(mgr: any, worldX: number, worldZ: number, z: number, crs: any): number | null;
    ensureTileForPoint(worldX: number, worldZ: number): void;
    readonly MIN_RELIEF_Z: number;
    readonly MAX_RELIEF_Z: number;
}

export const CoreElevationMixin: CoreElevationMethods & ThisType<KrbMap> = {
    get hasElevation() {
        if (this._elevationProvider) return true;
        if (this._elevationLayer) return true;
        const mgrs = this._tileManagers;
        if (!mgrs) return false;
        return mgrs.some((m: any) => !!m.layer?.elevation);
    },

    get elevationProvider() { return this._elevationProvider; },

    setElevationProvider(provider) {
        if (this._elevationProvider === provider) return;
        this._elevationProvider = provider;
        for (const mgr of this._tileManagers) mgr.setElevationProvider(provider);
        this._surfaceMaxHeightCache?.clear();
        if (this.renderer && !this.renderer.autoClear) {
        this.renderer.clear();
    }
    },

    enableGeotiffElevation(layer) {
        if (!layer) return;
        this.setElevationProvider(layer);
        if (this._disposed) return;
        if (!this.hasTileLayers) this.hasTileLayers = true;
        this.lastVisibleUpdateTime = 0;
        this.maybeUpdateVisibleTiles(true);
    },

    disableGeotiffElevation() {
        this.setElevationProvider(null);
        if (this._disposed) return;
        this.lastVisibleUpdateTime = 0;
        this.maybeUpdateVisibleTiles(true);
    },

    _measureTileScreenSize(z, worldX, worldZ, crs) {
        const [txf, tyf] = this.worldToTileIndex(worldX, worldZ, z, crs);
        if (!Number.isFinite(txf) || !Number.isFinite(tyf)) return null;
        const tx = Math.floor(txf);
        const ty = Math.floor(tyf);
        const maxTile = (1 << z) - 1;
        if (ty < 0 || ty > maxTile) return null;
        const [x0, z0] = this.tileIndexToWorld(tx, ty, z, crs);
        const [x1, z1] = this.tileIndexToWorld(tx + 1, ty + 1, z, crs);
        if (![x0, z0, x1, z1].every(Number.isFinite)) return null;
        const canvas = this.renderer.domElement;
        const W = canvas.clientWidth, H = canvas.clientHeight;
        if (W <= 0 || H <= 0) return null;
        this.camera.updateMatrixWorld();
        const v = new THREE.Vector3();
        let minSX = Infinity, maxSX = -Infinity, minSY = Infinity, maxSY = -Infinity;
        const corners = [[x0, z0], [x1, z0], [x0, z1], [x1, z1]];
        for (const [wx, wz] of corners) {
            v.set(wx, 0, wz); v.project(this.camera);
            if (!Number.isFinite(v.x) || !Number.isFinite(v.y)) return null;
            const sx = (v.x + 1) * 0.5 * W;
            const sy = (1 - v.y) * 0.5 * H;
            if (sx < minSX) minSX = sx; if (sx > maxSX) maxSX = sx;
            if (sy < minSY) minSY = sy; if (sy > maxSY) maxSY = sy;
        }
        const width = maxSX - minSX, height = maxSY - minSY;
        if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
        if (width <= 0 || height <= 0) return null;
        return { width, height, size: Math.max(width, height) };
    },

_calibrateBaseDistance() {
    if (this.projection.isMercator) return;
    const refLayer = this._rasterLayers[0] ?? null;
    if (!refLayer) return;

    const z = this.currentDiscreteZoom;
    const target = this.controls.target;
    const crs = refLayer.crs ?? 'EPSG:3857';
    const m = this._measureTileScreenSize(z, target.x, target.z, crs);
    if (!m || !Number.isFinite(m.size) || m.size <= 0.01) {
        console.warn(
            `KrbMap: не удалось измерить экранный размер тайла для ${this.projection.code}. ` +
            `Если масштаб тайлов выглядит неверно, задайте options.baseDistance вручную.`
        );
        return;
    }

    const factor = m.size / this.TILE_PIXELS;
    if (!Number.isFinite(factor) || factor <= 0) return;
},

    _setSurfaceMaxHeight(key, value) {
        this._surfaceMaxHeightCache.delete(key);
        this._surfaceMaxHeightCache.set(key, value);
        while (this._surfaceMaxHeightCache.size > this._surfaceMaxHeightCacheMaxSize) {
            const oldestKey = this._surfaceMaxHeightCache.keys().next().value!;
            this._surfaceMaxHeightCache.delete(oldestKey);
        }
    },

    getSurfaceMaxHeight(worldX, worldZ) {
        if (!this.hasElevation) return 0;
        const provider = this._elevationProvider;
        if (provider && typeof provider.getTileMaxHeight === 'function') {
            for (let mi = 0; mi < this._tileManagers.length; mi++) {
                const mgr = this._tileManagers[mi];
                if (!mgr.hasElevation) continue;
                const elevLayer = mgr.layer;
                const crs = elevLayer?.crs ?? 'EPSG:3857';
                const z = this.getTileZoom(elevLayer);
                const [tx, ty] = this.worldToTileIndex(worldX, worldZ, z, crs);
                if (!Number.isFinite(tx) || !Number.isFinite(ty)) continue;

                const virtX = Math.floor(tx);
                const y = Math.floor(ty);
                const tileKey = getVirtKey(z, virtX, y);
                const vk = `prov,${mi},${tileKey}`;

                const inst = mgr.tiles.get(tileKey);
                if (inst && inst.heightsApplied && inst.mesh) {
                    if (this._surfaceMaxHeightCache.has(vk)) {
                        return this._surfaceMaxHeightCache.get(vk)!;
                    }
                    const pos = inst.geometry.attributes.position.array;
                    let maxY = -Infinity;
                    for (let i = 1; i < pos.length; i += 3) {
                        if (pos[i] > maxY) maxY = pos[i];
                    }
                    const h = (maxY === -Infinity ? 0 : maxY) + inst.mesh.position.y;
                    this._setSurfaceMaxHeight(vk, h);
                    return h;
                }

                if (this._surfaceMaxHeightCache.has(vk)) {
                    return this._surfaceMaxHeightCache.get(vk)!;
                }
                const h = provider.getTileMaxHeight(z, virtX, y, this.SEGMENTS);
                if (Number.isFinite(h)) {
                    this._setSurfaceMaxHeight(vk, h);
                    return h;
                }
            }
        }
        let best = 0;
        for (let mi = 0; mi < this._tileManagers.length; mi++) {
            const mgr = this._tileManagers[mi];
            if (!mgr.hasElevation) continue;
            const h = this._sampleMaxHeightFromManager(mi, mgr, worldX, worldZ);
            if (h > best) best = h;
        }
        return best;
    },

    _sampleMaxHeightFromManager(mgrIdx, mgr, worldX, worldZ) {
        const elevLayer = mgr.layer;
        const crs = elevLayer?.crs ?? 'EPSG:3857';
        const z = this.getTileZoom(elevLayer);
        const maxTile = (1 << z) - 1;
        const [tx, ty] = this.worldToTileIndex(worldX, worldZ, z, crs);
        if (!Number.isFinite(tx) || !Number.isFinite(ty)) return 0;
        const virtX = Math.floor(tx);
        const y = Math.floor(ty);
        if (y < 0 || y > maxTile) return 0;
        const vk = `${mgrIdx},${getVirtKey(z, virtX, y)}`;
        if (this._surfaceMaxHeightCache.has(vk)) return this._surfaceMaxHeightCache.get(vk)!;
        const inst = mgr.tiles.get(getVirtKey(z, virtX, y));
        let maxY = 0;
        if (inst && inst.heightsApplied && inst.mesh) {
            const pos = inst.geometry.attributes.position.array;
            maxY = -Infinity;
            for (let i = 1; i < pos.length; i += 3) if (pos[i] > maxY) maxY = pos[i];
            maxY += inst.mesh.position.y;
        }
        this._setSurfaceMaxHeight(vk, maxY);
        return maxY;
    },

    /**
     * Рельеф по lon/lat. Нужен на глобусе: там `_worldCoords` объектов бывают
     * в ECEF-осях (x = ECEF.X, z = −ECEF.Y), а `getSurfaceHeightAt` ждёт
     * плоские координаты тайловой сетки. Если передать туда ECEF, выборка
     * уходит в чужой тайл и полигон «висит» над рельефом.
     */
    getSurfaceHeightAtLonLat(lon, lat) {
        if (!this.hasElevation) return 0;
        if (!Number.isFinite(lon) || !Number.isFinite(lat)) return 0;
        // Плоская точка проекции ровно в той системе, в которой работает
        // getSurfaceHeightAt (как у Polyline: _absPositions из map.project).
        const p = this.project([lon, lat], 'EPSG:4326');
        if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return 0;
        const wg = this.worldGroup ? this.worldGroup.position : null;
        return this.getSurfaceHeightAt(p[0] + (wg ? wg.x : 0), p[1] + (wg ? wg.z : 0));
    },

    getSurfaceHeightAt(worldX, worldZ) {
        if (!this.hasElevation) return 0;
        const provider = this._elevationProvider;
        if (provider && typeof provider.sampleAtWorld === 'function') {
            const h = provider.sampleAtWorld(worldX, worldZ, this);
            if (h !== null && h !== undefined && Number.isFinite(h)) return h;
        }
        for (const mgr of this._tileManagers) {
            if (!mgr.hasElevation) continue;
            if (mgr._elevationProvider) continue;
            const h = this._sampleHeightFromManager(mgr, worldX, worldZ);
            if (h !== null) return h;
        }
        return 0;
    },

    _sampleHeightFromManager(mgr, worldX, worldZ) {
        const elevLayer = mgr.layer;
        const crs = elevLayer?.crs ?? 'EPSG:3857';
        const zMax = this.getTileZoom(elevLayer);
        const zMin = Math.max(0, mgr._minElevationNativeZoom);
        for (let zz = zMax; zz >= zMin; zz--) {
            const h = this._sampleHeightAtZoom(mgr, worldX, worldZ, zz, crs);
            if (h !== null) return h;
        }
        return null;
    },

    _sampleHeightAtZoom(mgr, worldX, worldZ, z, crs) {
        const maxTile = (1 << z) - 1;
        const [tx, ty] = this.worldToTileIndex(worldX, worldZ, z, crs);
        if (!Number.isFinite(tx) || !Number.isFinite(ty)) return null;
        const virtX = Math.floor(tx);
        const y = Math.floor(ty);
        if (y < 0 || y > maxTile) return null;
        const inst = mgr.tiles.get(getVirtKey(z, virtX, y));
        if (!inst || !inst.heightsApplied || !inst.mesh) return null;
        const u = tx - virtX, v = ty - y;
        const seg = this.SEGMENTS;
        const rowStride = seg + 1;
        const col = Math.min(seg, Math.max(0, Math.floor(u * seg)));
        const row = Math.min(seg, Math.max(0, Math.floor(v * seg)));
        const nc = Math.min(seg, col + 1);
        const nr = Math.min(seg, row + 1);

        // Глобус: в буфере позиций лежат точки ЭЛЛИПСОИДА (Y ≈ ECEF-координата,
        // миллионы метров), а не высота рельефа. Читать оттуда «высоту» нельзя —
        // полигоны и линии получали миллионы метров и «висели» над планетой.
        // GlobeSurface.applyHeights сохраняет исходные высоты в userData.heights.
        const globeHeights = this.globe ? inst.geometry.userData?.heights : null;
        let h00: number, h10: number, h01: number, h11: number;
        if (globeHeights && globeHeights.length > 0) {
            const count = globeHeights.length;
            const at = (idx: number) => (idx < count ? (globeHeights[idx] || 0) : 0);
            h00 = at(row * rowStride + col);
            h10 = at(row * rowStride + nc);
            h01 = at(nr * rowStride + col);
            h11 = at(nr * rowStride + nc);
        } else {
            const pos = inst.geometry.attributes.position.array;
            h00 = pos[(row * rowStride + col) * 3 + 1];
            h10 = pos[(row * rowStride + nc) * 3 + 1];
            h01 = pos[(nr * rowStride + col) * 3 + 1];
            h11 = pos[(nr * rowStride + nc) * 3 + 1];
        }
        const fu = (u * seg) - col;
        const fv = (v * seg) - row;
        const h0 = h00 + (h10 - h00) * fu;
        const h1 = h01 + (h11 - h01) * fu;
        // Плоская карта: высоты относительны мешу тайла (сдвиг по Y).
        // Глобус: высота уже абсолютная над эллипсоидом.
        const meshOffset = this.globe ? 0 : inst.mesh.position.y;
        return h0 + (h1 - h0) * fv + meshOffset;
    },

    ensureTileForPoint(worldX, worldZ) {
        for (const mgr of this._tileManagers) {
            if (!mgr.hasElevation) continue;
            const elevLayer = mgr.layer;
            const crs = elevLayer?.crs ?? 'EPSG:3857';
            const z = this.getTileZoom(elevLayer);
            const maxTile = (1 << z) - 1;
            const [tx, ty] = this.worldToTileIndex(worldX, worldZ, z, crs);
            if (!Number.isFinite(tx) || !Number.isFinite(ty)) continue;
            const virtX = Math.floor(tx);
            const y = Math.floor(ty);
            if (y < 0 || y > maxTile) continue;
            mgr.ensureTile(z, virtX, y);
        }
    },

    get MIN_RELIEF_Z() {
        return this._elevationLayer?.minElevationNativeZoom ?? this._defaultMinReliefZ ?? DEFAULTS.MIN_RELIEF_Z;
    },
    get MAX_RELIEF_Z() {
        return this._elevationLayer?.maxElevationNativeZoom ?? this._defaultMaxReliefZ ?? DEFAULTS.MAX_RELIEF_Z;
    },
};

declare module './Core.js' {
    interface KrbMap extends CoreElevationMethods {}
}