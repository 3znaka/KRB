// VectorTileWorker.ts
import { THREE, Line2, LineSegmentsGeometry } from './js_TP/tpb.js';
import { stringToBase64, createWorkerCode } from './vectorTileWorkerCode.js';
import type { WorkerResult, PendingWorkerRequest, WorkerTextPoint } from './VectorTileTypes.js';
import { VECTOR_TILE_RENDER_ORDER } from './VectorTileTypes.js';
import { assetUrl, getBundledWorkerSources } from './assets.js';
import { fetchVectorTileBytes } from './PMTiles.js';

// Функция, а не константа: ресурсы бандла регистрируются после загрузки модуля.
// В бандле исходники воркеров вшиты целиком (registerBundledWorkerSources) и читаются
// из памяти, поэтому URL-ы здесь — только ключи; assetUrl не вызывается,
// чтобы не было предупреждений «не вшит в бандл».
export const getDefaultWorkerScripts = (): string[] => {
    if (getBundledWorkerSources()) return ['js_TP/tpb.js', 'js_TP/earcut.js'];
    return [
        assetUrl('js_TP/tpb.js'),
        assetUrl('js_TP/earcut.js'),
    ];
};

const _workerBlobUrlCache = new Map<string, Promise<string>>();

// Временные объекты для ориентации точек на глобусе (без аллокаций на тайл).
const _UP = new THREE.Vector3(0, 1, 0);
const _tmpN = new THREE.Vector3();

function _getSharedWorkerBlobUrl(tpbUrl: string, earcutUrl: string): Promise<string> {
    const key = tpbUrl + '|' + earcutUrl;
    const cached = _workerBlobUrlCache.get(key);
    if (cached) return cached;

    const embedded = getBundledWorkerSources();
    const promise = embedded ? (async () => {
        // Бандл: исходники уже в памяти, fetch не нужен.
        const tpbDataURL = 'data:text/javascript;base64,' + stringToBase64(embedded.tpb);
        const earcutDataURL = 'data:text/javascript;base64,' + stringToBase64(embedded.earcut);
        const workerCode = createWorkerCode(tpbDataURL, earcutDataURL);
        return URL.createObjectURL(new Blob([workerCode], { type: 'text/javascript' }));
    })() : (async () => {
        const [tpbRes, earcutRes] = await Promise.all([fetch(tpbUrl), fetch(earcutUrl)]);
        if (!tpbRes.ok) throw new Error(`HTTP ${tpbRes.status} for ${tpbUrl}`);
        if (!earcutRes.ok) throw new Error(`HTTP ${earcutRes.status} for ${earcutUrl}`);

        const [tpbCode, earcutCode] = await Promise.all([tpbRes.text(), earcutRes.text()]);
        const tpbDataURL = 'data:text/javascript;base64,' + stringToBase64(tpbCode);
        const earcutDataURL = 'data:text/javascript;base64,' + stringToBase64(earcutCode);
        const workerCode = createWorkerCode(tpbDataURL, earcutDataURL);
        return URL.createObjectURL(new Blob([workerCode], { type: 'text/javascript' }));
    })();

    _workerBlobUrlCache.set(key, promise);
    promise.catch(() => _workerBlobUrlCache.delete(key));
    return promise;
}

// ── Единый дедуп-воркер приложения (очередь задач) ───────────────
// Принимает здания тайла, возвращает план сдвигов. Тяжёлый поиск совпадений
// не блокирует тайл-воркер и главный поток.
let _dedupWorker: Worker | null = null;
const _dedupPending = new Map<number, (msg: any) => void>();
let _dedupSeq = 0;

// Кэш исправленной геометрии зданий. Модульный, а не на экземпляре слоя:
// сборка тайла и применение сдвигов могут происходить на разных объектах
// (пересбор тем же worker'ом), и кэш на `this` там не находился.
// Ключ — хеш ИСХОДНЫХ позиций: одинаковый вход даёт одинаковое исправление,
// поэтому кэш валиден между зум-пересборками (z18/z19 строят те же здания).
// Ключ — тайл 14-го уровня (`z,x,y` исходного тайла). Значение — исправленные буферы
// зданий ВСЕГО тайла, по порядку цветовых групп: Array<{ gk, fixed }>.
const _fixedTileCache = new Map<string, Array<{ gk: string; fixed: Float32Array }>>();

function _getDedupWorker(): Worker {
    if (_dedupWorker) return _dedupWorker;
    // assetUrl резолвится относительно папки модуля (js/), поэтому путь без префикса js/.
    _dedupWorker = new Worker(assetUrl('vectorTileDedupWorker.js'), { type: 'module' });
    _dedupWorker.onmessage = (e: MessageEvent) => {
        const cb = _dedupPending.get(e.data?.id);
        if (cb) { _dedupPending.delete(e.data.id); cb(e.data); }
    };
    _dedupWorker.onerror = (err: any) => {
        console.error('[dedup worker] не запустился или упал — сдвиги не будут применены:', err?.message ?? err);
    };
    return _dedupWorker;
}

/** Хеш содержимого Float32Array (FNV-1a по байтам): одинаковые данные → одинаковый ключ. */
function _hashF32(arr: Float32Array): string {
    const u8 = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    let h1 = 0x811c9dc5, h2 = 0x9e3779b9;
    for (let i = 0; i < u8.length; i++) {
        h1 = Math.imul(h1 ^ u8[i], 0x01000193);
        h2 = Math.imul(h2 ^ u8[i], 0x85ebca6b);
    }
    return arr.length + ':' + (h1 >>> 0).toString(16) + ':' + (h2 >>> 0).toString(16);
}

function _planDedup(buildings: any[], matchTol: number, shiftTol: number): Promise<any> {
    const id = ++_dedupSeq;
    return new Promise((resolve) => {
        _dedupPending.set(id, resolve);
        _getDedupWorker().postMessage({ type: 'plan', id, buildings, matchTol, shiftTol });
    });
}

interface TileDeform {
    grid: Float32Array;
    K: number;
    mapCX: number;
    mapCZ: number;
    tileCX: number;
    tileCZ: number;
    tsX: number;
    tsY: number;
    htX: number;
    htY: number;
}

export const VectorTileWorkerMixin = {
    async _initWorker(this: any): Promise<void> {
        const token = (this._workerInitToken || 0) + 1;
        this._workerInitToken = token;

        const [tpbUrl, earcutUrl] = this._workerScriptUrls;
        try {
            const blobUrl = await _getSharedWorkerBlobUrl(tpbUrl, earcutUrl);
            if (this._workerInitToken !== token) return;
            if (!this._map) return;

            const worker = new Worker(blobUrl, { type: 'module' });
            this._worker = worker;
            worker.onmessage = (e: MessageEvent) => this._onWorkerMessage(e.data);
            worker.onerror = (err: any) => console.error('VectorTile worker error:', err);
            worker.postMessage({ type: 'config', styles: this._styles });
        } catch (err) {
            console.error('Failed to initialize worker:', err);
        }
    },

    /** Применяет план дедупа, когда и план, и собранная группа тайла уже есть. */
    _tryApplyDedup(this: any, tileId: number): void {
        const plan = this._pendingDedupPlans?.get(tileId);
        const rec = this._dedupGroups?.get(tileId);
        if (!plan || !rec) return;
        this._pendingDedupPlans.delete(tileId);
        this._dedupGroups.delete(tileId);
        rec.group.userData.dedupPlan = plan;     // сохраняем план: кнопка может применить позже
        // Исходная геометрия показывается сразу. Исправление — только по запросу
        // (Shift+I → _applyDedupNearby), если явно не включён автоматический режим.
        if (this._dedupAuto === true) {
            try {
                this._applyDedupToGroup(rec, plan.jobs, plan.masks);
                rec.group.traverse((o: any) => { if (o.userData?.isBuildingMesh) o.geometry.userData.dedupApplied = true; });
            } catch (err) {
                console.error('[VectorTile] ошибка применения сдвигов:', err);
            }
        }
    },

    /**
     * Подставляет исправленные буферы зданий в УЖЕ собранную группу тайла (если они есть в кэше).
     * Нужна для групп, пришедших из кэша групп/fallback при смене зума.
     */
    _applyFixedTileToGroup(this: any, group: THREE.Group): void {
        const tileKey: string | undefined = group.userData.tileKey;
        const fixedList = tileKey ? _fixedTileCache.get(tileKey) : undefined;
        if (!fixedList || !fixedList.length) return;
        group.traverse((o: any) => {
            if (!o.userData?.isBuildingMesh) return;
            if (o.geometry.userData.dedupApplied) return;
            const entry = fixedList.find(e => e.gk === String(o.userData.buildingColor));
            if (!entry) return;
            const attr = o.geometry.attributes.position as THREE.BufferAttribute;
            if (attr.array.length !== entry.fixed.length) return;
            // Кэш хранит буфер ДО деформации. Если группа уже деформирована (плоская проекция),
            // прямой записью её не испортить — деформацию под текущий зум нельзя повторить
            // без пересборки. Поэтому подставляем только недеформированные группы.
            if (group.userData.deformed) return;
            (attr.array as Float32Array).set(entry.fixed);
            attr.needsUpdate = true;
            o.geometry.userData.dedupApplied = true;
            o.geometry.computeBoundingSphere();
        });
    },

    /**
     * Сохраняет исправленные буферы зданий ВСЕГО тайла по его ключу `z,x,y` (тайл 14-го уровня).
     * При смене зума на 18/19/20 эти буферы подставляются целиком, без пересборки.
     */
    _storeFixedTile(this: any, tileKey: string, group: THREE.Group): void {
        if (!tileKey) return;
        const entries: Array<{ gk: string; fixed: Float32Array }> = [];
        group.traverse((o: any) => {
            if (!o.userData?.isBuildingMesh) return;
            if (!o.geometry.userData.dedupApplied) return;
            entries.push({
                gk: String(o.userData.buildingColor),
                fixed: (o.geometry.attributes.position.array as Float32Array).slice(),
            });
        });
        if (entries.length) _fixedTileCache.set(tileKey, entries);
    },

    /**
     * ОТЛАДКА (Shift+I): применить сдвиги ко всем тайлам в радиусе 2 км от центра карты.
     * Сдвиги, уже применённые к группе, повторно не накладываются.
     */
/**
     * Автоматический запуск: не чаще раза в 400 мс после того, как камера успокоилась.
     * Исправляются только тайлы в радиусе от камеры (см. _applyDedupNearby).
     */
    _scheduleAutoDedup(this: any): void {
        if (this._autoDedupTimer) return;
        this._autoDedupTimer = setTimeout(() => {
            this._autoDedupTimer = null;
            if (this._autoDedupBusy || !this._map) return;
            this._autoDedupBusy = true;
            Promise.resolve(this._applyDedupNearby(this._autoDedupRadius ?? 2000))
                .catch((err: any) => console.error('[auto-dedup]', err))
                .finally(() => { this._autoDedupBusy = false; });
        }, 400);
    },

    async _applyDedupNearby(this: any, radiusM = 2000): Promise<number> {
        const cam = this._map?.camera;
        const center = cam ? cam.position : { x: 0, y: 0, z: 0 };
        const jobs: Promise<void>[] = [];
        let count = 0;
        // DEBUG: сколько групп перебрано и на каком шаге они отсеиваются.
        const dbg = { total: 0, applied: 0, noRec: 0, noBuildings: 0, far: 0 };
        this._forEachShownGroup((group: THREE.Group) => {
            dbg.total++;
            // «Уже исправлено» определяем ПО СОДЕРЖИМОМУ буфера, а не по флагу:
            // группы пересобираются и переиспользуются из кэша, флаг при этом врёт.
            const srcMap = group.userData.srcPositions as Map<any, Float32Array> | undefined;
            const bmeshes: THREE.Mesh[] = [];
            group.traverse((o: any) => { if (o.userData?.isBuildingMesh) bmeshes.push(o); });
            // DEBUG: что видит проверка «уже исправлено» для каждой группы.
            const dbgPerMesh = bmeshes.map((m: any) => {
                    const s = srcMap?.get(m);
                    const cur = m.geometry.attributes.position.array as Float32Array;
                    let diff = -1;
                    if (s && s.length === cur.length) {
                        diff = 0;
                        for (let i = 0; i < cur.length; i++) if (cur[i] !== s[i]) diff++;
                    }
                    return { hasSrc: !!s, curLen: cur.length, srcLen: s ? s.length : -1, diffCount: diff };
            });
            console.log('[dedup-group] hasSrcMap=' + !!srcMap + ' meshes=' + bmeshes.length +
                ' ' + JSON.stringify(dbgPerMesh));
// Исправлено = буфер ОТЛИЧАЕТСЯ от исходника. Совпадение с исходником = ещё не исправлено.
            const isFixed = (m: any): boolean => {
                const src = srcMap?.get(m);
                if (!src) return false;
                const cur = m.geometry.attributes.position.array as Float32Array;
                if (cur.length !== src.length) return true;
                for (let i = 0; i < cur.length; i++) if (cur[i] !== src[i]) return true;
                return false;
            };
            // Идемпотентность: уже исправленную группу (хотя бы один меш отличается от
            // исходника — пришла из кэша или исправлена ранее) второй раз не трогаем.
            if (bmeshes.some(isFixed)) {
                dbg.applied++; return;
            }
            const rec = group.userData.dedupRec;
            if (!rec) { dbg.noRec++; return; }
            if (!rec.result?.buildings?.length) { dbg.noBuildings++; return; }
            // Флаг ставим на ГЕОМЕТРИИ буфера (он переживает смену группы), а не на группе.
            // Проверка по геометрии — сдвиги ещё не применены, если флага нет.
            // Расстояние пока не фильтруем: камера и группы в разных системах координат
            // (см. лог: camera ~4e6 м Меркатора, группы в локальных единицах тайла).
            // Отладка: исправляем все видимые тайлы; радиус вернём после перевода координат.
            // Радиус — в мировых координатах: камера и группа в одной системе.
            if (cam && radiusM > 0) {
                const gp = new THREE.Vector3();
                group.getWorldPosition(gp);
                const dx = gp.x - cam.position.x, dz = gp.z - cam.position.z;
                if (Math.hypot(dx, dz) > radiusM) { dbg.far++; return; }
            }
            // План считаем по требованию: здания группы → дедуп-воркер → применение.
            const bl = rec.result.buildings.map((b: any) => ({
                positions: b.positions, normals: b.normals, faces: b.faces, origin: b.origin,
            }));
            jobs.push(_planDedup(bl, this.dedupMatchTol || 0.05, this.dedupRemoveTol || 0.05).then((plan) => {
                if (!plan?.ok) return;
                try {
                    this._applyDedupToGroup(rec, plan.jobs, plan.masks);
                    group.traverse((o: any) => { if (o.userData?.isBuildingMesh) o.geometry.userData.dedupApplied = true; });
                    // Кэшируем исправленные позиции по ключу тайла: при zoom-пересборке
                    // геометрия та же (z18/z19), её не нужно откатывать и считать заново.
                    this._storeFixedTile(group.userData.tileKey, group);
                    count++;
                } catch (err) {
                    console.error('[VectorTile] ошибка отладочного применения:', err);
                }
            }));
        });
        await Promise.all(jobs);
        console.log('[dedup-nearby]', JSON.stringify(dbg), 'applied=' + count,
            'camera=' + JSON.stringify(center));
        return count;
    },


    _onWorkerMessage(this: any, data: any): void {
        if (!data || typeof data.id === 'undefined') return;

        // Здания тайла — в ОТДЕЛЬНЫЙ дедуп-воркер. Группа может быть ещё не собрана
        // (сообщения приходят подряд), поэтому результат применяем, когда группа появится.
        if (data.dedupInput) {
            const tileId = data.id;
            _planDedup(data.buildings, data.matchTol, data.shiftTol).then((plan) => {
                if (!plan?.ok) { console.error('[dedup] ошибка:', plan?.error); return; }
                // DEBUG: видно, что план пришёл и сколько в нём сдвигов.
                console.log('[dedup] план для тайла ' + tileId + ': jobs=' +
                    (plan.jobs ? plan.jobs.length : 0));
                this._pendingDedupPlans = this._pendingDedupPlans || new Map();
                this._pendingDedupPlans.set(tileId, plan);
                this._tryApplyDedup(tileId);
            });
            return;
        }



        const pending: PendingWorkerRequest | undefined = this._pendingWorkerRequests.get(data.id);
        if (!pending) return;
        this._pendingWorkerRequests.delete(data.id);

        if (data.error) {
            console.error('[VectorTile] ошибка воркера:', data.error);
            if (pending.group) this._disposeTile(pending.group);
            pending.reject(new Error(data.error));
            return;
        }
        if (!data.result) {
            if (pending.group) this._disposeTile(pending.group);
            pending.reject(new Error('Worker returned no result'));
            return;
        }
        if (pending.isIdentify) {
            pending.resolve(data.result);
            return;
        }

        const generationIsCurrent = pending.generation === this._generation;
        const sourceZoomIsCurrent = pending.sourceZoom === this._lastSourceZoom;
        const mapIsCurrent = !!this._map;

        if (!generationIsCurrent || !sourceZoomIsCurrent || !mapIsCurrent) {
            if (pending.group) this._disposeTile(pending.group);
            pending.resolve(null);
            return;
        }

        const group = pending.group || new THREE.Group();
        // Ключ тайла нужен ДО сборки: по нему подставляется исправленная геометрия.
        if (pending.key) group.userData.tileKey = pending.key;
        try {
            const built = this._buildGroupFromWorkerResult(
                group, data.result as WorkerResult, pending.sourceZoom,
            );
            if (!built) { pending.resolve(null); return; }
            group.userData.sourceZoom = pending.sourceZoom;
            // Стабильный ключ тайла — для кэша исправленной геометрии (z/x/y не меняется при zoom-переходах).
            
            group.userData.styleZoom = pending.styleZoom;
            group.userData.generation = pending.generation;
        } catch (err) {
            console.error('[VectorTile] Failed to build tile group:', err);
            this._disposeTile(group);
            pending.reject(err as Error);
            return;
        }

        this._labelsDirty = true;
        // Связь id → группа: план дедупа может прийти раньше или позже сборки группы.
        if (this.edgeShift) {
            if (!this._dedupGroups) this._dedupGroups = new Map();
            const rec = { group, result: data.result };
            group.userData.dedupRec = rec;           // для кнопки «исправить сейчас»
            this._dedupGroups.set(data.id, rec);
            this._tryApplyDedup(data.id);
        }
        pending.resolve(group);
    },

    /**
     * Применяет отложенный дедуп к уже показанной группе тайла.
     * jobs: [{ bi, tris[], dx, dy, dz }]; masks: совпавшие треугольники по зданиям.
     */
    _applyDedupToGroup(this: any, rec: any, jobs: any[], masks: (number[] | null)[]): void {
        const group = rec?.group;
        if (!group) return;
        const locator = group.userData.buildingLocator;
        const meshByColor = group.userData.buildingMeshes;
        if (!locator || !meshByColor) return;

        // Маска красной подсветки: переводим индексы зданий в индексы группы.
        if (Array.isArray(masks)) {
            for (let bi = 0; bi < masks.length && bi < locator.length; bi++) {
                const loc = locator[bi];
                const mesh = loc ? meshByColor.get(loc.gk) : null;
                const mask = masks[bi];
                if (!mesh || !mask || !mask.length || !mesh.userData.matchedTriangles) continue;
                const arr = mesh.userData.matchedTriangles;
                for (const t of mask) arr[loc.triOffset + t] = true;
            }
            group.userData.matchedDirty = true;
        }

        // Сдвиги: собираем по геометриям, чтобы применить порциями.
        const byGeom = new Map<string, { geom: THREE.BufferGeometry; jobs: any[] }>();
        for (const job of jobs ?? []) {
            const loc = locator[job.bi];
            const mesh = loc ? meshByColor.get(loc.gk) : null;
            if (!mesh) continue;
            let entry = byGeom.get(loc.gk);
            if (!entry) { entry = { geom: mesh.geometry, jobs: [] }; byGeom.set(loc.gk, entry); }
            entry.jobs.push({ ...job, triOffset: loc.triOffset });
        }
        for (const { geom, jobs: list } of byGeom.values()) {
            this._scheduleShifts(geom, list);
        }
    },

    // ── Деформация tile-CRS → map-CRS ─────────────────────────────────────

/** Глобус-режим карты и есть ли у неё поверхность эллипсоида. */
_isGlobeMode(this: any): boolean {
    return this._map?.globe === true && !!this._map?.surface;
},

/**
 * Параметры эллипсоида и tile-сетки для воркера (сериализуемые числа).
 * Эллипсоид берём у поверхности карты, чтобы растр и вектор совпадали.
 */
_globeWorkerParams(this: any, z?: number, y?: number) {
    const ell = this._map.surface.ellipsoid;
    const tileCrs = this._tileCrs;
    // extend: полярные тайлы продлеваем до ±90° (клампа широты на 85.05 нет).
    const extend = this.extend !== false;
    const n = z !== undefined ? (1 << z) : 0;
    return {
        a: ell.a,
        e2: ell.e2,
        halfX: tileCrs.halfExtentX,
        halfY: tileCrs.halfExtentY,
        maxLatDeg: tileCrs.maxLatDeg ?? null,
        // Верхний/нижний ряд сетки — граница домена: там широта = ±90.
        extendN: extend && z !== undefined && y === 0,
        extendS: extend && z !== undefined && y === n - 1,
        // DEBUG: отключить полюсные полосы (?nopolar=1 в примере).
        debugNoPolarStrip: (globalThis as any).DEBUG_NO_POLAR_STRIP === true,
    };
},

_computeTileDeform(z, tileCX, tileCZ) {

    const K = z < 6 ? 64 : z < 9 ? 32 : 16;
    const tileCrs = this._tileCrs;
    const mapProj = this._map.projection;
    const tsX = (2 * tileCrs.halfExtentX) / (1 << z);
    const tsY = (2 * tileCrs.halfExtentY) / (1 << z);
    const htX = tsX / 2;
    const htY = tsY / 2;

    const G = K + 1;
    const gridSize = G * G;
    const grid = new Float32Array(gridSize * 2);
    let sumX = 0, sumZ = 0;

    for (let j = 0; j < G; j++) {
        const ty = (j / K) * tsY - htY;
        for (let i = 0; i < G; i++) {
            const tx = (i / K) * tsX - htX;
            const wx = tileCX + tx;
            const wz = tileCZ + ty;
            const ll = tileCrs.toLonLat([wx, -wz]);
            if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1]))
                return null;
            const p = typeof mapProj.fromLonLatSafe === 'function'
                ? mapProj.fromLonLatSafe(ll)
                : mapProj.fromLonLat(ll);
            if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1]))
                return null;
            const k = (j * G + i) * 2;
            grid[k]     =  p[0];
            grid[k + 1] = -p[1];
            sumX += p[0];
            sumZ += -p[1];
        }
    }

    const mapCX = sumX / gridSize;
    const mapCZ = sumZ / gridSize;

    // Якорь в центре: все ячейки grid — относительно mapCX/mapCZ.
    for (let k = 0; k < gridSize * 2; k += 2) {
        grid[k]     -= mapCX;
        grid[k + 1] -= mapCZ;
    }

    // Вырожденность — по четырём углам (те же, что и раньше).
    const c00x = grid[0],                     c00z = grid[1];
    const c10x = grid[K * 2],                 c10z = grid[K * 2 + 1];
    const c01x = grid[K * G * 2],             c01z = grid[K * G * 2 + 1];
    const c11x = grid[(K * G + K) * 2],       c11z = grid[(K * G + K) * 2 + 1];
    const maxSide = Math.max(
        Math.hypot(c10x - c00x, c10z - c00z),
        Math.hypot(c01x - c00x, c01z - c00z),
        Math.hypot(c11x - c10x, c11z - c10z),
        Math.hypot(c11x - c01x, c11z - c01z),
    );
    if (!Number.isFinite(maxSide)) return null;
    if (maxSide > Math.max(tsX, tsY) * 20) return null;

    return { grid, K, mapCX, mapCZ, tileCX, tileCZ, tsX, tsY, htX, htY };
},

_tileToMapLocal(lx, lz, df, out) {
    const K = df.K;
    const u = (lx + df.htX) / df.tsX;   // 0..1 внутри тайла
    const v = (lz + df.htY) / df.tsY;
    const fu = Math.max(0, Math.min(K, u * K));
    const fv = Math.max(0, Math.min(K, v * K));
    const i0 = Math.floor(fu);
    const j0 = Math.floor(fv);
    const i1 = i0 < K ? i0 + 1 : K;
    const j1 = j0 < K ? j0 + 1 : K;
    const tu = fu - i0;
    const tv = fv - j0;

    const G = K + 1;
    const k00 = (j0 * G + i0) * 2;
    const k10 = (j0 * G + i1) * 2;
    const k01 = (j1 * G + i0) * 2;
    const k11 = (j1 * G + i1) * 2;
    const g = df.grid;
    const w00 = (1 - tu) * (1 - tv);
    const w10 = tu * (1 - tv);
    const w01 = (1 - tu) * tv;
    const w11 = tu * tv;
    out.x = w00 * g[k00]     + w10 * g[k10]     + w01 * g[k01]     + w11 * g[k11];
    out.z = w00 * g[k00 + 1] + w10 * g[k10 + 1] + w01 * g[k01 + 1] + w11 * g[k11 + 1];
    return true;
},

_deformArray(pos, df) {
    const K = df.K;
    const tsX = df.tsX, tsY = df.tsY, htX = df.htX, htY = df.htY;
    const G = K + 1;
    const grid = df.grid;

    for (let i = 0; i < pos.length; i += 3) {
        const lx = pos[i];
        const lz = pos[i + 2];
        
        const u = (lx + htX) / tsX;
        const v = (lz + htY) / tsY;
        const fu = Math.max(0, Math.min(K, u * K));
        const fv = Math.max(0, Math.min(K, v * K));
        const i0 = Math.floor(fu);
        const j0 = Math.floor(fv);
        const i1 = i0 < K ? i0 + 1 : K;
        const j1 = j0 < K ? j0 + 1 : K;
        const tu = fu - i0;
        const tv = fv - j0;

        const k00 = (j0 * G + i0) * 2;
        const k10 = (j0 * G + i1) * 2;
        const k01 = (j1 * G + i0) * 2;
        const k11 = (j1 * G + i1) * 2;

        const w00 = (1 - tu) * (1 - tv);
        const w10 = tu * (1 - tv);
        const w01 = (1 - tu) * tv;
        const w11 = tu * tv;

        pos[i]     = w00 * grid[k00]     + w10 * grid[k10]     + w01 * grid[k01]     + w11 * grid[k11];
        pos[i + 2] = w00 * grid[k00 + 1] + w10 * grid[k10 + 1] + w01 * grid[k01 + 1] + w11 * grid[k11 + 1];
    }
},

_deformXZ(this: any, x: number, z: number, df: TileDeform) {
    const out = this._deformScratch || (this._deformScratch = { x: 0, z: 0 });
    if (!this._tileToMapLocal(x, z, df, out)) { out.x = x; out.z = z; }
    return out;
},
    _deformGeometry(this: any, geom: THREE.BufferGeometry, df: TileDeform): void {
        const attr = geom.attributes.position as THREE.BufferAttribute;
        this._deformArray(attr.array as Float32Array, df);
        attr.needsUpdate = true;
    },


    // ── Сборка группы ─────────────────────────────────────────────────────


    _buildGroupFromWorkerResult(
        this: any,
        group: THREE.Group,
        result: WorkerResult,
        sourceZoom: number,
    ): boolean {
        this._removeTextLabelsForGroup(group);
        group.renderOrder = this._tileGroupRenderOrder;

        // ── Глобус: позиции уже на эллипсоиде, центр — в result.centerX/Y/Z.
        // Деформация плоскости здесь не нужна и НЕ применяется.
        if (result.globe) {
            group.position.set(result.centerX ?? 0, result.centerY ?? 0, result.centerZ ?? 0);
            return this._populateGroup(group, result, null);
        }

        const tileCX = result.centerX ?? 0;
        const tileCZ = result.centerZ ?? 0;

        let df: TileDeform | null = null;
        if (this._isDeformed) {
            df = this._computeTileDeform(sourceZoom, tileCX, tileCZ);
            if (!df) return false;   // тайл вне домена / вырожден — пропускаем целиком
        }

        group.position.set(df ? df.mapCX : tileCX, 0, df ? df.mapCZ : tileCZ);
        group.userData.deformed = !!df;
        const _t0 = performance.now();
        const ok = this._populateGroup(group, result, df);
        const _dt = performance.now() - _t0;
        const _f = (globalThis as any).__friz;
        if (_f) { _f.builds++; _f.populateMs += _dt; }
        return ok;
    },

    /** Наполняет группу мешами по результату воркера. df — плоская деформация (null на глобусе). */
    _populateGroup(
        this: any,
        group: THREE.Group,
        result: WorkerResult,
        df: TileDeform | null,
    ): boolean {
        const _fd = (globalThis as any).__friz;
        while (group.children.length) {
            const child = group.children[0] as any;
            if (child.geometry && !this._managedGeometries.has(child.geometry)) {
                child.geometry.dispose();
                if (_fd) _fd.disposed++;
            }
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            for (const m of mats) {
                if (m && !this._managedMaterials.has(m)) m.dispose?.();
            }
            group.remove(child);
        }

               // ── Fills ─────────────────────────────────────────────────────
        for (const fill of result.fills || []) {
            // DEBUG (временно): window.DEBUG_ONLY_POLAR = true — оставить только полюсные заливки.
            if (this._debug && (globalThis as any).DEBUG_ONLY_POLAR && !fill.polar) continue;
            const mat = this._getFillMaterialFromData(fill.layerName, fill.color, fill.opacity);
            
            const geom = new THREE.BufferGeometry();
            geom.setAttribute('position', new THREE.BufferAttribute(fill.positions, 3));
            if (fill.indices) geom.setIndex(new THREE.BufferAttribute(fill.indices, 1));
            if (df) this._deformGeometry(geom, df);
            geom.computeBoundingSphere();

            const mesh = new THREE.Mesh(geom, mat);
            const rawFillOrder =
                typeof fill.renderOrder === 'number' && Number.isFinite(fill.renderOrder)
                    ? fill.renderOrder
                    : VECTOR_TILE_RENDER_ORDER.FILL;
            const isTransportationFill = fill.layerName === 'transportation';
            mesh.renderOrder = isTransportationFill ? 200_000 + rawFillOrder : rawFillOrder;
            mesh.position.y = isTransportationFill ? 0.04 : 0;
            // DEBUG (временно): меши заливок полюсных тайлов.
            if (this._debug && this._map?.globe === true && fill.layerName !== 'transportation') {
                mesh.userData.debugFill = true;
                const cnt = fill.positions ? fill.positions.length / 3 : 0;
                const tcount = fill.indices ? fill.indices.length / 3 : 0;
                let ymin = Infinity, ymax = -Infinity;
                if (fill.positions) for (let i = 1; i < fill.positions.length; i += 3) {
                    const v = fill.positions[i];
                    if (v < ymin) ymin = v;
                    if (v > ymax) ymax = v;
                }
                console.log('[polar-mesh] layer=' + fill.layerName + ' color=' + fill.color.toString(16) +
                    ' opacity=' + fill.opacity + ' verts=' + cnt + ' tris=' + tcount +
                    ' renderOrder=' + mesh.renderOrder + ' yRange=[' + ymin + ',' + ymax + ']');
            }
            group.add(mesh);
        }

        // ── Buildings ─────────────────────────────────────────────────
        if (result.buildings && result.buildings.length > 0) {
            // Группировка по цвету: все здания одного цвета — один меш.
            const byColor = new Map<string, {
                color: number; stroke?: number;
                pos: Float32Array[]; nrm: Float32Array[]; edg: Float32Array[];
                // Диагностика граней: для каждого треугольника в объединённом буфере —
                // ссылка на здание (origin) и его грань (kind/ringIndex/segment).
                triFaces: Array<{ origin: any; face: any; buildingIndex: number; matched: boolean; shift: any }>;
            }>();
            let buildingIndex = 0;
            // Карта: индекс здания → { group, triOffset } — чтобы применить сдвиг
            // к треугольнику здания в объединённом буфере группы.
            const buildingLocator: Array<{ gk: string; triOffset: number } | null> = [];
            for (const b of result.buildings) {
                const gk = String(b.color);
                if (!byColor.has(gk)) {
                    byColor.set(gk, { color: b.color, stroke: b.stroke, pos: [], nrm: [], edg: [], triFaces: [] });
                }
                const g = byColor.get(gk)!;
                buildingLocator.push({ gk, triOffset: g.triFaces.length });
                g.pos.push(b.positions);
                g.nrm.push(b.normals);
                if (b.edgePositions) g.edg.push(b.edgePositions);

                // Одна запись на треугольник: positions.length / 9 треугольников.
                const triCount = b.positions.length / 9;
                const matchedSet = new Set<number>(b.matched ?? []);
                for (let t = 0; t < triCount; t++) {
                    const isMatched = matchedSet.has(t);
                    g.triFaces.push({
                        origin: b.origin ?? null,
                        face: b.faces?.[t] ?? null,
                        buildingIndex,
                        matched: isMatched,
                        shift: b.shifts?.[t] ?? null,
                    });
                }
                buildingIndex++;
            }
            const opacity = this.buildings3dOpacity;
            const isTransparent = opacity < 1;
            // Локатор зданий и меши по цвету — нужны отложенному дедупу.
            group.userData.buildingLocator = buildingLocator;
            const meshByColor = new Map<string, THREE.Mesh>();
            group.userData.buildingMeshes = meshByColor;
            for (const g of byColor.values()) {
                const gk = String(g.color);
                const geom = new THREE.BufferGeometry();
                const srcPos = this._concatF32(g.pos);
                // Исправленный тайл — из кэша по ключу тайла (z,x,y), без пересборки зданий.
                // Кэш хранит позиции ДО деформации; деформацию текущего зума применяем заново.
                const tileKey: string | undefined = group.userData.tileKey;
                const tileFixed = tileKey ? _fixedTileCache.get(tileKey) : undefined;
                const fixedEntry = tileFixed?.find(e => e.gk === gk);
                const cachedHit = !!fixedEntry;
                // Копия обязательна: сдвиги пишутся in-place, а srcPos — исходник для кэша.
                const posArr = cachedHit ? fixedEntry!.fixed.slice() : srcPos.slice();
                if (cachedHit) {
                    geom.userData.dedupApplied = true;
                    if ((globalThis as any).__friz) (globalThis as any).__friz.reuse++;
                }
                geom.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
                geom.setAttribute('normal',   new THREE.BufferAttribute(this._concatF32(g.nrm), 3));
                // Сдвиги (dedup) приходят ОТДЕЛЬНЫМ сообщением уже после показа тайла —
                // здесь их не запускаем (см. _applyDedupToGroup).


                if (df) {
                    this._deformGeometry(geom, df);
                    geom.computeVertexNormals();
                    geom.computeBoundingSphere();
                }

                if (isTransparent) {
                    // Прозрачные здания: сначала depth-проход, потом цвет.
                    // Оба материала несут ОДИН И ТОТ ЖЕ polygonOffset — это условие
                    // видимости: цвет читает глубину с LEQUAL.
                    const depthMesh = new THREE.Mesh(geom, this._getBuildingDepthMaterial());
                    depthMesh.renderOrder = 900_000;
                    group.add(depthMesh);
                }

                const mesh = new THREE.Mesh(geom, this._getBuildingMaterial(g.color, opacity));
                mesh.renderOrder = VECTOR_TILE_RENDER_ORDER.BUILDING;
                // Метаданные граней: faceIndex из raycast → { origin, face }.
                mesh.userData.buildingFaces = g.triFaces;
                // Отметка совпадения: per-triangle, для красной раскраски в диагностике.
                mesh.userData.matchedTriangles = g.triFaces.map(f => f.matched);
                mesh.userData.isBuildingMesh = true;
                mesh.userData.buildingColor = g.color;
                meshByColor.set(gk, mesh);
                if (!group.userData.srcPositions) group.userData.srcPositions = new Map();
                group.userData.srcPositions.set(mesh, srcPos);
                group.add(mesh);
                if ((globalThis as any).__friz) (globalThis as any).__friz.meshesCreated++;

                if (this.buildingEdges && g.edg.length) {
                    const edgeGeom = new THREE.BufferGeometry();
                    edgeGeom.setAttribute('position', new THREE.BufferAttribute(this._concatF32(g.edg), 3));
                    if (df) this._deformGeometry(edgeGeom, df);
                    const lines = new THREE.LineSegments(
                        edgeGeom,
                        this._getBuildingEdgeMaterial(g.stroke || 0x555555, isTransparent ? opacity * 0.35 : 1),
                    );
                    lines.renderOrder = VECTOR_TILE_RENDER_ORDER.EDGE;
                    group.add(lines);
                }
            }
        }

        // ── Lines / strokes ───────────────────────────────────────────
        for (const line of result.lines || []) {
            const mat = this._getDynamicLineMaterial(line);
            if (!mat) continue;
            this._addFatLineFromPositions(group, line.positions, mat, line.renderOrder, df);
        }

        for (const stroke of result.strokes || []) {
            const mat = this._getLineMaterialFromData(stroke.layerName, stroke.color, stroke.width, stroke.dash);
            this._addFatLineFromPositions(group, stroke.positions, mat, stroke.renderOrder, df);
        }

        // ── Points ────────────────────────────────────────────────────
        for (const pt of result.points || []) {
            if (df) {
                const p = this._deformXZ(pt.x, pt.z, df);
                pt.x = p.x; pt.z = p.z;
            }
            const fillKey = `fill:${pt.layerName}:${pt.color.toString(16)}:${pt.opacity}`;
            const mat = this._getFillMaterial(fillKey);
            const geometry = this._getPointGeometry(pt.radius);
            const mesh = new THREE.Mesh(geometry, mat);
            mesh.position.set(pt.x, pt.y ?? 0, pt.z);
            // Глобус: диск ложится касательно к поверхности (нормаль — геодезическая).
            if (pt.normal) {
                mesh.quaternion.setFromUnitVectors(
                    _UP, _tmpN.set(pt.normal[0], pt.normal[1], pt.normal[2]),
                );
            }
            mesh.renderOrder = pt.renderOrder ?? VECTOR_TILE_RENDER_ORDER.BUILDING;
            group.add(mesh);
        }

        // ── TextPoints / TextLines ────────────────────────────────────
        const textPoints = result.textPoints || [];
        if (df) {
            for (const tp of textPoints) {
                const p = this._deformXZ(tp.x, tp.z, df);
                tp.x = p.x; tp.z = p.z;
            }
        }
        this._enrichTextPointsWithIcons(textPoints);
        group.userData.textPointsData = textPoints;

        const textLines = result.textLines || [];
        if (df) {
            for (const tl of textLines) {
                for (const p of tl.points) {
                    const r = this._deformXZ(p.x, p.z, df);
                    p.x = r.x; p.z = r.z;
                }
            }
        }
        group.userData.textLinesData = textLines;
        group.userData.lineLabelSources = null;
        group.userData.textLabels = [];
        group.userData.is3d = !!result.is3d;

        return true;
    },

    _enrichTextPointsWithIcons(this: any, points: any[]): void {
        if (!points || points.length === 0) return;
        const styles = this._styles;
        if (!styles) return;

        for (let i = 0; i < points.length; i++) {
            const pt = points[i];
            if (pt.iconName) continue;
            const layerName = pt.layerName ?? pt.sourceLayer;
            if (!layerName) continue;
            const style = styles[layerName];
            if (!style) continue;

            const iconSpec = style.iconImage ?? style['icon-image'];
            if (iconSpec == null) continue;
            const iconName = this._evalIconImageSpec(iconSpec, pt);
            if (!iconName) continue;

            pt.iconName = iconName;
            if (pt.iconScale == null) pt.iconScale = style.iconScale ?? style['icon-scale'] ?? 1;
            if (pt.iconOffset == null) pt.iconOffset = style.iconOffset ?? style['icon-offset'] ?? [0, 0];
            if (pt.iconCircleScale == null) pt.iconCircleScale = style.iconCircleScale;
            if (pt.iconGlyphRatio == null) pt.iconGlyphRatio = style.iconGlyphRatio;

            if (pt.iconColor == null) {
                const cls = pt.properties?.class || pt.class;
                pt.iconColor = style.classColors?.[cls] ?? '#888888';
            }
        }
    },

    _evalIconImageSpec(this: any, spec: any, pt: WorkerTextPoint): string | null {
        if (spec == null) return null;
        if (typeof spec === 'string') return spec;
        if (typeof spec !== 'object') return null;

        if (spec.type === 'match') {
            const by = spec.by;
            const keys = Array.isArray(by) ? by : [by];
            const values = spec.values || {};

            for (let k = 0; k < keys.length; k++) {
                const key = keys[k];
                const v = (pt.properties && pt.properties[key] !== undefined)
                    ? pt.properties[key]
                    : (pt as any)[key];
                if (v == null) continue;
                const entry = values[String(v)];
                if (entry !== undefined) {
                    const r = this._evalIconImageSpec(entry, pt);
                    if (r != null) return r;
                }
            }

            if (values._default !== undefined) {
                return this._evalIconImageSpec(values._default, pt);
            }
            return null;
        }

        return null;
    },

    _fatLineSegmentsFromPositions(this: any, positions: Float32Array | ArrayLike<number> | undefined): Float32Array | null {
        if (!positions || positions.length < 6) return null;

        let segCount = 0;
        let havePrev = false;
        for (let i = 0; i < positions.length; i += 3) {
            const x = positions[i];
            if (Number.isNaN(x)) { havePrev = false; continue; }
            if (havePrev) segCount++;
            havePrev = true;
        }
        if (segCount === 0) return null;

        const out = new Float32Array(segCount * 6);
        let k = 0;
        havePrev = false;
        let px = 0, py = 0, pz = 0;
        for (let i = 0; i < positions.length; i += 3) {
            const x = positions[i], y = positions[i + 1], z = positions[i + 2];
            if (Number.isNaN(x)) { havePrev = false; continue; }
            if (havePrev) {
                out[k++] = px; out[k++] = py; out[k++] = pz;
                out[k++] = x;  out[k++] = y;  out[k++] = z;
            }
            px = x; py = y; pz = z; havePrev = true;
        }
        return out;
    },

_subdivideSegments(segs, maxSegLen) {
    const result = [];
    for (let i = 0; i < segs.length; i += 6) {
        const ax = segs[i],     ay = segs[i+1], az = segs[i+2];
        const bx = segs[i+3],   by = segs[i+4], bz = segs[i+5];
        const dx = bx - ax, dy = by - ay, dz = bz - az;
        const len = Math.hypot(dx, dz);
        if (len <= maxSegLen) {
            result.push(ax, ay, az, bx, by, bz);
            continue;
        }
        const nSub = Math.ceil(len / maxSegLen);
        for (let k = 0; k < nSub; k++) {
            const t0 = k / nSub;
            const t1 = (k + 1) / nSub;
            result.push(
                ax + dx * t0, ay + dy * t0, az + dz * t0,
                ax + dx * t1, ay + dy * t1, az + dz * t1,
            );
        }
    }
    return new Float32Array(result);
},

    _addFatLineFromPositions(group, positions, material, renderOrder, deform = null) {
        let segs = this._fatLineSegmentsFromPositions(positions);
        if (!segs) return;
        
        if (deform) {
            this._deformArray(segs, deform);
        }
        
        const lGeo = new LineSegmentsGeometry();
        lGeo.setPositions(segs);
        lGeo.computeBoundingSphere(); 

        const lineObj = new Line2(lGeo, material);

        if (material.dashed) {
            if (typeof (lineObj as any).computeLineDistances === 'function') {
                (lineObj as any).computeLineDistances();
            } else if (typeof (lGeo as any).computeLineDistances === 'function') {
                (lGeo as any).computeLineDistances();
            }
        }

        const dyn = (material as any)?.userData?.dyn;
        const role = dyn?.role;

        const semanticOrder =
            typeof renderOrder === 'number' && Number.isFinite(renderOrder)
                ? renderOrder
                : VECTOR_TILE_RENDER_ORDER.LINE;

        const ROLE_ORDER = {
            casing: 100_000,
            fill:   200_000,
            other:       0,
        } as const;

        if (role === 'casing') {
            lineObj.renderOrder = ROLE_ORDER.casing + semanticOrder;
            lineObj.position.y = 0.02;
        } else if (role === 'fill') {
            lineObj.renderOrder = ROLE_ORDER.fill + semanticOrder;
            lineObj.position.y = 0.04;
        } else {
            lineObj.renderOrder = semanticOrder;
            lineObj.position.y = 0.01;
        }

        lineObj.frustumCulled = false;
        group.add(lineObj);
    },

    async _sendToWorker(
        this: any,
        buffer: ArrayBuffer, z: number, x: number, y: number, is3d: boolean,
        existingGroup: THREE.Group | null = null,
        generation = this._generation,
        styleZoom = this._transitionStyleZoom,
    ): Promise<THREE.Group | null> {
        if (generation !== this._generation || z !== this._lastSourceZoom) return null;
        if (!this._workerReadyResolved) {
    await this._workerReady;
    this._workerReadyResolved = true;
}
        if (generation !== this._generation || z !== this._lastSourceZoom) return null;
        if (!this._worker || !this._map) return null;

        const map = this._map;
        const id = ++this._requestId;
        const tileHalfX = this._tileCrs.halfExtentX;
        const effectiveStyleZoom = Number.isFinite(styleZoom)
            ? styleZoom
            : this._getCurrentTileStyleZoom(map);

        const hasExclusions = this._exclusionAreas && this._exclusionAreas.length > 0;
        const exclusionPolygons = hasExclusions ? this._exclusionAreas : [];
        const exclusionLayers = hasExclusions ? this._exclusionLayersArray : [];



const tileHalfY = this._tileCrs.halfExtentY;
const tileSizeX = (2 * tileHalfX) / (1 << z);
const tileSizeY = (2 * tileHalfY) / (1 << z);

        const globeOn = this._isGlobeMode();
        const msg = {
            type: 'process', id, buffer, z, x, y,
    tileSizeX, tileSizeY,
    maxMercX: tileHalfX, maxMercY: tileHalfY,
            // Глобус: воркер сферизует геометрию сам (см. processTile/globeParams).
            globe: globeOn ? this._globeWorkerParams(z, y) : null,
            is3d,
            continuousZoom: map.continuousZoom + this.zoomOffset,
            styleZoom: effectiveStyleZoom,
            visibleLayers: this.visibleLayers,
            invisibleLayers: this.invisibleLayers,
            buildingEdges: this.buildingEdges,
            dedupMatchTol: this.dedupMatchTol,
            dedupRemoveTol: this.dedupRemoveTol,
            edgeShift: this.edgeShift,
            dedupAuto: this._dedupAuto === true,
            exclusionPolygons,
            exclusionLayers,
            maxTextPointsPerTile: this.maxTextPointsPerTile,
            maxTextLinesPerTile: this.maxTextLinesPerTile,
        };

        return new Promise<THREE.Group | null>((resolve, reject) => {
            this._pendingWorkerRequests.set(id, {
                resolve, reject, group: existingGroup || null,
                key: `${z},${x},${y}`,
                generation, sourceZoom: z,
                styleZoom: effectiveStyleZoom, isIdentify: false,
            });
            try {
                this._worker!.postMessage(msg, [buffer]);
            } catch (err) {
                this._pendingWorkerRequests.delete(id);
                reject(err);
            }
        });
    },

    async identify(this: any, sceneX: number, sceneZ: number, opts: { tolerance?: number } = {}): Promise<any> {
        if (!this._map || !this._worker) return { error: 'layer not attached' };
        const map = this._map;
        const sourceZoom = this._lastSourceZoom >= 0
            ? this._lastSourceZoom
            : Math.max(this.minNativeZoom, Math.min(map.currentDiscreteZoom + this.zoomOffset, this.maxNativeZoom));

const tileHalfX = this._tileCrs.halfExtentX;
const tileHalfY = this._tileCrs.halfExtentY;
const tileSizeX = (2 * tileHalfX) / (1 << sourceZoom);
const tileSizeY = (2 * tileHalfY) / (1 << sourceZoom);
const numTiles = 1 << sourceZoom;

        let localX = sceneX - map.worldGroup.position.x;
        let localZ = sceneZ - map.worldGroup.position.z;
        if (map.globe === true && map.surface) {
            // Глобус: sceneX/sceneZ — точка на ЭЛЛИПСОИДЕ (world-оси), не плоская.
            // Переводим в lon/lat через геодезику поверхности, затем в tile-CRS.
            // Плоский _mapToTile здесь давал неверную точку (см. CoreInput.onClick).
            const g = map.surface.geodeticFromWorld(
                { x: localX, y: 0, z: localZ }, {}
            );
            // Полярная шапка (|lat| > maxLatDeg): MVT-данных там нет, это колпак.
            // Раньше fromLonLat клампил широту на 85.05 и клик на Антарктиде
            // попадал в океанский тайл на краю → ложный «ocean».
            const mLat = this._tileCrs.maxLatDeg;
            if (mLat != null && Math.abs(g.lat) > mLat) {
                return { polar: true, hemisphere: g.lat > 0 ? 'north' : 'south', lat: g.lat, lon: g.lon };
            }
            const p = this._tileCrs.fromLonLat([g.lon, g.lat]);
            if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) {
                return { error: 'click outside projection domain' };
            }
            localX = p[0];
            localZ = -p[1];
        } else if (this._isDeformed) {
            const t = this._mapToTile(localX, localZ);
            if (!t) return { error: 'click outside projection domain' };
            localX = t.x;
            localZ = t.z;
        }

const tx = (localX + tileHalfX) / tileSizeX;
const tz = (localZ + tileHalfY) / tileSizeY;
        const xSlippy = Math.floor(tx);
        const ySlippy = Math.floor(tz);

        if (xSlippy < 0 || xSlippy >= numTiles || ySlippy < 0 || ySlippy >= numTiles) {
            return { error: `tile (${xSlippy},${ySlippy}) outside [0,${numTiles}) at z=${sourceZoom}` };
        }

        const dataCacheKey = `${sourceZoom}/${xSlippy}/${ySlippy}`;
        let buffer = this._getTileDataCache(dataCacheKey);
        if (buffer) {
            buffer = buffer.slice(0);
        } else {
            try {
                const fetched = await fetchVectorTileBytes(this.url!, sourceZoom, xSlippy, ySlippy);
                if (!fetched) return { error: `no tile ${sourceZoom}/${xSlippy}/${ySlippy} in archive` };
                buffer = fetched;
                this._setTileDataCache(dataCacheKey, buffer.slice(0));
            } catch (err: any) {
                return { error: `fetch failed: ${err.message}` };
            }
        }

const centerX = xSlippy * tileSizeX - tileHalfX + tileSizeX / 2;
const centerZ = -tileHalfY + ySlippy * tileSizeY + tileSizeY / 2;
const clickLocalX = localX - centerX;
const clickLocalZ = localZ - centerZ;

        return new Promise<any>((resolve, reject) => {
            const id = ++this._requestId;
            const generation = this._generation;
            this._pendingWorkerRequests.set(id, {
                resolve, reject, group: null, key: null,
                generation, sourceZoom,
                styleZoom: Number.isFinite(this._transitionStyleZoom)
                    ? this._transitionStyleZoom
                    : map.currentDiscreteZoom + this.zoomOffset,
                isIdentify: true,
            });
            try {
                this._worker!.postMessage({
    type: 'identify', id, buffer,
    z: sourceZoom, x: xSlippy, y: ySlippy,
    tileSizeX, tileSizeY, maxMercX: tileHalfX, maxMercY: tileHalfY,
                 
                    continuousZoom: map.continuousZoom + this.zoomOffset,
                    styleZoom: Number.isFinite(this._transitionStyleZoom)
                        ? this._transitionStyleZoom
                        : map.currentDiscreteZoom + this.zoomOffset,
                    localX: clickLocalX, localZ: clickLocalZ,
                   tolerance: opts.tolerance || Math.min(tileSizeX, tileSizeY) * 0.005,
                    visibleLayers: this.visibleLayers,
                    invisibleLayers: this.invisibleLayers,
                }, [buffer]);
            } catch (err) {
                this._pendingWorkerRequests.delete(id);
                reject(err);
            }
        });
    },
};