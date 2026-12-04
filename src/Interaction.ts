/** Р СљР ВµР Р…Р ВµР Т‘Р В¶Р ВµРЎР‚ hover/click Р Т‘Р В»РЎРЏ mesh-Р С•Р В±РЎР‰Р ВµР С”РЎвЂљР С•Р Р† РЎвЂЎР ВµРЎР‚Р ВµР В· raycast Р С‘ Р В·Р В°Р С—РЎР‚Р С•РЎРѓР С•Р Р† queryRenderedFeatures. */

import { THREE } from './js_TP/tpb.js';
import { _getMarkerFromElement } from './Marker.js';
import type { Marker } from './Marker.js';
import type { SpatialObject } from './SpatialObject.js';
import type { Layer } from './Layers.js';

// =====================================================================
// Р СџРЎС“Р В±Р В»Р С‘РЎвЂЎР Р…РЎвЂ№Р Вµ РЎвЂљР С‘Р С—РЎвЂ№
// =====================================================================

export interface InteractionCallbacks {
    /** Р СљР ВµРЎв‚¬Р С‘ Р С•Р В±РЎР‰Р ВµР С”РЎвЂљР В° Р Т‘Р В»РЎРЏ raycast. Р СџРЎС“РЎРѓРЎвЂљР С•Р в„– Р СР В°РЎРѓРЎРѓР С‘Р Р† / `null` РІР‚вЂќ Р С—РЎР‚Р С•Р С—РЎС“РЎРѓРЎвЂљР С‘РЎвЂљРЎРЉ. */
    getMeshes: () => any[] | null;
    /** Р СљР С‘РЎР‚Р С•Р Р†Р В°РЎРЏ bounding-РЎРѓРЎвЂћР ВµРЎР‚Р В° Р Т‘Р В»РЎРЏ broad-phase. `null` РІР‚вЂќ Р В±Р ВµР В· Р С•РЎвЂљРЎРѓР ВµРЎвЂЎР ВµР Р…Р С‘РЎРЏ. */
    getBoundingSphere?: () => { center: any; radius: number } | null;
    /** Р С™Р С•Р В»Р В±РЎРЊР С” hover. Р вЂўРЎРѓР В»Р С‘ Р В·Р В°Р Т‘Р В°Р Р… РІР‚вЂќ Р С—РЎР‚Р С‘Р С•РЎР‚Р С‘РЎвЂљР ВµРЎвЂљР Р…Р ВµР Вµ tooltip-Р В»Р С•Р С–Р С‘Р С”Р С‘. */
    onHover?: (isHovered: boolean) => void;
    /** Р С™Р С•Р В»Р В±РЎРЊР С” Р С”Р В»Р С‘Р С”Р В°. Р вЂ™РЎвЂ№Р В·РЎвЂ№Р Р†Р В°Р ВµРЎвЂљРЎРѓРЎРЏ РЎвЂљР С•Р В»РЎРЉР С”Р С• Р ВµРЎРѓР В»Р С‘ Р С”Р В»Р С‘Р С” Р Р…Р Вµ Р В±РЎвЂ№Р В» Р Т‘РЎР‚Р В°Р С–Р С•Р С. */
    onClick?: (event: PointerEvent | MouseEvent, obj: SpatialObject) => void;
    /** HTML РЎвЂљРЎС“Р В»РЎвЂљР С‘Р С—Р В° (Р С‘Р В»Р С‘ `null`). Р СџР С•Р С”Р В°Р В·РЎвЂ№Р Р†Р В°Р ВµРЎвЂљРЎРѓРЎРЏ РЎвЂЎР ВµРЎР‚Р ВµР В· `map.popupManager`. */
    getTooltip?: () => string | null;
    /** Р вЂќР С•Р С—Р С•Р В»Р Р…Р С‘РЎвЂљР ВµР В»РЎРЉР Р…РЎвЂ№Р в„– РЎвЂћР С‘Р В»РЎРЉРЎвЂљРЎР‚ Р Р†Р С‘Р Т‘Р С‘Р СР С•РЎРѓРЎвЂљР С‘. */
    isVisible?: () => boolean;
    /** Р Р€РЎвЂЎР В°РЎРѓРЎвЂљР Р†Р С•Р Р†Р В°РЎвЂљРЎРЉ РЎвЂљР С•Р В»РЎРЉР С”Р С• Р Р† Р СР С•Р В±Р С‘Р В»РЎРЉР Р…Р С•Р С РЎвЂљР В°РЎвЂЎ-РЎР‚Р ВµР В¶Р С‘Р СР Вµ. */
    isMobileOnly?: boolean;
}

export interface ScreenPoint {
    /** CSS-Р С—Р С‘Р С”РЎРѓР ВµР В»Р С‘ Р С•РЎвЂљР Р…Р С•РЎРѓР С‘РЎвЂљР ВµР В»РЎРЉР Р…Р С• Р В»Р ВµР Р†Р С•Р С–Р С• Р Р†Р ВµРЎР‚РЎвЂ¦Р Р…Р ВµР С–Р С• РЎС“Р С–Р В»Р В° canvas. */
    x: number;
    y: number;
}

export interface QueryRenderedFeature {
    /** Р С›Р В±РЎР‰Р ВµР С”РЎвЂљ Р С”Р В°РЎР‚РЎвЂљРЎвЂ№ (`Polygon`, `Marker`, `Area3D`, `Image`, РІР‚В¦). */
    object: SpatialObject;
    /** Р РЋР В»Р С•Р в„–, Р С” Р С”Р С•РЎвЂљР С•РЎР‚Р С•Р СРЎС“ Р С—РЎР‚Р С‘Р Р†РЎРЏР В·Р В°Р Р… Р С•Р В±РЎР‰Р ВµР С”РЎвЂљ (`null`, Р ВµРЎРѓР В»Р С‘ Р В±Р ВµР В· РЎРѓР В»Р С•РЎРЏ). */
    layer: Layer | null;
    /** Р СћР С•РЎвЂЎР С”Р В° Р С—Р С•Р С—Р В°Р Т‘Р В°Р Р…Р С‘РЎРЏ Р Р† WGS84 (`[lon, lat]`). */
    point: [number, number];
    /** `object.getProperties()` РІР‚вЂќ Р В±Р С‘Р В·Р Р…Р ВµРЎРѓ-Р Т‘Р В°Р Р…Р Р…РЎвЂ№Р Вµ. */
    properties: Record<string, any>;
}

// =====================================================================
// Р вЂ™Р Р…РЎС“РЎвЂљРЎР‚Р ВµР Р…Р Р…Р С‘Р Вµ РЎвЂљР С‘Р С—РЎвЂ№
// =====================================================================

interface Entry {
    obj: SpatialObject;
    getMeshes: () => any[] | null;
    getBoundingSphere: (() => { center: any; radius: number } | null) | null;
    onHover: ((isHovered: boolean) => void) | null;
    onClick: ((event: PointerEvent | MouseEvent, obj: SpatialObject) => void) | null;
    getTooltip: (() => string | null) | null;
    isVisible: (() => boolean) | null;
    isMobileOnly: boolean;
    wasHovered: boolean;
}

interface Handlers {
    pointerdown: (e: PointerEvent) => void;
    pointermove: (e: PointerEvent) => void;
    pointerup: (e: PointerEvent) => void;
    pointercancel: (e: PointerEvent) => void;
    pointerleave: (e: PointerEvent) => void;
}

// =====================================================================
// InteractionManager
// =====================================================================

/** Р СљР ВµР Р…Р ВµР Т‘Р В¶Р ВµРЎР‚ Р Р†Р В·Р В°Р С‘Р СР С•Р Т‘Р ВµР в„–РЎРѓРЎвЂљР Р†Р С‘РЎРЏ (Р С•Р Т‘Р С‘Р Р… Р Р…Р В° Р С”Р В°РЎР‚РЎвЂљРЎС“, Р Т‘Р С•РЎРѓРЎвЂљРЎС“Р С—Р ВµР Р… Р С”Р В°Р С” map.interaction). */
export class InteractionManager {
    private _map: any;

    /** Р вЂ”Р В°РЎР‚Р ВµР С–Р С‘РЎРѓРЎвЂљРЎР‚Р С‘РЎР‚Р С•Р Р†Р В°Р Р…Р Р…РЎвЂ№Р Вµ Р В·Р В°Р С—Р С‘РЎРѓР С‘ (Set: Р С—Р С•РЎР‚РЎРЏР Т‘Р С•Р С” РЎР‚Р ВµР С–Р С‘РЎРѓРЎвЂљРЎР‚Р В°РЎвЂ Р С‘Р С‘, O(1) РЎС“Р Т‘Р В°Р В»Р ВµР Р…Р С‘Р Вµ). */
    private _entries: Set<Entry> = new Set();

    /** Р СљР В°Р С—Р С—Р С‘Р Р…Р С– Object3D РІвЂ вЂ™ entry. Р РЋРЎвЂљРЎР‚Р С•Р С‘РЎвЂљРЎРѓРЎРЏ Р Р…Р В° Р С”Р В°Р В¶Р Т‘РЎвЂ№Р в„– raycast. */
    private _meshToEntry: Map<any, Entry> = new Map();

    private _raycaster: any = new THREE.Raycaster();
    private _mouseNDC: any = new THREE.Vector2();
    private _broadPhaseSphere: any = new THREE.Sphere();

    private _lastRaycastTime = 0;
    /** Р СћРЎР‚Р С•РЎвЂљРЎвЂљР В»Р С‘Р Р…Р С– hover-raycast: 33 Р СРЎРѓ РІвЂ°в‚¬ 30 Р вЂњРЎвЂ . */
    private _raycastThrottleMs = 33;

    private _pointerDownX = 0;
    private _pointerDownY = 0;
    private _pointerDownActive = false;
    /** Р СџР С•РЎР‚Р С•Р С– РЎРѓР СР ВµРЎвЂ°Р ВµР Р…Р С‘РЎРЏ (px) Р Т‘Р В»РЎРЏ Р’В«Р С”Р В»Р С‘Р С” vs Р Т‘РЎР‚Р В°Р С–Р’В». */
    private _clickMoveThreshold = 5;

    /** Р вЂ”Р В°Р С—Р С‘РЎРѓРЎРЉ, Р С”Р С•РЎвЂљР С•РЎР‚Р В°РЎРЏ РЎРѓР ВµР в„–РЎвЂЎР В°РЎРѓ Р С—Р С•Р Т‘ Р С”РЎС“РЎР‚РЎРѓР С•РЎР‚Р С•Р С (desktop) Р С‘Р В»Р С‘ tap-active (mobile). */
    private _hoveredEntry: Entry | null = null;
    /** Р вЂ”Р В°Р С—Р С‘РЎРѓРЎРЉ, Р С—Р С• Р С”Р С•РЎвЂљР С•РЎР‚Р С•Р в„– Р С—РЎР‚Р С•Р С‘Р В·Р С•РЎв‚¬РЎвЂР В» pointerdown (mobile). */
    private _pressedEntry: Entry | null = null;

    private _handlers: Handlers | null = null;
    private _attached = false;

    private _isMobile = false;
    private _isMobileResolved = false;

    constructor(map: any) {
        this._map = map;
    }

    // =================================================================
    // Р СџРЎС“Р В±Р В»Р С‘РЎвЂЎР Р…РЎвЂ№Р в„– API
    // =================================================================

    /** Р В Р ВµР С–Р С‘РЎРѓРЎвЂљРЎР‚Р С‘РЎР‚РЎС“Р ВµРЎвЂљ mesh-Р С•Р В±РЎР‰Р ВµР С”РЎвЂљ; Р С—Р С•Р Р†РЎвЂљР С•РЎР‚Р Р…Р В°РЎРЏ РЎР‚Р ВµР С–Р С‘РЎРѓРЎвЂљРЎР‚Р В°РЎвЂ Р С‘РЎРЏ Р В·Р В°Р СР ВµР Р…РЎРЏР ВµРЎвЂљ Р В·Р В°Р С—Р С‘РЎРѓРЎРЉ. Р вЂ™Р С•Р В·Р Р†РЎР‚Р В°РЎвЂ°Р В°Р ВµРЎвЂљ РЎвЂћРЎС“Р Р…Р С”РЎвЂ Р С‘РЎР‹ Р С•РЎвЂљР СР ВµР Р…РЎвЂ№. */
    register(obj: SpatialObject, callbacks: InteractionCallbacks): () => void {
        if (!obj || !callbacks || typeof callbacks.getMeshes !== 'function') {
            console.warn('InteractionManager.register: obj and callbacks.getMeshes are required');
            return () => {};
        }

        this.unregister(obj);

        const entry: Entry = {
            obj,
            getMeshes: callbacks.getMeshes,
            getBoundingSphere: callbacks.getBoundingSphere ?? null,
            onHover: callbacks.onHover ?? null,
            onClick: callbacks.onClick ?? null,
            getTooltip: callbacks.getTooltip ?? null,
            isVisible: callbacks.isVisible ?? null,
            isMobileOnly: callbacks.isMobileOnly === true,
            wasHovered: false,
        };
        this._entries.add(entry);

        this._ensureListeners();
        return () => this.unregister(obj);
    }

    /** Р РЋР Р…Р С‘Р СР В°Р ВµРЎвЂљ РЎР‚Р ВµР С–Р С‘РЎРѓРЎвЂљРЎР‚Р В°РЎвЂ Р С‘РЎР‹ Р С•Р В±РЎР‰Р ВµР С”РЎвЂљР В° (Р Р†РЎвЂ№Р В·РЎвЂ№Р Р†Р В°Р ВµРЎвЂљ onHover(false) Р С—РЎР‚Р С‘ hover); Р В±Р ВµР В· Р В·Р В°Р С—Р С‘РЎРѓР ВµР в„– РЎРѓР Р…Р С‘Р СР В°Р ВµРЎвЂљ РЎРѓР В»РЎС“РЎв‚¬Р В°РЎвЂљР ВµР В»Р С‘. */
    unregister(obj: SpatialObject): void {
        for (const entry of this._entries) {
            if (entry.obj !== obj) continue;

            if (entry.wasHovered) {
                entry.wasHovered = false;
                if (entry.onHover) {
                    try { entry.onHover(false); } catch { /* swallow */ }
                } else if (entry.getTooltip && this._map.popupManager) {
                    this._map.popupManager.hide();
                }
            }
            if (this._hoveredEntry === entry) this._hoveredEntry = null;
            if (this._pressedEntry === entry) this._pressedEntry = null;
            this._entries.delete(entry);
            break;
        }
        if (this._entries.size === 0) {
            this._detachListeners();
        }
    }

    /** Р СџР С•Р В»Р Р…Р С•РЎРѓРЎвЂљРЎРЉРЎР‹ Р С•РЎРѓРЎвЂљР В°Р Р…Р В°Р Р†Р В»Р С‘Р Р†Р В°Р ВµРЎвЂљ Р СР ВµР Р…Р ВµР Т‘Р В¶Р ВµРЎР‚: РЎРѓР Р…Р С‘Р СР В°Р ВµРЎвЂљ hover, Р С•РЎвЂЎР С‘РЎвЂ°Р В°Р ВµРЎвЂљ РЎР‚Р ВµР ВµРЎРѓРЎвЂљРЎР‚ Р С‘ РЎРѓР В»РЎС“РЎв‚¬Р В°РЎвЂљР ВµР В»Р С‘. */
    destroy(): void {
        for (const entry of this._entries) {
            if (entry.wasHovered) {
                entry.wasHovered = false;
                if (entry.onHover) {
                    try { entry.onHover(false); } catch { /* swallow */ }
                }
            }
        }
        this._entries.clear();
        this._meshToEntry.clear();
        this._hoveredEntry = null;
        this._pressedEntry = null;
        this._detachListeners();
    }

    /** Р вЂ™Р С•Р В·Р Р†РЎР‚Р В°РЎвЂ°Р В°Р ВµРЎвЂљ Р С•Р В±РЎР‰Р ВµР С”РЎвЂљРЎвЂ№ Р С—Р С•Р Т‘ РЎРЊР С”РЎР‚Р В°Р Р…Р Р…Р С•Р в„– РЎвЂљР С•РЎвЂЎР С”Р С•Р в„– (raycast + DOM-Р СР В°РЎР‚Р С”Р ВµРЎР‚РЎвЂ№), Р В±Р ВµР В· Р С‘Р В·Р СР ВµР Р…Р ВµР Р…Р С‘РЎРЏ hover. */
    queryRenderedFeatures(screen: ScreenPoint): QueryRenderedFeature[] {
        const result: QueryRenderedFeature[] = [];
        const seen = new Set<SpatialObject>();

        // РІвЂќР‚РІвЂќР‚ 1. Mesh-Р С•Р В±РЎР‰Р ВµР С”РЎвЂљРЎвЂ№ РЎвЂЎР ВµРЎР‚Р ВµР В· raycast РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚
        this._setNDCFromScreen(screen.x, screen.y);
        this._raycaster.setFromCamera(this._mouseNDC, this._map.camera);
        const meshes = this._collectMeshes(false);

        if (meshes.length > 0) {
            const hits = this._raycaster.intersectObjects(meshes, false);
            for (const hit of hits) {
                const entry = this._meshToEntry.get(hit.object);
                if (!entry) continue;
                const obj = entry.obj;
                if (seen.has(obj)) continue;
                seen.add(obj);
                result.push(this._buildFeatureFromHit(obj, hit));
            }
        }

        // РІвЂќР‚РІвЂќР‚ 2. DOM-Р СР В°РЎР‚Р С”Р ВµРЎР‚РЎвЂ№ РЎвЂЎР ВµРЎР‚Р ВµР В· elementFromPoint РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚РІвЂќР‚
        const canvas = this._map.renderer?.domElement as HTMLCanvasElement | undefined;
        if (canvas) {
            const rect = canvas.getBoundingClientRect();
            const el = document.elementFromPoint(
                rect.left + screen.x,
                rect.top + screen.y,
            );
            const markerEl = el instanceof HTMLElement
                ? el.closest('.krb-marker')
                : null;
            const marker = markerEl instanceof HTMLElement
                ? _getMarkerFromElement(markerEl)
                : null;

            if (marker && !seen.has(marker)) {
                seen.add(marker);
                const ll = marker.getLonLat() ?? marker.getCenter() ?? null;
result.push({
    object: marker,
    layer: marker.getLayer(),
    point: ll ? [ll[0], ll[1]] : [NaN, NaN],
    properties: marker.getProperties(),
});
            }
        }

        return result;
    }

    // =================================================================
    // Р вЂ™Р Р…РЎС“РЎвЂљРЎР‚Р ВµР Р…Р Р…Р ВµР Вµ: mobile, listeners
    // =================================================================

    private _resolveMobileFlag(): void {
        if (this._isMobileResolved) return;
        try {
            this._isMobile = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
        } catch {
            this._isMobile = false;
        }
        this._isMobileResolved = true;
    }

    private _ensureListeners(): void {
        if (this._attached) return;
        const canvas = this._map.renderer?.domElement as HTMLCanvasElement | undefined;
        if (!canvas) return;

        this._resolveMobileFlag();

        this._handlers = {
            pointerdown:   (e) => this._onPointerDown(e),
            pointermove:   (e) => this._onPointerMove(e),
            pointerup:     (e) => this._onPointerUp(e),
            pointercancel: (e) => this._onPointerCancel(e),
            pointerleave:  (e) => this._onPointerLeave(e),
        };

        canvas.addEventListener('pointerdown',   this._handlers.pointerdown,   true);
        canvas.addEventListener('pointermove',   this._handlers.pointermove,   true);
        canvas.addEventListener('pointerup',     this._handlers.pointerup,     true);
        canvas.addEventListener('pointercancel', this._handlers.pointercancel, true);
        canvas.addEventListener('pointerleave',  this._handlers.pointerleave,  true);
        this._attached = true;
    }

    private _detachListeners(): void {
        if (!this._attached) return;
        const canvas = this._map.renderer?.domElement as HTMLCanvasElement | undefined;
        if (canvas && this._handlers) {
            canvas.removeEventListener('pointerdown',   this._handlers.pointerdown,   true);
            canvas.removeEventListener('pointermove',   this._handlers.pointermove,   true);
            canvas.removeEventListener('pointerup',     this._handlers.pointerup,     true);
            canvas.removeEventListener('pointercancel', this._handlers.pointercancel, true);
            canvas.removeEventListener('pointerleave',  this._handlers.pointerleave,  true);
        }
        this._handlers = null;
        this._attached = false;
    }

    // =================================================================
    // Р вЂ™Р Р…РЎС“РЎвЂљРЎР‚Р ВµР Р…Р Р…Р ВµР Вµ: NDC, РЎРѓР В±Р С•РЎР‚ Р СР ВµРЎв‚¬Р ВµР в„–, raycast
    // =================================================================

    private _setNDCFromEvent(event: PointerEvent | MouseEvent): void {
        const rect = this._map.renderer.domElement.getBoundingClientRect();
        this._mouseNDC.set(
            ((event.clientX - rect.left) / rect.width) * 2 - 1,
            -((event.clientY - rect.top) / rect.height) * 2 + 1,
        );
    }

    private _setNDCFromScreen(x: number, y: number): void {
        const rect = this._map.renderer.domElement.getBoundingClientRect();
        this._mouseNDC.set(
            (x / rect.width) * 2 - 1,
            -(y / rect.height) * 2 + 1,
        );
    }

    /** Р РЋР С•Р В±Р С‘РЎР‚Р В°Р ВµРЎвЂљ Р СР ВµРЎв‚¬Р С‘ Р Р†Р С‘Р Т‘Р С‘Р СРЎвЂ№РЎвЂ¦ Р В·Р В°Р С—Р С‘РЎРѓР ВµР в„– Р С—Р С•РЎРѓР В»Р Вµ broad-phase; clearHover РЎРѓР В±РЎР‚Р В°РЎРѓРЎвЂ№Р Р†Р В°Р ВµРЎвЂљ hover РЎС“ Р С•РЎвЂљРЎРѓР ВµРЎвЂЎРЎвЂР Р…Р Р…РЎвЂ№РЎвЂ¦. */
    private _collectMeshes(clearHover: boolean = true): any[] {
        this._meshToEntry.clear();
        const meshes: any[] = [];
        const ray = this._raycaster.ray;

        for (const entry of this._entries) {
            // 1) Р СџР С•Р В»РЎРЉР В·Р С•Р Р†Р В°РЎвЂљР ВµР В»РЎРЉРЎРѓР С”Р С‘Р в„– РЎвЂћР С‘Р В»РЎРЉРЎвЂљРЎР‚ Р Р†Р С‘Р Т‘Р С‘Р СР С•РЎРѓРЎвЂљР С‘.
            if (entry.isVisible) {
                let visible = false;
                try { visible = entry.isVisible(); } catch { visible = false; }
                if (!visible) {
                    if (clearHover) this._clearEntryHover(entry);
                    continue;
                }
            }

            // 2) Р СљР С•Р В±Р С‘Р В»РЎРЉР Р…РЎвЂ№Р в„– РЎвЂћР С‘Р В»РЎРЉРЎвЂљРЎР‚.
            if (entry.isMobileOnly && !this._isMobile) {
                if (clearHover) this._clearEntryHover(entry);
                continue;
            }

            // 3) Broad-phase Р С—Р С• bounding sphere.
            if (entry.getBoundingSphere) {
                let bs: { center: any; radius: number } | null = null;
                try { bs = entry.getBoundingSphere(); } catch { bs = null; }
                if (bs && bs.center && typeof bs.radius === 'number') {
                    this._broadPhaseSphere.set(bs.center, bs.radius);
                    if (!ray.intersectsSphere(this._broadPhaseSphere)) {
                        if (clearHover) this._clearEntryHover(entry);
                        continue;
                    }
                }
            }

            // 4) Р РЋР С•Р В±РЎРѓРЎвЂљР Р†Р ВµР Р…Р Р…Р С• Р СР ВµРЎв‚¬Р С‘.
            let objMeshes: any[] | null = null;
            try { objMeshes = entry.getMeshes(); } catch { objMeshes = null; }
            if (!objMeshes || objMeshes.length === 0) {
                if (clearHover) this._clearEntryHover(entry);
                continue;
            }
            for (const m of objMeshes) {
                if (!m) continue;
                meshes.push(m);
                this._meshToEntry.set(m, entry);
            }
        }

        return meshes;
    }

    private _clearEntryHover(entry: Entry): void {
        if (!entry.wasHovered) return;
        entry.wasHovered = false;
        if (entry.onHover) {
            try { entry.onHover(false); } catch { /* swallow */ }
        } else if (entry.getTooltip && this._map.popupManager) {
            this._map.popupManager.hide();
        }
        if (this._hoveredEntry === entry) this._hoveredEntry = null;
    }

    /** Raycast Р С‘Р В· РЎвЂљР ВµР С”РЎС“РЎвЂ°Р ВµР С–Р С• NDC: Р Р†Р С•Р В·Р Р†РЎР‚Р В°РЎвЂ°Р В°Р ВµРЎвЂљ Р Р†Р ВµРЎР‚РЎвЂ¦Р Р…РЎР‹РЎР‹ Р В·Р В°Р С—Р С‘РЎРѓРЎРЉ Р С‘Р В»Р С‘ null (Р Т‘Р В»РЎРЏ hover-РЎвЂ Р С‘Р С”Р В»Р В°). */
    private _raycast(): { entry: Entry; hit: any } | null {
        this._raycaster.setFromCamera(this._mouseNDC, this._map.camera);
        // Тонкие линии (Polyline/Line2) по умолчанию почти не попадают под курсор:
        // порог raycast задаём в мировых единицах, соразмерно удалению камеры.
        if (this._raycaster.params?.Line) this._raycaster.params.Line.threshold = this._lineHitThreshold();
        const meshes = this._collectMeshes(true);
        if (meshes.length === 0) return null;

        const hits = this._raycaster.intersectObjects(meshes, false);
        for (const hit of hits) {
            const entry = this._meshToEntry.get(hit.object);
            if (entry) return { entry, hit };
        }
        return null;
    }

    /** Порог попадания по линии: ~6 px на экране, пересчитанный в мировые единицы на расстоянии камеры. */
    private _lineHitThreshold(): number {
        const cam: any = this._map.camera;
        const canvas = this._map.renderer?.domElement;
        const H = canvas?.clientHeight || 1;
        const PX = 6;
        if (cam.isOrthographicCamera) {
            const worldH = (cam.top - cam.bottom) / (cam.zoom || 1);
            return (PX / H) * worldH;
        }
        const dist = cam.position.length() || 1;
        const fovRad = (cam.fov * Math.PI) / 180;
        const worldH = 2 * dist * Math.tan(fovRad / 2);
        return (PX / H) * worldH;
    }

    private _applyHover(newEntry: Entry | null): void {
        if (this._hoveredEntry === newEntry) return;

        const old = this._hoveredEntry;
        if (old) {
            old.wasHovered = false;
            if (old.onHover) {
                try { old.onHover(false); } catch { /* swallow */ }
            } else if (old.getTooltip && this._map.popupManager) {
                this._map.popupManager.hide();
            }
        }

        this._hoveredEntry = newEntry;
        if (newEntry) {
            newEntry.wasHovered = true;
            if (newEntry.onHover) {
                try { newEntry.onHover(true); } catch { /* swallow */ }
            } else if (newEntry.getTooltip && this._map.popupManager) {
                let text: string | null = null;
                try { text = newEntry.getTooltip(); } catch { text = null; }
                if (text) this._map.popupManager.show(newEntry.obj, text);
            }
        }
    }

    // =================================================================
    // Р вЂ™Р Р…РЎС“РЎвЂљРЎР‚Р ВµР Р…Р Р…Р ВµР Вµ: РЎРѓР В±Р С•РЎР‚Р С”Р В° QueryRenderedFeature
    // =================================================================

    private _buildFeatureFromHit(obj: SpatialObject, hit: any): QueryRenderedFeature {
        let lon = NaN;
        let lat = NaN;
        try {
            const wp = hit.point as { x: number; y: number; z: number };
            const ll = typeof this._map.unprojectToLonLat === 'function'
                ? this._map.unprojectToLonLat(wp.x, wp.z)
                : this._map.unproject([wp.x, wp.z], 'EPSG:4326');
            lon = ll[0];
            lat = ll[1];
        } catch {
            // Р С•Р В±РЎР‰Р ВµР С”РЎвЂљ Р СР С•Р В¶Р ВµРЎвЂљ Р В±РЎвЂ№РЎвЂљРЎРЉ Р Р†Р Р…Р Вµ Р Т‘Р С•Р СР ВµР Р…Р В° Р С—РЎР‚Р С•Р ВµР С”РЎвЂ Р С‘Р С‘ РІР‚вЂќ Р С•РЎРѓРЎвЂљР В°Р Р†Р В»РЎРЏР ВµР С NaN
        }

const layer: Layer | null = obj.getLayer();

        return {
            object: obj,
            layer,
            point: [lon, lat],
            properties: obj.getProperties(),
        };
    }

    // =================================================================
    // Р С›Р В±РЎР‚Р В°Р В±Р С•РЎвЂљРЎвЂЎР С‘Р С”Р С‘ РЎС“Р С”Р В°Р В·Р В°РЎвЂљР ВµР В»РЎРЏ
    // =================================================================

    private _onPointerDown(e: PointerEvent): void {
        this._pointerDownX = e.clientX;
        this._pointerDownY = e.clientY;
        this._pointerDownActive = true;

        if (this._isMobile) {
            this._setNDCFromEvent(e);
            const result = this._raycast();
            this._pressedEntry = result ? result.entry : null;
        }
    }

    private _onPointerMove(e: PointerEvent): void {
        if (this._isMobile) return;

        const now = performance.now();
        if (now - this._lastRaycastTime < this._raycastThrottleMs) return;
        this._lastRaycastTime = now;

        this._setNDCFromEvent(e);
        const result = this._raycast();
        this._applyHover(result ? result.entry : null);
    }

    private _onPointerCancel(_e: PointerEvent): void {
        this._pointerDownActive = false;
        this._pressedEntry = null;
    }

    private _onPointerUp(e: PointerEvent): void {
        const hadPointerDown = this._pointerDownActive;
        const pressedEntry = this._pressedEntry;
        this._pointerDownActive = false;
        this._pressedEntry = null;

        if (!hadPointerDown) return;

        const dx = e.clientX - this._pointerDownX;
        const dy = e.clientY - this._pointerDownY;
        const threshold = this._clickMoveThreshold;
        if (dx * dx + dy * dy > threshold * threshold) return;

        let entry: Entry | null = null;
        if (this._isMobile) {
            entry = pressedEntry;
        } else {
            this._setNDCFromEvent(e);
            const result = this._raycast();
            entry = result ? result.entry : null;
        }

        if (!entry) {
            // Р С™Р В»Р С‘Р С” Р СР С‘Р СР С• Р С•Р В±РЎР‰Р ВµР С”РЎвЂљР В°: РЎРѓР В±РЎР‚Р В°РЎРѓРЎвЂ№Р Р†Р В°Р ВµР С Р В·Р В°Р С—Р С•Р СР Р…Р ВµР Р…Р Р…РЎвЂ№Р в„– Р С•Р В±РЎР‰Р ВµР С”РЎвЂљ, Р С‘Р Р…Р В°РЎвЂЎР Вµ
            // РЎРѓР В»Р ВµР Т‘РЎС“РЎР‹РЎвЂ°Р С‘Р в„– showAtEvent Р Р†Р С•Р В·РЎРЉР СРЎвЂРЎвЂљ Р Р†РЎвЂ№РЎРѓР С•РЎвЂљРЎС“ РЎРѓРЎвЂљР В°РЎР‚Р С•Р С–Р С• Р С—Р С•Р В»Р С‘Р С–Р С•Р Р…Р В°.
            this._map._lastPointerObject = null;
            if (this._isMobile && this._hoveredEntry) {
                this._applyHover(null);
            }
            return;
        }

        // 1) onClick Р С‘Р СР ВµР ВµРЎвЂљ Р С—РЎР‚Р С‘Р С•РЎР‚Р С‘РЎвЂљР ВµРЎвЂљ.
        if (entry.onClick) {
            // Р вЂ”Р В°Р С—Р С•Р СР С‘Р Р…Р В°Р ВµР С Р С•Р В±РЎР‰Р ВµР С”РЎвЂљ Р С”Р В»Р С‘Р С”Р В°: popupManager.showAtEvent(e, html) Р В±Р ВµР В·
            // РЎвЂљРЎР‚Р ВµРЎвЂљРЎРЉР ВµР С–Р С• Р В°РЎР‚Р С–РЎС“Р СР ВµР Р…РЎвЂљР В° Р В±Р ВµРЎР‚РЎвЂРЎвЂљ Р Р†РЎвЂ№РЎРѓР С•РЎвЂљРЎС“ РЎвЂљР С•РЎвЂЎР С”Р С‘ РЎРѓ РЎРЊРЎвЂљР С•Р С–Р С• Р С•Р В±РЎР‰Р ВµР С”РЎвЂљР В°, Р В° Р Р…Р Вµ РЎРѓ
            // РЎРЊР В»Р В»Р С‘Р С—РЎРѓР С•Р С‘Р Т‘Р В° Р С—Р С•Р Т‘ Р С”РЎС“РЎР‚РЎРѓР С•РЎР‚Р С•Р С (Р С‘Р Р…Р В°РЎвЂЎР Вµ Р С—Р С•Р С—Р В°Р С— Р С—Р В°Р Т‘Р В°Р ВµРЎвЂљ Р Р…Р В° Р В·Р ВµР СР В»РЎР‹, Р В° Р Р…Р Вµ Р Р…Р В° Р С”РЎР‚РЎвЂ№РЎв‚¬РЎС“).
            this._map._lastPointerObject = entry.obj;
            try {
                entry.onClick(e, entry.obj);
            } catch (err) {
                console.error('InteractionManager.onClick threw:', err);
            }
            return;
        }

        // 2) Р СњР С‘ hover, Р Р…Р С‘ tooltip РІР‚вЂќ Р С•Р В±РЎР‰Р ВµР С”РЎвЂљРЎС“ Р Р…Р ВµРЎвЂЎР ВµР С–Р С• Р Т‘Р ВµР В»Р В°РЎвЂљРЎРЉ.
        const hasHover = !!(entry.onHover || (entry.getTooltip && this._map.popupManager));
        if (!hasHover) return;

        // 3) Mobile: toggle. Desktop: Р С•Р В±РЎвЂ№РЎвЂЎР Р…Р С• hover РЎС“Р В¶Р Вµ Р С—РЎР‚Р С‘Р СР ВµР Р…РЎвЂР Р… Р Р…Р В° pointermove,
        //    Р Р…Р С• Р С—Р С•Р Т‘РЎРѓРЎвЂљРЎР‚Р В°РЎвЂ¦РЎС“Р ВµР СРЎРѓРЎРЏ Р Р…Р В° РЎРѓР В»РЎС“РЎвЂЎР В°Р в„– Р’В«Р С”Р В»Р С‘Р С”Р В° Р В±Р ВµР В· Р Т‘Р Р†Р С‘Р В¶Р ВµР Р…Р С‘РЎРЏР’В».
        if (this._isMobile) {
            if (this._hoveredEntry === entry) {
                this._applyHover(null);
            } else {
                this._applyHover(entry);
            }
        } else if (this._hoveredEntry !== entry) {
            this._applyHover(entry);
        }
    }

    private _onPointerLeave(_e: PointerEvent): void {
        if (this._isMobile) return;
        this._applyHover(null);
    }
}