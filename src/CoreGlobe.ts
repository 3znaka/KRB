// CoreGlobe.ts — режим «плоская карта» / «глобус»: единая инициализация
// и переключение на лету.
//
// Архитектурный инвариант:
//   * проекция  — общая для обоих режимов;
//   * поверхность (this.surface) — единственное, что отличается;
//   * ПЛОСКИЙ режим: камера «смотрит вниз», панорамирование = сдвиг
//     worldGroup.position, камера стоит над целевой точкой;
//   * ГЛОБУС: камера на орбите вокруг центра Земли, controls.target — точка
//     на поверхности, worldGroup.position ОБЯЗАН быть (0,0,0) — все слои
//     переводят world→local через worldGroup.position, и при ненулевом
//     смещении глобус уезжает, а окклюдер «съедает» проекцию кругом.
//
// Поэтому инициализация режим-зависимого состояния вынесена в
// `_initGlobeModeRig`, который вызывают И конструктор, И setGlobe.
import type { KrbMap } from './Core.js';
import { createWorldSurface } from './WorldSurface.js';

export interface CoreGlobeMethods {
    isGlobe(): boolean;
    setGlobe(enabled: boolean): void;
    /** Пересоздаёт всё, что зависит от режима (surface, camera rig, controls, окклюдер). */
    _initGlobeModeRig(globe: boolean): void;
    /** Ставит камеру в каноническую позу выбранного режима (как в конструкторе). */
    _placeCameraForMode(
        lon: number, lat: number, zoom: number, pitchDeg?: number, bearingDeg?: number,
        flatCenterXZ?: [number, number] | null,
    ): void;
}

export const CoreGlobeMixin: CoreGlobeMethods & ThisType<KrbMap> = {
    isGlobe() { return this.globe === true; },

    /**
     * Каноническая поза камеры для режима. Единственное место, где задаётся
     * «с чего начинается вид» — конструктор и setGlobe вызывают его.
     *  * глобус: controls.target — точка поверхности, камера на орбите;
     *  * плоскость: controls.target лежит в плоскости XZ, камера над ним.
     */
    _placeCameraForMode(lon, lat, zoom, pitchDeg = 0, bearingDeg = 0, flatCenterXZ = null) {
        if (!this.controls || !this.camera) return;

        if (this.globe) {
            // Цель — точка поверхности в центре экрана; поза строго сверху.
            this.controls.target.copy(this.surface.position(lon, lat, 0, this._tempVec3a));
            this._globePitch = 0;
            this._globeBearing = 0;
            this._globePitchTarget = 0;
            this._globeBearingTarget = 0;
            this.camera.up.set(0, 1, 0);
            this._globeApplyPose(this.getTargetDistanceForZoom(zoom, lat), 0, 0);
        } else {
            // Плоская цель: готовые world-координаты (конструктор) либо проекция lon/lat.
            const [cx, cz] = flatCenterXZ ?? this.projectLonLat(lon, lat);
            this.controls.target.set(cx, 0, cz);
            const dist = this.getTargetDistanceForZoom(zoom);
            const pitchRad = (pitchDeg ?? 0) * Math.PI / 180;
            const bearingRad = (bearingDeg ?? 0) * Math.PI / 180;
            const sinP = Math.sin(pitchRad);
            const cosP = Math.cos(pitchRad);
            // z = -y, поэтому «север» на плоскости — это -Z (см. Core.ts).
            this.camera.position.set(
                cx - dist * sinP * Math.sin(bearingRad),
                dist * cosP,
                cz + dist * sinP * Math.cos(bearingRad),
            );
            this.camera.up.set(0, 1, 0);
        }
        this.controls.update();
        this.camera.updateMatrixWorld(true);
    },

    /**
     * Единая точка инициализации режим-зависимого состояния.
     * Вызывается конструктором и setGlobe — поведение гарантированно совпадает.
     * Ожидает, что this.projection, this.worldGroup и this.controls уже созданы.
     */
    _initGlobeModeRig(globe) {
        this.globe = globe === true;

        // ── 1. Поверхность мира ──────────────────────────────────────
        this.surface = createWorldSurface(this.projection, this.globe);
        this._surfaceMaxHeightCache?.clear?.();
        this.globalElevCache?.clear?.();

        // ── 2. Диапазон зума ─────────────────────────────────────────
        // На глобусе можно «отъехать» дальше, чтобы видеть сферу целиком.
        if (this.view) {
            this.MIN_ZOOM = this.view.minZoom;
            if (this.globe) this.MIN_ZOOM = Math.min(this.MIN_ZOOM, -3);
        }

        // ── 3. Панорамирование глобуса = вращение, а не сдвиг мира ────
        // worldGroup.position в глобусе обязан быть нулём: все слои и
        // окклюдер считают локальные координаты вычитанием worldGroup.position.
        // (В конструкторе worldGroup создаётся раньше — вызов безопасен.)
        this.worldGroup?.position.set(0, 0, 0);

        if (this.controls) {
            // Как в f643160: и панорама, и вращение делаем сами (см. CoreCamera.initControls).
            // Нативный OrbitControls на плоской карте перехватывает LEFT=PAN и конфликтует
            // с EMA-инерцией. Поэтому enablePan/enableRotate всегда false на плоскости.
            // На глобусе enablePan тоже false (вращение орбиты делает _globeOrbit).
            this.controls.enablePan = false;
            this.controls.enableRotate = false;
            this.controls.minDistance = this.globe ? 1 : 0;
            this.controls.maxDistance = this.globe ? 1e9 : Infinity;
        }

        // ── 4. Окклюдер появляется только на глобусе и только после
        //        добавления worldGroup в сцену (порядок хранится в CoreLifecycle).
        if (this._globeOccluder) {
            this.worldGroup?.remove(this._globeOccluder);
            this._globeOccluder.geometry?.dispose?.();
            this._globeOccluder.material?.dispose?.();
            this._globeOccluder = null;
        }
        if (this.globe && this.worldGroup && typeof this.surface?.createOccluder === 'function') {
            this._globeOccluder = this.surface.createOccluder();
            if (this._globeOccluder) this.worldGroup.add(this._globeOccluder);
        }

        // Сбрасываем накопленное состояние камеры/глобуса, чтобы переключение
        // не унаследовало наклон или инерцию другого режима.
        this._globePitch = 0;
        this._globeBearing = 0;
        this._globePitchTarget = 0;
        this._globeBearingTarget = 0;
        this._resetInertia();
    },

    setGlobe(enabled) {
        if (this._disposed) return;
        const next = enabled === true;
        if (next === (this.globe === true)) return;

        // Канонический центр — до смены поверхности (плоский projectLonLat).
        const [lon0, lat0] = this.getCenter();
        const zoom = this.continuousZoom;
        // Наклон/поворот переносим на плоскость; на глобусе гейт сам его обнулит.
        const pitchDeg = next ? 0 : this.getPitch();
        const bearingDeg = next ? 0 : this.getBearing();

        // Отменяем полёт камеры и инерцию: они держат ссылки на старый режим.
        if (this._cameraAnimFrame !== null) cancelAnimationFrame(this._cameraAnimFrame);
        this._cameraAnimation = null;
        this._cameraAnimFrame = null;
        this._cameraAnimations.pitch = null;
        this._cameraAnimations.bearing = null;
        this._zoomPivotActive = false;

        // 1. Снять объектные слои, как в setCrs: их меш/материал/маска привязаны
        //    к поверхности и окклюдеру старого режима. Порядок и видимость сохраняем.
        const dynState = this._dynamicLayers.map(l => ({
            layer: l,
            visible: typeof l.isVisible === 'function' ? l.isVisible() : (l.visible !== false),
        }));
        for (const l of this._dynamicLayers) {
            try { l.removeFromMap?.(); } catch (e) { console.warn(e); }
            (l as any)._map = null;
        }

        // 2. Сбросить тайлы и статический фон (воркеры не трогаем).
        for (const mgr of this._tileManagers) {
            try { mgr._disposeAllTiles?.(); } catch (e) { console.warn(e); }
            try { mgr.textureCache?.clear(); } catch {}
            try { mgr._staticBgAllowed = false; } catch {}
            try { mgr._inFlightTextures?.clear?.(); } catch {}
        }
        if (this.staticBgGroup) {
            while (this.staticBgGroup.children.length > 0) {
                const c = this.staticBgGroup.children[0];
                this.staticBgGroup.remove(c);
                c.geometry?.dispose?.();
                c.material?.map?.dispose?.();
                c.material?.dispose?.();
            }
            this.staticBgGroup.visible = false;
        }

        // 3. Режим, поверхность, controls, окклюдер, worldGroup.position.
        this._initGlobeModeRig(next);

        // 4. Поза камеры в новом режиме — та же функция, что у конструктора.
        this._placeCameraForMode(lon0, lat0, zoom, pitchDeg, bearingDeg);

        // 5. Перецепить слои под новый режим (addTo заново строит геометрию/маску).
        const reattached: any[] = [];
        for (const { layer, visible } of dynState) {
            try {
                layer.addTo(this);
                if (visible === false) this.setLayerVisible(layer, false);
                reattached.push(layer);
            } catch (e) {
                console.warn('setGlobe: reattach failed', layer, e);
            }
        }
        this._dynamicLayers = reattached;
        this._rebuildLayerStack();

        if (this._rasterLayers.length > 0 && this.staticBgZoom > 0) {
            this.createStaticBackgroundLayer();
        }

        this._lastBoundsCheck = null;
        this.lastVisibleUpdateTime = 0;
        this._firstRenderDone = false;

        if (this.textManager?.reset) this.textManager.reset();
        if (this.popupManager?.reset) this.popupManager.reset();

        // 6. Тяжёлую работу тайлов — на следующий кадр, чтобы переключение не
        //    блокировало UI синхронно.
        requestAnimationFrame(() => {
            if (this._disposed) return;
            this.maybeUpdateVisibleTiles(true);
        });

        try { this.emit?.('globe-changed', { globe: next }); } catch {}
    },
};

declare module './Core.js' {
    interface KrbMap extends CoreGlobeMethods {}
}