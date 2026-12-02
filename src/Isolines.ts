/**
 * РЇРґСЂРѕ РёР·РѕР»РёРЅРёР№: РїРѕСЃС‚СЂРѕРµРЅРёРµ Р»РёРЅРёР№ СЂР°РІРЅРѕРіРѕ Р·РЅР°С‡РµРЅРёСЏ РїРѕ СЂРµРіСѓР»СЏСЂРЅРѕР№ СЃРµС‚РєРµ
 * РјРµС‚РѕРґРѕРј РјР°СЂС€РёСЂСѓСЋС‰РёС… РєРІР°РґСЂР°С‚РѕРІ (marching squares).
 *
 * РњРѕРґСѓР»СЊ РЅРµ Р·Р°РІРёСЃРёС‚ РЅРё РѕС‚ Three.js, РЅРё РѕС‚ РєР°СЂС‚С‹: РЅР° РІС…РѕРґ вЂ” СЃРµС‚РєР° Р·РЅР°С‡РµРЅРёР№
 * (`GridLike`), РЅР° РІС‹С…РѕРґ вЂ” РЅР°Р±РѕСЂ РїРѕР»РёР»РёРЅРёР№ РІ РєРѕРѕСЂРґРёРЅР°С‚Р°С… (lon, lat).
 * РўР°Рє РµРіРѕ РјРѕР¶РЅРѕ РёСЃРїРѕР»СЊР·РѕРІР°С‚СЊ Рё РґР»СЏ РёР·РѕР»РёРЅРёР№ РёР· GeoTIFF, Рё РґР»СЏ Р»РёРЅРёР№ СЂР°РІРЅС‹С…
 * РёСЃРєР°Р¶РµРЅРёР№ РїСЂРѕРµРєС†РёР№, Рё РґР»СЏ Р»СЋР±С‹С… РґСЂСѓРіРёС… СЃРєР°Р»СЏСЂРЅС‹С… РїРѕР»РµР№.
 *
 * РђР»РіРѕСЂРёС‚Рј: РґР»СЏ РєР°Р¶РґРѕР№ СЏС‡РµР№РєРё 2Г—2 СѓР·Р»Р° СЃС‚СЂРѕРёС‚СЃСЏ 4-Р±РёС‚РЅС‹Р№ РёРЅРґРµРєСЃ
 * (Р±РёС‚ = СѓР·РµР» в‰Ґ СѓСЂРѕРІРЅСЏ), РїРѕ С‚Р°Р±Р»РёС†Рµ РёР· 16 СЃР»СѓС‡Р°РµРІ РїРѕР»СѓС‡Р°СЋС‚СЃСЏ РѕС‚СЂРµР·РєРё
 * РЅР° СЂС‘Р±СЂР°С… СЏС‡РµР№РєРё; СЂС‘Р±СЂР° СЃС€РёРІР°СЋС‚СЃСЏ РІ РїРѕР»РёР»РёРЅРёРё РїРѕ РѕР±С‰РёРј С‚РѕС‡РєР°Рј-СЂС‘Р±СЂР°Рј.
 *
 * @module Isolines
 */

/** РўРѕС‡РєР° РІ РіРµРѕРіСЂР°С„РёС‡РµСЃРєРёС… РєРѕРѕСЂРґРёРЅР°С‚Р°С…. */
export type LonLat = [number, number];

/** Р—РЅР°С‡РµРЅРёРµ РїРѕР»СЏ РІ СѓР·Р»Рµ: С‡РёСЃР»Рѕ РёР»Рё `null` (РЅРµС‚ РґР°РЅРЅС‹С…). */
export type NodeValue = number | null;

/** РћС‚СЂРµР·РѕРє РІ РіСЂР°РґСѓСЃР°С…. */
export type Segment = [LonLat, LonLat];

/** РњРёРЅРёРјР°Р»СЊРЅР°СЏ СЃРµС‚РєР°, СЃ РєРѕС‚РѕСЂРѕР№ СЂР°Р±РѕС‚Р°РµС‚ РїРѕСЃС‚СЂРѕРёС‚РµР»СЊ. */
export interface GridLike {
    width: number;
    height: number;
    /**
     * Р—РЅР°С‡РµРЅРёСЏ СѓР·Р»РѕРІ, РІ РїРѕСЂСЏРґРєРµ `y * width + x`.
     * `y = 0` СЃРѕРѕС‚РІРµС‚СЃС‚РІСѓРµС‚ `latAt(0)` (РѕР±С‹С‡РЅРѕ РјРёРЅРёРјР°Р»СЊРЅР°СЏ С€РёСЂРѕС‚Р°).
     */
    values: NodeValue[];
    /** Р”РѕР»РіРѕС‚Р° СѓР·Р»Р° СЃ РёРЅРґРµРєСЃРѕРј `x`. */
    lonAt(x: number): number;
    /** РЁРёСЂРѕС‚Р° СѓР·Р»Р° СЃ РёРЅРґРµРєСЃРѕРј `y`. */
    latAt(y: number): number;
}

/** РћРґРЅР° РёР·РѕР»РёРЅРёСЏ вЂ” Р·Р°РјРєРЅСѓС‚Р°СЏ РёР»Рё СЂР°Р·РѕРјРєРЅСѓС‚Р°СЏ РїРѕР»РёР»РёРЅРёСЏ. */
export interface IsoLine {
    /** РЈСЂРѕРІРµРЅСЊ Р·РЅР°С‡РµРЅРёСЏ, РєРѕС‚РѕСЂРѕРјСѓ СЃРѕРѕС‚РІРµС‚СЃС‚РІСѓРµС‚ Р»РёРЅРёСЏ. */
    value: number;
    /** РўРѕС‡РєРё Р»РёРЅРёРё РІ РїРѕСЂСЏРґРєРµ РѕР±С…РѕРґР°. */
    points: LonLat[];
    /** Р—Р°РјРєРЅСѓС‚Р°СЏ Р»Рё Р»РёРЅРёСЏ (РєРѕРЅС‚СѓСЂ С†РµР»РёРєРѕРј РІРЅСѓС‚СЂРё СЃРµС‚РєРё). */
    closed: boolean;
}

export interface MarchingOptions {
    /**
     * РљР°Рє С‚СЂР°РєС‚РѕРІР°С‚СЊ `null`/NaN РІ СѓР·Р»Р°С….
     * - `'skip'` вЂ” СЏС‡РµР№РєРё СЃ РґС‹СЂР°РјРё РїСЂРѕРїСѓСЃРєР°СЋС‚СЃСЏ, Р»РёРЅРёСЏ РѕР±СЂС‹РІР°РµС‚СЃСЏ;
     * - `'zero'` вЂ” СЃС‡РёС‚Р°С‚СЊ РёС… РЅСѓР»С‘Рј;
     * - `'low'` вЂ” СЃС‡РёС‚Р°С‚СЊ Р·РЅР°С‡РµРЅРёРµРј РЅРёР¶Рµ Р»СЋР±РѕРіРѕ СѓСЂРѕРІРЅСЏ.
     * РџРѕ СѓРјРѕР»С‡Р°РЅРёСЋ `'skip'`.
     */
    nodata?: 'skip' | 'zero' | 'low';
    /** РњРёРЅРёРјР°Р»СЊРЅР°СЏ РґР»РёРЅР° Р»РёРЅРёРё РІ РіСЂР°РґСѓСЃР°С…, РєРѕСЂРѕС‡Рµ вЂ” РѕС‚Р±СЂР°СЃС‹РІР°РµРј. РџРѕ СѓРјРѕР»С‡Р°РЅРёСЋ 0. */
    minLength?: number;
}

/* ================================================================
   Р’СЃРїРѕРјРѕРіР°С‚РµР»СЊРЅРѕРµ: РіРµРѕРјРµС‚СЂРёСЏ Рё РґРѕСЃС‚СѓРї Рє СЃРµС‚РєРµ
   ================================================================ */

/** Р”Р»РёРЅР° РїРѕР»РёР»РёРЅРёРё РІ РіСЂР°РґСѓСЃР°С… (РµРІРєР»РёРґРѕРІР° РІ РєРѕРѕСЂРґРёРЅР°С‚Р°С… lon/lat). */
/**
 * Р’СЃРµ С„СѓРЅРєС†РёРё РјРѕРґСѓР»СЏ, РєРѕС‚РѕСЂС‹Рµ РЅСѓР¶РЅС‹ РІРѕСЂРєРµСЂСѓ. РџРµСЂРµС‡РёСЃР»РµРЅС‹ СЏРІРЅРѕ: РІРѕСЂРєРµСЂ СЃРѕР±РёСЂР°РµС‚СЃСЏ
 * РёР· РёС… С‚РµРєСЃС‚Р° (Function#toString), РїРѕСЌС‚РѕРјСѓ РІРЅСѓС‚СЂРµРЅРЅРёРµ Р·Р°РІРёСЃРёРјРѕСЃС‚Рё РѕР±СЏР·Р°РЅС‹ РїРѕРїР°СЃС‚СЊ
 * РІ СЃРїРёСЃРѕРє. Smoke-С‚РµСЃС‚ РІ IsolineWorker РїСЂРѕРІРµСЂСЏРµС‚ РїРѕР»РЅРѕС‚Сѓ (СЃРј. ISOLINE_WORKER_FUNCTIONS).
 */
export const ISOLINE_WORKER_FUNCTIONS_NAMES = [
    'lineLength', 'readNode', 'marchingSquares', 'tangentPoints', 'buildLevels', 'fieldRange',
    'metersToDegrees', 'cumulativeLengths', 'turnAngles', 'hachureDirection',
    'pointAt', 'hachureDistances', 'sampleField', 'buildHachures', 'gradient',
] as const;

export function lineLength(pts: LonLat[]): number {
    let len = 0;
    for (let i = 1; i < pts.length; i++) {
        const dx = pts[i][0] - pts[i - 1][0];
        const dy = pts[i][1] - pts[i - 1][1];
        len += Math.hypot(dx, dy);
    }
    return len;
}

/** Р—РЅР°С‡РµРЅРёРµ СѓР·Р»Р° СЃ СѓС‡С‘С‚РѕРј РїРѕР»РёС‚РёРєРё nodata; `NaN` РѕР·РЅР°С‡Р°РµС‚ В«РїСЂРѕРїСѓСЃС‚РёС‚СЊ СЏС‡РµР№РєСѓВ». */
export function readNode(v: NodeValue, nodata: 'skip' | 'zero' | 'low', level: number): number {
    if (v === null || v === undefined || Number.isNaN(v)) {
        if (nodata === 'zero') return 0;
        if (nodata === 'low') return level - 1;
        return NaN;
    }
    return v;
}

/* ================================================================
   РњР°СЂС€РёСЂСѓСЋС‰РёРµ РєРІР°РґСЂР°С‚С‹
   ================================================================ */

/**
 * РЎС‚СЂРѕРёС‚ РІСЃРµ РёР·РѕР»РёРЅРёРё Р·Р°РґР°РЅРЅРѕРіРѕ СѓСЂРѕРІРЅСЏ РїРѕ СЃРµС‚РєРµ.
 *
 * РљРѕРЅС‚СЂР°РєС‚:
 * - РІРѕР·РІСЂР°С‰Р°РµС‚ РјР°СЃСЃРёРІ РїРѕР»РёР»РёРЅРёР№ РІ РєРѕРѕСЂРґРёРЅР°С‚Р°С… (lon, lat);
 * - `closed === true` вЂ” РєРѕРЅС‚СѓСЂ Р·Р°РјРєРЅСѓС‚, РїРµСЂРІР°СЏ Рё РїРѕСЃР»РµРґРЅСЏСЏ С‚РѕС‡РєРё
 *   СЃС‡РёС‚Р°СЋС‚СЃСЏ СЃРѕСЃРµРґРЅРёРјРё (РїРѕРІС‚РѕСЂСЏС‚СЊ РїРµСЂРІСѓСЋ С‚РѕС‡РєСѓ РІ РєРѕРЅС†Рµ РЅРµ РЅСѓР¶РЅРѕ);
 * - Р»РёРЅРёРё Р±РµР· РґР°РЅРЅС‹С… (`nodata`) РЅРµ РїСЂРѕС…РѕРґСЏС‚ С‡РµСЂРµР· РґС‹СЂС‹;
 * - Р»РёРЅРёРё РєРѕСЂРѕС‡Рµ `minLength` РѕС‚Р±СЂР°СЃС‹РІР°СЋС‚СЃСЏ;
 * - РїСѓСЃС‚РѕР№ РјР°СЃСЃРёРІ, РµСЃР»Рё СѓСЂРѕРІРµРЅСЊ РІРЅРµ РґРёР°РїР°Р·РѕРЅР° Р·РЅР°С‡РµРЅРёР№ РїРѕР»СЏ.
 *
 * @param grid РЎРµС‚РєР° Р·РЅР°С‡РµРЅРёР№.
 * @param level РЈСЂРѕРІРµРЅСЊ РёР·РѕР»РёРЅРёРё.
 * @param opts Р”РѕРїРѕР»РЅРёС‚РµР»СЊРЅС‹Рµ РїР°СЂР°РјРµС‚СЂС‹.
 */
export function marchingSquares(
    grid: GridLike,
    level: number,
    opts: MarchingOptions = {},
): IsoLine[] {
    const nodata = opts.nodata ?? 'skip';
    const minLength = opts.minLength ?? 0;
    const W = grid.width;
    const H = grid.height;
    if (W < 2 || H < 2) return [];

    // РџСЂРµРґРІС‹С‡РёСЃР»СЏРµРј РєРѕРѕСЂРґРёРЅР°С‚С‹ СѓР·Р»РѕРІ РїРѕ РѕСЃСЏРј (lonAt/latAt РјРѕРіСѓС‚ Р±С‹С‚СЊ РґРѕСЂРѕРіРёРјРё).
    const lons = new Float64Array(W);
    const lats = new Float64Array(H);
    for (let x = 0; x < W; x++) lons[x] = grid.lonAt(x);
    for (let y = 0; y < H; y++) lats[y] = grid.latAt(y);

    // РќРѕСЂРјР°Р»РёР·РѕРІР°РЅРЅС‹Рµ Р·РЅР°С‡РµРЅРёСЏ СѓР·Р»РѕРІ (NaN вЂ” РґР»СЏ РїСЂРѕРїСѓСЃРєР°).
    const vals = new Float64Array(W * H);
    for (let i = 0; i < W * H; i++) {
        vals[i] = readNode(grid.values[i], nodata, level);
    }

    // РљР»СЋС‡ СЂРµР±СЂР°: СѓРЅРёРєР°Р»СЊРЅС‹Р№ РёРґРµРЅС‚РёС„РёРєР°С‚РѕСЂ СЃС‚РѕСЂРѕРЅС‹ СЏС‡РµР№РєРё, РѕР±С‰РёР№ РґР»СЏ СЃРѕСЃРµРґРЅРёС… СЏС‡РµРµРє.
    // Р“РѕСЂРёР·РѕРЅС‚Р°Р»СЊРЅРѕРµ СЂРµР±СЂРѕ (x,y)в†’(x+1,y): id = 2*(y*W+x)
    // Р’РµСЂС‚РёРєР°Р»СЊРЅРѕРµ СЂРµР±СЂРѕ (x,y)в†’(x,y+1): id = 2*(y*W+x)+1
    // РРЅС‚РµСЂРїРѕР»СЏС†РёСЏ РёРґС‘С‚ РїРѕ СѓР·Р»Р°Рј, РїРѕСЌС‚РѕРјСѓ С‚РѕС‡РєРё РЅР° РѕР±С‰РµРј СЂРµР±СЂРµ РѕРґРёРЅР°РєРѕРІС‹Рµ.
    const edgePoint = (ax: number, ay: number, bx: number, by: number): LonLat => {
        const va = vals[ay * W + ax];
        const vb = vals[by * W + bx];
        const t = va === vb ? 0.5 : (level - va) / (vb - va);
        return [
            lons[ax] + (lons[bx] - lons[ax]) * t,
            lats[ay] + (lats[by] - lats[ay]) * t,
        ];
    };

    // РЎРµРіРјРµРЅС‚С‹: РґР»СЏ РєР°Р¶РґРѕРіРѕ РєР»СЋС‡Р° СЂРµР±СЂР° вЂ” СЃРїРёСЃРѕРє (id СЂРµР±СЂР° в†’ С‚РѕС‡РєР°).
    // РЎС‚СЂРѕРёРј РіСЂР°С„: РєР°Р¶РґР°СЏ СЏС‡РµР№РєР° РґР°С‘С‚ 0..2 РѕС‚СЂРµР·РєР° РјРµР¶РґСѓ СЂС‘Р±СЂР°РјРё.
    // РЎРѕРµРґРёРЅСЏРµРј СЂС‘Р±СЂР° С‡РµСЂРµР· adjacency (РєР»СЋС‡ СЂРµР±СЂР° в†’ С‚РѕС‡РєР°, СЃРѕСЃРµРґРё).
    type EdgeId = number;
    const pointOf = new Map<EdgeId, LonLat>();
    const adj = new Map<EdgeId, EdgeId[]>();

    const link = (a: EdgeId, b: EdgeId) => {
        let la = adj.get(a);
        if (!la) { la = []; adj.set(a, la); }
        la.push(b);
        let lb = adj.get(b);
        if (!lb) { lb = []; adj.set(b, lb); }
        lb.push(a);
    };

    const hId = (x: number, y: number) => 2 * (y * W + x);       // СЂРµР±СЂРѕ (x,y)-(x+1,y)
    const vId = (x: number, y: number) => 2 * (y * W + x) + 1;   // СЂРµР±СЂРѕ (x,y)-(x,y+1)

    // РўР°Р±Р»РёС†Р° СЃР»СѓС‡Р°РµРІ: РёРЅРґРµРєСЃ = b0 | b1<<1 | b2<<2 | b3<<3, РіРґРµ
    // b0 вЂ” (x,y), b1 вЂ” (x+1,y), b2 вЂ” (x+1,y+1), b3 вЂ” (x,y+1).
    // Р’РѕР·РІСЂР°С‰Р°РµС‚ СЃРїРёСЃРѕРє РїР°СЂ СЂС‘Р±РµСЂ (0=bottom,1=right,2=top,3=left), СЃРѕРµРґРёРЅСЏРµРјС‹С… РѕС‚СЂРµР·РєРѕРј.
    // Р”Р»СЏ СЃРµРґР»РѕРІС‹С… СЃР»СѓС‡Р°РµРІ (5 Рё 10) РІС‹Р±РёСЂР°РµРј СЂР°Р·СЂРµС€РµРЅРёРµ РїРѕ СЃСЂРµРґРЅРµРјСѓ Р·РЅР°С‡РµРЅРёСЋ СЏС‡РµР№РєРё.
    const EDGES_OF_CASE: number[][][] = [
        [],                  // 0
        [[3, 0]],            // 1
        [[0, 1]],            // 2
        [[3, 1]],            // 3
        [[1, 2]],            // 4
        [[3, 2], [1, 0]],    // 5  saddle (СЂРµР·РѕР»РІ РЅРёР¶Рµ)
        [[0, 2]],            // 6
        [[3, 2]],            // 7
        [[2, 3]],            // 8
        [[2, 0]],            // 9
        [[2, 1], [0, 3]],    // 10 saddle (СЂРµР·РѕР»РІ РЅРёР¶Рµ)
        [[2, 1]],            // 11
        [[1, 3]],            // 12
        [[1, 0]],            // 13
        [[0, 3]],            // 14
        [],                  // 15
    ];

    for (let y = 0; y < H - 1; y++) {
        for (let x = 0; x < W - 1; x++) {
            const v0 = vals[y * W + x];
            const v1 = vals[y * W + x + 1];
            const v2 = vals[(y + 1) * W + x + 1];
            const v3 = vals[(y + 1) * W + x];
            if (Number.isNaN(v0) || Number.isNaN(v1) || Number.isNaN(v2) || Number.isNaN(v3)) continue;

            let idx = 0;
            if (v0 >= level) idx |= 1;
            if (v1 >= level) idx |= 2;
            if (v2 >= level) idx |= 4;
            if (v3 >= level) idx |= 8;
            if (idx === 0 || idx === 15) continue;

            // РРґРµРЅС‚РёС„РёРєР°С‚РѕСЂС‹ СЂС‘Р±РµСЂ СЏС‡РµР№РєРё: 0=bottom (y), 1=right (x+1), 2=top (y+1), 3=left (x).
            const edgeKey = [
                hId(x, y),       // 0 bottom
                vId(x + 1, y),   // 1 right
                hId(x, y + 1),   // 2 top
                vId(x, y),       // 3 left
            ];
            // РўРѕС‡РєР° РЅР° РєР°Р¶РґРѕРј СЂРµР±СЂРµ (РєСЌС€РёСЂСѓРµРј, С‡С‚РѕР±С‹ СЃРѕСЃРµРґРЅРёРµ СЏС‡РµР№РєРё РїРѕР»СѓС‡Р°Р»Рё РѕРґРЅСѓ С‚РѕС‡РєСѓ).
            const edgeGeom = [
                () => edgePoint(x, y, x + 1, y),
                () => edgePoint(x + 1, y, x + 1, y + 1),
                () => edgePoint(x, y + 1, x + 1, y + 1),
                () => edgePoint(x, y, x, y + 1),
            ];

            let pairs = EDGES_OF_CASE[idx];
            // РЎРµРґР»РѕРІС‹Рµ СЃР»СѓС‡Р°Рё: СЂР°Р·СЂРµС€Р°РµРј РїРѕ СЃСЂРµРґРЅРµРјСѓ Р·РЅР°С‡РµРЅРёСЋ (РєР°Рє РІ isolines.js).
            if (idx === 5 || idx === 10) {
                const avg = (v0 + v1 + v2 + v3) / 4;
                // РЎРѕРµРґРёРЅСЏРµРј С‚Р°Рє, С‡С‚РѕР±С‹ С†РµРЅС‚СЂ В«РІС‹СЃРѕРєРѕР№В» РѕР±Р»Р°СЃС‚Рё РѕСЃС‚Р°РІР°Р»СЃСЏ СЃ РЅРµР№.
                const centerHigh = avg >= level;
                const high5 = [[3, 2], [1, 0]];   // РґР»СЏ 5
                const high10 = [[2, 1], [0, 3]];  // РґР»СЏ 10
                if (idx === 5) pairs = centerHigh ? [[3, 0], [1, 2]] : high5;
                else pairs = centerHigh ? [[0, 3], [2, 1]] : high10;
            }

            for (const [e1, e2] of pairs) {
                const id1 = edgeKey[e1];
                const id2 = edgeKey[e2];
                if (!pointOf.has(id1)) pointOf.set(id1, edgeGeom[e1]());
                if (!pointOf.has(id2)) pointOf.set(id2, edgeGeom[e2]());
                link(id1, id2);
            }
        }
    }

    // РЎС€РёРІР°РµРј РіСЂР°С„ РІ РїРѕР»РёР»РёРЅРёРё. РљР°Р¶РґР°СЏ РІРµСЂС€РёРЅР° СЃС‚РµРїРµРЅРё 2 вЂ” РІРЅСѓС‚СЂРё Р»РёРЅРёРё,
    // СЃС‚РµРїРµРЅРё 1 вЂ” РєРѕРЅРµС† СЂР°Р·РѕРјРєРЅСѓС‚РѕР№ Р»РёРЅРёРё.
    const visited = new Set<EdgeId>();
    const lines: IsoLine[] = [];

    const walk = (start: EdgeId): { pts: LonLat[]; ids: EdgeId[] } => {
        const ids: EdgeId[] = [start];
        visited.add(start);
        let prev = -1;
        let cur = start;
        while (true) {
            const nb = adj.get(cur) ?? [];
            // РЎР»РµРґСѓСЋС‰РёР№ вЂ” РЅРµРїРѕСЃРµС‰С‘РЅРЅС‹Р№ СЃРѕСЃРµРґ, РѕС‚Р»РёС‡РЅС‹Р№ РѕС‚ РїСЂРµРґС‹РґСѓС‰РµРіРѕ.
            let next = -1;
            for (const n of nb) {
                if (!visited.has(n)) { next = n; break; }
            }
            if (next === -1) break;
            visited.add(next);
            ids.push(next);
            prev = cur;
            cur = next;
        }
        // РџС‹С‚Р°РµРјСЃСЏ СЂР°СЃС€РёСЂРёС‚СЊ РІ РґСЂСѓРіСѓСЋ СЃС‚РѕСЂРѕРЅСѓ РѕС‚ СЃС‚Р°СЂС‚Р° (РґР»СЏ РѕС‚РєСЂС‹С‚С‹С… Р»РёРЅРёР№).
        const pts = ids.map((id) => pointOf.get(id)!);
        return { pts, ids };
    };

    // РћС‚РєСЂС‹С‚С‹Рµ Р»РёРЅРёРё: РЅР°С‡РёРЅР°РµРј СЃ РєРѕРЅС†РѕРІ (СЃС‚РµРїРµРЅСЊ 1).
    const degree = (id: EdgeId) => (adj.get(id) ?? []).length;
    for (const id of adj.keys()) {
        if (visited.has(id)) continue;
        if (degree(id) === 1) {
            const { pts } = walk(id);
            if (pts.length >= 2) {
                const line: IsoLine = { value: level, points: pts, closed: false };
                if (minLength <= 0 || lineLength(pts) >= minLength) lines.push(line);
            }
        }
    }
    // Р—Р°РјРєРЅСѓС‚С‹Рµ РєРѕРЅС‚СѓСЂС‹: РІСЃРµ РѕСЃС‚Р°РІС€РёРµСЃСЏ РЅРµРїРѕСЃРµС‰С‘РЅРЅС‹Рµ (СЃС‚РµРїРµРЅСЊ 2).
    for (const id of adj.keys()) {
        if (visited.has(id)) continue;
        const { pts, ids } = walk(id);
        if (pts.length < 3) continue;
        // РљРѕРЅС‚СѓСЂ Р·Р°РјРєРЅСѓС‚, РµСЃР»Рё РїРѕСЃР»РµРґРЅРёР№ СѓР·РµР» СЃРѕСЃРµРґСЃС‚РІСѓРµС‚ СЃ РїРµСЂРІС‹Рј.
        const closed = (adj.get(ids[ids.length - 1]) ?? []).includes(ids[0]);
        const outPts = pts;
        const line: IsoLine = { value: level, points: outPts, closed };
        if (minLength <= 0 || lineLength(outPts) >= minLength) lines.push(line);
    }

    return lines;
}

/* ================================================================
   РќР°Р±РѕСЂ СѓСЂРѕРІРЅРµР№
   ================================================================ */

/**
 * Касания уровня: узлы, где поле достигает уровня с одной стороны и не переходит его.
 *
 * marching squares ищет переходы через уровень, поэтому локальный минимум (или максимум),
 * касающийся уровня, он не видит. Например, масштаб m = 1/cos φ на Меркаторе ≥ 1 везде,
 * и m = 1 — минимум по широте. Такой узел — точка касания.
 *
 * Узел считается касанием, если |v − level| ≤ tol и все его соседи (4-связность)
 * лежат строго по одну сторону от уровня (≥ level или ≤ level). Допуск tol по умолчанию —
 * 1e-6 от диапазона значений: касание точное, но не требует совпадения до бита.
 *
 * Возвращает точки [lon, lat] узлов касания, сгруппированные в цепочки по соседству.
 */
export function tangentPoints(
    grid: GridLike,
    level: number,
    opts: { tol?: number } = {},
): LonLat[] {
    const W = grid.width;
    const H = grid.height;
    if (W < 3 || H < 3) return [];
    const vals = new Float64Array(W * H);
    let vmin = Infinity, vmax = -Infinity;
    for (let i = 0; i < W * H; i++) {
        const v = grid.values[i];
        vals[i] = v === null || v === undefined || Number.isNaN(v) ? NaN : v;
        if (!Number.isNaN(vals[i])) {
            if (vals[i] < vmin) vmin = vals[i];
            if (vals[i] > vmax) vmax = vals[i];
        }
    }
    const tol = opts.tol ?? Math.max(1e-6, (vmax - vmin) * 1e-6);
    const out: LonLat[] = [];
    for (let y = 1; y < H - 1; y++) {
        for (let x = 1; x < W - 1; x++) {
            const v = vals[y * W + x];
            if (Number.isNaN(v) || Math.abs(v - level) > tol) continue;
            const nb = [
                vals[y * W + x - 1], vals[y * W + x + 1],
                vals[(y - 1) * W + x], vals[(y + 1) * W + x],
            ];
            if (nb.some((n) => Number.isNaN(n))) continue;
            const allAbove = nb.every((n) => n >= level - tol);
            const allBelow = nb.every((n) => n <= level + tol);
            if (!allAbove && !allBelow) continue;
            out.push([grid.lonAt(x), grid.latAt(y)]);
        }
    }
    return out;
}

export interface LevelOptions {
    /** Р”РёР°РїР°Р·РѕРЅ Р·РЅР°С‡РµРЅРёР№ РїРѕР»СЏ. */
    min: number;
    max: number;
    /** РЁР°Рі РјРµР¶РґСѓ РёР·РѕР»РёРЅРёСЏРјРё. */
    step?: number;
    /** РР»Рё СЏРІРЅС‹Р№ СЃРїРёСЃРѕРє СѓСЂРѕРІРЅРµР№ (РїСЂРёРѕСЂРёС‚РµС‚РЅРµРµ `step`). */
    levels?: number[];
    /** РЁР°Рі РіР»Р°РІРЅС‹С… (СѓС‚РѕР»С‰С‘РЅРЅС‹С…) РёР·РѕР»РёРЅРёР№ вЂ” РєСЂР°С‚РЅС‹Р№ `step`. */
    majorStep?: number;
    /** РћС‚РґРµР»СЊРЅС‹Рµ СѓСЂРѕРІРЅРё, РїСЂРёРЅСѓРґРёС‚РµР»СЊРЅРѕ СЃС‡РёС‚Р°СЋС‰РёРµСЃСЏ РіР»Р°РІРЅС‹РјРё. */
    majorLevels?: number[];
    /** РќРµ СЃС‚СЂРѕРёС‚СЊ Р»РёРЅРёРё Сѓ СЃР°РјРѕРіРѕ РєСЂР°СЏ РґРёР°РїР°Р·РѕРЅР° (РґРѕР»СЏ С€Р°РіР°), РїРѕ СѓРјРѕР»С‡Р°РЅРёСЋ 0. */
    inset?: number;
}

/** РћРґРёРЅ СѓСЂРѕРІРµРЅСЊ РёР·РѕР»РёРЅРёРё СЃ РїСЂРёР·РЅР°РєРѕРј В«РіР»Р°РІРЅР°СЏВ». */
export interface IsoLevel {
    value: number;
    major: boolean;
}

/**
 * РЎС‚СЂРѕРёС‚ РЅР°Р±РѕСЂ СѓСЂРѕРІРЅРµР№ (РєСЂР°С‚РЅС‹С… С€Р°РіСѓ) СЃ РїСЂРёР·РЅР°РєРѕРј В«РіР»Р°РІРЅР°СЏВ».
 *
 * РљРѕРЅС‚СЂР°РєС‚:
 * - СѓСЂРѕРІРЅРё РєСЂР°С‚РЅС‹ С€Р°РіСѓ, Р° РЅРµ РѕС‚СЃС‡РёС‚С‹РІР°СЋС‚СЃСЏ РѕС‚ `min`;
 * - С‡РёСЃР»Рѕ СѓСЂРѕРІРЅРµР№ РѕРіСЂР°РЅРёС‡РµРЅРѕ СЂР°Р·СѓРјРЅС‹Рј РјР°РєСЃРёРјСѓРјРѕРј;
 * - РіР»Р°РІРЅС‹Рµ вЂ” РєСЂР°С‚РЅС‹Рµ `majorStep` Р»РёР±Рѕ РїРµСЂРµС‡РёСЃР»РµРЅРЅС‹Рµ РІ `majorLevels`;
 * - РїСЂРё РЅРµРєРѕСЂСЂРµРєС‚РЅРѕРј РґРёР°РїР°Р·РѕРЅРµ РёР»Рё С€Р°РіРµ вЂ” РїСѓСЃС‚РѕР№ РјР°СЃСЃРёРІ.
 */
export function buildLevels(opts: LevelOptions): IsoLevel[] {
    // РљРѕРЅСЃС‚Р°РЅС‚Р° РѕР±СЉСЏРІР»РµРЅР° РІРЅСѓС‚СЂРё С„СѓРЅРєС†РёРё: С„СѓРЅРєС†РёСЏ СЃРµСЂРёР°Р»РёР·СѓРµС‚СЃСЏ РІ РІРѕСЂРєРµСЂ (Function#toString),
    // РїРѕСЌС‚РѕРјСѓ РјРѕРґСѓР»СЊРЅС‹Рµ РїРµСЂРµРјРµРЅРЅС‹Рµ РІ РЅРµР№ РЅРµРґРѕСЃС‚СѓРїРЅС‹.
    const MAX_LEVELS = 1000;
    const { min, max, step, levels, majorStep, majorLevels = [], inset = 0 } = opts;
    if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) return [];

    const majorSet = new Set(majorLevels.map((v) => +v.toFixed(10)));
    const isMajor = (v: number) => {
        if (majorSet.has(+v.toFixed(10))) return true;
        if (majorStep && majorStep > 0) {
            const k = Math.round(v / majorStep);
            return Math.abs(k * majorStep - v) < 1e-9 * Math.max(1, Math.abs(majorStep));
        }
        return false;
    };

    let raw: number[];
    if (levels && levels.length) {
        raw = levels.filter((v) => Number.isFinite(v) && v >= min && v <= max);
    } else {
        if (!step || !Number.isFinite(step) || step <= 0) return [];
        const span = max - min;
        const pad = inset * step;
        const first = Math.ceil((min + pad) / step) * step;
        const last = Math.floor((max - pad) / step) * step;
        if (last < first) return [];
        const count = Math.floor((last - first) / step + 1e-9) + 1;
        if (count > MAX_LEVELS) return [];
        raw = [];
        for (let i = 0; i < count; i++) {
            const v = first + i * step;
            // РћРєСЂСѓРіР»РµРЅРёРµ СѓР±РёСЂР°РµС‚ РЅР°РєРѕРїР»РµРЅРёРµ РїРѕРіСЂРµС€РЅРѕСЃС‚Рё 0.1+0.2-РїРѕРґРѕР±РЅРѕРіРѕ.
            raw.push(+v.toPrecision(12));
        }
        void span;
    }

    return raw.slice(0, MAX_LEVELS).map((value) => ({ value, major: isMajor(value) }));
}

/* ================================================================
   РЈСЃС‚РѕР№С‡РёРІС‹Р№ РґРёР°РїР°Р·РѕРЅ
   ================================================================ */

/**
 * РЈСЃС‚РѕР№С‡РёРІС‹Р№ РґРёР°РїР°Р·РѕРЅ Р·РЅР°С‡РµРЅРёР№ РїРѕР»СЏ РґР»СЏ РїРѕСЃС‚СЂРѕРµРЅРёСЏ СѓСЂРѕРІРЅРµР№.
 *
 * Р§РёСЃР»РµРЅРЅРѕ РїСЂРѕРґРёС„С„РµСЂРµРЅС†РёСЂРѕРІР°РЅРЅРѕРµ РїРѕР»Рµ (РёСЃРєР°Р¶РµРЅРёСЏ РїСЂРѕРµРєС†РёР№) РёРјРµРµС‚ РµРґРёРЅРёС‡РЅС‹Рµ
 * СѓР·Р»С‹ СЃРѕ Р·РЅР°С‡РµРЅРёСЏРјРё РЅР° РЅРµСЃРєРѕР»СЊРєРѕ РїРѕСЂСЏРґРєРѕРІ Р±РѕР»СЊС€Рµ РѕСЃС‚Р°Р»СЊРЅС‹С…. РџРѕ РіР»РѕР±Р°Р»СЊРЅРѕРјСѓ
 * РјР°РєСЃРёРјСѓРјСѓ С€Р°Рі С€РєР°Р»С‹ СЃС‚Р°РЅРѕРІРёС‚СЃСЏ РѕРіСЂРѕРјРЅС‹Рј. РџРѕСЌС‚РѕРјСѓ РІРµСЂС…РЅСЏСЏ РіСЂР°РЅРёС†Р° Р±РµСЂС‘С‚СЃСЏ
 * РїРѕ РєРІР°РЅС‚РёР»СЋ: С…РІРѕСЃС‚ РІС‹Р±СЂРѕСЃРѕРІ РѕС‚Р±СЂР°СЃС‹РІР°РµС‚СЃСЏ.
 *
 * @returns `{ min, max, maxRaw }`: СѓСЃС‚РѕР№С‡РёРІР°СЏ РІРµСЂС…РЅСЏСЏ РіСЂР°РЅРёС†Р° `max`,
 *          РЅР°СЃС‚РѕСЏС‰РёР№ РјР°РєСЃРёРјСѓРј `maxRaw`; `null`, РµСЃР»Рё РІР°Р»РёРґРЅС‹С… Р·РЅР°С‡РµРЅРёР№ РЅРµС‚.
 */
export function fieldRange(
    values: Iterable<NodeValue>,
    quantile = 0.995,
): { min: number; max: number; maxRaw: number } | null {
    const arr: number[] = [];
    for (const v of values) {
        if (v === null || v === undefined || Number.isNaN(v)) continue;
        arr.push(v);
    }
    if (!arr.length) return null;
    arr.sort((a, b) => a - b);
    const min = arr[0];
    const maxRaw = arr[arr.length - 1];
    const q = Math.min(1, Math.max(0, quantile));
    const idx = Math.min(arr.length - 1, Math.max(0, Math.floor(q * (arr.length - 1))));
    const max = arr[idx];
    return { min, max, maxRaw };
}

/* ================================================================
   Р‘РµСЂРіС€С‚СЂРёС…Рё
   ================================================================ */

export interface HachureOptions {
    /**
     * РЁР°Рі РјРµР¶РґСѓ С€С‚СЂРёС…Р°РјРё РІРґРѕР»СЊ РёР·РѕР»РёРЅРёРё, РІ РµРґРёРЅРёС†Р°С… CRS СЂР°СЃС‚СЂР°
     * (РґР»СЏ РїСЂРѕРµРєС†РёРѕРЅРЅРѕРіРѕ СЂР°СЃС‚СЂР° вЂ” РјРµС‚СЂС‹). РџРѕ СѓРјРѕР»С‡Р°РЅРёСЋ 1000.
     */
    spacing?: number;
    /** Р”Р»РёРЅР° С€С‚СЂРёС…Р° РІ С‚РµС… Р¶Рµ РµРґРёРЅРёС†Р°С…. РџРѕ СѓРјРѕР»С‡Р°РЅРёСЋ spacing * 0.2. */
    length?: number;
    /** РўРѕР»СЊРєРѕ РЅР° РіР»Р°РІРЅС‹С… РёР·РѕР»РёРЅРёСЏС… (С‚СЂРµР±СѓРµС‚ РїРѕР»СЏ `major` Сѓ Р»РёРЅРёРё). РџРѕ СѓРјРѕР»С‡Р°РЅРёСЋ false. */
    majorOnly?: boolean;
    /**
     * РљР°РєРёРµ Р»РёРЅРёРё Р±СЂР°С‚СЊ: РєР°Р¶РґР°СЏ N-СЏ (РїРѕ РїРѕСЂСЏРґРєСѓ СѓСЂРѕРІРЅРµР№), 1 вЂ” РІСЃРµ. РџРѕ СѓРјРѕР»С‡Р°РЅРёСЋ 1.
     * Р Р°Р±РѕС‚Р°РµС‚ РїРѕ РёРЅРґРµРєСЃСѓ СѓСЂРѕРІРЅСЏ, Р°РЅР°Р»РѕРіРёС‡РЅРѕ РІС‹Р±РѕСЂСѓ РіР»Р°РІРЅС‹С… РіРѕСЂРёР·РѕРЅС‚Р°Р»РµР№.
     */
    everyNth?: number;
    /**
     * РџСЂРёРѕСЂРёС‚РµС‚ РѕСЃС‚СЂРѕРіРѕ СѓРіР»Р°: РїРµСЂРІС‹Р№ С€С‚СЂРёС… РЅР° Р»РёРЅРёРё СЃС‚Р°РІРёС‚СЃСЏ РІ РІРµСЂС€РёРЅРµ СЃ
     * РјР°РєСЃРёРјР°Р»СЊРЅС‹Рј РїРѕРІРѕСЂРѕС‚РѕРј РєР°СЃР°С‚РµР»СЊРЅРѕР№, РѕСЃС‚Р°Р»СЊРЅС‹Рµ вЂ” СЂР°РІРЅРѕРјРµСЂРЅРѕ РїРѕ РґР»РёРЅРµ
     * РѕС‚ РЅРµС‘. РџРѕ СѓРјРѕР»С‡Р°РЅРёСЋ true.
     */
    niceCorners?: boolean;
}

/**
 * Р“СЂСѓР±С‹Р№ РїРµСЂРµРІРѕРґ РјРµС‚СЂРѕРІ РІ РіСЂР°РґСѓСЃС‹ РґР»СЏ lon/lat-СЃРµС‚РєРё (РІ С‚.С‡. РіР»РѕР±СѓСЃР°).
 * 1В° С€РёСЂРѕС‚С‹ в‰€ 111 320 Рј; 1В° РґРѕР»РіРѕС‚С‹ в‰€ 111 320В·cos(lat) Рј.
 * РўРѕС‡РЅРѕСЃС‚Рё РґРѕСЃС‚Р°С‚РѕС‡РЅРѕ РґР»СЏ С€Р°РіР° Рё РґР»РёРЅС‹ С€С‚СЂРёС…РѕРІ.
 */
export function metersToDegrees(meters: number, latDeg: number): { dLon: number; dLat: number } {
    const M_PER_DEG = 111320;
    const cos = Math.max(1e-6, Math.abs(Math.cos((latDeg * Math.PI) / 180)));
    return { dLon: meters / (M_PER_DEG * cos), dLat: meters / M_PER_DEG };
}

/** Р”Р»РёРЅС‹ РїСЂСЏРјС‹С… РѕС‚ РЅР°С‡Р°Р»Р° РїРѕР»РёР»РёРЅРёРё РґРѕ РєР°Р¶РґРѕР№ РІРµСЂС€РёРЅС‹ (РЅР°РєРѕРїР»РµРЅРЅРѕ). */
export function cumulativeLengths(pts: LonLat[]): number[] {
    const acc = new Array(pts.length);
    acc[0] = 0;
    for (let i = 1; i < pts.length; i++) {
        acc[i] = acc[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    }
    return acc;
}

/**
 * РЈРіРѕР» РїРѕРІРѕСЂРѕС‚Р° РєР°СЃР°С‚РµР»СЊРЅРѕР№ РІ РєР°Р¶РґРѕР№ РІРЅСѓС‚СЂРµРЅРЅРµР№ РІРµСЂС€РёРЅРµ (СЂР°РґРёР°РЅС‹, 0..ПЂ).
 * Р‘РѕР»СЊС€РѕР№ СѓРіРѕР» = РѕСЃС‚СЂС‹Р№ СѓРіРѕР» Р»РёРЅРёРё: С‚Р°Рј Р±РµСЂРіС€С‚СЂРёС… РЅР°РёР±РѕР»РµРµ РёРЅС„РѕСЂРјР°С‚РёРІРµРЅ.
 */
export function turnAngles(pts: LonLat[]): number[] {
    const n = pts.length;
    const out = new Array(n).fill(0);
    for (let i = 1; i < n - 1; i++) {
        const ax = pts[i][0] - pts[i - 1][0], ay = pts[i][1] - pts[i - 1][1];
        const bx = pts[i + 1][0] - pts[i][0], by = pts[i + 1][1] - pts[i][1];
        const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
        if (la === 0 || lb === 0) continue;
        const c = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb)));
        out[i] = Math.acos(c);
    }
    return out;
}

/**
 * РќР°РїСЂР°РІР»РµРЅРёРµ Р±РµСЂРіС€С‚СЂРёС…Р° РІ С‚РѕС‡РєРµ РЅР° РїРѕР»РёР»РёРЅРёРё РЅР° СЂР°СЃСЃС‚РѕСЏРЅРёРё `d` РѕС‚ РЅР°С‡Р°Р»Р°.
 *
 * - Р•СЃР»Рё С‚РѕС‡РєР° СЃРѕРІРїР°РґР°РµС‚ СЃ РІРµСЂС€РёРЅРѕР№ (РІРЅСѓС‚СЂРµРЅРЅРёР№ СѓРіРѕР») вЂ” РЅР°РїСЂР°РІР»РµРЅРёРµ Р±РµСЂС‘Рј РєР°Рє
 *   Р±РёСЃСЃРµРєС‚СЂРёСЃСѓ СЌС‚РѕРіРѕ СѓРіР»Р°: СЃСѓРјРјР° РµРґРёРЅРёС‡РЅС‹С… РІРµРєС‚РѕСЂРѕРІ РІС…РѕРґСЏС‰РµРіРѕ Рё РёСЃС…РѕРґСЏС‰РµРіРѕ
 *   РѕС‚СЂРµР·РєРѕРІ, РёРЅРІРµСЂС‚РёСЂРѕРІР°РЅРЅР°СЏ (С€С‚СЂРёС… СЃРјРѕС‚СЂРёС‚ РІРЅСѓС‚СЂСЊ СѓРіР»Р°, Р° РЅРµ РЅР°СЂСѓР¶Сѓ).
 * - РРЅР°С‡Рµ вЂ” РЅРѕСЂРјР°Р»СЊ Рє РєР°СЃР°С‚РµР»СЊРЅРѕР№ РѕС‚СЂРµР·РєР°.
 * Р—РЅР°Рє РІС‹Р±РёСЂР°РµС‚СЃСЏ РїРѕ РіСЂР°РґРёРµРЅС‚Сѓ РїРѕР»СЏ: С€С‚СЂРёС… РІСЃРµРіРґР° СѓС…РѕРґРёС‚ РІ СЃС‚РѕСЂРѕРЅСѓ СѓР±С‹РІР°РЅРёСЏ Р·РЅР°С‡РµРЅРёСЏ.
 */
export function hachureDirection(
    pts: LonLat[],
    acc: number[],
    d: number,
    grad: [number, number] | null,
): [number, number] | null {
    const eps = 1e-9;
    // Р‘Р»РёР¶Р°Р№С€Р°СЏ РІРЅСѓС‚СЂРµРЅРЅСЏСЏ РІРµСЂС€РёРЅР°, РµСЃР»Рё d РїРѕРїР°РґР°РµС‚ РІ РЅРµС‘.
    let vIdx = -1;
    for (let i = 1; i < pts.length - 1; i++) {
        if (Math.abs(acc[i] - d) < eps) { vIdx = i; break; }
    }

    let nx: number, ny: number;
    if (vIdx >= 0) {
        // Р‘РёСЃСЃРµРєС‚СЂРёСЃР° РІРЅСѓС‚СЂРµРЅРЅРµРіРѕ СѓРіР»Р°: СЃСѓРјРјР° РµРґРёРЅРёС‡РЅС‹С… РІРµРєС‚РѕСЂРѕРІ РѕР±РѕРёС… РѕС‚СЂРµР·РєРѕРІ.
        const ax = pts[vIdx][0] - pts[vIdx - 1][0], ay = pts[vIdx][1] - pts[vIdx - 1][1];
        const bx = pts[vIdx + 1][0] - pts[vIdx][0], by = pts[vIdx + 1][1] - pts[vIdx][1];
        const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
        if (la === 0 || lb === 0) return null;
        // РљР°СЃР°С‚РµР»СЊРЅР°СЏ-Р±РёСЃСЃРµРєС‚СЂРёСЃР° СѓРіР»Р° вЂ” РЅР°РїСЂР°РІР»РµРЅРёРµ СЃСѓРјРјС‹ РµРґРёРЅРёС‡РЅС‹С… РІРµРєС‚РѕСЂРѕРІ.
        const tx = ax / la + bx / lb, ty = ay / la + by / lb;
        // РќРѕСЂРјР°Р»СЊ Рє Р±РёСЃСЃРµРєС‚СЂРёСЃРµ вЂ” РєР°Рє РЅР°РїСЂР°РІР»РµРЅРёРµ С€С‚СЂРёС…Р° (РїРѕРїРµСЂС‘Рє Р»РёРЅРёРё, РІ СЃС‚РѕСЂРѕРЅСѓ СѓРіР»Р°).
        nx = -ty; ny = tx;
    } else {
        // РљР°СЃР°С‚РµР»СЊРЅР°СЏ РѕС‚СЂРµР·РєР°, РЅР° РєРѕС‚РѕСЂРѕРј Р»РµР¶РёС‚ С‚РѕС‡РєР°.
        let i = 1;
        while (i < pts.length - 1 && acc[i] < d) i++;
        const tx = pts[i][0] - pts[i - 1][0], ty = pts[i][1] - pts[i - 1][1];
        nx = -ty; ny = tx;
    }

    const nl = Math.hypot(nx, ny);
    if (nl === 0) return null;
    nx /= nl; ny /= nl;

    // Р—РЅР°Рє вЂ” РїРѕ РіСЂР°РґРёРµРЅС‚Сѓ: С€С‚СЂРёС… РЅР°РїСЂР°РІР»РµРЅ РїСЂРѕС‚РёРІ РіСЂР°РґРёРµРЅС‚Р° (РІ СЃС‚РѕСЂРѕРЅСѓ СѓР±С‹РІР°РЅРёСЏ).
    if (grad) {
        const dot = nx * grad[0] + ny * grad[1];
        if (dot > 0) { nx = -nx; ny = -ny; }
    }
    return [nx, ny];
}

/** РџРѕР·РёС†РёСЏ РІРґРѕР»СЊ РїРѕР»РёР»РёРЅРёРё: С‚РѕС‡РєР° Рё РєР°СЃР°С‚РµР»СЊРЅР°СЏ РЅР° СЂР°СЃСЃС‚РѕСЏРЅРёРё `d` РѕС‚ РЅР°С‡Р°Р»Р°. */
export function pointAt(pts: LonLat[], acc: number[], d: number): LonLat | null {
    for (let i = 1; i < pts.length; i++) {
        if (acc[i] >= d) {
            const seg = acc[i] - acc[i - 1];
            const t = seg === 0 ? 0 : (d - acc[i - 1]) / seg;
            return [
                pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t,
                pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t,
            ];
        }
    }
    return null;
}

/**
 * РџРѕР·РёС†РёРё С€С‚СЂРёС…РѕРІ (СЂР°СЃСЃС‚РѕСЏРЅРёСЏ РѕС‚ РЅР°С‡Р°Р»Р° Р»РёРЅРёРё):
 * - РµСЃР»Рё preferSharpCorner вЂ” СЃРЅР°С‡Р°Р»Р° РІРµСЂС€РёРЅР° СЃ РјР°РєСЃРёРјР°Р»СЊРЅС‹Рј СѓРіР»РѕРј РїРѕРІРѕСЂРѕС‚Р°
 *   (РµСЃР»Рё РµС‘ СѓРіРѕР» > 0), Р·Р°С‚РµРј СЂР°РІРЅРѕРјРµСЂРЅР°СЏ СЃРµС‚РєР° РѕС‚ РЅРµС‘ РІ РѕР±Рµ СЃС‚РѕСЂРѕРЅС‹;
 * - РёРЅР°С‡Рµ вЂ” СЂР°РІРЅРѕРјРµСЂРЅР°СЏ СЃРµС‚РєР° РѕС‚ РЅР°С‡Р°Р»Р° СЃ С€Р°РіРѕРј spacing / 2 СЃРјРµС‰РµРЅРёРµРј.
 */
export function hachureDistances(
    pts: LonLat[],
    acc: number[],
    spacing: number,
    nice: boolean,
    inward = false,
): number[] {
    const total = acc[acc.length - 1];
    if (total <= 0) return [];
    const dists: number[] = [];

    let anchor = spacing / 2;
    if (nice) {
        const ang = turnAngles(pts);
        // Внешний контур (штрихи наружу) — острый угол (максимальный поворот).
        // Внутреннее кольцо (штрихи внутрь) — тупой угол (минимальный ненулевой поворот),
        // потому что там острый угол визуально «торчит» в сторону, противоположную склону.
        let best = -1, bestAng = inward ? Infinity : 0;
        for (let i = 1; i < pts.length - 1; i++) {
            if (ang[i] <= 0) continue;
            if (inward ? ang[i] < bestAng : ang[i] > bestAng) { bestAng = ang[i]; best = i; }
        }
        if (best >= 0) anchor = acc[best];
    }

    // Р Р°РІРЅРѕРјРµСЂРЅРѕ РѕС‚ anchor РІ РѕР±Рµ СЃС‚РѕСЂРѕРЅС‹, РІ РїСЂРµРґРµР»Р°С… [0, total].
    const start = anchor - Math.floor(anchor / spacing) * spacing;
    for (let d = start; d <= total + 1e-9; d += spacing) {
        if (d >= 0) dists.push(d);
    }
    if (nice && !dists.some((d) => Math.abs(d - anchor) < 1e-9) && anchor >= 0 && anchor <= total) {
        dists.push(anchor);
        dists.sort((a, b) => a - b);
    }
    return dists;
}

/** Р‘РёР»РёРЅРµР№РЅР°СЏ РІС‹Р±РѕСЂРєР° Р·РЅР°С‡РµРЅРёСЏ РїРѕР»СЏ РІ С‚РѕС‡РєРµ (lon, lat), `null` РІРЅРµ СЃРµС‚РєРё. */
export function sampleField(grid: GridLike, lon: number, lat: number): number | null {
    const W = grid.width, H = grid.height;
    if (W < 2 || H < 2) return null;
    const x0 = grid.lonAt(0), x1 = grid.lonAt(W - 1);
    const y0 = grid.latAt(0), y1 = grid.latAt(H - 1);
    const fx = (lon - x0) / (x1 - x0) * (W - 1);
    const fy = (lat - y0) / (y1 - y0) * (H - 1);
    if (!Number.isFinite(fx) || !Number.isFinite(fy)) return null;
    if (fx < 0 || fy < 0 || fx > W - 1 || fy > H - 1) return null;
    const ix = Math.min(W - 2, Math.floor(fx));
    const iy = Math.min(H - 2, Math.floor(fy));
    const tx = fx - ix, ty = fy - iy;
    const v00 = grid.values[iy * W + ix];
    const v10 = grid.values[iy * W + ix + 1];
    const v01 = grid.values[(iy + 1) * W + ix];
    const v11 = grid.values[(iy + 1) * W + ix + 1];
    if (v00 == null || v10 == null || v01 == null || v11 == null) return null;
    return (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
}

/**
 * Р‘РµСЂРіС€С‚СЂРёС…Рё вЂ” РєРѕСЂРѕС‚РєРёРµ С€С‚СЂРёС…Рё РїРѕРїРµСЂС‘Рє РёР·РѕР»РёРЅРёРё, РЅР°РїСЂР°РІР»РµРЅРЅС‹Рµ РІ СЃС‚РѕСЂРѕРЅСѓ
 * РЈР‘Р«Р’РђРќРРЇ Р·РЅР°С‡РµРЅРёСЏ РїРѕР»СЏ.
 *
 * Р”Р»СЏ РєР°Р¶РґРѕР№ РІС‹Р±СЂР°РЅРЅРѕР№ С‚РѕС‡РєРё Р»РёРЅРёРё РіСЂР°РґРёРµРЅС‚ Р±РµСЂС‘С‚СЃСЏ С‡РёСЃР»РµРЅРЅРѕ РїРѕ Р±РёР»РёРЅРµР№РЅРѕР№
 * РІС‹Р±РѕСЂРєРµ (С†РµРЅС‚СЂР°Р»СЊРЅС‹Рµ СЂР°Р·РЅРѕСЃС‚Рё, Р° Сѓ РєСЂР°СЏ СЃРµС‚РєРё вЂ” РѕРґРЅРѕСЃС‚РѕСЂРѕРЅРЅРёРµ). РЁС‚СЂРёС…
 * РѕС‚РєР»Р°РґС‹РІР°РµС‚СЃСЏ РїСЂРѕС‚РёРІ РіСЂР°РґРёРµРЅС‚Р°. РџР»РѕСЃРєРѕРµ РїРѕР»Рµ РёР»Рё С‚РѕС‡РєР° РІРЅРµ СЃРµС‚РєРё вЂ” С€С‚СЂРёС…
 * РїСЂРѕРїСѓСЃРєР°РµС‚СЃСЏ.
 */
/**
 * Смотрит ли склон внутрь замкнутого кольца: центроид кольца сравнивается с направлением
 * «вниз по склону» (против градиента) в вершинах. Большинство votes → внутреннее кольцо.
 */
export function isInwardRing(
    pts: LonLat[],
    grid: GridLike,
    dxStep: number,
    dyStep: number,
): boolean {
    const n = pts.length;
    if (n < 3) return false;
    let cx = 0, cy = 0;
    for (const [x, y] of pts) { cx += x; cy += y; }
    cx /= n; cy /= n;

    let votes = 0, total = 0;
    const step = Math.max(1, Math.floor(n / 8));
    for (let i = 0; i < n; i += step) {
        const [x, y] = pts[i];
        const g = gradient(grid, x, y, dxStep, dyStep);
        if (!g) continue;
        const gl = Math.hypot(g[0], g[1]);
        if (gl === 0) continue;
        // Вниз по склону — против градиента.
        const dx = -g[0] / gl, dy = -g[1] / gl;
        // Направление к центроиду.
        const tx = cx - x, ty = cy - y;
        const tl = Math.hypot(tx, ty);
        if (tl === 0) continue;
        total++;
        if ((dx * tx + dy * ty) / tl > 0) votes++;
    }
    return total > 0 && votes / total > 0.5;
}

export function buildHachures(
    lines: (IsoLine & { major?: boolean })[],
    grid: GridLike,
    opts: HachureOptions = {},
): Segment[] {
    // Константа внутри функции: buildHachures сериализуется в воркер (Function#toString).
    const SCREEN_CANDIDATES_PER_LINE = 6;
    // spacing не задан — режим «равномерно на экране»: кандидаты распределяются по линии
    // фиксированным числом точек (независимо от масштаба), а окончательный отбор по экрану
    // делает бюджет в IsolineLayer. Шаг в метрах при этом не нужен и не создаёт нагрузки.
    const screenMode = opts.spacing === undefined || !(opts.spacing > 0);
    const spacing = screenMode ? 0 : opts.spacing!;
    const length = opts.length ?? (screenMode ? 1 : spacing * 0.2);
    const majorOnly = opts.majorOnly ?? false;
    const everyNth = Math.max(1, Math.floor(opts.everyNth ?? 1));
    const nice = opts.niceCorners ?? true;
    const out: Segment[] = [];
    // В режиме «по экрану» шаг не используется (spacing = 0 — служебное значение).
    if ((!screenMode && spacing <= 0) || length <= 0) return out;

    const dxStep = Math.abs(grid.lonAt(1) - grid.lonAt(0)) || 1e-6;
    const dyStep = Math.abs(grid.latAt(1) - grid.latAt(0)) || 1e-6;

    // РРЅРґРµРєСЃ СѓСЂРѕРІРЅСЏ: Р»РёРЅРёРё СЃ РѕРґРёРЅР°РєРѕРІС‹Рј value РѕР±СЂР°Р·СѓСЋС‚ РѕРґРёРЅ СѓСЂРѕРІРµРЅСЊ.
    const levelIndex = new Map<number, number>();
    for (const line of lines) {
        if (!levelIndex.has(line.value)) levelIndex.set(line.value, levelIndex.size);
    }

    for (const line of lines) {
        if (majorOnly && !line.major) continue;
        if (levelIndex.get(line.value) % everyNth !== 0) continue;
        const pts = line.points;
        if (pts.length < 2) continue;

        const acc = cumulativeLengths(pts);
        const total = acc[acc.length - 1];
        if (total <= 0) continue;
        const inward = line.closed === true && isInwardRing(pts, grid, dxStep, dyStep);
        // Режим «по экрану»: фиксированное число равномерных кандидатов на линию.
        // Кандидаты по вершинам линии (а не по фиксированным долям длины): вершины покрывают
        // линию равномерно, так что видимый участок на любом виде получает своих кандидатов.
        const dists: number[] = screenMode
            ? Array.from({ length: pts.length - 2 }, (_, k) => acc[k + 1])
                .filter((d) => d > 0 && d < total)
                .filter((_, k, arr) => arr.length <= SCREEN_CANDIDATES_PER_LINE * 40 || k % Math.ceil(arr.length / (SCREEN_CANDIDATES_PER_LINE * 40)) === 0)
            : hachureDistances(pts, acc, spacing, nice, inward);
        for (const d of dists) {
            const p = pointAt(pts, acc, d);
            if (!p) continue;
            // Р“СЂР°РґРёРµРЅС‚ РЅСѓР¶РµРЅ С‚РѕР»СЊРєРѕ РґР»СЏ Р·РЅР°РєР° РЅР°РїСЂР°РІР»РµРЅРёСЏ (Рє СѓР±С‹РІР°РЅРёСЋ Р·РЅР°С‡РµРЅРёСЏ).
            const g = gradient(grid, p[0], p[1], dxStep, dyStep);
            const dir = hachureDirection(pts, acc, d, g);
            if (!dir) continue;
            out.push([p, [p[0] + dir[0] * length, p[1] + dir[1] * length]]);
        }
    }
    return out;
}

/** Р§РёСЃР»РµРЅРЅС‹Р№ РіСЂР°РґРёРµРЅС‚ РїРѕР»СЏ РІ С‚РѕС‡РєРµ (С†РµРЅС‚СЂР°Р»СЊРЅС‹Рµ РёР»Рё РѕРґРЅРѕСЃС‚РѕСЂРѕРЅРЅРёРµ СЂР°Р·РЅРѕСЃС‚Рё). */
export function gradient(
    grid: GridLike,
    lon: number,
    lat: number,
    dx: number,
    dy: number,
): [number, number] | null {
    const c = sampleField(grid, lon, lat);
    if (c === null) return null;
    const xp = sampleField(grid, lon + dx, lat);
    const xm = sampleField(grid, lon - dx, lat);
    const yp = sampleField(grid, lon, lat + dy);
    const ym = sampleField(grid, lon, lat - dy);
    let gx: number | null = null, gy: number | null = null;
    if (xp !== null && xm !== null) gx = (xp - xm) / (2 * dx);
    else if (xp !== null) gx = (xp - c) / dx;
    else if (xm !== null) gx = (c - xm) / dx;
    if (yp !== null && ym !== null) gy = (yp - ym) / (2 * dy);
    else if (yp !== null) gy = (yp - c) / dy;
    else if (ym !== null) gy = (c - ym) / dy;
    if (gx === null || gy === null) return null;
    return [gx, gy];
}

/* ================================================================
   РџРѕРґРїРёСЃРё РёР·РѕР»РёРЅРёР№
   ================================================================ */

export interface LabelCandidate {
    value: number;
    major: boolean;
    /** РўРѕС‡РєР° РЅР° Р»РёРЅРёРё, РіРґРµ СЃС‚Р°РІРёРј РїРѕРґРїРёСЃСЊ (РІ РіСЂР°РґСѓСЃР°С…). */
    point: LonLat;
    /** РЈРіРѕР» РЅР°РєР»РѕРЅР° Р»РёРЅРёРё РІ СЌС‚РѕР№ С‚РѕС‡РєРµ, РіСЂР°РґСѓСЃС‹ (РґР»СЏ РїРѕРІС‘СЂРЅСѓС‚РѕР№ РїРѕРґРїРёСЃРё). */
    angle: number;
}

export interface LabelPlacementOptions {
    /** РњРёРЅРёРјР°Р»СЊРЅРѕРµ СЂР°СЃСЃС‚РѕСЏРЅРёРµ РјРµР¶РґСѓ РїРѕРґРїРёСЃСЏРјРё РћР”РќРћР™ Р»РёРЅРёРё, РіСЂР°РґСѓСЃС‹. РџРѕ СѓРјРѕР»С‡Р°РЅРёСЋ 25. */
    alongSpacing?: number;
    /** РџРѕРґРїРёСЃС‹РІР°С‚СЊ С‚РѕР»СЊРєРѕ РіР»Р°РІРЅС‹Рµ РёР·РѕР»РёРЅРёРё. РџРѕ СѓРјРѕР»С‡Р°РЅРёСЋ false. */
    majorOnly?: boolean;
    /** РќР°С‡РёРЅР°С‚СЊ РїРѕРґРїРёСЃСЊ СЃ РѕС‚СЃС‚СѓРїРѕРј РѕС‚ РЅР°С‡Р°Р»Р° Р»РёРЅРёРё, РіСЂР°РґСѓСЃС‹. РџРѕ СѓРјРѕР»С‡Р°РЅРёСЋ 10. */
    startOffset?: number;
}

/**
 * Р’С‹Р±РёСЂР°РµС‚ С‚РѕС‡РєРё РґР»СЏ РїРѕРґРїРёСЃРµР№ РЅР° РёР·РѕР»РёРЅРёСЏС….
 *
 * РџРѕРґРїРёСЃСЊ СЃС‚Р°РІРёС‚СЃСЏ СЃ Р·Р°РґР°РЅРЅС‹Рј С€Р°РіРѕРј РІРґРѕР»СЊ Р»РёРЅРёРё, СѓРіРѕР» РЅР°РєР»РѕРЅР° Р±РµСЂС‘С‚СЃСЏ РїРѕ
 * РєР°СЃР°С‚РµР»СЊРЅРѕР№ РІ С‚РѕС‡РєРµ. РќР° Р·Р°РјРєРЅСѓС‚РѕРј РєРѕРЅС‚СѓСЂРµ вЂ” РѕРґРЅР° РїРѕРґРїРёСЃСЊ.
 */
export function placeLabels(
    lines: (IsoLine & { major?: boolean })[],
    opts: LabelPlacementOptions = {},
): LabelCandidate[] {
    const along = opts.alongSpacing ?? 25;
    const majorOnly = opts.majorOnly ?? false;
    const startOffset = opts.startOffset ?? 10;
    const out: LabelCandidate[] = [];

    for (const line of lines) {
        const major = !!line.major;
        if (majorOnly && !major) continue;
        const pts = line.points;
        if (pts.length < 2) continue;

        const total = lineLength(pts);
        if (total === 0) continue;

        // Р—Р°РјРєРЅСѓС‚С‹Р№ РєРѕРЅС‚СѓСЂ: РѕРґРЅР° РїРѕРґРїРёСЃСЊ РІ СЃРµСЂРµРґРёРЅРµ РґР»РёРЅС‹.
        if (line.closed) {
            const pos = total / 2;
            const hit = pointAtDistance(pts, pos);
            if (hit) out.push({ value: line.value, major, point: hit.point, angle: hit.angle });
            continue;
        }

        // РћС‚РєСЂС‹С‚Р°СЏ Р»РёРЅРёСЏ: РїРѕРґРїРёСЃРё СЃ С€Р°РіРѕРј `along`, РЅР°С‡РёРЅР°СЏ СЃ `startOffset`.
        for (let d = startOffset; d < total; d += along) {
            const hit = pointAtDistance(pts, d);
            if (hit) out.push({ value: line.value, major, point: hit.point, angle: hit.angle });
        }
    }
    return out;
}

/** РўРѕС‡РєР° РЅР° РїРѕР»РёР»РёРЅРёРё РЅР° СЂР°СЃСЃС‚РѕСЏРЅРёРё `d` РѕС‚ РЅР°С‡Р°Р»Р° + РєР°СЃР°С‚РµР»СЊРЅР°СЏ (РіСЂР°РґСѓСЃС‹). */
function pointAtDistance(pts: LonLat[], d: number): { point: LonLat; angle: number } | null {
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
        const [ax, ay] = pts[i - 1];
        const [bx, by] = pts[i];
        const seg = Math.hypot(bx - ax, by - ay);
        if (acc + seg >= d) {
            const t = seg === 0 ? 0 : (d - acc) / seg;
            const point: LonLat = [ax + (bx - ax) * t, ay + (by - ay) * t];
            const angle = (Math.atan2(by - ay, bx - ax) * 180) / Math.PI;
            return { point, angle };
        }
        acc += seg;
    }
    return null;
}
