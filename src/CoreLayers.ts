// CoreLayers.ts
import { Projections } from './Projections.js';
import { TileManager, isRasterLayer } from './Tiles.js';
import type { KrbMap } from './Core.js';
import { getVirtKey, getOriginZ } from './TileKey.js';

export interface CoreLayersMethods {
    _isLayerLinear(layer: any): boolean;
    _getLayersInOrder(): any[];
    _getLayerIndex(layer: any): number;
    _getLayerRenderOrder(layer: any): number;
    _getDynamicLayerRenderOrder(layer: any): number;
    _applyLayerRenderOrder(layer: any, newBase: number): void;
    _rebuildLayerStack(): void;
    setLayerOrder(layer: any, index: number): void;
    bringToFront(layer: any): void;
    sendToBack(layer: any): void;
    setLayerVisible(layer: any, visible: boolean): void;
    setLayerOpacity(layer: any, opacity: number): void;
    readonly tileManager: any | null;
    createStaticBackgroundLayer(): void;
    maybeUpdateVisibleTiles(force?: boolean): void;

    // ── реестр растровых слоёв ──
    _rebuildRasterRegistry(): void;
    _registerRasterLayer(layer: any): void;
    _unregisterRasterLayer(layer: any): void;
    _tileManagerForLayer(layer: any): any | null;
    _ensureTileManagerFor(layer: any): any | null;
    _disposeTileManagerFor(layer: any): void;
    _onRasterLayersChanged(): void;
}

export const CoreLayersMixin: CoreLayersMethods & ThisType<KrbMap> = {
    _isLayerLinear(layer) {
        if (!layer) return true;
        const code = layer.crs ?? layer.projection ?? 'EPSG:3857';
        const crs = typeof code === 'string' ? Projections.get(code) : code;
        return crs === this.projection && this.projection.isMercator;
    },
    _getLayersInOrder() {
        return [...new Set([...this.layers, ...this._dynamicLayers])].filter(Boolean);
    },
    _getLayerIndex(layer) { return this._getLayersInOrder().indexOf(layer); },
    _getLayerRenderOrder(layer) {
        const stack = this._getLayersInOrder();
        const index = stack.indexOf(layer);
        return (index < 0 ? stack.length : index) * 1000;
    },
    _getDynamicLayerRenderOrder(layer) { return this._getLayerRenderOrder(layer); },

    _applyLayerRenderOrder(layer, newBase) {
        if (!layer) return;
        layer.baseRenderOrder = newBase;
        const mgr = this._tileManagers.find((m: any) => m.layer === layer);
        if (mgr) {
            for (const inst of mgr.tiles.values()) {
                if (inst.mesh) inst.mesh.renderOrder = newBase + inst.z;
            }
        }
        if (typeof layer._applyRenderOrder === 'function') layer._applyRenderOrder(newBase);
    },

    _rebuildLayerStack() {
        this._getLayersInOrder().forEach((layer: any, index: number) => {
            // Глобус: все тайловые слои должны лежать ВЫШЕ окклюдера и НИЖЕ
            // полигонов (POLYGON_RENDER_ORDER ≥ 900). Порядок между самими
            // тайлами сохраняем мелким шагом, а не 1000 на слой.
            const base = this.globe
                ? Math.min(index, 8) * 100          // 0, 100, … 800 — все < 900
                : index * 1000;
            this._applyLayerRenderOrder(layer, base);
        });
    },

    setLayerOrder(layer, index) {
        if (this._disposed || !Number.isFinite(index)) return;
        const stack = this._getLayersInOrder();
        const currentIndex = stack.indexOf(layer);
        if (currentIndex < 0) return;

        const primaryCount = this.layers.filter(Boolean).length;

        // Тайловые слои упорядочены по массиву `layers[]` — их не двигаем.
        if (currentIndex < primaryCount) {
            console.warn('setLayerOrder: порядок тайловых слоёв задаётся массивом layers[]');
            return;
        }

        const minIdx = primaryCount;
        const targetIndex = Math.max(minIdx, Math.min(Math.trunc(index), stack.length - 1));
        if (currentIndex === targetIndex) { this._rebuildLayerStack(); return; }

        const dynIdx = this._dynamicLayers.indexOf(layer);
        if (dynIdx < 0) return;
        const targetDynIdx = targetIndex - primaryCount;

        this._dynamicLayers.splice(dynIdx, 1);
        this._dynamicLayers.splice(targetDynIdx, 0, layer);

        this._rebuildLayerStack();
        this.maybeUpdateVisibleTiles(true);
    },

    bringToFront(layer) { this.setLayerOrder(layer, this._getLayersInOrder().length - 1); },
    sendToBack(layer) { this.setLayerOrder(layer, 0); },

    setLayerVisible(layer, visible) {
        if (this._disposed || !layer) return;
        const value = !!visible;
        if (typeof layer.setVisible === 'function') layer.setVisible(value);
        else layer.visible = value;
        const mgr = this._tileManagers.find((m: any) => m.layer === layer);
        if (mgr) mgr.setVisible(value);
        this.maybeUpdateVisibleTiles(true);
    },

    setLayerOpacity(layer, opacity) {
        const mgr = this._tileManagers.find((m: any) => m.layer === layer);
        if (!mgr) return;
        mgr.setOpacity(opacity);
        this.maybeUpdateVisibleTiles(true);
    },

    get tileManager() { return this._tileManagers?.[0] ?? null; },

    // ========================================================================
    // Реестр растровых слоёв
    // ========================================================================

_rebuildRasterRegistry() {
    this._rasterLayers   = this.layers.filter((l: any) => isRasterLayer(l));
    this._elevationLayer = this.layers.find((l: any) => !!l.elevation) ?? null;
    this._tileLayer      = this._rasterLayers[0] ?? this._elevationLayer ?? null;

    this.hasTileLayers = this.layers.some((layer: any) =>
        !!(isRasterLayer(layer) || layer.elevation) ||
        (typeof layer?.addTo === 'function' &&
         (layer?.isTileLayer === true || layer?.constructor?.name?.includes?.('Tile')))
    );

    const tileCrsCode = this._tileLayer?.crs ?? this._tileLayer?.projection ?? 'EPSG:3857';
    this.tileCRS = Projections.getWorld(tileCrsCode);

    this.deformedTiles = this._rasterLayers.length > 0
        ? this._rasterLayers.some((l: any) => !this._isLayerLinear(l))
        : !(this.tileCRS === this.projection && this.projection.isMercator);
},

    _ensureTileManagerFor(layer) {
        if (!layer) return null;
        if (!this._tileManagers) this._tileManagers = [];

        let mgr = this._tileManagers.find((m: any) => m.layer === layer);
        if (mgr) return mgr;

        mgr = new TileManager(this, layer);
        this._tileManagers.push(mgr);
        return mgr;
    },

    _disposeTileManagerFor(layer) {
        if (!layer || !this._tileManagers) return;
        const idx = this._tileManagers.findIndex((m: any) => m.layer === layer);
        if (idx < 0) return;

        const mgr = this._tileManagers[idx];
        try { mgr._disposeAllTiles?.(); } catch (e) { console.warn('dispose tiles failed', e); }
        try { mgr.worker?.terminate?.(); } catch (e) { console.warn('terminate worker failed', e); }
        // Снимаем pending-очереди, чтобы старые промисы не дёргали уже
        // отцепленный менеджер.
        try {
            for (const p of mgr._buildQueue ?? []) p.resolve?.(null);
            mgr._buildQueue = [];
            for (const q of mgr._textureQueue ?? []) q.resolve?.(null);
            mgr._textureQueue = [];
            mgr._inFlightTextures?.clear?.();
        } catch (e) { /* noop */ }

        this._tileManagers.splice(idx, 1);
    },

    _tileManagerForLayer(layer) {
        if (!layer || !this._tileManagers) return null;
        return this._tileManagers.find((m: any) => m.layer === layer) ?? null;
    },

    /**
     * Регистрирует тайловый слой, уже привязанный к карте через
     * `Tile.addTo(map)`. Идемпотентно: повторный вызов для того же слоя
     * ничего не дублирует.
     */
    _registerRasterLayer(layer) {
        if (!layer) return;
        if (!this._tileManagers) this._tileManagers = [];

        const wasRaster = this._rasterLayers.length > 0;
        const already = this.layers.includes(layer);

        if (!already) this.layers.push(layer);

        // Менеджер нужен любому слою, который что-то грузит:
        // растр (texture) и/или рельеф (elevation).
        if (isRasterLayer(layer) || layer.elevation) {
            this._ensureTileManagerFor(layer);
        }

        this._rebuildRasterRegistry();
        this._rebuildLayerStack();

        // Если это первый растровый слой — сразу собираем фон, чтобы не
        // ждать следующего тика.
        if (!wasRaster && this._rasterLayers.length > 0) {
            this.createStaticBackgroundLayer?.();
        }

        this._onRasterLayersChanged();
    },

    /**
     * Отцепляет слой: dispose всех тайлов, terminate воркера,
     * удаление из `layers[]` + пересборка производных структур.
     */
    _unregisterRasterLayer(layer) {
        if (!layer) return;
        const idx = this.layers.indexOf(layer);
        if (idx < 0) return;

        this.layers.splice(idx, 1);
        this._disposeTileManagerFor(layer);
        this._rebuildRasterRegistry();
        this._rebuildLayerStack();
        this._onRasterLayersChanged();
    },

    /**
     * Единый хук «состав растровых слоёв изменился». Эмитит событие
     * для UI/attribution и форсирует обновление тайлов.
     */
    _onRasterLayersChanged() {
        try { this.emit?.('layers-changed', { layers: this.layers }); } catch (e) { /* noop */ }
        try { this.maybeUpdateVisibleTiles(true); } catch (e) {
            console.warn('_onRasterLayersChanged: update failed', e);
        }
    },

    // ========================================================================
    // Static background
    // ========================================================================

    createStaticBackgroundLayer() {
        // Плоская подложка (y≈-1.5) нужна только для плоской карты. В глобусе
        // она не строится никогда — ни из конструктора, ни из addTo.
        const clearStatic = () => {
            if (!this.staticBgGroup) return;
            while (this.staticBgGroup.children.length > 0) {
                const child = this.staticBgGroup.children[0];
                this.staticBgGroup.remove(child);
                if (child.geometry) child.geometry.dispose();
                if (child.material) {
                    if (child.material.map) child.material.map.dispose();
                    child.material.dispose();
                }
            }
        };
        if (this.globe) { clearStatic(); return; }
        if (this._rasterLayers.length === 0) return;
        const bgLayer = this._rasterLayers[0];
        if (!this._isLayerLinear(bgLayer)) return;

        clearStatic();

        // Менеджер ищем по слою, а не по индексу — после addTo/removeFromMap
        // порядок _tileManagers может не совпадать с порядком _rasterLayers.
        const mgr = this._tileManagerForLayer(bgLayer) ?? this._tileManagers?.[0];
        if (!mgr) return;

        const halfX = this.mapHalfExtentX;
        const halfY = this.mapHalfExtentY;

        const z = this.staticBgZoom;
        const tileSize = (2 * halfX) / Math.pow(2, z);
        const maxTile = (1 << z) - 1;
        for (let y = 0; y <= maxTile; y++) {
            const originZ = getOriginZ(y, tileSize, halfY);
            for (let x = 0; x <= maxTile; x++) {
                const originX = x * tileSize - halfX;
                const texUrl = this.getTextureUrl(bgLayer, z, x, y);
                const mesh = mgr.createStaticTileMesh(tileSize, originX, originZ, null);
                this.staticBgGroup.add(mesh);
                mgr.loadTextureAsync(texUrl).then((tex: any) => {
                    if (this._disposed || !mgr || !this.staticBgGroup) return;
                    if (tex && mesh.parent === this.staticBgGroup) mgr.setMeshTexture(mesh, tex);
                }).catch(() => {});
            }
        }
    },

    maybeUpdateVisibleTiles(force = false) {
        if (this._disposed) return;
        const now = performance.now();
        const newZoom = this.peekIdealZoom(this.continuousZoom);
        const zoomChanged = newZoom !== this.currentDiscreteZoom;
        this.currentDiscreteZoom = newZoom;
        if (!force && !zoomChanged && now - this.lastVisibleUpdateTime < this.VISIBLE_UPDATE_THROTTLE) return;
        this.lastVisibleUpdateTime = now;
        if (!this._tileManagers.length) return;
        this.camera.updateMatrixWorld(true);
        this.worldGroup.updateMatrixWorld(true);
        for (const mgr of this._tileManagers) {
            mgr.update(this.camera, this.controls.target, this.continuousZoom, this.worldGroup.position);
        }
    },
};

declare module './Core.js' {
    interface KrbMap extends CoreLayersMethods {}
}