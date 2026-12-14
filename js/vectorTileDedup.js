// vectorTileDedup.js
// Поиск совпадающих граней зданий и план случайных сдвигов.
// Работает в ОТДЕЛЬНОМ воркере: вход — здания тайла, выход — список сдвигов.
// Без глобальных Set по всем треугольникам: флаги хранятся массивами по индексу.
/**
 * @param {Array} buildings  здания тайла: { positions, normals, faces, origin }
 * @param {number} matchTol  допуск совпадения (тайловые единицы)
 * @param {number} shiftTol  величина случайного сдвига, м
 * @returns {{ jobs: Array, masks: Array<number[]|null> }}
 *   jobs  — единицы сдвига: { bi, tris:number[], dx, dy, dz, kind }
 *   masks — по зданиям: индексы совпавших треугольников (для подсветки)
 */
export function planBuildingDedup(buildings, matchTol, shiftTol) {
    const n = buildings ? buildings.length : 0;
    const jobs = [];
    const masks = new Array(n).fill(null);
    if (!n || !(matchTol > 0))
        return { jobs, masks };
    // Флаги совпадения по зданиям: matchedFlags[bi] = Uint8Array(triCount).
    const matchedFlags = buildings.map(b => new Uint8Array((b.positions?.length ?? 0) / 9));
    // ── Стены: группы треугольников по ребру кольца ───────────────
    const wallGroups = new Map(); // key → seg
    for (let bi = 0; bi < n; bi++) {
        const b = buildings[bi];
        const pos = b.positions, faces = b.faces;
        if (!pos || !faces)
            continue;
        for (let t = 0; t < faces.length; t++) {
            const f = faces[t];
            if (!f || f.kind !== 'wall')
                continue;
            const key = bi + ':' + f.polyIndex + ':' + f.ringIndex + ':' + f.segment;
            let g = wallGroups.get(key);
            if (!g) {
                const k = t * 9;
                const x1 = pos[k], z1 = pos[k + 2], x2 = pos[k + 3], z2 = pos[k + 5];
                const len = Math.hypot(x2 - x1, z2 - z1);
                if (len < 1e-6)
                    continue;
                g = {
                    bi, tris: [], x1, z1, x2, z2, len,
                    ux: (x2 - x1) / len, uz: (z2 - z1) / len,
                    height: b.origin?.height ?? 0,
                    minHeight: b.origin?.minHeight ?? 0,
                };
                wallGroups.set(key, g);
            }
            g.tris.push(t);
        }
    }
    const segs = Array.from(wallGroups.values());
    // Длина перекрытия двух почти коллинеарных отрезков (0 если нет).
    const overlapLen = (a, b) => {
        const dist = (px, pz) => Math.abs((px - a.x1) * a.uz - (pz - a.z1) * a.ux);
        if (dist(b.x1, b.z1) > matchTol || dist(b.x2, b.z2) > matchTol)
            return 0;
        const tb1 = (b.x1 - a.x1) * a.ux + (b.z1 - a.z1) * a.uz;
        const tb2 = (b.x2 - a.x1) * a.ux + (b.z2 - a.z1) * a.uz;
        const lo = Math.max(0, Math.min(tb1, tb2));
        const hi = Math.min(a.len, Math.max(tb1, tb2));
        return Math.max(0, hi - lo);
    };
    // Пространственная сетка по концам стен (ячейка 64 ед.).
    const gridSize = Math.max(1, Math.ceil(Math.sqrt(segs.length)));
    const grid = new Map();
    for (const s of segs) {
        for (const [x, z] of [[s.x1, s.z1], [s.x2, s.z2]]) {
            const cx = Math.floor((x + 1e6) / 64) % gridSize;
            const cz = Math.floor((z + 1e6) / 64) % gridSize;
            const k = cx + ',' + cz;
            let list = grid.get(k);
            if (!list) {
                list = [];
                grid.set(k, list);
            }
            list.push(s);
        }
    }
    // Пары уже сравнивались? Ключ — пара индексов сегментов (числа, не строки).
    const segIndex = new Map(segs.map((s, i) => [s, i]));
    const compared = new Set(); // ключ = i * segs.length + j (число)
    const wallShift = new Map(); // segIdx → true (сдвигать стену один раз)
    for (const list of grid.values()) {
        for (let i = 0; i < list.length; i++) {
            for (let j = i + 1; j < list.length; j++) {
                const a = list[i], b = list[j];
                if (a.bi === b.bi)
                    continue;
                const ia = segIndex.get(a), ib = segIndex.get(b);
                const pk = ia < ib ? ia * segs.length + ib : ib * segs.length + ia;
                if (compared.has(pk))
                    continue;
                compared.add(pk);
                if (overlapLen(a, b) <= 0)
                    continue;
                for (const s of [a, b]) {
                    const si = segIndex.get(s);
                    if (wallShift.has(si))
                        continue;
                    wallShift.set(si, true);
                    for (const t of s.tris)
                        matchedFlags[s.bi][t] = 1;
                }
            }
        }
    }
    // ── Крыши: полигоны (bi + polyIndex) ─────────────────────────
    const polys = [];
    for (let bi = 0; bi < n; bi++) {
        const b = buildings[bi];
        const pos = b.positions, faces = b.faces;
        if (!pos || !faces)
            continue;
        const byPoly = new Map();
        for (let t = 0; t < faces.length; t++) {
            const f = faces[t];
            if (!f || f.kind !== 'roof')
                continue;
            const pk = f.polyIndex ?? 'x';
            let p = byPoly.get(pk);
            if (!p) {
                p = { bi, polyIndex: f.polyIndex ?? null, tris: [], height: b.origin?.height ?? 0,
                    minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
                byPoly.set(pk, p);
            }
            const k = t * 9;
            for (let v = 0; v < 3; v++) {
                const x = pos[k + v * 3], z = pos[k + v * 3 + 2];
                if (x < p.minX)
                    p.minX = x;
                if (x > p.maxX)
                    p.maxX = x;
                if (z < p.minZ)
                    p.minZ = z;
                if (z > p.maxZ)
                    p.maxZ = z;
            }
            p.tris.push(t);
        }
        for (const p of byPoly.values())
            polys.push(p);
    }
    polys.sort((a, b) => a.minX - b.minX); // sweep по X
    const roofShift = new Map(); // key → poly
    for (let i = 0; i < polys.length; i++) {
        const a = polys[i];
        for (let j = i + 1; j < polys.length; j++) {
            const b = polys[j];
            if (b.minX > a.maxX)
                break;
            if (a.bi === b.bi && a.polyIndex === b.polyIndex)
                continue;
            if (Math.abs(a.height - b.height) > matchTol)
                continue;
            const oz = Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ);
            if (oz <= 0)
                continue;
            for (const p of [a, b]) {
                const key = p.bi + ':' + p.polyIndex;
                if (!roofShift.has(key)) {
                    roofShift.set(key, p);
                    for (const t of p.tris)
                        matchedFlags[p.bi][t] = 1;
                }
            }
        }
    }
    // ── Единицы сдвига и маски ───────────────────────────────────
    const shiftRnd = () => (Math.random() * 2 - 1) * shiftTol;
    for (let bi = 0; bi < n; bi++) {
        const flags = matchedFlags[bi];
        const mask = [];
        for (let t = 0; t < flags.length; t++)
            if (flags[t])
                mask.push(t);
        masks[bi] = mask.length ? mask : null;
    }
    if (!(shiftTol > 0))
        return { jobs, masks };
    // Стены: сдвиг по горизонтальной нормали, одна фигура — ребро кольца.
    for (const [si] of wallShift) {
        const s = segs[si];
        const b = buildings[s.bi];
        const nrm = b.normals;
        const rnd = shiftRnd();
        let dx = rnd, dz = 0;
        if (nrm && s.tris.length) {
            const k = s.tris[0] * 9;
            dx = nrm[k] * rnd;
            dz = nrm[k + 2] * rnd;
        }
        jobs.push({ bi: s.bi, tris: s.tris, dx, dy: 0, dz, kind: 'wall' });
    }
    // Крыши: сдвиг вертикально, одна фигура — полигон.
    for (const p of roofShift.values()) {
        jobs.push({ bi: p.bi, tris: p.tris, dx: 0, dy: shiftRnd(), dz: 0, kind: 'roof' });
    }
    return { jobs, masks };
}
