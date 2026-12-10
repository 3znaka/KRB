/**
 * Бенчмарк триангуляторов KRB: earcut vs cdt2d.
 *
 * Гоняет реальные полигоны из test/world.geojson в трёх сценариях:
 *   flat-3395  — плоская карта, Меркатор (EPSG:3395)
 *   flat-adpkp — плоская карта, ADPKP:0072
 *   globe      — глобус: контур денсифицируется по дуге (как в _getFullRenderRings)
 *
 * Меряет: время триангуляции каждого полигона и суммарное число треугольников.
 * Запуск: node test/bench_triangulation.mjs [--repeat=3]
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const url = (rel) => pathToFileURL(join(root, rel)).href;

const { Projections } = await import(url('js/Projections.js'));
const {
    triangulatePolygonEarcut, triangulatePolygonCDT,
    azimuthalEquidistant, sphericalCentroidLonLat,
} = await import(url('js/PolygonUtils.js'));

const REPEAT = Number((process.argv.find(a => a.startsWith('--repeat=')) || '--repeat=3').split('=')[1]);

// ADPKP:0072 — кастомная проекция; грузим её определение, если оно есть в проекте.
try {
    const mod = await import(url('js/customCRS/ADPKP_0072.js'));
    if (mod?.default) Projections.register?.(mod.default);
} catch {
    // если модуля нет — ADPKP будет пропущен
}

const geo = JSON.parse(readFileSync(join(here, 'world.geojson'), 'utf8'));

/** Кольца полигона в lon/lat: [outer, ...holes]. */
function ringsOf(feature) {
    const g = feature.geometry;
    if (!g) return null;
    if (g.type === 'Polygon') return g.coordinates;
    if (g.type === 'MultiPolygon') return g.coordinates[0] ?? null;
    return null;
}

/** Денсификация по дуге большого круга — приближение _pushDensifiedEdge (шаг 0.25°). */
function densify(ring, stepDeg = 0.25) {
    const out = [];
    for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        out.push(a);
        const dLon = Math.abs(b[0] - a[0]), dLat = Math.abs(b[1] - a[1]);
        if (dLon > 180) continue; // шов: не дробим (как и в коде)
        const seg = Math.hypot(dLon, dLat);
        if (seg > stepDeg) {
            const k = Math.min(512, Math.ceil(seg / stepDeg));
            for (let j = 1; j < k; j++) {
                const t = j / k;
                out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
            }
        }
    }
    return out;
}

/** Плоская проекция: кольца → (x, z). */
function projectRings(rings, proj) {
    const out = [];
    for (const r of rings) {
        const flat = [];
        for (const [lon, lat] of r) {
            const p = proj.fromLonLat([lon, lat, 0]);
            if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
            flat.push(p[0], -p[1]);
        }
        if (flat.length >= 6) out.push(flat);
    }
    return out;
}

/** Глобус: кольца → азимутальная проекция с центром в сферическом центроиде. */
function globePlane(rings) {
    const all = [];
    for (const r of rings) for (const p of r) all.push(p);
    if (!all.length) return [];
    const center = sphericalCentroidLonLat(all);
    const out = [];
    for (const r of rings) {
        const flat = [];
        for (const [lon, lat] of r) {
            const [x, y] = azimuthalEquidistant(lon, lat, center[0], center[1]);
            flat.push(x, y);
        }
        if (flat.length >= 6) out.push(flat);
    }
    return out;
}

function splitFlat(ringLists) {
    // earcut/cdt2d ждут плоский массив + индексы дыр
    const coords = [];
    const holes = [];
    for (let i = 0; i < ringLists.length; i++) {
        if (i > 0) holes.push(coords.length / 2);
        for (const v of ringLists[i]) coords.push(v);
    }
    return { coords, holes };
}

function timeIt(fn) {
    const t0 = process.hrtime.bigint();
    const r = fn();
    const t1 = process.hrtime.bigint();
    return { ms: Number(t1 - t0) / 1e6, tris: (r?.length ?? 0) / 3, raw: r };
}

/** Качество сетки: минимальный угол по всем треугольникам (градусы) и число «sliver» (угол < 10°). */
function meshQuality(coords, idx) {
    let worst = Infinity, slivers = 0, count = 0;
    for (let i = 0; i + 2 < idx.length; i += 3) {
        const a = idx[i], b = idx[i + 1], c = idx[i + 2];
        const ax = coords[a * 2], ay = coords[a * 2 + 1];
        const bx = coords[b * 2], by = coords[b * 2 + 1];
        const cx = coords[c * 2], cy = coords[c * 2 + 1];
        const ab = Math.hypot(bx - ax, by - ay), bc = Math.hypot(cx - bx, cy - by), ca = Math.hypot(ax - cx, ay - cy);
        if (!(ab > 1e-12 && bc > 1e-12 && ca > 1e-12)) continue;
        const ang = (p, q) => {
            const d = (p * q) / (Math.hypot(...p) * Math.hypot(...q));
            return Math.acos(Math.max(-1, Math.min(1, d))) * 180 / Math.PI;
        };
        const A = ang([bx - ax, by - ay], [cx - ax, cy - ay]);
        const B = ang([ax - bx, ay - by], [cx - bx, cy - by]);
        const C = 180 - A - B;
        const m = Math.min(A, B, C);
        if (m < worst) worst = m;
        if (m < 10) slivers++;
        count++;
    }
    return { minAngle: count ? worst : 0, slivers, count };
}

function run(scenario, prepare) {
    let totalEarcut = 0, totalCdt = 0, trisEarcut = 0, trisCdt = 0, skipped = 0, used = 0;
    let sliversE = 0, sliversC = 0, minE = Infinity, minC = Infinity;
    const perPoly = [];
    for (const f of geo.features) {
        const rings = ringsOf(f);
        if (!rings || !rings.length) continue;
        const prepared = prepare(rings);
        if (!prepared.length) { skipped++; continue; }
        const { coords, holes } = splitFlat(prepared);
        if (coords.length < 6) { skipped++; continue; }
        let e = null, c = null;
        for (let k = 0; k < REPEAT; k++) {
            const a = timeIt(() => triangulatePolygonEarcut(coords, holes));
            const b = timeIt(() => triangulatePolygonCDT(coords, holes, coords.length / 2));
            if (!e || a.ms < e.ms) e = a;
            if (!c || b.ms < c.ms) c = b;
        }
        const qe = meshQuality(coords, e.raw);
        const qc = meshQuality(coords, c.raw);
        sliversE += qe.slivers; sliversC += qc.slivers;
        if (qe.minAngle < minE) minE = qe.minAngle;
        if (qc.minAngle < minC) minC = qc.minAngle;
        totalEarcut += e.ms; totalCdt += c.ms;
        trisEarcut += e.tris; trisCdt += c.tris;
        used++;
        if (e.tris !== c.tris || qe.slivers !== qc.slivers) {
            perPoly.push({ name: f.properties?.name, e: e.tris, c: c.tris, msE: e.ms, msC: c.ms, slE: qe.slivers, slC: qc.slivers });
        }
    }
    return {
        scenario, used, skipped, totalEarcut, totalCdt, trisEarcut, trisCdt, perPoly,
        sliversE, sliversC, minE: minE === Infinity ? 0 : minE, minC: minC === Infinity ? 0 : minC,
    };
}

const results = [];

const resolveProj = async (code) => {
    const p = await Projections.get(code);
    return (p && typeof p.fromLonLat === 'function') ? p : null;
};

const merc = await resolveProj('EPSG:3395');
if (merc) {
    results.push(run('flat-3395', rings => projectRings(rings, merc)));
}

let adpkp = await resolveProj('ADPKP:0072');
if (adpkp) {
    results.push(run('flat-adpkp', rings => projectRings(rings, adpkp)));
}

results.push(run('globe-azimuthal', rings => globePlane(rings.map(r => densify(r)))));
if (merc) results.push(run('flat-3395-dense', rings => projectRings(rings.map(r => densify(r)), merc)));

const pad = (s, n) => String(s).padEnd(n);
const padL = (s, n) => String(s).padStart(n);

console.log('\n=== Бенчмарк earcut vs cdt2d (минимум из ' + REPEAT + ' прогонов) ===\n');
console.log(pad('сценарий', 20) + padL('полиг.', 7) + padL('earcut мс', 11) + padL('cdt мс', 10) +
    padL('earcut тр', 11) + padL('cdt тр', 9) + padL('sliver e', 10) + padL('sliver c', 10) +
    padL('min∠ e', 9) + padL('min∠ c', 9));
for (const r of results) {
    console.log(
        pad(r.scenario, 20) + padL(r.used, 7) +
        padL(r.totalEarcut.toFixed(1), 11) + padL(r.totalCdt.toFixed(1), 10) +
        padL(r.trisEarcut, 11) + padL(r.trisCdt, 9) +
        padL(r.sliversE, 10) + padL(r.sliversC, 10) +
        padL(r.minE.toFixed(1), 9) + padL(r.minC.toFixed(1), 9),
    );
}

console.log('\n--- Полигоны, где число треугольников отличается (топ-15 по разнице) ---');
for (const r of results) {
    const rows = r.perPoly.slice().sort((a, b) => Math.abs(b.e - b.c) - Math.abs(a.e - a.c)).slice(0, 15);
    if (!rows.length) continue;
    console.log(`\n[${r.scenario}] отличается у ${r.perPoly.length} из ${r.used}`);
    for (const p of rows) {
        console.log(`  ${pad(p.name ?? '?', 28)} earcut=${padL(p.e, 6)} cdt=${padL(p.c, 6)} ` +
            `Δ=${padL(p.c - p.e, 6)}  мс: e=${p.msE.toFixed(2)} c=${p.msC.toFixed(2)}`);
    }
}