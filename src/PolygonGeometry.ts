/** PolygonGeometry.ts — построение геометрии полигона: заливка, экструзия, обводка, UV. */
import { THREE, Line2, LineMaterial, LineGeometry } from './js_TP/tpb.js';
import { Projections } from './Projections.js';
import {
    type UVParams,
    POLYGON_RENDER_ORDER, INVALID_EDGE_FRACTION, DEFAULT_FILL_PATTERN_SCALE,
    crossY, flipIndices, approxVisualCenter, getSharedPatternTexture, applyGapMaskToMaterial,
    triangulatePolygonCDT, triangulatePolygonEarcut,
    azimuthalEquidistant, inverseAzimuthalEquidistant, sphericalCentroidLonLat,
    centralAngle, interpolateSurface, findSelfIntersections, splitRingAtSelfIntersections,
} from './PolygonUtils.js';
import type { Polygon } from './Polygon.js';

/** Убирает почти вырожденные треугольники earcut (тонкие «волоски» на глобусе). */
function filterNearDegenerateTriangles(coords: number[], indices: number[], relativeAreaEpsilon = 1e-6): number[] {
    if (indices.length < 3) return indices;
    const out: number[] = [];
    for (let i = 0; i + 2 < indices.length; i += 3) {
        const ia = indices[i] * 2, ib = indices[i + 1] * 2, ic = indices[i + 2] * 2;
        const ax = coords[ia], ay = coords[ia + 1];
        const bx = coords[ib], by = coords[ib + 1];
        const cx = coords[ic], cy = coords[ic + 1];
        const abx = bx - ax, aby = by - ay;
        const bcx = cx - bx, bcy =cy - by;
        const cax = ax - cx, cay = ay - cy;
        const maxEdgeSq = Math.max(abx * abx + aby * aby, bcx * bcx + bcy * bcy, cax * cax + cay * cay);
        const twiceArea = Math.abs(abx * (cy - ay) - aby * (cx - ax));
        if (!(maxEdgeSq > 0) || twiceArea <= maxEdgeSq * relativeAreaEpsilon) continue;
        out.push(indices[i], indices[i + 1], indices[i + 2]);
    }
    return out;
}


/** Максимальная длина ребра на сфере до деления, градусы (крупный шаг, по умолчанию 0.75). */
let globeSubdivideDeg = 0.75;
/** Шаг для самых мелких полигонов (размер ≤ SMALL_SIZE_DEG), градусы. */
let globeSubdivideSmallDeg = 0.75;
/** Размер полигона (градусы), начиная с которого действует мелкий шаг. */
const SMALL_SIZE_DEG = 2;
/** Размер полигона (градусы), начиная с которого действует крупный шаг. */
const LARGE_SIZE_DEG = 15;

export function setGlobeSubdivideDeg(deg: number): void {
    if (Number.isFinite(deg) && deg > 0) globeSubdivideDeg = deg;
}
export function getGlobeSubdivideDeg(): number {
    return globeSubdivideDeg;
}
export function setGlobeSubdivideSmallDeg(deg: number): void {
    if (Number.isFinite(deg) && deg > 0) globeSubdivideSmallDeg = deg;
}
/** Шаг субдивизии (радианы) по размеру полигона: крупный, мелкий или интерполяция между ними. */
export function subdivideStepRadFor(lonLats: Array<[number, number] | null>): number {
    let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
    for (const p of lonLats) {
        if (!p) continue;
        if (p[0] < minLon) minLon = p[0]; if (p[0] > maxLon) maxLon = p[0];
        if (p[1] < minLat) minLat = p[1]; if (p[1] > maxLat) maxLat = p[1];
    }
    const size = Math.max(maxLon - minLon, maxLat - minLat);
    let deg: number;
    if (!Number.isFinite(size) || size >= LARGE_SIZE_DEG) deg = globeSubdivideDeg;
    else if (size <= SMALL_SIZE_DEG) deg = globeSubdivideSmallDeg;
    else {
        const t = (size - SMALL_SIZE_DEG) / (LARGE_SIZE_DEG - SMALL_SIZE_DEG);
        deg = globeSubdivideSmallDeg + (globeSubdivideDeg - globeSubdivideSmallDeg) * t;
    }
    return deg * Math.PI / 180;
}
/** Включает децимацию контура на глобусе. Выключено: ломало заливку (см. историю). */
const DECIMATE_INTERIOR = false;
/** Порог углового отклонения точки контура от её соседей на сфере, градусы. */
const DECIMATE_TOLERANCE_DEG = 0.2;

/** Децимация контуров по угловому отклонению на сфере с перетриангуляцией earcut. */
function decimateContourAndRetriangulate(
    coords: number[],
    holeIndices: number[],
    sphere: Array<{ x: number; y: number; z: number } | null>,
    toleranceRad: number,
): { coords: number[]; indices: number[]; keep: number[] } {
    const vertCount = coords.length / 2;
    const ringStarts = [0, ...holeIndices].map(s => s);
    const ringEnds = [...holeIndices, vertCount];
    const keep: number[] = []; // исходные индексы выживших вершин
    const newHoles: number[] = [];

    for (let r = 0; r < ringStarts.length; r++) {
        const s = ringStarts[r], e = ringEnds[r];
        const n = e - s;
        if (r > 0) newHoles.push(keep.length);
        if (n < 4) { for (let i = s; i < e; i++) keep.push(i); continue; }

        // Итеративно удаляем вершины с малым угловым отклонением.
        const alive: number[] = [];
        for (let i = s; i < e; i++) alive.push(i);
        let changed = true;
        while (changed && alive.length > 3) {
            changed = false;
            for (let k = 0; k < alive.length && alive.length > 3; k++) {
                const prev = alive[(k - 1 + alive.length) % alive.length];
                const cur = alive[k];
                const next = alive[(k + 1) % alive.length];
                const sp = sphere[prev], sc = sphere[cur], sn = sphere[next];
                if (!sp || !sc || !sn) continue;
                const sx = sp.x + sn.x, sy = sp.y + sn.y, sz = sp.z + sn.z;
                const sl = Math.hypot(sx, sy, sz);
                const lc = Math.hypot(sc.x, sc.y, sc.z);
                if (!(sl > 1e-9) || !(lc > 1e-9)) continue;
                const cosA = Math.max(-1, Math.min(1,
                    (sc.x * sx + sc.y * sy + sc.z * sz) / (lc * sl)));
                if (Math.acos(cosA) <= toleranceRad) {
                    alive.splice(k, 1);
                    changed = true;
                    k--;
                }
            }
        }
        for (const i of alive) keep.push(i);
    }

    // Новые координаты по выжившим вершинам (порядок сохраняется по кольцам).
    const newCoords: number[] = [];
    for (const i of keep) newCoords.push(coords[i * 2], coords[i * 2 + 1]);
    const indices = triangulatePolygonEarcut(newCoords, newHoles);
    return { coords: newCoords, indices, keep };
}
/** Упорядоченное по обходу кольцо соседей вершины v по её треугольникам. */
function starRing(v: number, tris: number[][]): number[] | null {
    // Для каждого треугольника (v, a, b) ребро a->b задаёт направление обхода.
    const next = new Map<number, number>();
    for (const tri of tris) {
        const k = tri.indexOf(v);
        if (k < 0) continue;
        const a = tri[(k + 1) % 3];
        const b = tri[(k + 2) % 3];
        next.set(a, b);
    }
    if (next.size === 0) return null;
    const start = next.keys().next().value as number;
    const ring: number[] = [start];
    let cur = next.get(start);
    while (cur !== undefined && cur !== start && ring.length <= next.size) {
        ring.push(cur);
        cur = next.get(cur);
    }
    if (ring.length !== next.size) return null; // звезда не замкнута — не трогаем
    return ring;
}

/** Earcut по локальному плоскому кольцу (внутренний вызов, без дырок). */
function earcutRing(coords: number[]): number[] | null {
    const idx = triangulatePolygonEarcut(coords, []);
    return idx && idx.length ? idx : null;
}

export interface PolygonGeometry {
    _disposeMeshes(): void;
    _isPolarOrWrapping(): boolean;
    _projectionHasLobes(map: any): boolean;
    _loadFillPattern(): void;
    _configureFillPatternTexture(): void;
    _applyFillPatternToMaterials(): void;
    _computeUVParams(patternScale: number): UVParams;
    _updateFillUVs(): void;
    _createSurfaceMaterial(forStrokeUnderlay?: boolean): any;
    _applyShadowFlags(mesh: any): void;
    _hasAntimeridianWrap(): boolean;
    _isGeometryInvalid(ringStartIndices: number[], worldSize: number): boolean;
    _triangulateFromRings(): number[];
    _splitRenderRing0(rings: any[]): Array<Array<[number, number]>>;
    _subdivideGlobeTriangles(indices: number[], lonLats: Array<[number, number] | null>, contourCount: number, holeIndices: number[], maxStepRad: number, planeCenter?: [number, number] | null): number[];
    _sphereVerticesFor(lonLats: Array<[number, number] | null>): Array<{ x: number; y: number; z: number } | null>;
    _buildFillGeometry(map: any): void;
    _buildBottomAndSides(points2D: any[], topUVs: Float32Array, bottomIndices: number[], patternScale: number): void;
    _buildStrokeGeometry(map: any): void;
}

export const PolygonGeometryMixin = {
    /** 3D-позиции вершин на поверхности для углового критерия децимации (без lon/lat — null). */
    _sphereVerticesFor(this: Polygon, lonLats: Array<[number, number] | null>) {
        const surface = (this as any)._map?.surface;
        const out: Array<{ x: number; y: number; z: number } | null> = new Array(lonLats.length).fill(null);
        if (!surface) return out;
        for (let i = 0; i < lonLats.length; i++) {
            const ll = lonLats[i];
            if (!ll) continue;
            const v = surface.position(ll[0], ll[1], 0, new THREE.Vector3());
            if (v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)) {
                out[i] = { x: v.x, y: v.y, z: v.z };
            }
        }
        return out;
    },

    /** Делит длинные ребра earcut-треугольников на сфере (середины кэшируются для бесшовности). */
    _subdivideGlobeTriangles(
        this: Polygon,
        indices: number[],
        lonLats: Array<[number, number] | null>,
        contourCount: number,
        holeIndices: number[],
        maxStepRad: number,
        planeCenter: [number, number] | null = null,
    ): number[] {
        if (!indices.length || !(maxStepRad > 0)) return indices;

        // Кэш субдивизии: результат зависит только от бакета LOD (контур и
        // индексы определяются им), поэтому повторные вызовы для того же
        // бакета не пересчитываются. Ключ — текущий бакет + параметры.
        this._ensureCaches();
        const cacheKey = this._currentSimplifyBucket;
        const cacheParams = `${contourCount}|${maxStepRad}|${planeCenter ? planeCenter.join(',') : ''}|${holeIndices.join(',')}`;
        const cacheHit = this._subdivCache.get(cacheKey);
        if (cacheHit && cacheHit.params === cacheParams && cacheHit.inputLength === indices.length) {
            this._worldCoords.length = 0;
            for (const p of cacheHit.world) this._worldCoords.push(p);
            this._vertexLonLat.length = 0;
            for (const p of cacheHit.lonLat) this._vertexLonLat.push(p);
            this._nodeHeights.length = cacheHit.world.length;
            for (let i = contourCount; i < cacheHit.world.length; i++) this._nodeHeights[i] = 0;
            this._cachedHeights = cacheHit.heights.slice();
            return cacheHit.indices.slice();
        }

        const outLonLat: Array<[number, number] | null> = lonLats.slice(0, contourCount);
        const outWorld: Array<[number, number]> = this._worldCoords.slice(0, contourCount);
        const outCachedHeights = (this._cachedHeights ?? []).slice(0, contourCount);
        const surface = this._map.surface;
        const worldOffset = this._map.worldGroup.position;
        const midpointCache = new Map<string, number>();

        const edgeAngle = (a: number, b: number): number => {
            const la = outLonLat[a], lb = outLonLat[b];
            if (!la || !lb) return 0;
            const va = surface.position(la[0], la[1], 0, new THREE.Vector3());
            const vb = surface.position(lb[0], lb[1], 0, new THREE.Vector3());
            const angle = centralAngle(va, vb);
            return Number.isFinite(angle) ? angle : 0;
        };

        const getMidpoint = (a: number, b: number): number => {
            const lo = Math.min(a, b), hi = Math.max(a, b);
            const key = `${lo}:${hi}`;
            const cached = midpointCache.get(key);
            if (cached != null) return cached;
            const la = outLonLat[lo], lb = outLonLat[hi];
            if (!la || !lb) return lo;
            let lon: number, lat: number;
            if (planeCenter) {
                // Polar/wrapping ring: earcut's parent triangle lives in the
                // azimuthal plane. Take the midpoint there and invert back to
                // lon/lat, so the child stays inside its parent triangle and
                // never crosses the antimeridian seam.
                const pa = azimuthalEquidistant(la[0], la[1], planeCenter[0], planeCenter[1]);
                const pb = azimuthalEquidistant(lb[0], lb[1], planeCenter[0], planeCenter[1]);
                const ll = inverseAzimuthalEquidistant(
                    (pa[0] + pb[0]) * 0.5, (pa[1] + pb[1]) * 0.5,
                    planeCenter[0], planeCenter[1],
                );
                lon = ll[0];
                lat = ll[1];
            } else {
                // Earcut's parent triangle lives in the source lon/lat plane.
                // Take the exact arithmetic midpoint there (shortest wrapped lon
                // only for dateline-adjacent endpoints), then project that point
                // onto the ellipsoid. This keeps every child inside its source
                // triangle instead of letting a great-circle midpoint bow outside.
                let deltaLon = lb[0] - la[0];
                if (deltaLon > 180) deltaLon -= 360;
                else if (deltaLon < -180) deltaLon += 360;
                lon = la[0] + deltaLon * 0.5;
                lat = (la[1] + lb[1]) * 0.5;
            }
            while (lon > 180) lon -= 360;
            while (lon < -180) lon += 360;
            const idx = outLonLat.length;
            outLonLat.push([lon, lat]);
            const height = ((outCachedHeights[lo] ?? 0) + (outCachedHeights[hi] ?? 0)) * 0.5;
            const p = this._map.projectSurfaceVertex([lon, lat], 'EPSG:4326', height, null, new THREE.Vector3());
            if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) {
                outLonLat.pop();
                return lo;
            }
            outWorld.push([p.x - worldOffset.x, p.z - worldOffset.z]);
            outCachedHeights.push(height);
            midpointCache.set(key, idx);
            return idx;
        };

        // Conforming midpoint refinement. Each round marks every over-limit
        // edge globally, so both triangles sharing an edge split it together
        // (no T-junctions). A 1/2/3-edge split produces 2/3/4 child triangles;
        // all children are subsets of the original earcut triangle.
        let triangles: number[][] = [];
        for (let i = 0; i + 2 < indices.length; i += 3) {
            triangles.push([indices[i], indices[i + 1], indices[i + 2]]);
        }
        const maxRounds = 12;
        for (let round = 0; round < maxRounds; round++) {
            const splitEdges = new Set<string>();
            for (const [a, b, c] of triangles) {
                for (const [u, v] of [[a, b], [b, c], [c, a]]) {
                    if (edgeAngle(u, v) > maxStepRad) {
                        splitEdges.add(`${Math.min(u, v)}:${Math.max(u, v)}`);
                    }
                }
            }
            if (!splitEdges.size) break;
            for (const key of splitEdges) {
                const [a, b] = key.split(':').map(Number);
                getMidpoint(a, b);
            }

            const midpoint = (a: number, b: number): number | null =>
                midpointCache.get(`${Math.min(a, b)}:${Math.max(a, b)}`) ?? null;
            const next: number[][] = [];
            for (const [a, b, c] of triangles) {
                const ab = midpoint(a, b), bc = midpoint(b, c), ca = midpoint(c, a);
                const count = Number(ab != null) + Number(bc != null) + Number(ca != null);
                if (count === 0) { next.push([a, b, c]); continue; }

                if (ab != null && bc == null && ca == null) {
                    next.push([a, ab, c], [ab, b, c]);
                } else if (ab == null && bc != null && ca == null) {
                    next.push([b, bc, a], [bc, c, a]);
                } else if (ab == null && bc == null && ca != null) {
                    next.push([c, ca, b], [ca, a, b]);
                } else if (ab != null && bc != null && ca == null) {
                    next.push([b, bc, ab], [a, ab, c], [ab, bc, c]);
                } else if (ab == null && bc != null && ca != null) {
                    next.push([c, ca, bc], [b, bc, a], [bc, ca, a]);
                } else if (ab != null && bc == null && ca != null) {
                    next.push([a, ab, ca], [c, ca, b], [ca, ab, b]);
                } else {
                    next.push(
                        [a, ab!, ca!], [ab!, b, bc!], [ca!, bc!, c],
                        [ab!, bc!, ca!],
                    );
                }
            }
            triangles = next;
        }

        const result: number[] = [];
        for (const tri of triangles) result.push(tri[0], tri[1], tri[2]);

        // Preserve ring boundaries and contour-vertex metadata; append the
        // generated surface samples after all original contour vertices.
        this._worldCoords.length = 0;
        for (const p of outWorld) this._worldCoords.push(p);
        this._vertexLonLat.length = 0;
        for (const p of outLonLat) this._vertexLonLat.push(p);
        this._nodeHeights.length = outWorld.length;
        for (let i = contourCount; i < outWorld.length; i++) this._nodeHeights[i] = 0;
        this._cachedHeights = outCachedHeights;
        while (this._cachedHeights.length < outWorld.length) this._cachedHeights.push(0);

        // Сохраняем результат для текущего бакета (пункт 3).
        this._subdivCache.set(cacheKey, {
            params: cacheParams,
            inputLength: indices.length,
            indices: result.slice(),
            world: outWorld.slice(),
            lonLat: outLonLat.slice(),
            heights: this._cachedHeights.slice(),
        });
        return result;
    },

    /** Полигон разорван антимеридианом или касается полюса (|широта| ≥ 80°). */
    _isPolarOrWrapping(this: Polygon): boolean {
        const ll = this._vertexLonLat;
        if (!ll || !ll.length) return false;
        let prev: [number, number] | null = null;
        for (const p of ll) {
            if (!p) continue;
            if (Math.abs(p[1]) >= 80) return true;
            if (prev && Math.abs(p[0] - prev[0]) > 180) return true;
            prev = p;
        }
        return false;
    },

    /** Проекция с lobes (расщеплённая развёртка): контур может уходить за ±180°. */
    _projectionHasLobes(this: Polygon, map: any): boolean {
        try {
            const proj = map?.getProjection?.();
            if (!proj) return false;
            const raw = typeof proj === 'string' ? Projections.getRaw(proj) : proj;
            const lobes = raw?.lobes ?? raw?.options?.lobes;
            return Array.isArray(lobes) && lobes.length > 0;
        } catch {
            return false;
        }
    },

    _disposeMeshes(this: Polygon): void {
        if (this._group) {
            while (this._group.children.length > 0) this._group.remove(this._group.children[0]);
        }
        this._fillGeometry?.dispose(); this._fillMaterial?.dispose();
        this._bottomGeometry?.dispose(); this._bottomMaterial?.dispose();
        this._sideGeometry?.dispose(); this._sideMaterial?.dispose();
        this._strokeGeometry?.dispose(); this._strokeMaterial?.dispose();
        this._fillMesh = null; this._fillGeometry = null; this._fillMaterial = null;
        this._bottomMesh = null; this._bottomGeometry = null; this._bottomMaterial = null;
        this._sideMesh = null; this._sideGeometry = null; this._sideMaterial = null;
        this._strokeLine = null; this._strokeGeometry = null; this._strokeMaterial = null;
        this._raycastMeshesCache = null;
    },

    _loadFillPattern(this: Polygon): void {
        const src = this._fillPatternSource;
        const generation = ++this._fillPatternGeneration;
        if (!src) { this._fillPatternTexture = null; return; }

        if (typeof src === 'string') {
            this._fillPatternTexture = getSharedPatternTexture(src);
            this._configureFillPatternTexture();
            const loader = new THREE.TextureLoader();
            loader.setCrossOrigin('anonymous');
            const tex = loader.load(
                src,
                (loaded: any) => {
                    if (generation !== this._fillPatternGeneration) {
                        try { loaded?.dispose?.(); } catch { /* swallow */ }
                        return;
                    }
                    this._configureFillPatternTexture();
                    this._applyFillPatternToMaterials();
                },
                undefined,
                (err: any) => {
                    if (generation !== this._fillPatternGeneration) return;
                    console.warn('Polygon: fillPattern load failed', err);
                },
            );
            this._fillPatternTexture = tex;
            this._configureFillPatternTexture();
        } else if (typeof HTMLCanvasElement !== 'undefined' && src instanceof HTMLCanvasElement) {
            this._fillPatternTexture = new THREE.CanvasTexture(src);
            this._configureFillPatternTexture();
        } else {
            this._fillPatternTexture = new THREE.Texture(src as any);
            this._fillPatternTexture.needsUpdate = true;
            this._configureFillPatternTexture();
        }
    },

    _configureFillPatternTexture(this: Polygon): void {
        const t = this._fillPatternTexture;
        if (!t) return;
        t.wrapS = THREE.RepeatWrapping;
        t.wrapT = THREE.RepeatWrapping;
        t.generateMipmaps = false;
        t.minFilter = THREE.LinearFilter;
        t.magFilter = THREE.LinearFilter;

        const map = (this as any)._map;
        const renderer = map?.renderer;
        const caps = renderer?.capabilities;
        if (caps && typeof caps.getMaxAnisotropy === 'function') {
            try { t.anisotropy = Math.min(16, caps.getMaxAnisotropy()); } catch { /* swallow */ }
        }
        const Ctor = THREE as any;
        if (Ctor.SRGBColorSpace && !(t as any).colorSpace) {
            (t as any).colorSpace = Ctor.SRGBColorSpace;
        }
        t.needsUpdate = true;
    },

    _applyFillPatternToMaterials(this: Polygon): void {
        const map = this._fillPatternTexture;
        if (!map) return;
        for (const mat of [this._fillMaterial, this._bottomMaterial, this._sideMaterial]) {
            if (!mat) continue;
            mat.map = map;
            mat.needsUpdate = true;
        }
    },

    _computeUVParams(this: Polygon, patternScale: number): UVParams {
        if (this._fillPatternFit === 'bounds') {
            let minPX = Infinity, maxPX = -Infinity;
            let minPZ = Infinity, maxPZ = -Infinity;
            for (const wc of this._worldCoords) {
                if (!wc) continue;
                if (wc[0] < minPX) minPX = wc[0];
                if (wc[0] > maxPX) maxPX = wc[0];
                if (wc[1] < minPZ) minPZ = wc[1];
                if (wc[1] > maxPZ) maxPZ = wc[1];
            }
            return {
                originX: isFinite(minPX) ? minPX : 0,
                originZ: isFinite(minPZ) ? minPZ : 0,
                scaleX: (maxPX - minPX) > 1e-6 ? (maxPX - minPX) : 1,
                scaleZ: (maxPZ - minPZ) > 1e-6 ? (maxPZ - minPZ) : 1,
            };
        }
        return {
            originX: Math.floor(this._centroidWorld.x / patternScale) * patternScale,
            originZ: Math.floor(this._centroidWorld.z / patternScale) * patternScale,
            scaleX: patternScale,
            scaleZ: patternScale,
        };
    },

    _updateFillUVs(this: Polygon): void {
        if (this._invalidGeometry) return;
        if (!this._fillGeometry) return;

        const patternScale = this._fillPatternScale > 0
            ? this._fillPatternScale : DEFAULT_FILL_PATTERN_SCALE;
        const params = this._computeUVParams(patternScale);
        const worldCoords = this._worldCoords;
        const n = worldCoords.length;

        const topAttr = this._fillGeometry.attributes.uv;
        if (topAttr) {
            const topUVs = topAttr.array as Float32Array;
            for (let i = 0; i < n; i++) {
                const wc = worldCoords[i];
                if (!wc) continue;
                topUVs[i * 2]     = (wc[0] - params.originX) / params.scaleX;
                topUVs[i * 2 + 1] = (wc[1] - params.originZ) / params.scaleZ;
            }
            topAttr.needsUpdate = true;
        }
        if (this._bottomGeometry) {
            const botAttr = this._bottomGeometry.attributes.uv;
            if (botAttr && topAttr) {
                (botAttr.array as Float32Array).set(topAttr.array as Float32Array);
                botAttr.needsUpdate = true;
            }
        }
        if (this._sideGeometry && this._sideEdgeLengths.length > 0) {
            const sideAttr = this._sideGeometry.attributes.uv;
            if (sideAttr) {
                const sideUVs = sideAttr.array as Float32Array;
                const vH = this._height / patternScale;
                let cum = 0;
                const edgeCount = this._sideEdgeLengths.length;
                for (let k = 0; k < edgeCount; k++) {
                    const edgeLen = this._sideEdgeLengths[k];
                    const base = k * 8;
                    const u0 = cum / patternScale;
                    const u1 = (cum + edgeLen) / patternScale;
                    sideUVs[base + 0] = u0; sideUVs[base + 1] = vH;
                    sideUVs[base + 2] = u0; sideUVs[base + 3] = 0;
                    sideUVs[base + 4] = u1; sideUVs[base + 5] = vH;
                    sideUVs[base + 6] = u1; sideUVs[base + 7] = 0;
                    cum += edgeLen;
                }
                sideAttr.needsUpdate = true;
            }
            this._builtSideHeight = this._height;
        }
    },

_createSurfaceMaterial(this: Polygon, forStrokeUnderlay = false): any {
    const hasOpacityAnim = !!(
        (this as any)._zoomInterpolations?.fillOpacity &&
        (this as any)._zoomInterpolations.fillOpacity.length >= 2
    );
    const isTransparent = hasOpacityAnim || this._fillOpacity < 1;
    const map = this._fillPatternTexture;
    const patternProps = map ? { map } : {};

    // Заливка, поверх которой рисуется жирная обводка, не должна писать
    // глубину: обводка лежит в ТОЙ ЖЕ плоскости эллипсоида, и на стыках
    // сегментов (углах) depth-тест съедал часть её толщины — обводка
    // выглядела тоньше на углах, чем на сторонах. Запись глубины у заливки
    // отключена, обводка идёт следом по renderOrder и не проигрывает тест.
    const depthWrite = forStrokeUnderlay ? false : this._depthWrite;

    let mat: any;
    if (this._extruded) {
        mat = new THREE.MeshStandardMaterial({
            color: this._fillColor, opacity: this._fillOpacity,
            transparent: isTransparent, side: THREE.FrontSide,
            roughness: this._roughness, metalness: this._metalness,
            depthTest: this._depthTest, depthWrite,
            polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
            ...patternProps,
        });
    } else {
        mat = new THREE.MeshBasicMaterial({
            color: this._fillColor, opacity: this._fillOpacity,
            transparent: isTransparent, side: THREE.FrontSide,
            depthTest: this._depthTest, depthWrite,
            polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
            ...patternProps,
        });
    }

    // Высота нижней части полигона над плоскостью маски сетки: поднятый полигон
    // с плоскостью маски не совпадает, и stencil вырезал бы его при наклоне.
    const gapElevation = (this._altitude ?? 0) + (this._minHeight ?? 0);
    applyGapMaskToMaterial(mat, this._map, gapElevation);
    return mat;
},

    _applyShadowFlags(this: Polygon, mesh: any): void {
        if (!mesh) return;
        if (this._extruded) {
            mesh.castShadow = this._castShadow;
            mesh.receiveShadow = this._receiveShadow;
        } else {
            mesh.castShadow = false;
            mesh.receiveShadow = false;
        }
    },

_hasAntimeridianWrap(this: Polygon): boolean {
    const crs = this._crs;
    if (!crs || !this._rings) return false;

    const toLonLat = (pt: any): [number, number] | null => {
        const nn = this._normalizeCoord(pt, crs);
        if (nn.lonLat) return nn.lonLat;

        try {
            return crs.toLonLat(nn.coord);
        } catch {
            return null;
        }
    };

    for (const ring of this._rings) {
        if (!ring || ring.length < 2) continue;

        const lonLats = ring.map(toLonLat);

        for (let i = 0; i < lonLats.length; i++) {
            const a = lonLats[i];
            const b = lonLats[(i + 1) % lonLats.length];
            if (!a || !b) continue;

            if (Math.abs(b[0] - a[0]) > 180) return true;
        }
    }

    return false;
},

    _isGeometryInvalid(this: Polygon, ringStartIndices: number[], worldSize: number): boolean {
        const maxEdge = worldSize / INVALID_EDGE_FRACTION;
        const maxEdgeSq = maxEdge * maxEdge;
        const wc = this._worldCoords;
        for (let ringIdx = 0; ringIdx < ringStartIndices.length; ringIdx++) {
            const start = ringStartIndices[ringIdx];
            if (start === undefined) continue;
            const nextStart = (ringIdx + 1 < ringStartIndices.length)
                ? ringStartIndices[ringIdx + 1] : wc.length;
            const count = nextStart - start;
            if (count < 2) continue;
            for (let i = 0; i < count; i++) {
                const a = wc[start + i];
                const b = wc[start + ((i + 1) % count)];
                if (!a || !b) continue;
                const dx = b[0] - a[0], dz = b[1] - a[1];
                if (dx * dx + dz * dz > maxEdgeSq) return true;
            }
        }
        return false;
    },

    /**
 * Разрезает внешнее кольцо по самопересечениям в ПРОЕКЦИИ на простые куски.
 * Возвращает [] если флаг выключен, колец не одно, или пересечений нет.
 * Общий путь для _buildFillGeometry (простой режим и LOD/батч).
 */
_splitRenderRing0(this: Polygon, rings: any[]): Array<Array<[number, number]>> {
    if (!(this as any)._splitSelfIntersections || !rings?.length || rings.length !== 1) return [];
    const wc: Array<[number, number]> = rings[0]?.worldCoords;
    if (!wc || wc.length < 4) return [];
    const flat: number[] = [];
    for (const [x, z] of wc) flat.push(x, z);
    const n = wc.length;
    const pairs = findSelfIntersections(flat, 0, n);
    if (!pairs.length) return [];
    const pieces = splitRingAtSelfIntersections(flat, 0, n, pairs);
    if (pieces.length < 2) return [];
    const ok = pieces.every(pc => {
        const f: number[] = [];
        for (const [x, y] of pc) f.push(x, y);
        return findSelfIntersections(f, 0, pc.length).length === 0;
    });
    if (!ok) return [];
    // Нормируем ориентацию: все куски — с тем же знаком площади, что и исходный
    // контур. Иначе CDT/earcut у куска с обратным обходом заливает внешнюю часть.
    const signedArea = (pts: Array<[number, number]>): number => {
        let s = 0;
        for (let i = 0; i < pts.length; i++) {
            const a = pts[i], b = pts[(i + 1) % pts.length];
            s += a[0] * b[1] - b[0] * a[1];
        }
        return s / 2;
    };
    const src: Array<[number, number]> = [];
    for (const [x, z] of wc) src.push([x, z]);
    const srcSign = Math.sign(signedArea(src)) || 1;
    const signs: number[] = [];
    const out = pieces.map(pc => {
        const s = Math.sign(signedArea(pc));
        signs.push(s);
        return s === srcSign ? pc : pc.slice().reverse();
    });
    (this as any)._splitSigns = { srcSign, signs };
    return out;
},

    _triangulateFromRings(this: Polygon): number[] {
        const wc = this._worldCoords;
        const rs = this._ringStartIndices;
        if (!wc.length || !rs.length) return [];

        // Разрезанный контур (splitSelfIntersections): куски — независимые простые
        // полигоны. Триангулируем каждый отдельно, иначе LOD-пересборка примет
        // куски 2..n за дыры и заливка вернётся к перекрученной.
        const pieceRanges = (this as any)._splitPieceRanges as Array<[number, number]> | null | undefined;
        if (pieceRanges && pieceRanges.length > 1) {
            const merged: number[] = [];
            for (const [start, count] of pieceRanges) {
                if (count < 3 || start + count > wc.length) continue;
                const local: number[] = [];
                for (let k = 0; k < count; k++) local.push(wc[start + k][0], wc[start + k][1]);
                const tri = triangulatePolygonCDT(local, [], count);
                for (const t of tri) merged.push(start + t);
            }
            if (merged.length) {
                const p2d0: Array<{ x: number; y: number }> = new Array(wc.length);
                for (let i = 0; i < wc.length; i++) p2d0[i] = { x: wc[i][0], y: wc[i][1] };
                const cy = crossY(p2d0[merged[0]], p2d0[merged[1]], p2d0[merged[2]]);
                return cy >= 0 ? merged : flipIndices(merged);
            }
        }

        // Триангуляция — в lon/lat (как в _buildFillGeometry): мировые (x,z)
        // сферы склеивают переднюю и заднюю стороны. Откат — мировые (x,z).
        const vll = this._vertexLonLat;
        const coords: number[] = [];
        const holeIndices: number[] = [];
        for (let r = 0; r < rs.length; r++) {
            const start = rs[r];
            const end = (r + 1 < rs.length) ? rs[r + 1] : wc.length;
            if (r > 0) holeIndices.push(coords.length / 2);
            for (let i = start; i < end; i++) {
                const ll = vll?.[i];
                if (ll) coords.push(ll[0], ll[1]);
                else coords.push(wc[i][0], wc[i][1]);
            }
        }
        if (coords.length < 6) return [];

        const contourCount = Math.min(this._contourVertexCount || wc.length, wc.length);
        const isGlobeMap = (this as any)._map?.globe === true;
        const useEarcut = isGlobeMap || this._isPolarOrWrapping();

        // Полярные/разорванные кольца — азимутальная проекция (см. _buildFillGeometry).
        let planeCenter: [number, number] | null = null;
        let planeCoords = coords;
        if (isGlobeMap && this._isPolarOrWrapping()) {
            planeCenter = sphericalCentroidLonLat(
                this._vertexLonLat.slice(0, contourCount).filter((p): p is [number, number] => !!p),
            );
            planeCoords = [];
            for (let i = 0; i < coords.length; i += 2) {
                const [px, py] = azimuthalEquidistant(
                    coords[i], coords[i + 1], planeCenter[0], planeCenter[1],
                );
                planeCoords.push(px, py);
            }
        }

        let indices = useEarcut
            ? triangulatePolygonEarcut(planeCoords, holeIndices)
            : triangulatePolygonCDT(coords, holeIndices, contourCount);
        if (isGlobeMap) indices = filterNearDegenerateTriangles(planeCoords, indices);
        if (!indices.length) return [];

        if (isGlobeMap) {
            indices = this._subdivideGlobeTriangles(
                indices, this._vertexLonLat, contourCount, holeIndices, subdivideStepRadFor(this._vertexLonLat), planeCenter,
            );
            if (DECIMATE_INTERIOR) {
                const flat: number[] = [];
                for (const w of this._worldCoords) flat.push(w[0], w[1]);
                const sphere = this._sphereVerticesFor(this._vertexLonLat);
                const dec = decimateContourAndRetriangulate(
                    flat, holeIndices, sphere, DECIMATE_TOLERANCE_DEG * Math.PI / 180,
                );
                if (dec.indices.length) indices = dec.indices.map(i => dec.keep[i]);
            }
        }

        const p2d: Array<{ x: number; y: number }> = new Array(this._worldCoords.length);
        for (let i = 0; i < this._worldCoords.length; i++) {
            p2d[i] = { x: this._worldCoords[i][0], y: this._worldCoords[i][1] };
        }
        const firstCrossY = crossY(p2d[indices[0]], p2d[indices[1]], p2d[indices[2]]);
        return firstCrossY >= 0 ? indices : flipIndices(indices);
    },

    _buildFillGeometry(this: Polygon, map: any): void {

        this._cachedTopIndices = null;
        this._globeSphereDirty = true;
        const rings = this._getRenderRings(this._currentSimplifyBucket);
        if (!rings || !rings.length || rings[0].worldCoords.length < 3) {
            console.warn('Polygon: rings[0] must have at least 3 points');
            return;
        }

        this._worldCoords.length = 0;
        this._nodeHeights.length = 0;
        this._vertexLonLat.length = 0;
        this._ringStartIndices.length = 0;
        this._sideEdgeIJ.length = 0;
        this._sideEdgeLengths.length = 0;
        this._builtSideHeight = -1;
        this._avgNodeHeightValid = false;
        this._boundsCache.clear();

        const coords: number[] = [];
        const triCoords: number[] = [];
        const points2D: any[] = [];
        const holeIndices: number[] = [];
        const ringStartIndices: number[] = [];

        // Лепестковые проекции (с lobes): берег Антарктиды уходит за ±180°, и
        // earcut в lon/lat превращает её в «квадрат» с перекрутами. Схема:
        // первое кольцо — квадрат мира, контур полигона — дырка в нём. В
        // непрерывных проекциях (Меркатор и т.п.) развёртка корректна, там
        // earcut по lon/lat работает как раньше — рамку НЕ добавляем.
        let flatLobedPolar = false;
        if (map.globe !== true && this._projectionHasLobes(map)) {
            outer: for (const ring of rings) {
                const lonLats = ring.lonLats;
                if (!lonLats) continue;
                let prev: [number, number] | null = null;
                for (const p of lonLats) {
                    if (!p) continue;
                    if (Math.abs(p[1]) >= 80 || (prev && Math.abs(p[0] - prev[0]) > 180)) {
                        flatLobedPolar = true;
                        break outer;
                    }
                    prev = p;
                }
            }
        }
        if (flatLobedPolar) {
            const W = map.WORLD_SIZE ? map.WORLD_SIZE / 2 : 20037508.342789244;
            // Квадрат берём по полному домену карты (X и Y), иначе в
            // неквадратных проекциях рамка не накроет углы развёртки.
            const H = typeof map.mapHalfExtentY === 'number' && isFinite(map.mapHalfExtentY)
                ? map.mapHalfExtentY : W;
            const worldRing: Array<[number, number]> = [
                [-W, -H], [W, -H], [W, H], [-W, H],
            ];
            ringStartIndices.push(0);
            this._ringStartIndices.push(0);
            for (const [ax, az] of worldRing) {
                coords.push(ax, az);
                triCoords.push(ax, az);
                points2D.push(new THREE.Vector2(ax, az));
                this._worldCoords.push([ax, az]);
                this._nodeHeights.push(0);
                this._vertexLonLat.push(null);
            }
        }

        // Разрезка внешнего контура по самопересечениям в ПРОЕКЦИИ (плоская карта).
        // Каждый кусок — простой полигон; триангулируем их отдельно (см. ветку CDT).
        // Включается опцией splitSelfIntersections, по умолчанию выключено.
        const splitPieces: Array<Array<[number, number]>> =
            (map.globe !== true && !flatLobedPolar) ? this._splitRenderRing0(rings) : [];
        // Диапазоны вершин каждого куска в общем списке [start, count].
        const splitRanges: Array<[number, number]> = [];
        // Признак для _triangulateFromRings (LOD/батч): текущий список вершин — куски,
        // а не контур+дыры. Без него LOD собирает куски как дыры и заливка откатывается.
        (this as any)._splitPieceRanges = null;

        for (let ringIdx = 0; ringIdx < rings.length; ringIdx++) {
            const { worldCoords, heights, lonLats } = rings[ringIdx];
            if (worldCoords.length < 3) {
                console.warn(`Polygon: hole ring ${ringIdx} must have at least 3 points`);
                continue;
            }
            // Разрезанный внешний контур: вместо него — все куски как вершины.
            if (ringIdx === 0 && splitPieces.length) {
                for (const piece of splitPieces) {
                    const start = this._worldCoords.length;
                    const ringStart = points2D.length;
                    ringStartIndices.push(ringStart);
                    this._ringStartIndices.push(ringStart);
                    for (const [ax, az] of piece) {
                        coords.push(ax, az);
                        points2D.push(new THREE.Vector2(ax, az));
                        const ll = typeof (map as any).unprojectToLonLat === 'function'
                            ? ((map as any).unprojectToLonLat(ax, az) as [number, number])
                            : null;
                        triCoords.push(ll ? ll[0] : ax, ll ? ll[1] : az);
                        this._worldCoords.push([ax, az]);
                        this._nodeHeights.push(0);
                        this._vertexLonLat.push(ll);
                    }
                    splitRanges.push([start, piece.length]);
                }
                if (splitRanges.length) (this as any)._splitPieceRanges = splitRanges.slice();
                continue;
            }
            ringStartIndices.push(points2D.length);
            this._ringStartIndices.push(points2D.length);
            // С рамкой мира первое кольцо полигона — дырка в ней.
            if (ringIdx > 0 || flatLobedPolar) holeIndices.push(coords.length / 2);

            let firstPoint: [number, number] | null = null;
            for (let i = 0; i < worldCoords.length; i++) {
                const [absX, absZ] = worldCoords[i];
                if (i === 0) firstPoint = [absX, absZ];
                if (i > 0 && firstPoint && absX === firstPoint[0] && absZ === firstPoint[1]) continue;
                coords.push(absX, absZ);
                points2D.push(new THREE.Vector2(absX, absZ));
                // Триангуляция — в lon/lat (развёртка), а не в мировых (x,z):
                // мировые координаты сферы склеивают переднюю и заднюю стороны.
                const ll = lonLats ? lonLats[i] : null;
                triCoords.push(ll ? ll[0] : absX, ll ? ll[1] : absZ);
                this._worldCoords.push([absX, absZ]);
                this._nodeHeights.push(heights[i] ?? 0);
                // Геодезические координаты вершины — на глобусе по ним
                // вершина кладётся на эллипсоид (а не в плоскость).
                this._vertexLonLat.push(lonLats ? (lonLats[i] ?? null) : null);
            }
        }

        if (points2D.length < 3) {
            this._invalidGeometry = true;
            this._group.visible = false;
            this._worldCoords.length = 0;
            this._nodeHeights.length = 0;
            this._ringStartIndices.length = 0;
            return;
        }



        // Антимеридиан зависит только от исходных колец, которые не меняются —
        // считаем один раз на полигон, а не на каждую пересборку геометрии.
        const self = this as any;
        if (self._antimeridianWrapCache === undefined) {
            self._antimeridianWrapCache = this._hasAntimeridianWrap();
        }
        if (!self._antimeridianWrapCache
            && this._isGeometryInvalid(ringStartIndices, map.WORLD_SIZE)) {
            this._invalidGeometry = true;
            this._group.visible = false;
            this._worldCoords.length = 0;
            this._nodeHeights.length = 0;
            return;
        }
        this._invalidGeometry = false;

        this._vertices2D = points2D;
        this._cachedHeights = new Array(points2D.length).fill(0);

        // Constrained Delaunay (cdt2d): контуры — constraints, поэтому полигон
        // на глобусе не срезается хордами; дыры вырезаются корректно.
        // Число вершин контуров — зафиксировано ДО добавления Steiner.
        const contourCount = points2D.length;
        this._contourVertexCount = contourCount;

        // Контуры уже денсифицированы с шагом 0.25° на глобусе. Earcut
        // триангулирует их за миллисекунды, тогда как CDT+Steiner блокирует
        // главный поток на 5–10 секунд для 89 субъектов. На коротких рёбрах
        // денсифицированного контура хорда не даёт заметного среза.
        // Steiner/CDT оставляем только для плоского режима и особых разрывов.
        const isGlobe = map.globe === true && !!map.surface;
        // В непрерывных проекциях полярные кольца триангулируются как раньше
        // (earcut в lon/lat); рамка-вычитание — только для лепестковых.
        // triangulator: явный выбор пользователя перекрывает авто-режим (кроме лепестковой ветки).
        const triMode = this._triangulator ?? 'auto';
        const useEarcut = triMode === 'auto'
            ? (isGlobe || flatLobedPolar || this._isPolarOrWrapping())
            : (triMode === 'earcut' || flatLobedPolar);

        const steiner = useEarcut
            ? { world: [] as Array<[number, number]>, lonLat: [] as Array<[number, number]> }
            : this._globeSteinerPoints();
        for (let k = 0; k < steiner.world.length; k++) {
            const [sx, sz] = steiner.world[k];
            const ll = steiner.lonLat[k];
            coords.push(sx, sz);
            triCoords.push(ll[0], ll[1]);
            points2D.push(new THREE.Vector2(sx, sz));
            this._worldCoords.push([sx, sz]);
            this._nodeHeights.push(0);
            this._vertexLonLat.push(ll);
        }

        // lon/lat-развёртка разрывна у антимеридиана и полюса (Марокко, Чили,
        // Антарктида): CDT там может вернуть пусто. Тогда пробуем мировые (x,z).
        let indices: number[];
        if (flatLobedPolar) {
            // Лепестковая проекция: рамка мира + контур-дырка уже в coords (x,z).
            indices = triangulatePolygonEarcut(coords, holeIndices);
        } else if (useEarcut) {
            // Полярные/разорванные кольца: lon/lat-развёртка разрывна (скачок ±180°,
            // полюс внутри контура). Триангулируем в азимутальной равнодистантной
            // проекции с центром в сферическом центроиде кольца — она непрерывна
            // через антимеридиан и полюс.
            const usePolarPlane = isGlobe && this._isPolarOrWrapping();
            let planeCoords = triCoords;
            let planeCenter: [number, number] | null = null;
            if (usePolarPlane) {
                planeCenter = sphericalCentroidLonLat(
                    this._vertexLonLat.slice(0, contourCount).filter((p): p is [number, number] => !!p),
                );
                planeCoords = [];
                for (let i = 0; i < triCoords.length; i += 2) {
                    const [px, py] = azimuthalEquidistant(
                        triCoords[i], triCoords[i + 1], planeCenter[0], planeCenter[1],
                    );
                    planeCoords.push(px, py);
                }
            }
            // Плоская карта: триангулируем в ПРОЕЦИРОВАННЫХ координатах (coords),
            // а не в lon/lat (triCoords) — иначе уши/дыры считаются в другой
            // геометрии, чем рисуются на экране (перекрут в Антарктиде и т.п.).
            if (!isGlobe) planeCoords = coords;
            indices = triangulatePolygonEarcut(planeCoords, holeIndices);
            if (indices.length === 0) indices = triangulatePolygonEarcut(coords, holeIndices);
            if (isGlobe) indices = filterNearDegenerateTriangles(planeCoords, indices);
            // После earcut разбиваем крупные globe-треугольники по поверхности;
            // 2° — компромисс между кривизной и количеством вершин.
            if (indices.length && isGlobe) {
                indices = this._subdivideGlobeTriangles(
                    indices,
                    this._vertexLonLat,
                    contourCount,
                    holeIndices,
                    subdivideStepRadFor(this._vertexLonLat),
                    planeCenter,
                );
                // arrays may have grown; regenerate points2D from updated world coords
                points2D.length = 0;
                for (const [x, z] of this._worldCoords) points2D.push(new THREE.Vector2(x, z));
            }
        } else {
            // Плоская карта: CDT в проекции (coords), чтобы inside-фильтр и
            // constraints совпадали с тем, что рисуется.
            // Глобус: lon/lat-развёртка разрывна, и inside-фильтр теряет законные
            // треугольники (дыры). Триангулируем в азимутальной равнодистантной
            // проекции с центром в сферическом центроиде полигона — она непрерывна.
            let cdtCoords = coords;
            if (isGlobe) {
                const cdtCenter = sphericalCentroidLonLat(
                    this._vertexLonLat.slice(0, contourCount).filter((p): p is [number, number] => !!p),
                );
                cdtCoords = [];
                for (let i = 0; i < triCoords.length; i += 2) {
                    const [px, py] = azimuthalEquidistant(
                        triCoords[i], triCoords[i + 1], cdtCenter[0], cdtCenter[1],
                    );
                    cdtCoords.push(px, py);
                }
            }
            // Диагностика: самопересечения контура в ПРОЕКЦИИ сцены (координаты coords).
            const selfPairs = findSelfIntersections(coords, 0, contourCount);
            // Шаг A (флаг splitSelfIntersections): куски в проекции и обратно в lon/lat
            // с проверкой round-trip. Сам вывод кусков в отрисовку — шаг B.
            if (this._splitSelfIntersections && selfPairs.length && typeof (map as any).unprojectToLonLat === 'function') {
                const pieces = splitRingAtSelfIntersections(coords, 0, contourCount, selfPairs);
                let worstErr = 0;
                const llPieces = pieces.map(pc => pc.map(([x, z]) => {
                    const ll = (map as any).unprojectToLonLat(x, z) as [number, number];
                    const back = (map as any).project(ll, 'EPSG:4326') as [number, number];
                    const err = Math.hypot(back[0] - x, back[1] - z);
                    if (err > worstErr) worstErr = err;
                    return ll;
                }));
                (this as any)._splitDebug = { pieces: pieces.length, llPieces, worstErr };
            }
            let selfTag = selfPairs.length
                ? ` [самопересеч×${selfPairs.length}: ${selfPairs.map(([i, j]) => `${i}-${j}`).join(', ')}]`
                : '';
            if (selfPairs.length) {
                // Проверка разрезки: каждый кусок должен быть без самопересечений.
                const pieces = splitRingAtSelfIntersections(coords, 0, contourCount, selfPairs);
                const bad = pieces.map(pc => {
                    const flat: number[] = [];
                    for (const [x, y] of pc) flat.push(x, y);
                    return findSelfIntersections(flat, 0, pc.length).length;
                });
                // Площадь со знаком (шнуровка): сумма кусков должна равняться контуру.
                const signedArea = (pts: Array<[number, number]>) => {
                    let s = 0;
                    for (let i = 0; i < pts.length; i++) {
                        const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
                        s += x1 * y2 - x2 * y1;
                    }
                    return s / 2;
                };
                const srcPts: Array<[number, number]> = [];
                for (let k = 0; k < contourCount; k++) srcPts.push([coords[k * 2], coords[k * 2 + 1]]);
                const srcA = signedArea(srcPts);
                const sumA = pieces.reduce((acc, pc) => acc + signedArea(pc), 0);
                const rel = srcA !== 0 ? Math.abs(sumA - srcA) / Math.abs(srcA) : NaN;
                selfTag += ` → кусков ${pieces.length}, самопересеч [${bad.join(',')}], ` +
                    `площадь Δ=${(rel * 100).toExponential(2)}%`;
                const sd = (this as any)._splitDebug;
                if (sd) selfTag += `, round-trip err=${sd.worstErr.toExponential(2)}`;
                const sg = (this as any)._splitSigns;
                if (sg) selfTag += `, ориентации src=${sg.srcSign} кусков=[${sg.signs.join(',')}]`;
            }
            const dbgName = `${this._title || (this._properties as any)?.name || '?'}${selfTag}`;
            if (splitRanges.length) {
                // Разрезка: каждый кусок — простой полигон без дыр, CDT отдельно,
                // индексы сдвигаются на базу куска в общем списке вершин.
                const merged: number[] = [];
                for (const [start, count] of splitRanges) {
                    const local: number[] = [];
                    for (let k = 0; k < count; k++) {
                        local.push(this._worldCoords[start + k][0], this._worldCoords[start + k][1]);
                    }
                    const tri = triangulatePolygonCDT(local, [], count, `${dbgName} (кусок ${count})`);
                    if (!tri.length) continue;
                    for (const t of tri) merged.push(start + t);
                }
                indices = merged.length ? merged : triangulatePolygonCDT(
                    cdtCoords, holeIndices, contourCount, dbgName,
                );
                if (merged.length) selfTag += ` → РАЗРЕЗАНО на ${splitRanges.length}`;
            } else {
                indices = triangulatePolygonCDT(
                    cdtCoords, holeIndices, contourCount, dbgName,
                );
            }
        }
        if (indices.length === 0) {
            console.warn('Polygon: triangulation returned no triangles');
            return;
        }

        // Децимация внутренних вершин (внешний контур не трогаем). Работаем в
        // плоских координатах, которые совпадают с проекцией earcut.
        if (isGlobe && DECIMATE_INTERIOR) {
            const flat: number[] = [];
            for (const pt of points2D) flat.push(pt.x, pt.y);
            const sphere = this._sphereVerticesFor(this._vertexLonLat);
            // Заливка перестраивается по выжившим контурным точкам. Стенки и
            // _ringStartIndices остаются по полному контуру (см. комментарий).
            const dec = decimateContourAndRetriangulate(
                flat, holeIndices, sphere, DECIMATE_TOLERANCE_DEG * Math.PI / 180,
            );
            if (dec.indices.length) {
                indices = dec.indices.map(i => dec.keep[i]);
            }
        }

        // Ориентация: на глобусе знак плоского crossY в (x, z) мира не отражает,
        // куда смотрит поверхность (полигон на сфере). Берём нормаль треугольника
        // в ECEF и сравниваем с радиусом к центроиду: должна смотреть наружу.
        let outwardSign = 0;
        if (isGlobe && map?.surface) {
            const vll = this._vertexLonLat;
            const ia = indices[0], ib = indices[1], ic = indices[2];
            const la = vll[ia], lb = vll[ib], lc = vll[ic];
            if (la && lb && lc) {
                const surf = map.surface;
                const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
                surf.position(la[0], la[1], 0, A);
                surf.position(lb[0], lb[1], 0, B);
                surf.position(lc[0], lc[1], 0, C);
                const nrm = new THREE.Vector3().subVectors(B, A).cross(new THREE.Vector3().subVectors(C, A));
                const mid = new THREE.Vector3().addVectors(A, B).add(C).multiplyScalar(1 / 3);
                outwardSign = nrm.dot(mid) >= 0 ? 1 : -1;
            }
        }
        const firstCrossY = outwardSign !== 0
            ? outwardSign
            : crossY(points2D[indices[0]], points2D[indices[1]], points2D[indices[2]]);
        const topIndices = firstCrossY >= 0 ? indices : flipIndices(indices);
        const bottomIndices = flipIndices(topIndices);
        this._cachedTopIndices = topIndices;

        let cx: number, cy: number;
        if (!this._centroidFromOriginal) {
            const fullRings = this._getFullRenderRings();
            const srcRings: [number, number][][] = fullRings.map(r => r.worldCoords);
            const vc = approxVisualCenter(srcRings, 0);
            if (vc) this._centroidFromOriginal = { x: vc[0], z: vc[1] };
            else {
                let sx = 0, sy = 0, cnt = 0;
                for (const r of srcRings) for (const p of r) { sx += p[0]; sy += p[1]; cnt++; }
                this._centroidFromOriginal = cnt ? { x: sx / cnt, z: sy / cnt } : { x: 0, z: 0 };
            }
        }
        cx = this._centroidFromOriginal.x;
        cy = this._centroidFromOriginal.z;

        this._centroidWorld.set(cx, 0, cy);
        this._group.position.copy(this._centroidWorld);

        for (let i = 0; i < points2D.length; i++) {
            points2D[i].x -= cx;
            points2D[i].y -= cy;
        }

        let maxRadiusSq = 0;
        for (const pt of points2D) {
            const rSq = pt.x * pt.x + pt.y * pt.y;
            if (rSq > maxRadiusSq) maxRadiusSq = rSq;
        }
        this._boundingSphereRadius = Math.sqrt(maxRadiusSq);

        const patternScale = this._fillPatternScale > 0
            ? this._fillPatternScale : DEFAULT_FILL_PATTERN_SCALE;
        const uvParams = this._computeUVParams(patternScale);

        const topUVs = new Float32Array(points2D.length * 2);
        for (let i = 0; i < points2D.length; i++) {
            const wc = this._worldCoords[i];
            const wx = wc ? wc[0] : 0;
            const wz = wc ? wc[1] : 0;
            topUVs[i * 2]     = (wx - uvParams.originX) / uvParams.scaleX;
            topUVs[i * 2 + 1] = (wz - uvParams.originZ) / uvParams.scaleZ;
        }

        const topGeometry = new THREE.BufferGeometry();
        const topPosArray = new Float32Array(points2D.length * 3);
        for (let i = 0; i < points2D.length; i++) {
            const pt = points2D[i];
            topPosArray[i * 3] = pt.x;
            topPosArray[i * 3 + 1] = 0;
            topPosArray[i * 3 + 2] = pt.y;
        }
        topGeometry.setAttribute('position', new THREE.BufferAttribute(topPosArray, 3));
        topGeometry.setAttribute('uv', new THREE.BufferAttribute(topUVs, 2));
        topGeometry.setIndex(topIndices);

        const topNormals = new Float32Array(points2D.length * 3);
        for (let i = 0; i < points2D.length; i++) topNormals[i * 3 + 1] = 1;
        topGeometry.setAttribute('normal', new THREE.BufferAttribute(topNormals, 3));
        topGeometry.computeBoundingSphere();

        // Жирная обводка (Line2) идёт поверх заливки в той же плоскости: заливка
// не пишет глубину, чтобы depth-тест не срезал линию (тоньше всего это
// было заметно на углах, где стыки сегментов расширяются).
const fatStrokeUnderFill = this._strokeWidth > 0
            && this._strokeOpacity > 0
            && this._strokeColor != null
            && !this._useSimpleStroke;
        const topMaterial = this._createSurfaceMaterial(fatStrokeUnderFill);
        const topMesh = new THREE.Mesh(topGeometry, topMaterial);
        topMesh.renderOrder = POLYGON_RENDER_ORDER.TOP;
        topMesh.frustumCulled = true;
        topMesh.userData.polygon = this;
        this._applyShadowFlags(topMesh);
        this._fillMesh = topMesh;
        this._fillGeometry = topGeometry;
        this._fillMaterial = topMaterial;
        this._group.add(topMesh);

        if (this._extruded) {
            this._buildBottomAndSides(points2D, topUVs, bottomIndices, patternScale);
        }

        this._raycastMeshesCache = null;
    },

    _buildBottomAndSides(this: Polygon,
        points2D: any[], topUVs: Float32Array, bottomIndices: number[], patternScale: number,
    ): void {
        const bottomGeometry = new THREE.BufferGeometry();
        const kV = this._verticalScale(this._centroidLonLat());
        const bottomPosArray = new Float32Array(points2D.length * 3);
        for (let i = 0; i < points2D.length; i++) {
            const pt = points2D[i];
            // Основание: minHeight + экструзия вычитаются по масштабу вершины (как в _updateHeights).
            const kI = this._vertexScale(i);
            bottomPosArray[i * 3] = pt.x;
            bottomPosArray[i * 3 + 1] = (this._minHeight || 0) * kI;
            bottomPosArray[i * 3 + 2] = pt.y;
        }
        bottomGeometry.setAttribute('position', new THREE.BufferAttribute(bottomPosArray, 3));
        bottomGeometry.setAttribute('uv', new THREE.BufferAttribute(topUVs.slice(), 2));
        bottomGeometry.setIndex(bottomIndices);

        const bottomNormals = new Float32Array(points2D.length * 3);
        for (let i = 0; i < points2D.length; i++) bottomNormals[i * 3 + 1] = -1;
        bottomGeometry.setAttribute('normal', new THREE.BufferAttribute(bottomNormals, 3));
        bottomGeometry.computeBoundingSphere();

        const bottomMaterial = this._createSurfaceMaterial();
        const bottomMesh = new THREE.Mesh(bottomGeometry, bottomMaterial);
        bottomMesh.renderOrder = POLYGON_RENDER_ORDER.BOTTOM;
        bottomMesh.frustumCulled = true;
        bottomMesh.userData.polygon = this;
        this._applyShadowFlags(bottomMesh);
        this._bottomMesh = bottomMesh;

        this._bottomGeometry = bottomGeometry;
        this._bottomMaterial = bottomMaterial;
        this._group.add(bottomMesh);

        const sideUvScale = patternScale;
        const initialHeight = this._height * kV;
        const vH = initialHeight / sideUvScale;

        let totalEdges = 0;
        for (let ringIdx = 0; ringIdx < this._ringStartIndices.length; ringIdx++) {
            const start = this._ringStartIndices[ringIdx];
            const nextRingStart = (ringIdx + 1 < this._ringStartIndices.length)
                ? this._ringStartIndices[ringIdx + 1] : points2D.length;
            const count = nextRingStart - start;
            if (count < 2) continue;
            totalEdges += count;
        }

        const sidePositions = new Float32Array(totalEdges * 4 * 3);
        const sideUVs      = new Float32Array(totalEdges * 4 * 2);
        const sideIndices  = new Uint32Array(totalEdges * 6);

        let posK = 0, uvK = 0, idxK = 0, vertBase = 0;

        for (let ringIdx = 0; ringIdx < this._ringStartIndices.length; ringIdx++) {
            const start = this._ringStartIndices[ringIdx];
            const nextRingStart = (ringIdx + 1 < this._ringStartIndices.length)
                ? this._ringStartIndices[ringIdx + 1] : points2D.length;
            const count = nextRingStart - start;
            if (count < 2) continue;

            let sa = 0;
            for (let i = 0; i < count; i++) {
                const j = (i + 1) % count;
                const a = points2D[start + i];
                const b = points2D[start + j];
                sa += a.x * b.y - b.x * a.y;
            }
            const flipSides = (sa > 0) !== (ringIdx > 0);

            let cum = 0;
            for (let i = 0; i < count; i++) {
                const j = (i + 1) % count;
                const idxI = start + i;
                const idxJ = start + j;
                const topI = points2D[idxI];
                const topJ = points2D[idxJ];

                sidePositions[posK++] = topI.x; sidePositions[posK++] = initialHeight; sidePositions[posK++] = topI.y;
                sidePositions[posK++] = topI.x; sidePositions[posK++] = 0;             sidePositions[posK++] = topI.y;
                sidePositions[posK++] = topJ.x; sidePositions[posK++] = initialHeight; sidePositions[posK++] = topJ.y;
                sidePositions[posK++] = topJ.x; sidePositions[posK++] = 0;             sidePositions[posK++] = topJ.y;

                const ddx = topJ.x - topI.x;
                const ddz = topJ.y - topI.y;
                const edgeLen = Math.sqrt(ddx * ddx + ddz * ddz);
                const u0 = cum / sideUvScale;
                const u1 = (cum + edgeLen) / sideUvScale;

                sideUVs[uvK++] = u0; sideUVs[uvK++] = vH;
                sideUVs[uvK++] = u0; sideUVs[uvK++] = 0;
                sideUVs[uvK++] = u1; sideUVs[uvK++] = vH;
                sideUVs[uvK++] = u1; sideUVs[uvK++] = 0;

                if (!flipSides) {
                    sideIndices[idxK++] = vertBase;     sideIndices[idxK++] = vertBase + 1; sideIndices[idxK++] = vertBase + 2;
                    sideIndices[idxK++] = vertBase + 1; sideIndices[idxK++] = vertBase + 3; sideIndices[idxK++] = vertBase + 2;
                } else {
                    sideIndices[idxK++] = vertBase;     sideIndices[idxK++] = vertBase + 2; sideIndices[idxK++] = vertBase + 1;
                    sideIndices[idxK++] = vertBase + 1; sideIndices[idxK++] = vertBase + 2; sideIndices[idxK++] = vertBase + 3;
                }
                vertBase += 4;

                this._sideEdgeIJ.push([idxI, idxJ]);
                this._sideEdgeLengths.push(edgeLen);
                cum += edgeLen;
            }
        }

        if (totalEdges > 0) {
            const sideGeometry = new THREE.BufferGeometry();
            sideGeometry.setAttribute('position', new THREE.BufferAttribute(sidePositions, 3));
            sideGeometry.setAttribute('uv', new THREE.BufferAttribute(sideUVs, 2));
            sideGeometry.setIndex(new THREE.BufferAttribute(sideIndices, 1));
            sideGeometry.computeVertexNormals();
            sideGeometry.computeBoundingSphere();

            const sideMaterial = this._createSurfaceMaterial();
            const sideMesh = new THREE.Mesh(sideGeometry, sideMaterial);
            sideMesh.renderOrder = POLYGON_RENDER_ORDER.SIDE;
            sideMesh.frustumCulled = true;
            sideMesh.userData.polygon = this;
            this._applyShadowFlags(sideMesh);
            this._sideMesh = sideMesh;
            this._sideGeometry = sideGeometry;
            this._sideMaterial = sideMaterial;
            this._group.add(sideMesh);
            this._builtSideHeight = initialHeight;
        }
    },

    _buildStrokeGeometry(this: Polygon, map: any): void {
        if (this._invalidGeometry) return;
        if (this._strokeWidth <= 0 || this._strokeOpacity <= 0) return;

        const canvas = map.renderer.domElement;
        const rings = this._getRenderRings(this._currentSimplifyBucket);
        const outer = rings[0];
        if (!outer) return;
        const { worldCoords: outerWC, heights: outerH, lonLats: outerLL } = outer as any;

        this._strokeWorldCoords.length = 0;
        this._strokeNodeHeights.length = 0;
        this._strokeVertexLonLat.length = 0;
        let firstStrokePoint: [number, number] | null = null;
        for (let i = 0; i < outerWC.length; i++) {
            const [absX, absZ] = outerWC[i];
            if (i === 0) firstStrokePoint = [absX, absZ];
            else if (firstStrokePoint && absX === firstStrokePoint[0] && absZ === firstStrokePoint[1]) continue;
            this._strokeWorldCoords.push([absX, absZ]);
            this._strokeNodeHeights.push(outerH[i] ?? 0);
            // Геодезические координаты — чтобы обводка легла на эллипсоид (глобус).
            this._strokeVertexLonLat.push(outerLL ? (outerLL[i] ?? null) : null);
        }

        this._cachedStrokeHeights = new Array(this._strokeWorldCoords.length).fill(0);

        if (this._useSimpleStroke) {
            const positions: number[] = [];
            for (let i = 0; i < this._strokeWorldCoords.length; i++) {
                const wc = this._strokeWorldCoords[i];
                positions.push(wc[0], 0, wc[1]);
            }
            if (this._strokeWorldCoords.length > 0) {
                const first = this._strokeWorldCoords[0];
                positions.push(first[0], 0, first[1]);
            }
            const lineGeometry = new THREE.BufferGeometry();
            lineGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
            lineGeometry.computeBoundingSphere();

            const lineMaterial = new THREE.LineBasicMaterial({
        color: this._strokeColor,
        opacity: this._strokeOpacity,
        transparent: this._strokeOpacity < 1,
        depthTest: this._depthTest,
        depthWrite: this._depthWrite,
    });
    applyGapMaskToMaterial(lineMaterial, this._map,
        (this._altitude ?? 0) + (this._minHeight ?? 0) + (this._extruded ? (this._height ?? 0) : 0));
    const line = new THREE.Line(lineGeometry, lineMaterial);
            line.renderOrder = POLYGON_RENDER_ORDER.STROKE;
            this._strokeLine = line;
            this._strokeGeometry = lineGeometry;
            this._strokeMaterial = lineMaterial;
            this._group.add(line);
        } else {
           this._strokeGeometry = new LineGeometry();
    this._strokeMaterial = new LineMaterial({
        color: this._strokeColor,
        linewidth: this._strokeWidth,
        opacity: this._strokeOpacity,
        transparent: this._strokeOpacity < 1,
        depthTest: this._depthTest,
        depthWrite: this._depthWrite,
        // polygonOffset при logarithmicDepthBuffer ненадёжен (см. Tiles.ts), поэтому
        // разводим обводку и заливку порядком рендеринга и записью глубины:
        // заливка под жирной обводкой не пишет глубину, обводка идёт поверх
        // (см. _buildFillGeometry / forStrokeUnderlay).
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
        resolution: new THREE.Vector2(canvas.width, canvas.height),
    } as any);
    applyGapMaskToMaterial(this._strokeMaterial, this._map,
        (this._altitude ?? 0) + (this._minHeight ?? 0) + (this._extruded ? (this._height ?? 0) : 0));
    const line = new Line2(this._strokeGeometry, this._strokeMaterial);
            line.renderOrder = POLYGON_RENDER_ORDER.STROKE;
            this._strokeLine = line;
            this._group.add(line);
        }
    },
};
