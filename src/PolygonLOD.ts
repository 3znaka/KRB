/** PolygonLOD.ts — миксин LOD-упрощения контуров (Douglas–Peucker по бакетам зума). */
import { THREE } from './js_TP/tpb.js';
import { simplifyRingIndices } from './Simplify.js';
import {
    type RenderRing, type PolygonRing,
    crossY, flipIndices, REBUILD_DEBOUNCE_MS, triangulatePolygonCDT, triangulatePolygonEarcut, globeSteinerLonLat,
    interpolateSurface, centralAngle,
    azimuthalEquidistant, sphericalCentroidLonLat,
} from './PolygonUtils.js';
import { subdivideStepRadFor } from './PolygonGeometry.js';
import { createSimplifyWorker } from './simplifyWorker.js';
import type { Polygon } from './Polygon.js';

/** Допуск упрощения контура, пиксели экрана (один на карту, чтобы соседние полигоны стыковались). */
const GLOBE_LOD_PIXELS = 0.4;

export interface PolygonLOD {
    _worldPerPixel(z: number): number;
    _globeSteinerPoints(): { world: Array<[number, number]>; lonLat: Array<[number, number]> };
    _getFullRenderRings(): RenderRing[];
    _getRenderRings(bucket: number): RenderRing[];
    _sameRingCounts(a: RenderRing[], b: RenderRing[]): boolean;
    _onSimplifyBucketChange(bucket: number): void;
    _refreshWorldCoordsForBatch(): void;
    _scheduleBucketChange(bucket: number): void;
    _queuedForLOD: boolean;
    _pendingBucket: number;
    _pendingRingJobs: { bucket: number; remaining: number; results: Array<Int32Array | null | undefined> } | null;
    _applyAsyncSimplify(bucket: number, results: Array<Int32Array | null | undefined>): void;
    _simplifyCache: Map<number, RenderRing[]>;
    _subdivCache: Map<number, unknown>;
    _batchSnapCache: Map<number, unknown>;
    _contourVertexCount: number;
    _ringStartIndices: number[];
    _nodeHeights: number[];
    _pruneLODCaches(current: number): void;
    _pushDensifiedEdge(prev: any, cur: any, maxStep: number, maxSub: number,
        minChord: number, R: number, worldCoords: [number, number][], heights: number[],
        lonLats: Array<[number, number] | null>, map: any,
        curLonLat: [number, number], prevLonLat: [number, number] | null): void;
}

/** Угол (градусы), ниже которого вершина на LOD-бакете считается остриём клина. */
const SHARP_ANGLE_DEG = 10;
/** Сколько соседних LOD-бакетов держать в кэшах (пункт 5). */
const LOD_CACHE_KEEP_RADIUS = 2;



export const PolygonLODMixin = {
    _worldPerPixel(this: Polygon, z: number): number {
        const map = (this as any)._map;
        const flat = map.WORLD_SIZE / (Math.pow(2, z) * map.TILE_PIXELS);
        if (map.globe !== true) return flat;
        // Глобус: на широте φ пиксель покрывает cos φ меньше земли (как в камере,
        // _globeLatScale). Допуск в мировых единицах сферы должен учитывать это,
        // иначе DP на высоких широтах режет контур не по реальному экранному пикселю.
        const c = this._centroidLonLat();
        const lat = c ? c[1] : 0;
        const cos = Math.max(1e-3, Math.cos((lat * Math.PI) / 180));
        const viewScale = map.GLOBE_VIEW_SCALE ?? 1;
        return flat * cos * viewScale;
    },

    /** Глобус: Steiner-точки для constrained-триангуляции (world + lon/lat); пусто для плоской карты. */
    _globeSteinerPoints(this: Polygon): { world: Array<[number, number]>; lonLat: Array<[number, number]> } {
        const empty = { world: [] as Array<[number, number]>, lonLat: [] as Array<[number, number]> };
        const map = (this as any)._map;
        if (!map || map.globe !== true || typeof map.projectSurfaceVertex !== 'function') return empty;

        // Кеш: точки зависят только от исходных колец и карты, не от зума.
        const cached = (this as any)._steinerCache;
        if (cached) return cached;

        // Кольца в lon/lat — из исходных _rings (тот же набор, что и для контура).
        const rings: Array<Array<[number, number]>> = [];
        for (const ring of this._rings) {
            const pts: Array<[number, number]> = [];
            for (const pt of ring) {
                const nn = this._normalizeCoord(pt, this._crs);
                const ll = nn.lonLat ?? nn.coord;
                if (Number.isFinite(ll[0]) && Number.isFinite(ll[1])) pts.push([ll[0], ll[1]]);
            }
            if (pts.length >= 3) rings.push(pts);
        }
        if (!rings.length) return empty;

        // Шаг по широте ~1°; ограничение количества точек, чтобы крупные полигоны
        // (Россия) не раздувались.
        const lonLat = globeSteinerLonLat(rings, 4, 300);
        const world: Array<[number, number]> = [];
        const out: Array<[number, number]> = [];
        const tmp = new THREE.Vector3();
        for (const ll of lonLat) {
            const p = map.projectSurfaceVertex(ll, 'EPSG:4326', 0, null, tmp);
            if (!p) continue;
            world.push([tmp.x, tmp.z]);
            out.push(ll);
        }
        const result = { world, lonLat: out };
        (this as any)._steinerCache = result;
        return result;
    },



_getFullRenderRings(this: Polygon): RenderRing[] {
    if (this._fullRenderRings) return this._fullRenderRings;

    const map = (this as any)._map;
    if (!map) return [];

    this._fullRenderRings = this._rings.map(ring => {
        const n = ring.length;
        const worldCoords: [number, number][] = [];
        const heights: number[] = [];
        const lonLats: Array<[number, number] | null> = [];

        // На глобусе кольцо гуще: между узлами дорисовываем дуги, иначе
        // треугольник между двумя соседними точками прошьёт шар по хорде.
        const isGlobe = map.globe === true && !!map.surface;
        const R = isGlobe ? (map.surface.b || map.R || 0) : 0;
        // Шаг по дуге ~0.25°: вершины контура плотно ложатся на сферу, и
        // хорда между соседними узлами не «срезает» край (тот самый срез
        // у края диска на скриншоте).
        const MAX_STEP = (0.25 * Math.PI) / 180;
        // Защита от раздувания: не больше стольких доп. точек на ребро.
        // Длинная граница (Россия) при шаге 0.25° требует до ~400 точек,
        // поэтому лимит поднят.
        const MAX_SUB = 512;
        // Соседние точки ближе этого (в world-единицах) — дугу не дробим.
        const MIN_CHORD = isGlobe ? ((MAX_STEP * R) / 4) : 0;

        let prevWP: any = null;
        let prevLonLat: [number, number] | null = null;

        for (let i = 0; i < n; i++) {
            const pt = ring[i];

            // Единая нормализация из SpatialObject:
            // - обычные [x, y] / [x, y, h]
            // - ECEF [X, Y, Z] → точные lonLat + h
            const nn = this._normalizeCoord(pt, this._crs);

            // ВАЖНО: для 3D ECEF проецируем точные lon/lat напрямую.
            // Не через nn.coord → ECEF.toLonLat(), потому что 2D ECEF-проекция
            // ограничена видимой полусферой.
            const lonLat = nn.lonLat ?? nn.coord;
            const crsRef = nn.lonLat ? 'EPSG:4326' : this._crs;

            // Точная копия предыдущего принятого узла (lon/lat совпадают бит-в-бит)
            // даёт нулевой отрезок: CDT получает дубликат вершины и ломает flood-fill
            // (полосы на Морокко и т.п.). Пропускаем такой узел до денсификации.
            if (prevLonLat && lonLat[0] === prevLonLat[0] && lonLat[1] === prevLonLat[1]) {
                continue;
            }

            // Мировая точка поверхности + «высота» вдоль нормали.
            const wp = new THREE.Vector3();
            let ok = true;
            if (isGlobe && typeof map.projectSurfacePoint === 'function') {
                const r = map.projectSurfacePoint(lonLat, crsRef, nn.nodeHeight, wp);
                if (!r) ok = false;
            } else {
                const p = nn.lonLat
                    ? map.project(nn.lonLat, 'EPSG:4326')
                    : map.project(nn.coord, this._crs);
                wp.set(p[0], nn.nodeHeight, p[1]);
            }

            let x = wp.x, z = wp.z;
            if (!Number.isFinite(x)) { x = 0; ok = false; }
            if (!Number.isFinite(z)) { z = 0; ok = false; }

            if (ok && isGlobe && prevWP) {
                this._pushDensifiedEdge(prevWP, wp, MAX_STEP, MAX_SUB, MIN_CHORD, R,
                    worldCoords, heights, lonLats, map, lonLat, prevLonLat);
            }

            worldCoords.push([x, z]);
            heights.push(nn.nodeHeight);
            lonLats.push(Number.isFinite(lonLat[0]) && Number.isFinite(lonLat[1])
                ? [lonLat[0], lonLat[1]] : null);
            prevWP = ok ? wp.clone() : null;
            prevLonLat = [lonLat[0], lonLat[1]];
        }

        return { worldCoords, heights, lonLats };
    });

    return this._fullRenderRings;
},

/** Дорисовывает дугу prev → cur (без концов) по эллипсоиду; высота линейно между узлами. */
_pushDensifiedEdge(this: Polygon, prev: any, cur: any, maxStep: number, maxSub: number,
    minChord: number, R: number, worldCoords: [number, number][], heights: number[],
    lonLats: Array<[number, number] | null>, map: any,
    curLonLat: [number, number], prevLonLat: [number, number] | null): void {
    const chord = prev.distanceTo(cur);
    if (!(chord > 1e-9) || chord <= minChord) return;

    const ang = centralAngle(prev, cur);
    if (!Number.isFinite(ang) || ang <= maxStep) return;

    let k = Math.ceil(ang / maxStep);
    if (k > maxSub) k = maxSub;
    if (k < 1) return;

    const pos = map.worldGroup ? map.worldGroup.position : { x: 0, y: 0, z: 0 };
    for (let j = 1; j < k; j++) {
        const t = j / k;
        const p = interpolateSurface(prev, cur, t, R);
        worldCoords.push([p.x - pos.x, p.z - pos.z]);
        heights.push(0);
        // Геодезические координаты дуги — линейно между узлами кольца
        // (для коротких рёбер вполне достаточно, длина ~0.5°).
        if (prevLonLat) {
            lonLats.push([
                prevLonLat[0] + (curLonLat[0] - prevLonLat[0]) * t,
                prevLonLat[1] + (curLonLat[1] - prevLonLat[1]) * t,
            ]);
        } else {
            lonLats.push(null);
        }
    }
},

    _getRenderRings(this: Polygon, bucket: number): RenderRing[] {
        if (!this._simplify || !(this as any)._map || bucket < 0) {
            return this._getFullRenderRings();
        }
        if (bucket === this._currentSimplifyBucket && this._renderRings) {
            return this._renderRings;
        }
        const cached = this._simplifyCache.get(bucket);
        if (cached) {
            this._renderRings = cached;
            this._currentSimplifyBucket = bucket;
            return cached;
        }

        const z = bucket * this._simplifyZoomBucket;
        // Единый допуск для ВСЕХ полигонов и всех колец (контур и дыры): уровень
        // детализации зависит только от зума карты, поэтому соседние полигоны
        // одинаково упрощаются и их стыки совпадают.
        const tolWorld = this._worldPerPixel(z) * GLOBE_LOD_PIXELS;
        const full = this._getFullRenderRings();

        const result: RenderRing[] = full.map((ring) => {
            const { worldCoords, heights } = ring;
            if (worldCoords.length < 4) return ring;
            const keptIdx = simplifyRingIndices(worldCoords, tolWorld);

            let effective = keptIdx.length;
            if (effective >= 2) {
                const a = worldCoords[keptIdx[0]];
                const b = worldCoords[keptIdx[effective - 1]];
                if (a && b && a[0] === b[0] && a[1] === b[1]) effective--;
            }
            if (effective < 3 || keptIdx.length === worldCoords.length) return ring;

            // Проверку «мелкий полигон не упрощаем» убрали: она делала стыки
            // соседних полигонов несовпадающими (один упрощён, другой нет).

            // Убираем последовательные совпадающие точки, включая замыкающую
            // (кольцо: last == first). Нулевые рёбра на узких участках
            // превращаются в иглы при субдивизии.
            {
                const dedup: number[] = [];
                for (const idx of keptIdx) {
                    const p = worldCoords[idx];
                    if (dedup.length) {
                        const q = worldCoords[dedup[dedup.length - 1]];
                        if (p[0] === q[0] && p[1] === q[1]) continue;
                    }
                    dedup.push(idx);
                }
                while (dedup.length > 3) {
                    const f = worldCoords[dedup[0]], l = worldCoords[dedup[dedup.length - 1]];
                    if (f[0] === l[0] && f[1] === l[1]) dedup.pop(); else break;
                }
                if (dedup.length >= 3 && dedup.length < keptIdx.length) {
                    keptIdx.length = 0;
                    for (const idx of dedup) keptIdx.push(idx);
                }
            }
            // Длинные дуги упрощённого кольца: DP оставляет вершины на расстоянии
            // 2–3° по дуге (на высоких широтах), субдивизия режет такое ребро по
            // lon/lat и даёт ряды. Возвращаем исходные вершины между концами ребра,
            // если его дуга больше порога субдивизии.
            if (ring.lonLats && (this as any)._map?.surface) {
                const surf = (this as any)._map.surface;
                const thrRad = subdivideStepRadFor(this._vertexLonLat);
                const n = worldCoords.length;
                const restored: number[] = [];
                for (let k = 0; k < keptIdx.length; k++) {
                    const a = keptIdx[k];
                    const b = keptIdx[(k + 1) % keptIdx.length];
                    restored.push(a);
                    const la = ring.lonLats[a], lb = ring.lonLats[b];
                    if (!la || !lb) continue;
                    const va = surf.position(la[0], la[1], 0, new THREE.Vector3());
                    const vb = surf.position(lb[0], lb[1], 0, new THREE.Vector3());
                    const arc = centralAngle(va, vb);
                    if (!Number.isFinite(arc) || arc <= thrRad) continue;
                    const span = (b - a + n) % n;
                    const parts = Math.ceil(arc / thrRad);
                    const step = Math.max(1, Math.ceil(span / parts));
                    for (let j = step; j < span; j += step) restored.push((a + j) % n);
                }
                if (restored.length > keptIdx.length) {
                    keptIdx.length = 0;
                    for (const idx of restored) keptIdx.push(idx);
                }
            }            const sWC: [number, number][] = new Array(keptIdx.length);
            const sH: number[] = new Array(keptIdx.length);
            const sLL: Array<[number, number] | null> = new Array(keptIdx.length);
            for (let k = 0; k < keptIdx.length; k++) {
                sWC[k] = worldCoords[keptIdx[k]];
                sH[k] = heights[keptIdx[k]];
                // ВАЖНО: lon/lat обязаны переживать упрощение, иначе на
                // глобусе вершины теряют привязку и полигон лежит в плоскости.
                sLL[k] = ring.lonLats ? (ring.lonLats[keptIdx[k]] ?? null) : null;
            }
            return { worldCoords: sWC, heights: sH, lonLats: sLL };
        });


        this._simplifyCache.set(bucket, result);
        this._renderRings = result;
        this._currentSimplifyBucket = bucket;
        this._pruneLODCaches(bucket);
        return result;
    },

    /** Удаляет из кэшей бакеты дальше LOD_CACHE_KEEP_RADIUS от текущего. */
    _pruneLODCaches(this: Polygon, current: number): void {
        this._ensureCaches();
        for (const key of Array.from(this._simplifyCache.keys())) {
            if (Math.abs(key - current) > LOD_CACHE_KEEP_RADIUS) this._simplifyCache.delete(key);
        }
        for (const key of Array.from(this._subdivCache.keys())) {
            if (Math.abs(key - current) > LOD_CACHE_KEEP_RADIUS) this._subdivCache.delete(key);
        }
        for (const key of Array.from(this._batchSnapCache.keys())) {
            if (Math.abs(key - current) > LOD_CACHE_KEEP_RADIUS) this._batchSnapCache.delete(key);
        }
    },

    /** Применяет асинхронно посчитанные индексы из воркера и переключает LOD-бакет. */
    _applyAsyncSimplify(this: Polygon, bucket: number, results: Array<Int32Array | null | undefined>): void {
        const full = this._getFullRenderRings();
        const rings: RenderRing[] = full.map((ring, r) => {
            const kept = results[r];
            if (!kept || kept.length < 3) return ring;
            const { worldCoords, heights } = ring;
            const sWC: [number, number][] = new Array(kept.length);
            const sH: number[] = new Array(kept.length);
            const sLL: Array<[number, number] | null> = new Array(kept.length);
            for (let k = 0; k < kept.length; k++) {
                sWC[k] = worldCoords[kept[k]];
                sH[k] = heights[kept[k]];
                sLL[k] = ring.lonLats ? (ring.lonLats[kept[k]] ?? null) : null;
            }
            return { worldCoords: sWC, heights: sH, lonLats: sLL };
        });
        this._simplifyCache.set(bucket, rings);
        this._pruneLODCaches(bucket);
        // Переключаемся на готовый бакет через обычный путь перестройки.
        this._pendingBucket = bucket;
        this._onSimplifyBucketChange(bucket);
    },

    _sameRingCounts(this: Polygon, a: RenderRing[], b: RenderRing[]): boolean {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) {
            if (a[i].worldCoords.length !== b[i].worldCoords.length) return false;
        }
        return true;
    },

    _onSimplifyBucketChange(this: Polygon, bucket: number): void {
        if (bucket === this._currentSimplifyBucket) return;
        const oldRings = this._renderRings;
        const newRings = this._getRenderRings(bucket);
        if (oldRings && this._sameRingCounts(oldRings, newRings)) return;
        if (!(this as any)._map) return;

        if (this._batch) {
            // Данные вершин бакета подготовит _getBatchGeometryData при пересборке
            // батча (отложенной, см. PolygonBatcher.update) — без синхронной
            // триангуляции на каждый полигон при каждом переходе бакета.
            this._batchGeometryDirty = true;
            (this as any)._batchDataPrepared = false;
            this._invalidateBatch();
            return;
        }
        if (!(this as any)._isVisible) {
            this._pendingRebuild = true;
            return;
        }
        this._rebuildGeometry();
    },

    _refreshWorldCoordsForBatch(this: Polygon): void {
        if (!(this as any)._map) return;
        this._ensureCaches();
        const bucketKey = this._currentSimplifyBucket;
        // Кэш батч-геометрии по бакету: при возврате на уже виденный бакет
        // восстанавливаем готовое состояние без триангуляции и субдивизии.
        const snap = this._batchSnapCache.get(bucketKey);
        if (snap) {
            this._worldCoords.length = 0;
            this._worldCoords.push(...snap.worldCoords);
            this._nodeHeights.length = 0;
            this._nodeHeights.push(...snap.nodeHeights);
            this._ringStartIndices.length = 0;
            this._ringStartIndices.push(...snap.ringStartIndices);
            this._vertexLonLat.length = 0;
            this._vertexLonLat.push(...snap.vertexLonLat);
            this._contourVertexCount = snap.contourVertexCount;
            this._cachedTopIndices = snap.topIndices ? snap.topIndices.slice() : null;
            return;
        }
        const rings = this._getRenderRings(this._currentSimplifyBucket);
        if (!rings || !rings.length) return;

        // Лепестковая проекция (lobes): рамка мира + контур-дырка, как в
        // _buildFillGeometry. В непрерывных проекциях (Меркатор и т.п.) — нет.
        const lodMap = (this as any)._map;
        let flatLobedPolar = false;
        if (lodMap && lodMap.globe !== true && this._projectionHasLobes(lodMap)) {
            outer: for (const ring of rings) {
                const lonLats = ring.lonLats;
                if (!lonLats) continue;
                let prevLL: [number, number] | null = null;
                for (const p of lonLats) {
                    if (!p) continue;
                    if (Math.abs(p[1]) >= 80 || (prevLL && Math.abs(p[0] - prevLL[0]) > 180)) {
                        flatLobedPolar = true;
                        break outer;
                    }
                    prevLL = p;
                }
            }
        }

        this._worldCoords.length = 0;
        this._nodeHeights.length = 0;
        this._ringStartIndices.length = 0;
        this._vertexLonLat.length = 0;

        const coords: number[] = [];
        const triCoords: number[] = [];
        const holeIndices: number[] = [];

        if (flatLobedPolar) {
            const W = lodMap.WORLD_SIZE ? lodMap.WORLD_SIZE / 2 : 20037508.342789244;
            const H = typeof lodMap.mapHalfExtentY === 'number' && isFinite(lodMap.mapHalfExtentY)
                ? lodMap.mapHalfExtentY : W;
            const cx = this._centroidWorld.x, cz = this._centroidWorld.z;
            const worldRing: Array<[number, number]> = [
                [-W, -H], [W, -H], [W, H], [-W, H],
            ];
            this._ringStartIndices.push(0);
            for (const [ax, az] of worldRing) {
                coords.push(ax - cx, az - cz);
                triCoords.push(ax, az);
                this._worldCoords.push([ax, az]);
                this._nodeHeights.push(0);
                this._vertexLonLat.push(null);
            }
        }

        // Разрезка внешнего контура по самопересечениям (плоская карта): куски
        // становятся независимыми кольцами, LOD-пересборка их не теряет.
        const splitPieces: Array<Array<[number, number]>> =
            (lodMap && lodMap.globe !== true && !flatLobedPolar) ? this._splitRenderRing0(rings) : [];
        const splitRanges: Array<[number, number]> = [];
        (this as any)._splitPieceRanges = null;

        for (let ringIdx = 0; ringIdx < rings.length; ringIdx++) {
            const { worldCoords, heights, lonLats } = rings[ringIdx];
            if (worldCoords.length < 3) continue;
            if (ringIdx === 0 && splitPieces.length) {
                for (const piece of splitPieces) {
                    const start = this._worldCoords.length;
                    this._ringStartIndices.push(start);
                    for (const [ax, az] of piece) {
                        coords.push(ax - this._centroidWorld.x, az - this._centroidWorld.z);
                        this._worldCoords.push([ax, az]);
                        this._nodeHeights.push(0);
                        const ll = typeof lodMap.unprojectToLonLat === 'function'
                            ? lodMap.unprojectToLonLat(ax, az) : null;
                        this._vertexLonLat.push(ll);
                        triCoords.push(ll ? ll[0] : ax, ll ? ll[1] : az);
                    }
                    splitRanges.push([start, piece.length]);
                }
                if (splitRanges.length) (this as any)._splitPieceRanges = splitRanges.slice();
                continue;
            }
            this._ringStartIndices.push(this._worldCoords.length);
            if (ringIdx > 0 || flatLobedPolar) holeIndices.push(coords.length / 2);
            let firstPoint: [number, number] | null = null;
            for (let i = 0; i < worldCoords.length; i++) {
                const [absX, absZ] = worldCoords[i];
                if (i === 0) firstPoint = [absX, absZ];
                if (i > 0 && firstPoint && absX === firstPoint[0] && absZ === firstPoint[1]) continue;
                coords.push(absX - this._centroidWorld.x, absZ - this._centroidWorld.z);
                this._worldCoords.push([absX, absZ]);
                this._nodeHeights.push(heights[i] ?? 0);
                // ВАЖНО: держим lon/lat заново — иначе после смены LOD-бакета
                // (а это происходит у больших полигонов при зуме) вершины
                // теряют привязку к эллипсоиду и полигон ложится в плоскость.
                const ll = lonLats ? (lonLats[i] ?? null) : null;
                this._vertexLonLat.push(ll);
                // Триангуляция — в lon/lat (см. _buildFillGeometry).
                triCoords.push(ll ? ll[0] : absX, ll ? ll[1] : absZ);
            }
        }

        const contourCount = coords.length / 2;
        this._contourVertexCount = flatLobedPolar ? contourCount - 4 : contourCount;

        // На глобусе контур уже денсифицирован с шагом 0.25°. Используем
        // быстрый earcut вместо CDT+Steiner: CDT блокирует главный поток на
        // секунды при первой загрузке/перестроении больших наборов.
        // triangulator: явный выбор пользователя перекрывает авто-режим (кроме лепестковой ветки).
        // Авто: глобус — CDT, плоская карта — earcut (см. _buildFillGeometry).
        const triModeLod = this._triangulator ?? 'auto';
        const useEarcut = triModeLod === 'auto'
            ? (lodMap?.globe !== true || flatLobedPolar)
            : (triModeLod === 'earcut' || flatLobedPolar);

        // Steiner нужен только для плоской/особой CDT-ветки.
        const steiner = useEarcut
            ? { world: [] as Array<[number, number]>, lonLat: [] as Array<[number, number]> }
            : this._globeSteinerPoints();
        for (let k = 0; k < steiner.world.length; k++) {
            const [wx, wz] = steiner.world[k];
            const ll = steiner.lonLat[k];
            coords.push(wx - this._centroidWorld.x, wz - this._centroidWorld.z);
            triCoords.push(ll[0], ll[1]);
            this._worldCoords.push([wx, wz]);
            this._nodeHeights.push(0);
            this._vertexLonLat.push(ll);
        }

        let indices: number[];
        if (flatLobedPolar) {
            // Лепестковая проекция: рамка+дырка уже в coords (проекционные x,z).
            indices = triangulatePolygonEarcut(coords, holeIndices);
            if (indices.length === 0) { this._cachedTopIndices = null; return; }
        } else if (useEarcut) {
            // Полярные/разорванные кольца — та же азимутальная проекция, что и в
            // _buildFillGeometry (lon/lat-развёртка разрывна у антимеридиана/полюса).
            const isGlobeMap = lodMap?.globe === true;
            const usePolarPlane = isGlobeMap && this._isPolarOrWrapping();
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
            // Плоская карта: та же схема, что в _buildFillGeometry — проекция (coords).
            if (!isGlobeMap) planeCoords = coords;
            if (splitRanges.length) {
                // Разрезанный контур: earcut по каждому куску отдельно.
                const merged: number[] = [];
                for (const [start, count] of splitRanges) {
                    const local: number[] = [];
                    for (let k = 0; k < count; k++) local.push(this._worldCoords[start + k][0], this._worldCoords[start + k][1]);
                    const tri = triangulatePolygonEarcut(local, []);
                    for (const t of tri) merged.push(start + t);
                }
                indices = merged;
            } else {
                indices = triangulatePolygonEarcut(planeCoords, holeIndices);
                if (indices.length === 0) indices = triangulatePolygonEarcut(coords, holeIndices);
            }
            if (indices.length && isGlobeMap) {
                indices = this._subdivideGlobeTriangles(
                    indices,
                    this._vertexLonLat,
                    contourCount,
                    holeIndices,
                    subdivideStepRadFor(this._vertexLonLat),
                    planeCenter,
                );
                coords.length = 0;
                for (const [x, z] of this._worldCoords) coords.push(x - this._centroidWorld.x, z - this._centroidWorld.z);
            }
        } else {
            // Плоская карта: CDT в проекции (coords). Глобус: азимутальная
            // проекция с центром в центроиде — та же схема, что в _buildFillGeometry.
            const isGlobeLod = lodMap?.globe === true;
            let cdtCoords = coords;
            if (isGlobeLod) {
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
            if (splitRanges.length) {
                // Разрезанный контур: каждый кусок — простой полигон, CDT отдельно.
                const merged: number[] = [];
                for (const [start, count] of splitRanges) {
                    const local: number[] = [];
                    for (let k = 0; k < count; k++) local.push(this._worldCoords[start + k][0], this._worldCoords[start + k][1]);
                    const tri = triangulatePolygonCDT(local, [], count);
                    for (const t of tri) merged.push(start + t);
                }
                if (merged.length) {
                    indices = merged;
                } else {
                    indices = triangulatePolygonCDT(
                        cdtCoords, holeIndices, contourCount,
                        this._title || (this._properties as any)?.name || '?',
                    );
                }
            } else {
                indices = triangulatePolygonCDT(
                    cdtCoords, holeIndices, contourCount,
                    this._title || (this._properties as any)?.name || '?',
                );
            }
        }
        if (indices.length === 0) { this._cachedTopIndices = null; return; }
        const p2d = new Array(this._worldCoords.length);
        for (let i = 0; i < this._worldCoords.length; i++) {
            p2d[i] = { x: coords[i * 2], y: coords[i * 2 + 1] };
        }
        // На глобусе плоский crossY в (x, z) не отражает, куда смотрит поверхность:
        // ориентацию берём по нормали треугольника в ECEF относительно радиуса (как в _buildFillGeometry).
        let outwardSign = 0;
        if (lodMap?.globe === true && lodMap?.surface) {
            const vll = this._vertexLonLat;
            const ia = indices[0], ib = indices[1], ic = indices[2];
            const la = vll[ia], lb = vll[ib], lc = vll[ic];
            if (la && lb && lc) {
                const surf = lodMap.surface;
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
            : crossY(p2d[indices[0]], p2d[indices[1]], p2d[indices[2]]);
        this._cachedTopIndices = firstCrossY >= 0 ? indices : flipIndices(indices);

        // Сохраняем снимок состояния батча для этого бакета (кэш пункта 1).
        this._batchSnapCache.set(bucketKey, {
            worldCoords: this._worldCoords.slice(),
            nodeHeights: this._nodeHeights.slice(),
            ringStartIndices: this._ringStartIndices.slice(),
            vertexLonLat: this._vertexLonLat.slice(),
            contourVertexCount: this._contourVertexCount,
            topIndices: this._cachedTopIndices ? this._cachedTopIndices.slice() : null,
        });
    },

    _scheduleBucketChange(this: Polygon, bucket: number): void {
        // Пункт 2: вместо таймера на каждый полигон — общая очередь с
        // time-slicing. Полигон кладётся в очередь один раз, бакет обновляется.
        this._pendingBucket = bucket;
        if (this._queuedForLOD) return;
        this._queuedForLOD = true;
        lodQueue.push(this);
        scheduleLODQueue();
    },
};

/** Асинхронное упрощение колец в воркере; false — воркер недоступен, используется синхронный путь. */
let lodWorker: Worker | null = null;
let lodWorkerFailed = false;
let lodReqSeq = 0;
const lodPending = new Map<number, { poly: Polygon; bucket: number; ringIdx: number }>();

function getLODWorker(): Worker | null {
    if (lodWorkerFailed) return null;
    if (lodWorker) return lodWorker;
    lodWorker = createSimplifyWorker();
    if (!lodWorker) { lodWorkerFailed = true; return null; }
    try {
        lodWorker.onmessage = (ev: MessageEvent<{ id: number; keptIdx: Int32Array }>) => {
            const job = lodPending.get(ev.data.id);
            lodPending.delete(ev.data.id);
            if (!job) return;
            const { poly, bucket, ringIdx } = job;
            const acc = poly._pendingRingJobs;
            if (!acc || acc.bucket !== bucket || !(poly as any)._map) return;
            acc.results[ringIdx] = ev.data.keptIdx;
            acc.remaining--;
            if (acc.remaining <= 0) {
                poly._pendingRingJobs = null;
                // Все кольца готовы — собираем бакет и переключаемся на него.
                poly._applyAsyncSimplify(bucket, acc.results);
            }
        };
        lodWorker.onerror = () => { lodWorkerFailed = true; lodWorker = null; };
    } catch {
        lodWorkerFailed = true;
        lodWorker = null;
    }
    return lodWorker;
}

function requestSimplifyAsync(poly: Polygon, bucket: number): boolean {
    const worker = getLODWorker();
    if (!worker || !poly._simplify || bucket < 0) return false;
    if (poly._simplifyCache.has(bucket)) {
        // Кэш уже готов — синхронный путь дешёвый, выполняем его сразу.
        return false;
    }
    const map = (poly as any)._map;
    if (!map) return false;
    const full = poly._getFullRenderRings();
    if (!full.length) return false;
    // Для каждого кольца отправляем отдельную задачу; ответы собираем в одну.
    const jobs: Array<{ id: number; ringIdx: number }> = [];
    const tolerance = poly._worldPerPixel(bucket * poly._simplifyZoomBucket) * GLOBE_LOD_PIXELS;
    const thrRad = subdivideStepRadFor(poly._vertexLonLat);
    const surf = map.globe === true ? map.surface : null;
    for (let r = 0; r < full.length; r++) {
        const ring = full[r];
        if (ring.worldCoords.length < 4) continue;
        const id = ++lodReqSeq;
        const n = ring.worldCoords.length;
        const world = new Float64Array(n * 2);
        for (let i = 0; i < n; i++) {
            world[i * 2] = ring.worldCoords[i][0];
            world[i * 2 + 1] = ring.worldCoords[i][1];
        }
        // ECEF-векторы вершин — нужны воркеру для восстановления дуг (как в sync).
        let ecef: Float64Array | null = null;
        if (surf && ring.lonLats) {
            ecef = new Float64Array(n * 3);
            const v = new THREE.Vector3();
            for (let i = 0; i < n; i++) {
                const ll = ring.lonLats[i];
                if (!ll) continue;
                surf.position(ll[0], ll[1], 0, v);
                ecef[i * 3] = v.x; ecef[i * 3 + 1] = v.y; ecef[i * 3 + 2] = v.z;
            }
        }
        worker.postMessage({ id, world, tolerance, ecef, thrRad });
        jobs.push({ id, ringIdx: r });
    }
    if (!jobs.length) return false;
    // Регистрируем задачи: по приходу всех колец бакет применяется целиком.
    poly._pendingRingJobs = { bucket, remaining: jobs.length, results: new Array(full.length) };
    for (const j of jobs) lodPending.set(j.id, { poly, bucket, ringIdx: j.ringIdx });
    return true;
}

/** Очередь полигонов, ожидающих смены LOD-бакета (пункт 2). */
const lodQueue: Polygon[] = [];
/** Бюджет времени на один тик обработки очереди, мс. */
const LOD_QUEUE_BUDGET_MS = 4;
let lodQueueScheduled = false;

function scheduleLODQueue(): void {
    if (lodQueueScheduled) return;
    lodQueueScheduled = true;
    setTimeout(processLODQueue, REBUILD_DEBOUNCE_MS);
}

function processLODQueue(): void {
    lodQueueScheduled = false;
    const start = performance.now();
    while (lodQueue.length) {
        const poly = lodQueue.shift()!;
        poly._queuedForLOD = false;
        const b = poly._pendingBucket;
        poly._pendingBucket = -1;
        if ((poly as any)._map && b >= 0 && b !== poly._currentSimplifyBucket) {
            if (!requestSimplifyAsync(poly, b)) poly._onSimplifyBucketChange(b);
        }
        if (performance.now() - start >= LOD_QUEUE_BUDGET_MS) break;
    }
    if (lodQueue.length) {
        // Остаток переносим на следующий тик, чтобы не блокировать кадр.
        lodQueueScheduled = true;
        setTimeout(processLODQueue, 0);
    }
}