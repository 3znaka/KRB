// VectorTileWorkerCode.js

import { DEFAULT_STYLES, LAYER_RENDER_ORDER } from './vectorTileDefaults.js';

/** РџСЂРµРѕР±СЂР°Р·СѓРµС‚ СЃС‚СЂРѕРєСѓ РІ base64 (РґР»СЏ data: URL). */
export function stringToBase64(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
}

/** Р“РµРЅРµСЂРёСЂСѓРµС‚ РєРѕРґ РјРѕРґСѓР»СЊРЅРѕРіРѕ РІРѕСЂРєРµСЂР° СЃ РІРЅРµРґСЂС‘РЅРЅС‹РјРё data: URL Р±РёР±Р»РёРѕС‚РµРє. */
export function createWorkerCode(tpbDataURL, earcutDataURL) {
    return `
let VectorTile, Protobuf, earcut;

async function init() {
    try {
        const [vecModule, earModule] = await Promise.all([
            import('${tpbDataURL}'),
            import('${earcutDataURL}')
        ]);
        VectorTile = vecModule.VectorTile;
        Protobuf = vecModule.Protobuf;
        earcut = earModule.default;
        self.onmessage = onMessage;
    } catch (err) {
        self.postMessage({ error: 'Worker init failed: ' + err.message });
    }
}

init();

function onMessage(e) {
    const msg = e.data;
    if (msg.type === 'config') {
        workerStyles = msg.styles || DEFAULT_STYLES;
        return;
    }
if (msg.type === 'identify') {
    const {id, buffer, z, x, y, tileSizeX, tileSizeY, maxMercX, maxMercY, localX, localZ,
            tolerance, continuousZoom, styleZoom,
            visibleLayers = null, invisibleLayers = null } = msg;
    try {
        const tile = new VectorTile(new Protobuf(buffer));
const result = identifyAt(
    tile, z, x, y, tileSizeX, tileSizeY,
    localX, localZ, tolerance,
    styleZoom ?? continuousZoom ?? z,
    visibleLayers, invisibleLayers,
);
        self.postMessage({ id, result });
    } catch (err) {
        self.postMessage({ id, error: err.message });
    }
    return;
}
if (msg.type === 'process') {
    const {
        id, buffer, z, x, y, tileSizeX, tileSizeY, maxMercX, maxMercY, is3d,
        visibleLayers, invisibleLayers,       
        buildingEdges,
        continuousZoom, styleZoom,
        exclusionPolygons = [], exclusionLayers = [],
        maxTextPointsPerTile = 300,
        maxTextLinesPerTile = 30
    } = msg;
    try {
        const tile = new VectorTile(new Protobuf(buffer));
// РџРѕСЂРѕРіРё СѓСЃС‚СЂР°РЅРµРЅРёСЏ РґСѓР±Р»РµР№ РіСЂР°РЅРµР№ Р·РґР°РЅРёР№ (СЃР»Р°Р№РґРµСЂС‹ РІ С‚РµСЃС‚РѕРІРѕР№ СЃС‚СЂР°РЅРёС†Рµ).
        DEDUP_MATCH_TOL = Number(msg.dedupMatchTol) || 0;
        DEDUP_REMOVE_TOL = Number(msg.dedupRemoveTol) || 0;
        EDGE_SHIFT = msg.edgeShift !== false;
        DEDUP_AUTO = msg.dedupAuto === true;   // исправление только по запросу (Shift+I)   // РїРѕ СѓРјРѕР»С‡Р°РЅРёСЋ РІРєР»СЋС‡РµРЅРѕ
const __t0 = performance.now();
const result = processTile(
    tile, z, x, y, tileSizeX, tileSizeY, maxMercX, maxMercY, is3d,
    visibleLayers, invisibleLayers, buildingEdges,
    exclusionPolygons, exclusionLayers,
    maxTextPointsPerTile, maxTextLinesPerTile,
    styleZoom ?? continuousZoom ?? z,
    msg.globe ?? null,
);
            const transferList = [];
            // Р—РґР°РЅРёСЏ РґР»СЏ РґРµРґСѓРї-РІРѕСЂРєРµСЂР° РІС‹СЂРµР·Р°РµРј РёР· РїРѕР»РµР·РЅРѕР№ РЅР°РіСЂСѓР·РєРё С‚Р°Р№Р»Р°.
            const built = result.__buildings;
            delete result.__buildings;
            // ВАЖНО: копируем здания ДО postMessage. Буферы уходят в transferList,
            // после чего массивы становятся detached, и дедуп-воркер получил бы пустоту.
            let dedupInputPayload = null;
            if (built && built.length && EDGE_SHIFT && DEDUP_MATCH_TOL > 0 && DEDUP_AUTO) {
                dedupInputPayload = {
                    id, dedupInput: true,
                    buildings: built.map(b => ({
                        positions: b.positions.slice(),
                        normals: b.normals && b.normals.slice ? b.normals.slice() : null,
                        faces: b.faces, origin: b.origin,
                    })),
                    matchTol: DEDUP_MATCH_TOL, shiftTol: DEDUP_REMOVE_TOL,
                };
            }
            const payload = { id, result };
            collectTransferables(payload, transferList);
            // РўР°Р№Р» СѓС…РѕРґРёС‚ РЎР РђР—РЈ РїРѕСЃР»Рµ РїРѕСЃС‚СЂРѕРµРЅРёСЏ РіРµРѕРјРµС‚СЂРёРё.
            self.postMessage(payload, transferList);
            // Р—РґР°РЅРёСЏ вЂ” РѕС‚РґРµР»СЊРЅС‹Рј СЃРѕРѕР±С‰РµРЅРёРµРј, РґР»СЏ РґРµРґСѓРї-РІРѕСЂРєРµСЂР° (С‡РµСЂРµР· РіР»Р°РІРЅС‹Р№ РїРѕС‚РѕРє).
            if (dedupInputPayload) self.postMessage(dedupInputPayload);
        } catch (err) {
            self.postMessage({ id, error: err.message });
        }
    }
}

const DEFAULT_STYLES = ${JSON.stringify(DEFAULT_STYLES)};
const DASH_REFERENCE_ZOOM = 14;
const LAYER_RENDER_ORDER = ${JSON.stringify(LAYER_RENDER_ORDER)};
let workerStyles = DEFAULT_STYLES;
let DEDUP_MATCH_TOL = 0;     // С‡СѓРІСЃС‚РІРёС‚РµР»СЊРЅРѕСЃС‚СЊ СЃРѕРІРїР°РґРµРЅРёСЏ РіСЂР°РЅРµР№ (0 = РІС‹РєР».)
let DEDUP_REMOVE_TOL = 0;    // РІРµР»РёС‡РёРЅР° СЃР»СѓС‡Р°Р№РЅРѕРіРѕ СЃРґРІРёРіР° СЃРѕРІРїР°РІС€РёС… С„РёРіСѓСЂ, Рј
let EDGE_SHIFT = true;
let DEDUP_AUTO = false;      // false — дедуп только по запросу (Shift+I)       // false вЂ” РІРµСЂРЅСѓС‚СЊ РїСЂРµР¶РЅРµРµ РїРѕРІРµРґРµРЅРёРµ (Р±РµР· СЃРґРІРёРіР° РіСЂР°РЅРµР№)


const CARRIER_ONLY_LINE_LAYERS = new Set(['transportation_name', 'water_name']);

const TRANSPORTATION_CASING = {
    motorway:  { color: 0xe9ac77, extraWidth: 3 },
    trunk:     { color: 0xe9ac77, extraWidth: 3 },
    primary:   { color: 0xe9ac77, extraWidth: 3 },
    secondary: { color: 0xe9ac77, extraWidth: 3 },
    tertiary:  { color: 0xe9ac77, extraWidth: 3 },
    minor:     { color: 0xcfcdca, extraWidth: 3 },
    service:   { color: 0xcfcdca, extraWidth: 3 },
    track:     { color: 0xcfcdca, extraWidth: 3 }
};

const TRANSPORTATION_CLASS_ORDER = {
    motorway:  7,
    trunk:     6,
    primary:   5,
    secondary: 4,
    tertiary:  3,
    minor:     2,   // residential / unclassified / living_street
    service:   1,
    track:     0,
    path:     -1,
    steps:    -2,
    rail:     -3,
    transit:  -4,
    ferry:    -5,
};

function collectTransferables(obj, list) {
    if (obj instanceof ArrayBuffer) {
        list.push(obj);
    } else if (ArrayBuffer.isView(obj)) {
        list.push(obj.buffer);
    } else if (Array.isArray(obj)) {
        obj.forEach(item => collectTransferables(item, list));
    } else if (obj && typeof obj === 'object') {
        Object.values(obj).forEach(val => collectTransferables(val, list));
    }
}

// в•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђ
// Р Р•Р—РћР›Р’Р•Р Р« РЎРџР•Рљ
// в•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђ

/**
 * РўРµРєСЃС‚ РїРѕРґРїРёСЃРё: РѕСЂРёРіРёРЅР°Р»СЊРЅРѕРµ name (РїСЂРёРѕСЂРёС‚РµС‚), name:en вЂ” С‚РѕР»СЊРєРѕ РєР°Рє Р·Р°РїР°СЃРЅРѕР№ РІР°СЂРёР°РЅС‚,
 * РµСЃР»Рё РѕСЂРёРіРёРЅР°Р»СЊРЅРѕРіРѕ name РЅРµС‚. РџСѓСЃС‚С‹Рµ СЃС‚СЂРѕРєРё РїСЂРѕРїСѓСЃРєР°СЋС‚СЃСЏ.
 */
function labelText(props) {
    const name = props.name;
    if (name !== undefined && name !== null && String(name) !== '') return String(name);
    const en = props['name:en'];
    if (en !== undefined && en !== null) return String(en);
    return '';
}

function resolveValue(spec, props, zoom, geomType) {
    if (spec === null || spec === undefined) return undefined;
    if (typeof spec !== 'object') return spec;
    if (Array.isArray(spec)) return spec;
    switch (spec.type) {
        case 'match':        return resolveMatch(spec, props, zoom, geomType);
        case 'zoom':         return resolveZoom(spec, zoom);
        case 'step':         return resolveStep(spec, zoom);
        case 'field':        return resolveField(spec, props, zoom, geomType);
        case 'coalesce':     return resolveCoalesce(spec, props, zoom, geomType);
        case 'levels':       return resolveLevels(spec, props);
        case 'geometryType': {
            const sub = geomType !== undefined ? spec.values[geomType] : undefined;
            const picked = sub !== undefined ? sub : spec._default;
            return resolveValue(picked, props, zoom, geomType);
        }
        default:             return undefined;
    }
}

/**
 * РР·РІР»РµРєР°РµС‚ "СЃС‹СЂРѕРµ" Р·РЅР°С‡РµРЅРёРµ match-РІРµС‚РєРё Р±РµР· РµРіРѕ СЂРµР·РѕР»РІР°. РќСѓР¶РµРЅ, С‡С‚РѕР±С‹
 * resolveCurve РјРѕРі СѓРІРёРґРµС‚СЊ, С‡С‚Рѕ РІС‹Р±СЂР°РЅРЅР°СЏ РІРµС‚РєР° вЂ” СЌС‚Рѕ {type:'zoom',вЂ¦},
 * Рё СЃРѕС…СЂР°РЅРёС‚СЊ РµС‘ РєР°Рє РєСЂРёРІСѓСЋ.
 */
function pickMatch(spec, props) {
    const keys = Array.isArray(spec.by) ? spec.by : [spec.by];
    for (const k of keys) {
        const v = props[k];
        if (v === undefined || v === null) continue;
        if (spec.values[v] !== undefined) return spec.values[v];
        const sv = String(v);
        if (sv in spec.values) return spec.values[sv];
        if (v === true && '1' in spec.values) return spec.values['1'];
    }
    return spec.values._default;
}

function resolveMatch(spec, props, zoom, geomType) {
    return resolveValue(pickMatch(spec, props), props, zoom, geomType);
}

function resolveZoom(spec, zoom) {
    const stops = spec.stops;
    if (!stops || stops.length === 0) return undefined;
    if (zoom <= stops[0][0]) return stops[0][1];
    if (zoom >= stops[stops.length - 1][0]) return stops[stops.length - 1][1];
    for (let i = 0; i < stops.length - 1; i++) {
        const z0 = stops[i][0], v0 = stops[i][1];
        const z1 = stops[i + 1][0], v1 = stops[i + 1][1];
        if (zoom >= z0 && zoom <= z1) {
            const t = (zoom - z0) / (z1 - z0);
            return lerpValue(v0, v1, t);
        }
    }
    return stops[stops.length - 1][1];
}

function lerpValue(a, b, t) {
    if (typeof a === 'number' && typeof b === 'number') {
        if (Number.isInteger(a) && Number.isInteger(b) && a > 255 && b > 255) {
            const ar = (a >> 16) & 0xff, ag = (a >> 8) & 0xff, ab = a & 0xff;
            const br = (b >> 16) & 0xff, bg = (b >> 8) & 0xff, bb = b & 0xff;
            const r = Math.round(ar + (br - ar) * t);
            const g = Math.round(ag + (bg - ag) * t);
            const bl = Math.round(ab + (bb - ab) * t);
            return (r << 16) | (g << 8) | bl;
        }
        return a + (b - a) * t;
    }
    return t < 0.5 ? a : b;
}

function resolveStep(spec, zoom) {
    const stops = spec.stops;
    if (!stops || stops.length === 0) return spec.default;
    let result = spec.default;
    for (const pair of stops) {
        if (zoom >= pair[0]) result = pair[1];
        else break;
    }
    return result;
}

function resolveField(spec, props, zoom, geomType) {
    for (const k of spec.keys) {
        const v = props[k];
        if (v === undefined || v === null || v === '') continue;
        const n = parseFloat(v);
        if (!isNaN(n) && String(n) === String(v).trim()) return n;
        return v;
    }
    return spec.fallback !== undefined ? resolveValue(spec.fallback, props, zoom, geomType) : undefined;
}

function resolveCoalesce(spec, props, zoom, geomType) {
    for (const sub of spec.of) {
        const v = resolveValue(sub, props, zoom, geomType);
        if (v !== undefined && v !== null) return v;
    }
    return undefined;
}

function resolveLevels(spec, props) {
    const lvl = parseInt(props['building:levels'], 10);
    if (!isNaN(lvl) && lvl > 0) return lvl * (spec.multiplier || 3);
    return 0;
}

function resolveColor(spec, props, zoom, geomType) {
    const v = resolveValue(spec, props, zoom, geomType);
    if (v === undefined || v === null) return null;
    if (typeof v === 'number') return v;
    if (typeof v === 'string') {
        if (v.charAt(0) === '#') return parseInt(v.slice(1), 16);
        if (v.startsWith('0x')) return parseInt(v.slice(2), 16);
    }
    return null;
}

function resolveNumber(spec, props, zoom, fallback, geomType) {
    const v = resolveValue(spec, props, zoom, geomType);
    if (v === undefined || v === null) return fallback;
    const n = typeof v === 'number' ? v : parseFloat(v);
    return isNaN(n) ? fallback : n;
}

function resolveString(spec, props, zoom, fallback, geomType) {
    const v = resolveValue(spec, props, zoom, geomType);
    if (v === undefined || v === null) return fallback;
    return String(v);
}

function resolveArray(spec, props, zoom, geomType) {
    const v = resolveValue(spec, props, zoom, geomType);
    return Array.isArray(v) ? v : undefined;
}

function resolveHeight(spec, props, zoom, geomType) {
    const v = resolveValue(spec, props, zoom, geomType);
    if (v === undefined || v === null) return 0;
    const n = typeof v === 'number' ? v : parseFloat(v);
    return isNaN(n) ? 0 : n;
}

/**
 * РљР°Рє resolveNumber, РЅРѕ СЃРѕС…СЂР°РЅСЏРµС‚ Р·Р°РІРёСЃРёРјРѕСЃС‚СЊ РѕС‚ Р·СѓРјР°:
 * РІРѕР·РІСЂР°С‰Р°РµС‚ С‡РёСЃР»Рѕ, РµСЃР»Рё Р·РЅР°С‡РµРЅРёРµ РєРѕРЅСЃС‚Р°РЅС‚РЅРѕРµ, Р»РёР±Рѕ {stops}, РµСЃР»Рё СЌС‚Рѕ
 * Р±С‹Р»Р° zoom-СЃРїРµРєР°. РСЃРїРѕР»СЊР·СѓРµС‚СЃСЏ РґР»СЏ С€РёСЂРёРЅС‹ Р»РёРЅРёР№, С‡С‚РѕР±С‹ РіР»Р°РІРЅС‹Р№ РїРѕС‚РѕРє
 * РјРѕРі РєР°Р¶РґС‹Р№ РєР°РґСЂ РїРµСЂРµСЃС‡РёС‚С‹РІР°С‚СЊ С‚РѕР»С‰РёРЅСѓ РїРѕ continuousZoom.
 */
function resolveCurve(spec, props, geomType) {
    if (spec === null || spec === undefined) return undefined;
    if (typeof spec !== 'object' || Array.isArray(spec)) return spec;
    if (spec.type === 'zoom') return { stops: spec.stops };
    if (spec.type === 'match') {
        return resolveCurve(pickMatch(spec, props), props, geomType);
    }
    if (spec.type === 'geometryType') {
        const sub = spec.values[geomType];
        return resolveCurve(sub !== undefined ? sub : spec._default, props, geomType);
    }
    // step, field, levels Рё С‚.Рї. вЂ” СЂРµР·РѕР»РІРёРј РѕРґРёРЅ СЂР°Р· (РїСЂРё РЅРµРѕР±С…РѕРґРёРјРѕСЃС‚Рё
    // 'step' РјРѕР¶РЅРѕ С‚Р°Рє Р¶Рµ РїСЂРµРІСЂР°С‚РёС‚СЊ РІ stops, РЅРѕ РІ С‚РµРєСѓС‰РёС… СЃС‚РёР»СЏС… РµРіРѕ
    // РЅРµС‚ РґР»СЏ width).
    return resolveValue(spec, props, 0, geomType);
}

function curveKey(c) {
    if (typeof c === 'number') return String(c);
    if (!c || !c.stops) return 'na';
    return c.stops.map(function (s) { return s[0] + '/' + s[1]; }).join(';');
}

/**
 * РџРµСЂРµСЃС‡РёС‚С‹РІР°РµС‚ dash РёР· В«РїРёРєСЃРµР»РµР№ СЃС‚РёР»СЏВ» РІ world-units LineMaterial.
 * Р’С‹Р·С‹РІР°РµС‚СЃСЏ СЃРѕ scaleZoom = z (Р·СѓРј С‚Р°Р№Р»Р°), С‚.Рє. dash В«Р·Р°РїРµРєР°РµС‚СЃСЏВ» РІ
 * РєРѕРѕСЂРґРёРЅР°С‚Р°С… РіРµРѕРјРµС‚СЂРёРё. РњР°СЃС€С‚Р°Р± РїСЂРё РѕС‚СЂРёСЃРѕРІРєРµ РґРѕРєСЂСѓС‡РёРІР°РµС‚СЃСЏ С‡РµСЂРµР·
 * mat.dashScale = 2^(continuousZoom - dashZ).
 */
function scaleDash(dashPx, tileSize, z, scaleZoom) {
    if (!dashPx || !Array.isArray(dashPx) || dashPx.length < 2) return null;
    const worldSize = tileSize * Math.pow(2, z);
    const worldPerPx = worldSize / (256 * Math.pow(2, scaleZoom));
    const DASH_MULTIPLIER = 2;
    return [
        dashPx[0] * worldPerPx * DASH_MULTIPLIER,
        dashPx[1] * worldPerPx * DASH_MULTIPLIER
    ];
}

// в•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђ
// Р Р•Р—РћР›Р’Р•Р  Р¤РР›Р¬РўР РћР’
// в•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђ

function resolveFilter(spec, feature) {
    if (!spec) return true;
    try {
        return evalFilter(spec, feature);
    } catch (e) {
        return true;
    }
}

function evalFilter(spec, feature) {
    if (!spec || typeof spec !== 'object') return true;
    const props = feature.properties || {};
    switch (spec.type) {
        case 'in':
            return Array.isArray(spec.values) && spec.values.includes(props[spec.key]);
        case 'eq':
            return props[spec.key] === spec.value;
        case 'exists':
            return props[spec.key] !== undefined && props[spec.key] !== null;
        case 'gt':  return Number(props[spec.key]) > Number(spec.value);
        case 'gte': return Number(props[spec.key]) >= Number(spec.value);
        case 'lt':  return Number(props[spec.key]) < Number(spec.value);
        case 'lte': return Number(props[spec.key]) <= Number(spec.value);
        case 'geometry':
            return Array.isArray(spec.in) && spec.in.includes(feature.type);
        case 'any':
            return Array.isArray(spec.of) && spec.of.some(s => evalFilter(s, feature));
        case 'all':
            return Array.isArray(spec.of) && spec.of.every(s => evalFilter(s, feature));
        case 'not':
            return !evalFilter(spec.of, feature);
        default:
            return true;
    }
}

// в•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђ
// Р“Р•РћРњР•РўР РР§Р•РЎРљРР• РЈРўРР›РРўР«
// в•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђ

function toWorldCoords(feature, z, xSlippy, ySlippy, tileSizeX, tileSizeY, maxMercX, maxMercY, isLine = false) {
    const minLen = isLine ? 2 : 3;
    const originZ = -maxMercY + ySlippy * tileSizeY;
    const originX = xSlippy * tileSizeX - maxMercX;
    const centerX = originX + tileSizeX / 2;
    const centerZ = originZ + tileSizeY / 2;
    const geom = feature.loadGeometry();

    if (isLine) {
        const resultRings = [];
        for (const line of geom) {
            const clippedSegments = clipLineToTile(line.map(p => ({ x: p.x, y: p.y })), 4095);
            for (const seg of clippedSegments) {
                if (seg.length >= minLen) {
                    resultRings.push(seg.map(p => ({
                        x: originX + (p.x / 4095) * tileSizeX - centerX,
                        z: originZ + (p.y / 4095) * tileSizeY - centerZ,
                    })));
                }
            }
        }
        return resultRings;
    } else {
        return geom
            .map(ring => clipRingToTile(ring.map(p => ({ x: p.x, y: p.y })), 4095))
            .filter(ring => ring.length >= minLen)
            .map(ring => ring.map(p => ({
                x: originX + (p.x / 4095) * tileSizeX - centerX,
                z: originZ + (p.y / 4095) * tileSizeY - centerZ,
            })));
    }
}

// РћС‚СЃРµС‡РµРЅРёРµ Р»РёРЅРёР№ РїРѕ РіСЂР°РЅРёС†Р°Рј С‚Р°Р№Р»Р° (Р›СЏРЅРіР°-Р‘Р°СЂСЃРєРё).
// Р’РѕР·РІСЂР°С‰Р°РµС‚ РјР°СЃСЃРёРІ РєСѓСЃРєРѕРІ Р»РёРЅРёРё. Р Р°Р·СЂС‹РІС‹ РѕР±СЂР°Р±Р°С‚С‹РІР°СЋС‚СЃСЏ РєР°Рє РѕС‚РґРµР»СЊРЅС‹Рµ РєСѓСЃРєРё.
function clipLineToTile(line, size) {
    if (!line || line.length < 2) return [];
    const result = [];
    let currentSegment = [];

    for (let i = 0; i < line.length - 1; i++) {
        const p1 = line[i];
        const p2 = line[i + 1];

        const clipped = clipSegment(p1, p2, 0, size, 0, size);
        if (clipped) {
            const [cp1, cp2] = clipped;
            if (currentSegment.length > 0) {
                const last = currentSegment[currentSegment.length - 1];
                if (Math.abs(last.x - cp1.x) < 1e-5 && Math.abs(last.y - cp1.y) < 1e-5) {
                    currentSegment.push(cp2);
                } else {
                    if (currentSegment.length >= 2) result.push(currentSegment);
                    currentSegment = [cp1, cp2];
                }
            } else {
                currentSegment = [cp1, cp2];
            }
        } else {
            if (currentSegment.length >= 2) result.push(currentSegment);
            currentSegment = [];
        }
    }
    if (currentSegment.length >= 2) result.push(currentSegment);
    return result;
}

function clipSegment(p1, p2, xmin, xmax, ymin, ymax) {
    let t0 = 0, t1 = 1;
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;

    const p = [-dx, dx, -dy, dy];
    const q = [p1.x - xmin, xmax - p1.x, p1.y - ymin, ymax - p1.y];

    for (let i = 0; i < 4; i++) {
        if (p[i] === 0) {
            if (q[i] < 0) return null;
        } else {
            const r = q[i] / p[i];
            if (p[i] < 0) {
                if (r > t1) return null;
                if (r > t0) t0 = r;
            } else {
                if (r < t0) return null;
                if (r < t1) t1 = r;
            }
        }
    }
    return [
        { x: p1.x + t0 * dx, y: p1.y + t0 * dy },
        { x: p1.x + t1 * dx, y: p1.y + t1 * dy }
    ];
}

// РћС‚СЃРµС‡РµРЅРёРµ РїРѕР»РёРіРѕРЅРѕРІ (РЎР°Р·РµСЂР»РµРЅРґР°-РҐРѕРґР¶РјР°РЅР°) - С‚РѕР»СЊРєРѕ РґР»СЏ geomType === 3.
function clipRingToTile(ring, size) {
    if (!ring || ring.length === 0) return [];
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of ring) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
    }
    if (minX >= 0 && maxX <= size && minY >= 0 && maxY <= size) return ring;

    const edges = [
        { axis: 'x', val: 0, inside: p => p.x >= 0 },
        { axis: 'x', val: size, inside: p => p.x <= size },
        { axis: 'y', val: 0, inside: p => p.y >= 0 },
        { axis: 'y', val: size, inside: p => p.y <= size }
    ];
    let output = ring;
    for (const edge of edges) {
        const input = output;
        output = [];
        if (input.length === 0) break;
        for (let i = 0; i < input.length; i++) {
            const curr = input[i];
            const prev = input[(i + input.length - 1) % input.length];
            const currInside = edge.inside(curr);
            const prevInside = edge.inside(prev);
            if (currInside) {
                if (!prevInside) output.push(intersect(prev, curr, edge));
                output.push(curr);
            } else if (prevInside) {
                output.push(intersect(prev, curr, edge));
            }
        }
    }
    return output;
}

function intersect(p1, p2, edge) {
    const axis = edge.axis, val = edge.val;
    const other = axis === 'x' ? 'y' : 'x';
    const t = (val - p1[axis]) / (p2[axis] - p1[axis]);
    const pt = { x: 0, y: 0 };
    pt[axis] = val;
    pt[other] = p1[other] + t * (p2[other] - p1[other]);
    return pt;
}

function dedupRing(ring, eps) {
    if (ring.length <= 1) return ring;
    const result = [ring[0]];
    for (let i = 1; i < ring.length; i++) {
        const prev = result[result.length - 1];
        const curr = ring[i];
        if (Math.abs(curr.x - prev.x) > eps || Math.abs(curr.z - prev.z) > eps) result.push(curr);
    }
    if (result.length > 2) {
        const first = result[0], last = result[result.length - 1];
        if (Math.abs(last.x - first.x) <= eps && Math.abs(last.z - first.z) <= eps) result.pop();
    }
    return result;
}

function ringArea(ring) {
    let area = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        area += ring[j].x * ring[i].z - ring[i].x * ring[j].z;
    }
    return area;
}

function orientRing(ring, ccw) {
    const area = ringArea(ring);
    if ((area > 0) === ccw) return ring.slice().reverse();
    return ring;
}

function isVertexOnTileBoundary(x, z, halfTileX, halfTileY, eps) {
    return Math.abs(Math.abs(x) - halfTileX) < eps ||
           Math.abs(Math.abs(z) - halfTileY) < eps;
}

function isEdgeOnTileBoundary(x1, z1, x2, z2, halfTileX, halfTileY, eps) {
    const onXPlus1  = Math.abs(x1 - halfTileX)  < eps;
    const onXMinus1 = Math.abs(x1 + halfTileX)  < eps;
    const onZPlus1  = Math.abs(z1 - halfTileY)  < eps;
    const onZMinus1 = Math.abs(z1 + halfTileY)  < eps;
    const onXPlus2  = Math.abs(x2 - halfTileX)  < eps;
    const onXMinus2 = Math.abs(x2 + halfTileX)  < eps;
    const onZPlus2  = Math.abs(z2 - halfTileY)  < eps;
    const onZMinus2 = Math.abs(z2 + halfTileY)  < eps;
    if (onXPlus1 && onXPlus2)   return true;
    if (onXMinus1 && onXMinus2) return true;
    if (onZPlus1 && onZPlus2)   return true;
    if (onZMinus1 && onZMinus2) return true;
    return false;
}

function splitRingByBoundary(ring, halfTileX, halfTileY, eps) {
    const boundaryEps = Math.max(eps, Math.min(halfTileX, halfTileY) * 1e-4);
    const n = ring.length;
    if (n < 2) return [];

    const isBoundary = (i) => {
        const p0 = ring[i];
        const p1 = ring[(i + 1) % n];
        return isEdgeOnTileBoundary(p0.x, p0.z, p1.x, p1.z, halfTileX, halfTileY, boundaryEps);
    };

    let start = -1;
    for (let i = 0; i < n; i++) {
        if (!isBoundary(i)) { start = i; break; }
    }
    if (start === -1) return [];

    const chains = [];
    let current = [ring[start]];

    for (let k = 1; k <= n; k++) {
        const i     = (start + k) % n;
        const prevI = (start + k - 1) % n;
        if (isBoundary(prevI)) {
            if (current.length >= 2) chains.push(current);
            current = [ring[i]];
        } else {
            current.push(ring[i]);
        }
    }
    if (current.length >= 2) chains.push(current);

    return chains;
}

function triangulatePolygon(outer, holes, eps) {
    if (outer.length < 3) return null;
    const cleanHoles = holes.filter(h => h.length >= 3);
    const allRings = [outer, ...cleanHoles];
    const vertices = [];
    const holeIndices = [];
    allRings.forEach((ring, idx) => {
        if (idx > 0) holeIndices.push(vertices.length / 2);
        ring.forEach(pt => vertices.push(pt.x, pt.z));
    });
    const indices = earcut(vertices, holeIndices.length > 0 ? holeIndices : null, 2);
    if (!indices || indices.length === 0) return null;

    const a = indices[0], b = indices[1], c = indices[2];
    const ax = vertices[a * 2],     az = vertices[a * 2 + 1];
    const bx = vertices[b * 2],     bz = vertices[b * 2 + 1];
    const cx = vertices[c * 2],     cz = vertices[c * 2 + 1];
    // Y-РєРѕРјРїРѕРЅРµРЅС‚Р° (Bв€’A)Г—(Cв€’A):
    const crossY = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    if (crossY < 0) {
        for (let i = 0; i < indices.length; i += 3) {
            const tmp = indices[i + 1];
            indices[i + 1] = indices[i + 2];
            indices[i + 2] = tmp;
        }
    }

    return { vertices, indices };
}

function pushTriangle(positions, normals, ax, ay, az, bx, by, bz, cx, cy, cz, nx, ny, nz) {
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const crx = uy * vz - uz * vy;
    const cry = uz * vx - ux * vz;
    const crz = ux * vy - uy * vx;
    if (crx * nx + cry * ny + crz * nz < 0) {
        positions.push(ax, ay, az, cx, cy, cz, bx, by, bz);
    } else {
        positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    }
    for (let i = 0; i < 3; i++) normals.push(nx, ny, nz);
}

/** РўРѕС‡РєР° (px,pz) РІРЅСѓС‚СЂРё РѕРґРЅРѕРіРѕ РєРѕР»СЊС†Р° [{x,z}] (even-odd РїРѕ РѕРґРЅРѕРјСѓ РєРѕР»СЊС†Сѓ). */
function pointInRingXZ(px, pz, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const xi = ring[i].x, zi = ring[i].z, xj = ring[j].x, zj = ring[j].z;
        if (((zi > pz) !== (zj > pz)) && (px < (xj - xi) * (pz - zi) / (zj - zi) + xi)) inside = !inside;
    }
    return inside;
}

function extrudeBuilding(rings, height, minHeight, eps, includeEdges, halfTileX, halfTileY) {
    if (!rings || rings.length === 0 || height <= 0) return null;
    const cleaned = rings.map(r => dedupRing(r, eps)).filter(r => r.length >= 3);
    if (cleaned.length === 0) return null;
    const checkBoundary = halfTileX > 0 && halfTileY > 0;
   const boundaryEps = Math.max(eps, Math.min(halfTileX, halfTileY) * 1e-4);
    const validRings = [];
    for (const ring of cleaned) {
        const area = ringArea(ring);
        if (Math.abs(area) < 1e-9) continue;
        validRings.push({ ring, area });
    }
    if (validRings.length === 0) return null;
    // Р”С‹СЂР° РѕРїСЂРµРґРµР»СЏРµС‚СЃСЏ Р“Р•РћРњР•РўР РР•Р™, Р° РЅРµ Р·РЅР°РєРѕРј РїР»РѕС‰Р°РґРё: РєРѕР»СЊС†Рѕ СЏРІР»СЏРµС‚СЃСЏ РґС‹СЂРѕР№,
    // РµСЃР»Рё Р»РµР¶РёС‚ РІРЅСѓС‚СЂРё РєР°РєРѕРіРѕ-Р»РёР±Рѕ РґСЂСѓРіРѕРіРѕ РєРѕР»СЊС†Р° СЌС‚РѕРіРѕ Р¶Рµ Р·РґР°РЅРёСЏ. Р—РЅР°Рє РІ
    // РґР°РЅРЅС‹С… РЅРµРЅР°РґС‘Р¶РµРЅ: Сѓ С‡Р°СЃС‚Рё Р·РґР°РЅРёР№ РґС‹СЂР° РёРјРµРµС‚ С‚РѕС‚ Р¶Рµ Р·РЅР°Рє, С‡С‚Рѕ РєРѕРЅС‚СѓСЂ, Рё
    // С‚РѕРіРґР° РµС‘ РѕС€РёР±РѕС‡РЅРѕ РїСЂРёРЅРёРјР°Р»Рё Р·Р° РѕС‚РґРµР»СЊРЅРѕРµ Р·РґР°РЅРёРµ СЃРѕ СЃРІРѕРµР№ РєСЂС‹С€РµР№.
    const insideRing = (inner, outer) => {
        for (const p of inner.ring) {
            if (!pointInRingXZ(p.x, p.z, outer.ring)) return false;
        }
        return true;
    };
    const polygons = [];
    const holeOf = new Array(validRings.length).fill(-1);
    for (let i = 0; i < validRings.length; i++) {
        // РљР°РЅРґРёРґР°С‚-РєРѕРЅС‚РµР№РЅРµСЂ: РєРѕР»СЊС†Рѕ, РІРЅСѓС‚СЂРё РєРѕС‚РѕСЂРѕРіРѕ Р»РµР¶РёС‚ i Рё РєРѕС‚РѕСЂРѕРµ РЅРµ СЏРІР»СЏРµС‚СЃСЏ РґС‹СЂРѕР№.
        let parent = -1, parentArea = Infinity;
        for (let j = 0; j < validRings.length; j++) {
            if (j === i) continue;
            if (Math.abs(validRings[j].area) <= Math.abs(validRings[i].area)) continue;
            if (!insideRing(validRings[i], validRings[j])) continue;
            if (Math.abs(validRings[j].area) < parentArea) { parent = j; parentArea = Math.abs(validRings[j].area); }
        }
        holeOf[i] = parent;
    }
    // РљРѕРЅС‚СѓСЂ вЂ” РєРѕР»СЊС†Рѕ Р±РµР· СЂРѕРґРёС‚РµР»СЏ; РґС‹СЂР° вЂ” РєРѕР»СЊС†Рѕ СЃ СЂРѕРґРёС‚РµР»РµРј.
    // Р”С‹СЂС‹ РѕРґРЅРѕРіРѕ СѓСЂРѕРІРЅСЏ РІР»РѕР¶РµРЅРЅРѕСЃС‚Рё (СЂРѕРґРёС‚РµР»СЊ СЃР°Рј вЂ” РґС‹СЂР°) РѕС‚РЅРѕСЃРёРј Рє СЃРІРѕРµРјСѓ РІРЅРµС€РЅРµРјСѓ РєРѕРЅС‚СѓСЂСѓ.
    const outerIdx = [];
    for (let i = 0; i < validRings.length; i++) if (holeOf[i] === -1) outerIdx.push(i);
    for (const oi of outerIdx) polygons.push({ outer: validRings[oi].ring, holes: [] });
    for (let i = 0; i < validRings.length; i++) {
        if (holeOf[i] === -1) continue;
        // РїРѕРґРЅРёРјР°РµРј РґРѕ Р±Р»РёР¶Р°Р№С€РµРіРѕ РІРЅРµС€РЅРµРіРѕ РєРѕРЅС‚СѓСЂР°
        let p = holeOf[i];
        while (p !== -1 && holeOf[p] !== -1) p = holeOf[p];
        if (p === -1) continue;
        const target = polygons[outerIdx.indexOf(p)];
        if (target) target.holes.push(validRings[i].ring);
    }
    if (polygons.length === 0) return null;
    const positions = [];
    const normals = [];
    const edges = [];
    // РњРµС‚Р°РґР°РЅРЅС‹Рµ РіСЂР°РЅРµР№: РѕРґРЅР° Р·Р°РїРёСЃСЊ РЅР° С‚СЂРµСѓРіРѕР»СЊРЅРёРє, РІ С‚РѕРј Р¶Рµ РїРѕСЂСЏРґРєРµ, С‡С‚Рѕ Рё positions.
    // kind: 'roof' | 'floor' | 'wall'; ringIndex вЂ” РЅРѕРјРµСЂ РєРѕР»СЊС†Р° (0 вЂ” РІРЅРµС€РЅРёР№ РєРѕРЅС‚СѓСЂ,
    // РґР°Р»СЊС€Рµ РґС‹СЂС‹); segment вЂ” РЅРѕРјРµСЂ СЂРµР±СЂР° РєРѕР»СЊС†Р° (РґР»СЏ СЃС‚РµРЅ); polyIndex вЂ” РЅРѕРјРµСЂ РїРѕР»РёРіРѕРЅР° Р·РґР°РЅРёСЏ.
    const faces = [];
    const sharpCos = Math.cos(15 * Math.PI / 180);
    for (let pi = 0; pi < polygons.length; pi++) {
        const poly = polygons[pi];
        const outer = orientRing(poly.outer, false);
        const holes = poly.holes.map(h => orientRing(h, true));
        const triData = triangulatePolygon(outer, holes, eps);
        if (!triData) continue;
        const vertices = triData.vertices;
        const indices = triData.indices;
        for (let i = 0; i < indices.length; i += 3) {
            const a = indices[i], b = indices[i + 1], c = indices[i + 2];
            const ax = vertices[a * 2], az = vertices[a * 2 + 1];
            const bx = vertices[b * 2], bz = vertices[b * 2 + 1];
            const cx = vertices[c * 2], cz = vertices[c * 2 + 1];
            pushTriangle(positions, normals,
                ax, height, az, bx, height, bz, cx, height, cz, 0, 1, 0);
            faces.push({ kind: 'roof', polyIndex: pi, ringIndex: -1, segment: -1 });
        }
        if (minHeight > 0) {
            for (let i = 0; i < indices.length; i += 3) {
                const a = indices[i], b = indices[i + 1], c = indices[i + 2];
                const ax = vertices[a * 2], az = vertices[a * 2 + 1];
                const bx = vertices[b * 2], bz = vertices[b * 2 + 1];
                const cx = vertices[c * 2], cz = vertices[c * 2 + 1];
                pushTriangle(positions, normals,
                    ax, minHeight, az, bx, minHeight, bz, cx, minHeight, cz, 0, -1, 0);
                faces.push({ kind: 'floor', polyIndex: pi, ringIndex: -1, segment: -1 });
            }
        }
        const rings = [outer, ...holes];
        for (let ri = 0; ri < rings.length; ri++) {
            const ring = rings[ri];
            const n = ring.length;
            for (let i = 0; i < n; i++) {
                const p0 = ring[i];
                const p1 = ring[(i + 1) % n];
                const dx = p1.x - p0.x;
                const dz = p1.z - p0.z;
                const len = Math.hypot(dx, dz);
                if (len < eps) continue;
                const nx = dz / len;
                const nz = -dx / len;
                const onBoundary = checkBoundary &&
        isEdgeOnTileBoundary(p0.x, p0.z, p1.x, p1.z, halfTileX, halfTileY, boundaryEps);
                if (!onBoundary) {
                    pushTriangle(positions, normals,
                        p0.x, minHeight, p0.z, p1.x, minHeight, p1.z,
                        p1.x, height, p1.z, nx, 0, nz);
                    faces.push({ kind: 'wall', polyIndex: pi, ringIndex: ri, segment: i });
                    pushTriangle(positions, normals,
                        p0.x, minHeight, p0.z, p1.x, height, p1.z,
                        p0.x, height, p0.z, nx, 0, nz);
                    faces.push({ kind: 'wall', polyIndex: pi, ringIndex: ri, segment: i });
                }
                if (includeEdges) {
                    if (!onBoundary) {
                        edges.push(p0.x, height, p0.z, p1.x, height, p1.z);
                        if (minHeight > 0) edges.push(p0.x, minHeight, p0.z, p1.x, minHeight, p1.z);
                    }
                    const p2 = ring[(i + 2) % n];
                    const dx2 = p2.x - p1.x;
                    const dz2 = p2.z - p1.z;
                    const len2 = Math.hypot(dx2, dz2);
                    if (len2 > eps && (dx * dx2 + dz * dz2) / (len * len2) < sharpCos) {
                         const cornerOnBoundary = checkBoundary &&
        isVertexOnTileBoundary(p1.x, p1.z, halfTileX, halfTileY, boundaryEps);
                        if (!cornerOnBoundary) edges.push(p1.x, minHeight, p1.z, p1.x, height, p1.z);
                    }
                }
            }
        }
    }
    if (positions.length === 0) return null;
    return {
        positions: new Float32Array(positions),
        normals: new Float32Array(normals),
        edgePositions: (includeEdges && edges.length) ? new Float32Array(edges) : null,
        faces,
    };
}

/**
 * РЈСЃС‚СЂР°РЅРµРЅРёРµ СЃРѕРІРїР°РґР°СЋС‰РёС… РіСЂР°РЅРµР№ Р·РґР°РЅРёР№ РѕРґРЅРѕРіРѕ С‚Р°Р№Р»Р°.
 * mode:
 *  - 'none'           вЂ” РЅРёС‡РµРіРѕ РЅРµ РґРµР»Р°С‚СЊ;
 *  - 'normalOffset'   вЂ” СЃС‚РµРЅС‹ Рё РєСЂС‹С€Рё РєР°Р¶РґРѕРіРѕ Р·РґР°РЅРёСЏ СЃРґРІРёРіР°СЋС‚СЃСЏ РїРѕ РЅРѕСЂРјР°Р»Рё РЅР° 0.05 Рј
 *                       РЅР°СЂСѓР¶Сѓ (РґСѓР±Р»Рё РїРµСЂРµСЃС‚Р°СЋС‚ Р±РѕСЂРѕС‚СЊСЃСЏ Р·Р° РїРёРєСЃРµР»СЊ, РіРµРѕРјРµС‚СЂРёСЏ РЅРµ СѓРґР°Р»СЏРµС‚СЃСЏ);
 *  - 'priorityHeight' вЂ” СЃС‚РµРЅР° Р±РѕР»РµРµ РЅРёР·РєРѕРіРѕ Р·РґР°РЅРёСЏ СѓРґР°Р»СЏРµС‚СЃСЏ С‚Р°Рј, РіРґРµ РѕРЅР° Р»РµР¶РёС‚
 *                       РІ РѕРґРЅРѕР№ Р»РёРЅРёРё СЃ Р±РѕР»РµРµ РІС‹СЃРѕРєРѕР№ СЃС‚РµРЅРѕР№ Рё РїРµСЂРµРєСЂС‹РІР°РµС‚СЃСЏ СЃ РЅРµР№;
 *  - 'clip'           вЂ” РЅРµ СЂРµР°Р»РёР·РѕРІР°РЅРѕ: С‚СЂРµР±СѓРµС‚ РіРµРѕРјРµС‚СЂРёС‡РµСЃРєРѕРіРѕ РѕС‚СЃРµС‡РµРЅРёСЏ; СЂРµР¶РёРј
 *                       СЃРµР№С‡Р°СЃ РІРµРґС‘С‚ СЃРµР±СЏ РєР°Рє 'none' Рё РѕС‚РјРµС‡РµРЅ РІ СЂРµР·СѓР»СЊС‚Р°С‚Рµ.
 * Р Р°Р±РѕС‚Р°РµС‚ РїРѕ С‚СЂРµСѓРіРѕР»СЊРЅРёРєР°Рј: РєР°Р¶РґС‹Р№ С‚СЂРµСѓРіРѕР»СЊРЅРёРє РЅРµСЃС‘С‚ face/origin РёР· extrudeBuilding.
 */
/**
 * РџРѕРёСЃРє СЃРѕРІРїР°РґР°СЋС‰РёС… СЃС‚РµРЅ Рё РёС… СѓРґР°Р»РµРЅРёРµ РїРѕ РґРІСѓРј РїРѕСЂРѕРіР°Рј (СѓРїСЂР°РІР»СЏСЋС‚СЃСЏ СЃР»Р°Р№РґРµСЂР°РјРё):
 *  - matchTol  вЂ” В«С‡СѓРІСЃС‚РІРёС‚РµР»СЊРЅРѕСЃС‚СЊ СЃРѕРІРїР°РґРµРЅРёСЏВ»: РґРѕРїСѓСЃРє (РІ С‚Р°Р№Р»РѕРІС‹С… РµРґРёРЅРёС†Р°С…) РїРѕ
 *                СЂР°СЃСЃС‚РѕСЏРЅРёСЋ РјРµР¶РґСѓ РѕС‚СЂРµР·РєР°РјРё СЃС‚РµРЅ; РІС‹С€Рµ вЂ” С‡Р°С‰Рµ СЃС‡РёС‚Р°РµРј СЃРѕРІРїР°РІС€РёРјРё.
 *                РЎРѕРІРїР°РІС€РёРµ СЃС‚РµРЅС‹ РїРѕРјРµС‡Р°СЋС‚СЃСЏ РІ b.matched (РёРЅРґРµРєСЃС‹ С‚СЂРµСѓРіРѕР»СЊРЅРёРєРѕРІ).
 *  - removeTol вЂ” СЃРґРІРёРі РїСЂРѕР±Р»РµРјРЅРѕР№ РіРµРѕРјРµС‚СЂРёРё РїРѕ РЅРѕСЂРјР°Р»Рё РІ РјРµС‚СЂР°С…: РІ РєР°Р¶РґРѕР№ РіСЂСѓРїРїРµ
 *                РїРµСЂРµСЃРµРєР°СЋС‰РёС…СЃСЏ РіСЂР°РЅРµР№ СЃР°РјР°СЏ РєСЂСѓРїРЅР°СЏ РѕСЃС‚Р°С‘С‚СЃСЏ, РѕСЃС‚Р°Р»СЊРЅС‹Рµ
 *                СЃРґРІРёРіР°СЋС‚СЃСЏ РЅР°СЂСѓР¶Сѓ РїРѕ РЅРѕСЂРјР°Р»Рё РЅР° СЌС‚Рѕ Р·РЅР°С‡РµРЅРёРµ.
 * РџРѕСЂРѕРіРё 0 РѕС‚РєР»СЋС‡Р°СЋС‚ СЃРѕРѕС‚РІРµС‚СЃС‚РІСѓСЋС‰РёР№ С€Р°Рі.
 */
function createLinePositions(rings) {
    const pts = [];
    for (const ring of rings) {
        if (!ring || ring.length < 2) continue;
        for (const pt of ring) pts.push(pt.x, 0, pt.z);
        pts.push(NaN, NaN, NaN);
    }
    while (pts.length > 0 && isNaN(pts[pts.length - 1])) pts.pop();
    return pts.length >= 6 ? new Float32Array(pts) : null;
}

function mergePolygonGeometries(geos) {
    if (geos.length === 1) return geos[0];
    const allPos = [];
    const allIdx = [];
    let offset = 0;
    for (const geo of geos) {
        const positions = geo.positions;
        const indices = geo.indices;
        for (let i = 0; i < positions.length; i++) allPos.push(positions[i]);
        for (let i = 0; i < indices.length; i++) allIdx.push(indices[i] + offset);
        offset += positions.length / 3;
    }
    return {
        positions: new Float32Array(allPos),
        indices: new Uint32Array(allIdx)
    };
}

function computePointScale(z) {
    if (z <= 14) return 1.0;
    return 1.0 + (z - 14) * 0.25;
}

function blendWithBackground(color, opacity) {
    if (opacity >= 1) return color;
    if (opacity <= 0) return 0xffffff;
    const r = (color >> 16) & 0xff;
    const g = (color >> 8) & 0xff;
    const b = color & 0xff;
    const br = Math.round(r * opacity + 255 * (1 - opacity));
    const bg = Math.round(g * opacity + 255 * (1 - opacity));
    const bb = Math.round(b * opacity + 255 * (1 - opacity));
    return (br << 16) | (bg << 8) | bb;
}

// в•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђ
// IDENTIFY
// в•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђ

function identifyAt(tile, z, x, y, tileSizeX, tileSizeY, localX, localZ,
                    tolerance, styleZoom, visibleLayers, invisibleLayers) {
    const zoom = styleZoom ?? z;
    const tol  = tolerance || Math.min(tileSizeX, tileSizeY) * 0.005;
    const tolSq = tol * tol;
    const results = [];

    // в”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђ
    // 1. Р“СЂСѓРїРїРёСЂСѓРµРј РІРёРґРёРјС‹Рµ СЃС‚РёР»Рё РїРѕ sourceLayer.
    //    Р¤РёР»СЊС‚СЂ visible/invisible РїСЂРёРјРµРЅСЏРµРј Р·РґРµСЃСЊ вЂ” РґРѕ РѕР±С…РѕРґР° С„РёС‡.
    //    РћРґРёРЅ sourceLayer в†’ РјР°СЃСЃРёРІ СЃС‚РёР»РµР№, РєРѕС‚РѕСЂС‹Рµ РЅР° РЅРµРіРѕ СЃСЃС‹Р»Р°СЋС‚СЃСЏ.
    // в”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђ
    const stylesByLayer = new Map();
    for (const styleName in workerStyles) {
        const layerStyle = workerStyles[styleName];
        if (!layerStyle) continue;

        const srcName = layerStyle.sourceLayer || styleName;
        if (visibleLayers && !visibleLayers.includes(styleName) && !visibleLayers.includes(srcName)) continue;
        if (invisibleLayers && (invisibleLayers.includes(styleName) || invisibleLayers.includes(srcName))) continue;

        let list = stylesByLayer.get(srcName);
        if (!list) { list = []; stylesByLayer.set(srcName, list); }
        list.push({ styleName, layerStyle });
    }

    // в”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђ
    // 2. РћРґРёРЅ РїСЂРѕС…РѕРґ РїРѕ С„РёС‡Р°Рј РєР°Р¶РґРѕРіРѕ sourceLayer.
    //    Р“РµРѕРјРµС‚СЂРёСЏ РіСЂСѓР·РёС‚СЃСЏ Рё С‚СЂР°РЅСЃС„РѕСЂРјРёСЂСѓРµС‚СЃСЏ РІ world-РєРѕРѕСЂРґРёРЅР°С‚С‹
    //    Р РћР’РќРћ РћР”РРќ Р РђР— РЅР° С„РёС‡Сѓ, РЅРµР·Р°РІРёСЃРёРјРѕ РѕС‚ РєРѕР»РёС‡РµСЃС‚РІР° СЃС‚РёР»РµР№.
    // в”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђ
    for (const [srcName, styles] of stylesByLayer) {
        const layer = tile.layers[srcName];
        if (!layer) continue;

        for (let i = 0; i < layer.length; i++) {
            const feature = layer.feature(i);
            const geomType = feature.type;
            const geom = feature.loadGeometry();

            // 3. Hit-test вЂ” С‚РѕР¶Рµ РѕРґРёРЅ СЂР°Р· РЅР° С„РёС‡Сѓ.
            let hit = false;
            let minDistSq = Infinity;

            if (geomType === 1) {
                const pt = geom[0] && geom[0][0];
                if (pt) {
                    const fx = (pt.x / 4095 - 0.5) * tileSizeX;
                    const fz = (pt.y / 4095 - 0.5) * tileSizeY;
                    const d2 = (fx - localX) * (fx - localX) + (fz - localZ) * (fz - localZ);
                    if (d2 < tolSq) { hit = true; minDistSq = d2; }
                }
            } else if (geomType === 2) {
                for (const ring of geom) {
                    for (let k = 0; k < ring.length - 1; k++) {
                        const ax = (ring[k].x   / 4095 - 0.5) * tileSizeX;
                        const az = (ring[k].y   / 4095 - 0.5) * tileSizeY;
                        const bx = (ring[k+1].x / 4095 - 0.5) * tileSizeX;
                        const bz = (ring[k+1].y / 4095 - 0.5) * tileSizeY;
                        const d2 = pointSegDistSq(localX, localZ, ax, az, bx, bz);
                        if (d2 < tolSq && d2 < minDistSq) { hit = true; minDistSq = d2; }
                    }
                }
            } else if (geomType === 3) {
                const rings2d = geom.map(ring => ring.map(p => ({
                    x: (p.x / 4095 - 0.5) * tileSizeX,
                    z: (p.y / 4095 - 0.5) * tileSizeY,
                })));
                if (pointInPolygonRings({ x: localX, z: localZ }, rings2d)) {
                    hit = true;
                    minDistSq = 0;
                }
            }

            if (!hit) continue;

            // 4. РћР±С‰РёРµ РґР»СЏ РІСЃРµС… СЃС‚РёР»РµР№ РґР°РЅРЅС‹Рµ вЂ” СЃС‡РёС‚Р°РµРј РѕРґРёРЅ СЂР°Р·.
            const props    = feature.properties || {};
            const distance = Math.sqrt(minDistSq);
            const typeStr  = geomType === 1 ? 'Point'
                           : geomType === 2 ? 'LineString'
                           : 'Polygon';

            // 5. Р Р°Р·РјРЅРѕР¶Р°РµРј СЂРµР·СѓР»СЊС‚Р°С‚ РЅР° РєР°Р¶РґС‹Р№ СЃС‚РёР»СЊ, СЃСЃС‹Р»Р°СЋС‰РёР№СЃСЏ РЅР° СЃР»РѕР№.
            //    filterPass СЃС‡РёС‚Р°РµС‚СЃСЏ per-style (Сѓ РєР°Р¶РґРѕРіРѕ СЃРІРѕР№ filter),
            //    РЅРѕ РќР• РіРµР№С‚РёС‚ РІРєР»СЋС‡РµРЅРёРµ вЂ” СЃРѕС…СЂР°РЅРµРЅРѕ РёСЃС…РѕРґРЅРѕРµ РїРѕРІРµРґРµРЅРёРµ
            //    (РїРѕР»Рµ РЅСѓР¶РЅРѕ РґР»СЏ РґРёР°РіРЅРѕСЃС‚РёРєРё; РїРѕР»СЊР·РѕРІР°С‚РµР»СЊ СЂРµС€Р°РµС‚ СЃР°Рј).
            for (const { styleName, layerStyle } of styles) {
                const filterPass = layerStyle.filter
                    ? resolveFilter(layerStyle.filter, feature)
                    : true;

                results.push({
                    layer: styleName,          // РёРјСЏ СЃС‚РёР»СЏ
                    sourceLayer: srcName,      // РёСЃС…РѕРґРЅРѕРµ РёРјСЏ С‚Р°Р№Р»-СЃР»РѕСЏ (РґР»СЏ РґРёР°РіРЅРѕСЃС‚РёРєРё)
                    type: typeStr,
                    featureIndex: i,
                    featureId: feature.id,
                    distance,
                    filterPass,
                    style: snapshotStyle(layerStyle, props, zoom, geomType),
                    renderOrder: LAYER_RENDER_ORDER[styleName] !== undefined
                        ? LAYER_RENDER_ORDER[styleName] : null,
                    properties: props,
                });
            }
        }
    }

    results.sort((a, b) => a.distance - b.distance);
    return { tile: { z, x, y }, features: results };
}

function pointSegDistSq(px, pz, ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az;
    const lenSq = dx * dx + dz * dz;
    if (lenSq < 1e-12) return (px - ax) * (px - ax) + (pz - az) * (pz - az);
    let t = ((px - ax) * dx + (pz - az) * dz) / lenSq;
    if (t < 0) t = 0; else if (t > 1) t = 1;
    const qx = ax + t * dx, qz = az + t * dz;
    return (px - qx) * (px - qx) + (pz - qz) * (pz - qz);
}

function pointInPolygonRings(pt, rings) {
    let inside = false;
    for (const ring of rings) {
        if (ring.length < 3) continue;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const xi = ring[i].x, zi = ring[i].z;
            const xj = ring[j].x, zj = ring[j].z;
            if (((zi > pt.z) !== (zj > pt.z)) &&
                (pt.x < (xj - xi) * (pt.z - zi) / (zj - zi) + xi)) {
                inside = !inside;
            }
        }
    }
    return inside;
}

function snapshotStyle(layerStyle, props, zoom, geomType) {
    if (!layerStyle) return null;
    const keys = [
        'color', 'opacity', 'stroke', 'width', 'dash', 'radius', 'height', 'base',
        'textColor', 'fontSize', 'fontFamily', 'fontWeight', 'textShadow',
        'textOffset', 'textAlign', 'textVerticalAlign', 'textPriority',
        'textZoomMin', 'textZoomMax', 'textPlacement', 'textTransform',
        'fontStyle', 'textFontStyle', 'textLetterSpacing', 'textMinSegmentLength'
    ];
    const out = {};
    for (const k of keys) {
        if (layerStyle[k] === undefined) continue;
        const v = resolveValue(layerStyle[k], props, zoom, geomType);
        if ((k === 'color' || k === 'stroke') && typeof v === 'number') {
            out[k] = '#' + v.toString(16).padStart(6, '0');
        } else {
            out[k] = v;
        }
    }
    return out;
}

// в•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђ
// EXCLUSION AREAS
// в•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђ

function pointInPolygon(pt, polygon) {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const xi = polygon[i].x, zi = polygon[i].z;
        const xj = polygon[j].x, zj = polygon[j].z;
        if (((zi > pt.z) !== (zj > pt.z)) &&
            (pt.x < (xj - xi) * (pt.z - zi) / (zj - zi) + xi)) {
            inside = !inside;
        }
    }
    return inside;
}

function segmentsIntersect(a, b, c, d) {
    function ccw(p, q, r) {
        return (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x);
    }
    const d1 = ccw(c, d, a);
    const d2 = ccw(c, d, b);
    const d3 = ccw(a, b, c);
    const d4 = ccw(a, b, d);
    if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
        ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
    return false;
}

function polygonIntersectsAny(rings, exclusionPolygons) {
    for (const ring of rings) {
        for (const pt of ring) {
            for (const exPoly of exclusionPolygons) {
                if (pointInPolygon(pt, exPoly)) return true;
            }
        }
        for (let i = 0; i < ring.length; i++) {
            const a = ring[i];
            const b = ring[(i + 1) % ring.length];
            for (const exPoly of exclusionPolygons) {
                for (let j = 0; j < exPoly.length; j++) {
                    const c = exPoly[j];
                    const d = exPoly[(j + 1) % exPoly.length];
                    if (segmentsIntersect(a, b, c, d)) return true;
                }
            }
        }
    }
    return false;
}

function lineIntersectsAny(lineRings, exclusionPolygons) {
    for (const line of lineRings) {
        if (line.length < 2) continue;
        for (let i = 0; i < line.length - 1; i++) {
            const a = line[i];
            const b = line[i + 1];
            for (const exPoly of exclusionPolygons) {
                if (pointInPolygon(a, exPoly) || pointInPolygon(b, exPoly)) return true;
            }
            for (const exPoly of exclusionPolygons) {
                for (let j = 0; j < exPoly.length; j++) {
                    const c = exPoly[j];
                    const d = exPoly[(j + 1) % exPoly.length];
                    if (segmentsIntersect(a, b, c, d)) return true;
                }
            }
        }
    }
    return false;
}

// в•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђ
// РћР‘Р РђР‘РћРўРљРђ РўРђР™Р›Рђ
// в•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђ


function subdivideLineSegments(positions, maxSegLen) {
    const maxLenSq = maxSegLen * maxSegLen;
    const result = [];
    // positions вЂ” СЌС‚Рѕ РїР»РѕСЃРєРёР№ РјР°СЃСЃРёРІ [x, y, z, x, y, z, ...], РіРґРµ РєР°Р¶РґР°СЏ РїР°СЂР° С‚РѕС‡РµРє РѕР±СЂР°Р·СѓРµС‚ СЃРµРіРјРµРЅС‚
    for (let i = 0; i < positions.length; i += 6) {
        const ax = positions[i], ay = positions[i+1], az = positions[i+2];
        const bx = positions[i+3], by = positions[i+4], bz = positions[i+5];
        const dx = bx - ax, dy = by - ay, dz = bz - az;
        const lenSq = dx * dx + dz * dz;
        
        if (lenSq <= maxLenSq) {
            result.push(ax, ay, az, bx, by, bz);
            continue;
        }
        const nSub = Math.ceil(Math.sqrt(lenSq) / maxSegLen);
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
}

function subdivideLinePositions(positions, maxSegLen) {
    const maxLenSq = maxSegLen * maxSegLen;
    const result = [];
    let havePrev = false;
    let px = 0, py = 0, pz = 0;

    for (let i = 0; i < positions.length; i += 3) {
        const x = positions[i], y = positions[i + 1], z = positions[i + 2];
        
        // Р’РѕСЃСЃС‚Р°РЅР°РІР»РёРІР°РµРј СЂР°Р·РґРµР»РёС‚РµР»СЊ РјРµР¶РґСѓ Р»РёРЅРёСЏРјРё
        if (Number.isNaN(x)) {
            if (havePrev) result.push(NaN, NaN, NaN);
            havePrev = false;
            continue;
        }

        if (havePrev) {
            const dx = x - px, dy = y - py, dz = z - pz;
            const lenSq = dx * dx + dz * dz;
            
            if (lenSq > maxLenSq) {
                const nSub = Math.ceil(Math.sqrt(lenSq) / maxSegLen);
                for (let k = 1; k < nSub; k++) {
                    const t = k / nSub;
                    result.push(px + dx * t, py + dy * t, pz + dz * t);
                }
            }
        }
        result.push(x, y, z);
        px = x; py = y; pz = z; havePrev = true;
    }

    return new Float32Array(result);
}

function subdivideFillGeometry(positions, indices, maxSegLen) {
    const maxLenSq = maxSegLen * maxSegLen;
    const pos = Array.from(positions);
    let idx = Array.from(indices);
    const midpoints = new Map();

    const getMidpoint = (a, b) => {
       const key = a < b ? a + ',' + b : b + ',' + a;
        const hit = midpoints.get(key);
        if (hit !== undefined) return hit;
        
        const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
        const bx = pos[b * 3], by = pos[b * 3 + 1], bz = pos[b * 3 + 2];
        const newIndex = pos.length / 3;
        pos.push((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
        midpoints.set(key, newIndex);
        return newIndex;
    };

    let iter = 0;
    let changed = true;
    // РћРіСЂР°РЅРёС‡РёРІР°РµРј 3 РёС‚РµСЂР°С†РёСЏРјРё, С‡С‚РѕР±С‹ РЅРµ СЂР°Р·РґСѓРІР°С‚СЊ РіРµРѕРјРµС‚СЂРёСЋ.
    // 3 РёС‚РµСЂР°С†РёРё = РјР°РєСЃРёРјСѓРј 64 С‚СЂРµСѓРіРѕР»СЊРЅРёРєР° РЅР° РёСЃС…РѕРґРЅС‹Р№.
    while (changed && iter < 3) {
        changed = false;
        const newIdx = [];
        for (let i = 0; i < idx.length; i += 3) {
            const a = idx[i], b = idx[i + 1], c = idx[i + 2];
            
            const abSq = (pos[a * 3] - pos[b * 3]) ** 2 + (pos[a * 3 + 2] - pos[b * 3 + 2]) ** 2;
            const bcSq = (pos[b * 3] - pos[c * 3]) ** 2 + (pos[b * 3 + 2] - pos[c * 3 + 2]) ** 2;
            const caSq = (pos[c * 3] - pos[a * 3]) ** 2 + (pos[c * 3 + 2] - pos[a * 3 + 2]) ** 2;

            if (abSq > maxLenSq || bcSq > maxLenSq || caSq > maxLenSq) {
                changed = true;
                const mAB = getMidpoint(a, b);
                const mBC = getMidpoint(b, c);
                const mCA = getMidpoint(c, a);
                newIdx.push(
                    a, mAB, mCA,
                    mAB, b, mBC,
                    mCA, mBC, c,
                    mAB, mBC, mCA
                );
            } else {
                newIdx.push(a, b, c);
            }
        }
        idx = newIdx;
        iter++;
    }

    return {
        positions: new Float32Array(pos),
        indices: new Uint32Array(idx)
    };
}

// в•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђ
// Р“Р›РћР‘РЈРЎ: СЃС„РµСЂРёР·Р°С†РёСЏ РіРµРѕРјРµС‚СЂРёРё С‚Р°Р№Р»Р°
// в•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђ
// Р“РµРѕРјРµС‚СЂРёСЏ СЃС‚СЂРѕРёС‚СЃСЏ РїР»РѕСЃРєРѕР№ (tile-local, earcut Рё С‚.Рґ. вЂ” С‚РѕРїРѕР»РѕРіРёСЏ РЅРµ РјРµРЅСЏРµС‚СЃСЏ),
// Р·Р°С‚РµРј РЅР° РІС‹С…РѕРґРµ РћР”РРќ РїСЂРѕС…РѕРґ РїРµСЂРµРІРѕРґРёС‚ РєР°Р¶РґСѓСЋ РІРµСЂС€РёРЅСѓ РЅР° СЌР»Р»РёРїСЃРѕРёРґ:
//   lon/lat в†ђ РѕР±СЂР°С‚РЅР°СЏ Web Mercator (tile-CRS), РІС‹СЃРѕС‚Р° h вЂ” РїРѕ РјРµСЃС‚Сѓ РІРµСЂС€РёРЅС‹,
//   world = (X, Z, -Y) РєР°Рє РІ WorldSurface.position (РїСЂР°РІРѕСЃС‚РѕСЂРѕРЅРЅСЏСЏ С‚СЂРѕР№РєР°).
// Р¦РµРЅС‚СЂ С‚Р°Р№Р»Р° РІС‹С‡РёС‚Р°РµС‚СЃСЏ Р·РґРµСЃСЊ Р¶Рµ (float32-С‚РѕС‡РЅРѕСЃС‚СЊ); СЂРµР·СѓР»СЊС‚Р°С‚ вЂ” РІ
// group.position, РєР°Рє Рё Сѓ РїР»РѕСЃРєРѕРіРѕ/РґРµС„РѕСЂРјРёСЂРѕРІР°РЅРЅРѕРіРѕ РїСѓС‚Рё.

const GLOBE_DEG = Math.PI / 180;

/**
 * РџР°СЂР°РјРµС‚СЂС‹ globe-СЂРµР¶РёРјР°, РїРµСЂРµРґР°РЅРЅС‹Рµ РёР· РіР»Р°РІРЅРѕРіРѕ РїРѕС‚РѕРєР°.
 * @param {{a:number,e2:number,halfX:number,halfY:number,maxLatDeg:number|null}} g
 */
function makeGlobeContext(g, z, x, y, tileSizeX, tileSizeY) {
    const n = 1 << z;
    // Mercator: lon = XВ·(180/halfX); lat = atan(sinh(YВ·ПЂ/halfY)) (Y вЂ” СЃРµРІРµСЂ, +).
    // Р’ tile-CRS world-Z = -projY, РїРѕСЌС‚РѕРјСѓ projY = -worldZ (СЃРј. processTile).
    const lonScale = 180 / g.halfX;
    const yScale = Math.PI / g.halfY;
    // Р“СЂР°РЅРёС†Р° РїРѕР»СЏСЂРЅРѕРіРѕ СЂСЏРґР° РІ world-Z (РІРµСЂС…РЅРёР№ СЂСЏРґ y=0 в†’ projY = +halfY).
    // РўРѕС‡РєРё СЂРѕРІРЅРѕ РЅР° СЌС‚РѕР№ РіСЂР°РЅРёС†Рµ (Рё РґР°Р»СЊС€Рµ Р·Р° РЅРµР№) РїРѕР»СѓС‡Р°СЋС‚ С€РёСЂРѕС‚Сѓ В±90.
    const edgeN = (g.extendN ? (-g.halfY) : null);   // wz РїСЂРё projY = halfY
    const edgeS = (g.extendS ? (g.halfY) : null);    // wz РїСЂРё projY = -halfY
    return {
        a: g.a, e2: g.e2,
        halfX: g.halfX, halfY: g.halfY,
        maxLatDeg: g.maxLatDeg ?? 85.05112878,
        lonScale, yScale,
        extendN: !!g.extendN, extendS: !!g.extendS,
        edgeN, edgeS,
        n, tileSizeX, tileSizeY,
    };
}

/** tile-CRS world (wx, wz) в†’ lon/lat (РіСЂР°РґСѓСЃС‹). Р’РѕР·РІСЂР°С‰Р°РµС‚ false РІРЅРµ РґРѕРјРµРЅР°. */
function globeLonLat(ctx, wx, wz, out) {
    const lon = wx * ctx.lonScale;
    const projY = -wz;
    let lat = Math.atan(Math.sinh(projY * ctx.yScale)) / GLOBE_DEG;
    // РЁРёСЂРѕС‚Сѓ РєР»Р°РјРїРёРј РЅР° maxLatDeg. РџРѕР»СЋСЃРЅР°СЏ РІРµСЂС€РёРЅР° (extendFillToPoles)
    // СЃС‚Р°РІРёС‚СЃСЏ РѕС‚РґРµР»СЊРЅРѕ Рё РїРѕРїР°РґР°РµС‚ РІ lat=В±90 С‡РµСЂРµР· СЃРІРѕСЋ РїР»РѕСЃРєСѓСЋ С‚РѕС‡РєСѓ.
    const m = ctx.maxLatDeg;
    if (lat > m) lat = m; else if (lat < -m) lat = -m;
    const tol = ctx.tileSizeY ? ctx.tileSizeY * 1e-3 : 1e-6;
    if (ctx.extendN && Math.abs(wz - ctx.edgeN) < tol) lat = 90;
    else if (ctx.extendS && Math.abs(wz - ctx.edgeS) < tol) lat = -90;
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return false;
    out[0] = lon; out[1] = lat;
    return true;
}

/**
 * РџРµСЂРµРІРѕРґ (lon, lat, h) РІ world-РєРѕРѕСЂРґРёРЅР°С‚С‹ РіР»РѕР±СѓСЃР° (Р±РµР· СЃРјРµС‰РµРЅРёСЏ С†РµРЅС‚СЂР°).
 * РћСЃРё: X=ECEF.X, Y=ECEF.Z, Z=-ECEF.Y вЂ” СЂРѕРІРЅРѕ РєР°Рє WorldSurface.position.
 */
function globePoint(ctx, lon, lat, h, out, off) {
    const latR = lat * GLOBE_DEG, lonR = lon * GLOBE_DEG;
    const sinLat = Math.sin(latR), cosLat = Math.cos(latR);
    const sinLon = Math.sin(lonR), cosLon = Math.cos(lonR);
    const N = ctx.a / Math.sqrt(1 - ctx.e2 * sinLat * sinLat);
    const X = (N + h) * cosLat * cosLon;
    const Y = (N + h) * cosLat * sinLon;
    const Z = (N * (1 - ctx.e2) + h) * sinLat;
    out[off] = X;
    out[off + 1] = Z;
    out[off + 2] = -Y;
}

/** Р“РµРѕРґРµР·РёС‡РµСЃРєР°СЏ РЅРѕСЂРјР°Р»СЊ (world-РѕСЃРё) РґР»СЏ lon/lat. */
function globeNormal(lon, lat, out, off) {
    const latR = lat * GLOBE_DEG, lonR = lon * GLOBE_DEG;
    const cosLat = Math.cos(latR);
    out[off] = cosLat * Math.cos(lonR);
    out[off + 1] = Math.sin(latR);
    out[off + 2] = -cosLat * Math.sin(lonR);
}

/**
 * РЎС„РµСЂРёР·Р°С†РёСЏ РїР»РѕСЃРєРѕРіРѕ Р±СѓС„РµСЂР° РїРѕР·РёС†РёР№ (С€Р°Рі 3, [x,y,z] tile-local).
 * y вЂ” РІС‹СЃРѕС‚Р° РЅР°Рґ СЌР»Р»РёРїСЃРѕРёРґРѕРј (РјРµС‚СЂС‹) РєР°Рє РµСЃС‚СЊ; x/z вЂ” tile-world.
 * NaN-СЂР°Р·РґРµР»РёС‚РµР»Рё (Р»РёРЅРёРё) СЃРѕС…СЂР°РЅСЏСЋС‚СЃСЏ. Р’РѕР·РІСЂР°С‰Р°РµС‚ Float32Array РІ world-РѕСЃСЏС…
 * РіР»РѕР±СѓСЃР° РѕС‚РЅРѕСЃРёС‚РµР»СЊРЅРѕ С†РµРЅС‚СЂР° С‚Р°Р№Р»Р° (cx, cy, cz).
 */
function sphereizePositions(pos, ctx, centerWX, centerWZ, out3) {
    const ll = [0, 0];
    const c = [0, 0, 0];
    for (let i = 0; i < pos.length; i += 3) {
        const lx = pos[i], hy = pos[i + 1], lz = pos[i + 2];
        if (Number.isNaN(lx)) { out3[i] = NaN; out3[i + 1] = NaN; out3[i + 2] = NaN; continue; }
        if (!globeLonLat(ctx, lx + centerWX, lz + centerWZ, ll)) {
            out3[i] = 0; out3[i + 1] = 0; out3[i + 2] = 0;
            continue;
        }
        globePoint(ctx, ll[0], ll[1], hy, out3, i);
    }
    return out3;
}

/** Р’С‹С‡РёС‚Р°РµС‚ С†РµРЅС‚СЂ С‚Р°Р№Р»Р° РёР· world-РїРѕР·РёС†РёР№ (float32-С‚РѕС‡РЅРѕСЃС‚СЊ). */
function recenterPositions(arr, cx, cy, cz) {
    for (let i = 0; i < arr.length; i += 3) {
        if (Number.isNaN(arr[i])) continue;
        arr[i] -= cx; arr[i + 1] -= cy; arr[i + 2] -= cz;
    }
    return arr;
}

/** Р¦РµРЅС‚СЂ С‚Р°Р№Р»Р° РЅР° СЌР»Р»РёРїСЃРѕРёРґРµ (СЃСЂРµРґРЅРµРµ РїРѕ СЃРµС‚РєРµ 3Г—3 РІРµСЂС€РёРЅ С‚Р°Р№Р»Р°). */
function globeTileCenter(ctx, centerWX, centerWZ, tileSizeX, tileSizeY) {
    const ll = [0, 0];
    const p = [0, 0, 0];
    let sx = 0, sy = 0, sz = 0, k = 0;
    for (let j = 0; j <= 2; j++) {
        for (let i = 0; i <= 2; i++) {
            const wx = centerWX + (i - 1) * tileSizeX * 0.5;
            const wz = centerWZ + (j - 1) * tileSizeY * 0.5;
            if (!globeLonLat(ctx, wx, wz, ll)) continue;
            globePoint(ctx, ll[0], ll[1], 0, p, 0);
            sx += p[0]; sy += p[1]; sz += p[2]; k++;
        }
    }
    if (k === 0) return null;
    return { x: sx / k, y: sy / k, z: sz / k };
}

function processTile(tile, z, x, y, tileSizeX, tileSizeY, maxMercX, maxMercY, is3d,
                     visibleLayers, invisibleLayers, buildingEdges,
                     exclusionPolygons, exclusionLayers,
                     maxTextPointsPerTile, maxTextLinesPerTile, styleZoom, globeParams = null) {
  const __tTileStart = performance.now();
  const eps = Math.min(tileSizeX, tileSizeY) * 0.5 / 4096;
    const pointScale = computePointScale(styleZoom);
   const halfTileX = tileSizeX / 2;
    const halfTileY = tileSizeY / 2;
    const centerX = x * tileSizeX - maxMercX + tileSizeX / 2;
    const centerZ = -maxMercY + y * tileSizeY + tileSizeY / 2;

    // РњР°СЃС€С‚Р°Р± РІС‹СЃРѕС‚С‹ Р·РґР°РЅРёР№ РїРѕ С€РёСЂРѕС‚Рµ С†РµРЅС‚СЂР° С‚Р°Р№Р»Р° (1/cos(lat) РґР»СЏ РњРµСЂРєР°С‚РѕСЂР°) вЂ” С‚РѕР»СЊРєРѕ РЅР° РїР»РѕСЃРєРѕСЃС‚Рё.
    // РќР° РіР»РѕР±СѓСЃРµ РіРµРѕРјРµС‚СЂРёСЏ СЃС„РµСЂРёР·СѓРµС‚СЃСЏ РЅРёР¶Рµ, С‚Р°Рј РІС‹СЃРѕС‚С‹ СѓР¶Рµ РёСЃС‚РёРЅРЅС‹Рµ РјРµС‚СЂС‹.
    const kTileHeight = (globeParams) ? 1 : (function () {
        const R = maxMercY / Math.PI;                       // СЂР°РґРёСѓСЃ РњРµСЂРєР°С‚РѕСЂР° (halfExtentY = ПЂВ·R)
        const latR = 2 * Math.atan(Math.exp(centerZ / R)) - Math.PI / 2;
        const c = Math.cos(latR);
        return c > 1e-6 ? 1 / c : 1;
    })();

    // Р’С‹С‡РёСЃР»СЏРµРј С‚РѕС‚ Р¶Рµ K, С‡С‚Рѕ Рё РІ РіР»Р°РІРЅРѕРј РїРѕС‚РѕРєРµ РґР»СЏ _computeTileDeform
    const K = z < 6 ? 64 : z < 9 ? 32 : 16;
    const maxSegLen = Math.min(tileSizeX, tileSizeY) / K;

    const localExclusionPolygons = exclusionPolygons.map(poly => poly.map(p => ({
        x: p.x - centerX,
        z: p.z - centerZ
    })));
    const exclusionLayerSet = new Set(exclusionLayers);

    // в”Ђв”Ђ Р”РµРґСѓРїР»РёРєР°С†РёСЏ СЃРѕРІРїР°РґР°СЋС‰РёС… Р·РґР°РЅРёР№ в”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђ
    // Р—РґР°РЅРёСЏ СЃ РѕРґРёРЅР°РєРѕРІС‹Рј РґРёР°РїР°Р·РѕРЅРѕРј РІС‹СЃРѕС‚ [render_min_height, render_height]
    // Рё СЃРѕРІРїР°РґР°СЋС‰РёРј РєРѕРЅС‚СѓСЂРѕРј РґР°СЋС‚ z-fighting (РєСЂС‹С€Р° Рё СЃС‚РµРЅС‹ Р»РµР¶Р°С‚ РЅР° РѕРґРЅРѕР№
    // РїР»РѕСЃРєРѕСЃС‚Рё). РћСЃС‚Р°РІР»СЏРµРј С‚РѕР»СЊРєРѕ РїРµСЂРІРѕРµ РёР· С‚Р°РєРёС… Р·РґР°РЅРёР№.
    // РЎРёРіРЅР°С‚СѓСЂР° РєРѕРЅС‚СѓСЂР° вЂ” РѕРєСЂСѓРіР»С‘РЅРЅС‹Рµ РІРµСЂС€РёРЅС‹, РЅРѕСЂРјР°Р»РёР·РѕРІР°РЅРЅС‹Рµ РїРѕ СЃРґРІРёРіСѓ
    // (РѕС‚СЃРѕСЂС‚РёСЂРѕРІР°РЅС‹), С‡С‚РѕР±С‹ РїРѕСЂСЏРґРѕРє РєРѕР»РµС†/СЃС‚Р°СЂС‚РѕРІРѕР№ РІРµСЂС€РёРЅС‹ РЅРµ РёРјРµР» Р·РЅР°С‡РµРЅРёСЏ.
    const seenBuildingSigs = new Set();
    const buildingSig = (rings, minH, maxH) => {
        const pts = [];
        for (const ring of rings) for (const p of ring) {
            pts.push(Math.round(p.x / eps) + ',' + Math.round(p.z / eps));
        }
        pts.sort();
        return minH + '|' + maxH + '|' + pts.join(';');
    };

    const fillsMap = new Map();
    const linesMap = new Map();
    const strokesMap = new Map();
    const buildings = [];
    const points = [];
    const textPoints = [];
    const textLines = [];

const processLayer = (name) => {
    // РЎС‚РёР»СЊ РёС‰РµРј Р’РЎР•Р“Р”Рђ РїРѕ РёРјРµРЅРё РёР· С‚РµРјС‹ вЂ” РґР°Р¶Рµ РµСЃР»Рё СЌС‚Рѕ РІРёСЂС‚СѓР°Р»СЊРЅС‹Р№ СЃР»РѕР№.
    const layerStyle = workerStyles[name];
    if (!layerStyle) return;

    // РРјСЏ СЂРµР°Р»СЊРЅРѕРіРѕ С‚Р°Р№Р»-СЃР»РѕСЏ: РґР»СЏ РѕР±С‹С‡РЅС‹С… СЃР»РѕС‘РІ СЃРѕРІРїР°РґР°РµС‚ СЃ name,
    // РґР»СЏ РІРёСЂС‚СѓР°Р»СЊРЅС‹С… вЂ” Р±РµСЂС‘С‚СЃСЏ РёР· sourceLayer.
    const srcName = layerStyle.sourceLayer || name;

    // Р’РёРґРёРјРѕСЃС‚СЊ: РіР»Р°РІРЅС‹Р№ РїРѕС‚РѕРє РјРѕР¶РµС‚ С„РёР»СЊС‚СЂРѕРІР°С‚СЊ Рё РїРѕ РёРјРµРЅРё СЃС‚РёР»СЏ,
    // Рё РїРѕ РёРјРµРЅРё source-СЃР»РѕСЏ. РќР°РїСЂРёРјРµСЂ visibleLayers=['landuse']
    // РЅРµ РґРѕР»Р¶РµРЅ СЃР»СѓС‡Р°Р№РЅРѕ РѕС‚СЂСѓР±Р°С‚СЊ landuse_amenity.
    if (visibleLayers && !visibleLayers.includes(name) && !visibleLayers.includes(srcName)) return;
    if (invisibleLayers && (invisibleLayers.includes(name) || invisibleLayers.includes(srcName))) return;

    const layer = tile.layers[srcName];
    if (!layer) return;

    if (layerStyle.maxZoom !== undefined && styleZoom >= layerStyle.maxZoom) return;

    const isCarrierOnlyLine = CARRIER_ONLY_LINE_LAYERS.has(name);
    const layerBaseOrder = LAYER_RENDER_ORDER[name] ?? 20;

    // РџСЂРёРІСЏР·РєР° exclusion-РїРѕР»РёРіРѕРЅРѕРІ: exclusionLayers СЃРѕРґРµСЂР¶РёС‚ РёРјРµРЅР°
    // С‚Р°Р№Р»-СЃР»РѕС‘РІ, РїРѕСЌС‚РѕРјСѓ РїСЂРѕРІРµСЂСЏРµРј РѕР±Р° РІР°СЂРёР°РЅС‚Р°.
    const isExclusionLayer = exclusionLayerSet.has(name) || exclusionLayerSet.has(srcName);

        for (let i = 0; i < layer.length; i++) {
            const feature = layer.feature(i);
            const props = feature.properties || {};
            // MapTiler v4: РєР°С‚РµРіРѕСЂРёСЏ Р·Р°РґР°С‘С‚СЃСЏ РёРјРµРЅРµРј СЃР»РѕСЏ (wood, forest, iceвЂ¦), Р° РЅРµ РїРѕР»РµРј class.
            // Р•СЃР»Рё СЃС‚РёР»СЊ РїСЂРѕСЃРёС‚ class-from-layer Рё РїРѕР»СЏ class РЅРµС‚ вЂ” РїРѕРґСЃС‚Р°РІР»СЏРµРј РёРјСЏ СЃР»РѕСЏ.
            if (layerStyle.classFromLayer && props.class === undefined) props.class = srcName;

            if (layerStyle.filter && !resolveFilter(layerStyle.filter, feature)) continue;

            const geomType = feature.type;
            const sortKey = props.sort_key != null ? Number(props.sort_key) : 0;

            // в•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђ POINT в•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђ
            if (geomType === 1) {
                const geom = feature.loadGeometry();
                if (geom.length === 0) continue;
                const ring = geom[0];
                if (ring.length === 0) continue;
                const pt = ring[0];
                if (pt.x < 0 || pt.x > 4095 || pt.y < 0 || pt.y > 4095) continue;

        const worldX = (pt.x / 4095 - 0.5) * tileSizeX;
const worldZ = (pt.y / 4095 - 0.5) * tileSizeY;

                if (isExclusionLayer && localExclusionPolygons.length > 0) {
                    const localPt = { x: worldX, z: worldZ };
                    let excluded = false;
                    for (const exPoly of localExclusionPolygons) {
                        if (pointInPolygon(localPt, exPoly)) { excluded = true; break; }
                    }
                    if (excluded) continue;
                }

                const hasText = layerStyle.textColor !== undefined ||
                                layerStyle.fontSize !== undefined;

                if (hasText) {
                    const text = labelText(props);
                    if (!text) continue;

textPoints.push({
    x: worldX, z: worldZ, text, layerName: name,
    textColor: resolveString(layerStyle.textColor, props, styleZoom, '#333333', geomType),
    properties: props,
    fontSize: resolveNumber(layerStyle.fontSize, props, styleZoom, 12, geomType) + 'px',
                        fontFamily: resolveString(layerStyle.fontFamily, props, styleZoom, 'sans-serif', geomType),
                        fontWeight: resolveString(layerStyle.fontWeight, props, styleZoom, 'normal', geomType),
                        fontStyle: resolveString(layerStyle.fontStyle ?? layerStyle.textFontStyle, props, styleZoom, '', geomType),
                        textTransform: resolveString(layerStyle.textTransform, props, styleZoom, '', geomType),
                        textLetterSpacing: resolveString(layerStyle.textLetterSpacing, props, styleZoom, '', geomType),
                        textShadow: resolveString(layerStyle.textShadow, props, styleZoom, '', geomType),
                        textOffset: resolveArray(layerStyle.textOffset, props, styleZoom, geomType) || [0, 0],
                        textAlign: resolveString(layerStyle.textAlign, props, styleZoom, 'center', geomType),
                        textVerticalAlign: resolveString(layerStyle.textVerticalAlign, props, styleZoom, 'center', geomType),
                        priority: resolveNumber(layerStyle.textPriority, props, styleZoom, layerBaseOrder, geomType) + sortKey * 0.001,
                        zoomBounds: {
                            min: resolveNumber(layerStyle.textZoomMin, props, styleZoom, 0, geomType),
                            max: resolveNumber(layerStyle.textZoomMax, props, styleZoom, 24, geomType)
                        }, labelPosition: resolveString(layerStyle.labelPosition, props, styleZoom, '', geomType), 
                    });
                    continue;
                }

                const color = resolveColor(layerStyle.color, props, styleZoom, geomType);
                if (color === null) continue;
                const radius = resolveNumber(layerStyle.radius, props, styleZoom, 3, geomType) * pointScale;
                const opacity = resolveNumber(layerStyle.opacity, props, styleZoom, 1, geomType);

                points.push({
                    x: worldX, z: worldZ, radius, color, opacity,
                    renderOrder: layerBaseOrder + Math.min(sortKey * 0.001, 0.4)
                });
                continue;
            }

            // в•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђ POLYGON / LINESTRING в•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђв•ђ
  const rings = toWorldCoords(feature, z, x, y, tileSizeX, tileSizeY, maxMercX, maxMercY, geomType === 2);

            if (geomType === 3) {
                if (isExclusionLayer && localExclusionPolygons.length > 0) {
                    if (polygonIntersectsAny(rings, localExclusionPolygons)) continue;
                }

                // ---- building (fill-extrusion) ----
                if (name === 'building') {
                    if (props.hide_3d === true) continue;
                    const height = resolveHeight(layerStyle.height, props, styleZoom, geomType);
                    const minHeight = resolveHeight(layerStyle.base, props, styleZoom, geomType);
                    if (!isNaN(height) && height > 0 && height > minHeight) {
                        const isPart = props['building:part'] === 'yes';
                        const isSimpleBuilding = props['building:part'] === undefined;
                        // РЎРѕРІРїР°РґР°СЋС‰РµРµ Р·РґР°РЅРёРµ (С‚РѕС‚ Р¶Рµ РєРѕРЅС‚СѓСЂ Рё С‚Рµ Р¶Рµ РІС‹СЃРѕС‚С‹) СѓР¶Рµ РЅР°СЂРёСЃРѕРІР°РЅРѕ вЂ” РїСЂРѕРїСѓСЃРєР°РµРј.
                        const bSig = buildingSig(rings, minHeight, height);
                        if (seenBuildingSigs.has(bSig)) continue;
                        seenBuildingSigs.add(bSig);
                        if (is3d && (isPart || isSimpleBuilding)) {
 // Р’С‹СЃРѕС‚С‹ вЂ” РёСЃС‚РёРЅРЅС‹Рµ РјРµС‚СЂС‹: РјР°СЃС€С‚Р°Р±РёСЂСѓРµРј РїРѕ С€РёСЂРѕС‚Рµ С‚Р°Р№Р»Р° (РїР»РѕСЃРєР°СЏ РєР°СЂС‚Р°).
 const geo = extrudeBuilding(rings, height * kTileHeight, minHeight * kTileHeight, eps, buildingEdges, halfTileX, halfTileY);

                            if (geo) {
                                const bColor = resolveColor(layerStyle.color, props, styleZoom, geomType);
                                const bStroke = resolveColor(layerStyle.stroke, props, styleZoom, geomType);
                                buildings.push({
                                    positions: geo.positions,
                                    normals: geo.normals,
                                    edgePositions: geo.edgePositions,
                                    color: bColor !== null ? bColor : 0xf2eae2,
                                    stroke: bStroke !== null ? bStroke : 0xb3b3b3,
                                    renderOrder: layerBaseOrder + Math.min(sortKey * 0.001, 0.4),
                                    // РџСЂРѕРёСЃС…РѕР¶РґРµРЅРёРµ: РѕС‚РєСѓРґР° РІР·СЏР»Р°СЃСЊ РіРµРѕРјРµС‚СЂРёСЏ (РґР»СЏ РґРёР°РіРЅРѕСЃС‚РёРєРё РіСЂР°РЅРµР№).
                                    origin: {
                                        sourceLayer: srcName,
                                        featureId: feature.id ?? null,
                                        featureIndex: i,
                                        properties: props,
                                        height,
                                        minHeight,
                                        ringCount: rings.length,
                                    },
                                    faces: geo.faces,
                                });
                                continue;
                            }
                        }
                    }
                }

                // ---- polygon fill ----
                const color = resolveColor(layerStyle.color, props, styleZoom, geomType);
                if (color === null) continue;
                const rawOpacity = resolveNumber(layerStyle.opacity, props, styleZoom, 1, geomType);
                const color_out = rawOpacity < 1
                    ? blendWithBackground(color, rawOpacity)
                    : color;
                const opacity = 1;

                const fillKey = 'fill:' + name + ':' + color_out.toString(16) + ':' + opacity;
                let fillGroup = fillsMap.get(fillKey);
                if (!fillGroup) { fillGroup = []; fillsMap.set(fillKey, fillGroup); }

                const validRings = [];
                for (const ring of rings) {
                    const cleaned = dedupRing(ring, eps);
                    if (cleaned.length < 3) continue;
                    const area = ringArea(cleaned);
                    if (Math.abs(area) < eps * eps) continue;
                    validRings.push({ ring: cleaned, area });
                }
                if (validRings.length === 0) continue;

                let maxAbsArea = 0;
                let outerSign = 1;
                for (const r of validRings) {
                    const a = Math.abs(r.area);
                    if (a > maxAbsArea) { maxAbsArea = a; outerSign = Math.sign(r.area); }
                }

                const polygonGroups = [];
                let currentPoly = null;
                for (const r of validRings) {
                    const isOuter = Math.sign(r.area) === outerSign;
                    if (isOuter || currentPoly === null) {
                        currentPoly = { outer: r.ring, holes: [] };
                        polygonGroups.push(currentPoly);
                    } else {
                        currentPoly.holes.push(r.ring);
                    }
                }

                const triData = [];
                for (const poly of polygonGroups) {
                    const outer = orientRing(poly.outer, false);
                    const holes = poly.holes.map(h => orientRing(h, true));
                    const t = triangulatePolygon(outer, holes, eps);
                    if (!t) continue;
                    const positions = new Float32Array(t.vertices.length / 2 * 3);
                    for (let ii = 0, jj = 0; ii < t.vertices.length; ii += 2, jj += 3) {
                        positions[jj] = t.vertices[ii];
                        positions[jj + 1] = 0;
                        positions[jj + 2] = t.vertices[ii + 1];
                    }
                    triData.push({ positions, indices: new Uint32Array(t.indices), sortKey });
                }

                if (triData.length > 0) {
                    for (let t = 0; t < triData.length; t++) {
                        const sub = subdivideFillGeometry(triData[t].positions, triData[t].indices, maxSegLen);
                        triData[t].positions = sub.positions;
                        triData[t].indices = sub.indices;
                    }
                    fillGroup.push(...triData);
                }

                // ---- polygon stroke ----
                const strokeColor = resolveColor(layerStyle.stroke, props, styleZoom, geomType);
                if (strokeColor !== null) {
                    const strokeWidth = resolveNumber(layerStyle.width, props, styleZoom, 1, geomType);
                    const strokeKey = 'stroke:' + name + ':' + strokeColor.toString(16) + ':' + strokeWidth;
                    let strokeGroup = strokesMap.get(strokeKey);
                    if (!strokeGroup) { strokeGroup = []; strokesMap.set(strokeKey, strokeGroup); }
for (const ring of rings) {
    if (ring.length < 2) continue;
const chains = splitRingByBoundary(ring, halfTileX, halfTileY, eps);
    for (const chain of chains) {
        if (chain.length >= 2) strokeGroup.push({ ring: chain, sortKey });
    }
}
                }
            } else if (geomType === 2) {
                if (isExclusionLayer && localExclusionPolygons.length > 0) {
                    if (lineIntersectsAny(rings, localExclusionPolygons)) continue;
                }

                // ---- line geometry ----
                if (!isCarrierOnlyLine) {
                    const color = resolveColor(layerStyle.color, props, styleZoom, geomType);
                    if (color !== null) {
                        // РЁРёСЂРёРЅР° вЂ” РєР°Рє РєСЂРёРІР°СЏ (С‡РёСЃР»Рѕ РёР»Рё {stops}).
                        // РўРѕС‡РЅРѕРµ Р·РЅР°С‡РµРЅРёРµ РІС‹С‡РёСЃР»РёС‚ РіР»Р°РІРЅС‹Р№ РїРѕС‚РѕРє РїРѕ continuousZoom
                        // РІ РєР°Р¶РґРѕРј РєР°РґСЂРµ; Р·РґРµСЃСЊ РѕРїСЂРµРґРµР»СЏРµС‚СЃСЏ Р»РёС€СЊ В«РїСЂРѕС„РёР»СЊВ».
                        let widthCurve = resolveCurve(layerStyle.width, props, geomType);
                        if (typeof widthCurve !== 'number' &&
                            !(widthCurve && widthCurve.stops)) {
                            widthCurve = 1;
                        }

                        const opacity = resolveNumber(layerStyle.opacity, props, styleZoom, 1, geomType);
                        const dashPx = resolveArray(layerStyle.dash, props, styleZoom, geomType);
                        // dash С„РёРєСЃРёСЂСѓРµРј РЅР° Р·СѓРјРµ С‚Р°Р№Р»Р°; РјР°СЃС€С‚Р°Р± РїРѕ continuousZoom
                        // РґРѕРєСЂСѓС‡РёРІР°РµС‚СЃСЏ РІ _updateDynamicLineMaterials.
const dash = dashPx
  ? scaleDash(dashPx, Math.min(tileSizeX, tileSizeY), z, DASH_REFERENCE_ZOOM)
  : null;

                        const finalColor = opacity < 1
                            ? blendWithBackground(color, opacity)
                            : color;

// brunnel/layerVal/orderKey вЂ” РІС‹С‡РёСЃР»СЏРµРј РћР”РРќ Р РђР— РЅР° СѓСЂРѕРІРЅРµ С„РёС‡Рё
const brunnel  = props.brunnel || 'none';
const layerVal = props.layer ? parseInt(props.layer, 10) : 0;
const orderKey = brunnel + ':' + layerVal;

let semanticOrder = layerBaseOrder;
if (name === 'transportation') {
    const bridgeOff = brunnel === 'bridge' ? 200 : 0;
    const tunnelOff = brunnel === 'tunnel' ? -200 : 0;
    const cls       = props.class;
    const classOff  = TRANSPORTATION_CLASS_ORDER[cls] ?? 0;
  semanticOrder =
    layerBaseOrder +
    bridgeOff +
    tunnelOff +
    classOff +
    layerVal * 0.1;
}

const dashKey = dash ? dash.map(v => v.toFixed(3)).join(',') : 'none';
const wKey = curveKey(widthCurve);
const lineKey = 'line:' + name + ':' +
    finalColor.toString(16) + ':' + wKey + ':' + dashKey + ':' + orderKey;

let lineGroup = linesMap.get(lineKey);
if (!lineGroup) {
    lineGroup = {
        rings: [],
renderOrder: semanticOrder,
        dash,
        dashZ: dash ? DASH_REFERENCE_ZOOM : null,
        width: widthCurve,
        widthAdd: 0,
        hideBelow: null
    };
    linesMap.set(lineKey, lineGroup);
}
for (const ring of rings) {
    if (ring.length >= 2) lineGroup.rings.push({ ring, sortKey });
}

// ---- Casing ----
// РќРёРєР°РєРёС… const brunnel Р·РґРµСЃСЊ вЂ” РёСЃРїРѕР»СЊР·СѓРµРј С‚РѕС‚, С‡С‚Рѕ РѕР±СЉСЏРІР»РµРЅ РІС‹С€Рµ
const cls = props.class;
const casingInfo = TRANSPORTATION_CASING[cls];
if (name === 'transportation' && casingInfo && brunnel !== 'tunnel') {
    const casingKey = 'line:' + name + ':' +
        casingInfo.color.toString(16) + ':' +
        wKey + '+' + casingInfo.extraWidth + ':none:' + orderKey;
    let casingGroup = linesMap.get(casingKey);
    if (!casingGroup) {
        casingGroup = {
            rings: [],
renderOrder: semanticOrder - 0.5,
            dash: null,
            dashZ: null,
            width: widthCurve,
            widthAdd: casingInfo.extraWidth,
            hideBelow: 3.5 
        };
        linesMap.set(casingKey, casingGroup);
    }
    for (const ring of rings) {
        if (ring.length >= 2) casingGroup.rings.push({ ring, sortKey });
    }
}

                    }
                }

                // ---- text on lines ----
                const hasText = layerStyle.textColor !== undefined ||
                                layerStyle.fontSize !== undefined ||
                                layerStyle.textZoomMin !== undefined ||
                                layerStyle.textPlacement !== undefined;

                if (hasText) {
                    const featureName = labelText(props) || props.ref || '';
                    if (!featureName) continue;

                    const minSegmentFactor = resolveNumber(
                        layerStyle.textMinSegmentLength, props, styleZoom, 0.15, geomType);
                 const minLen = Math.min(tileSizeX, tileSizeY) * minSegmentFactor;

                    for (const ring of rings) {
                        if (ring.length < 2) continue;
                        let len = 0;
                        for (let k = 0; k < ring.length - 1; k++) {
                            const dx = ring[k + 1].x - ring[k].x;
                            const dz = ring[k + 1].z - ring[k].z;
                            len += Math.hypot(dx, dz);
                        }
                        if (len < minLen) continue;

                        textLines.push({
                            points: ring.map(p => ({ x: p.x, z: p.z })),
                            text: featureName, layerName: name,
                            properties: props,
                            textColor: resolveString(layerStyle.textColor, props, styleZoom, '#333333', geomType),
        fontSize: resolveNumber(layerStyle.fontSize, props, styleZoom, 12, geomType) + 'px',
                            fontFamily: resolveString(layerStyle.fontFamily, props, styleZoom, 'sans-serif', geomType),
                            fontWeight: resolveString(layerStyle.fontWeight, props, styleZoom, 'normal', geomType),
                            fontStyle: resolveString(layerStyle.fontStyle ?? layerStyle.textFontStyle, props, styleZoom, '', geomType),
                            textTransform: resolveString(layerStyle.textTransform, props, styleZoom, '', geomType),
                            textLetterSpacing: resolveString(layerStyle.textLetterSpacing, props, styleZoom, '', geomType),
                            textShadow: resolveString(layerStyle.textShadow, props, styleZoom, '', geomType),
                            textOffset: resolveArray(layerStyle.textOffset, props, styleZoom, geomType) || [0, 0],
                            textAlign: resolveString(layerStyle.textAlign, props, styleZoom, 'center', geomType),
                            textVerticalAlign: resolveString(layerStyle.textVerticalAlign, props, styleZoom, 'middle', geomType),
                            placement: resolveString(layerStyle.textPlacement, props, styleZoom, 'along', geomType),
                            priority: resolveNumber(layerStyle.textPriority, props, styleZoom, layerBaseOrder, geomType) + sortKey * 0.001,
                            zoomBounds: {
                                min: resolveNumber(layerStyle.textZoomMin, props, styleZoom, 14, geomType),
                                max: resolveNumber(layerStyle.textZoomMax, props, styleZoom, 24, geomType)
                            }
                        });
                    }
                }
            }
        }
    };

    for (const name in workerStyles) processLayer(name);

    textPoints.sort((a, b) => b.priority - a.priority);
    textLines.sort((a, b) => b.priority - a.priority);
    if (textPoints.length > maxTextPointsPerTile) textPoints.length = maxTextPointsPerTile;
    if (textLines.length > maxTextLinesPerTile) textLines.length = maxTextLinesPerTile;

    const result = {
        fills: [], lines: [], strokes: [], buildings: [],
        points, textPoints, textLines, centerX, centerZ
    };

    for (const entry of fillsMap) {
        const key = entry[0], triGroup = entry[1];
        const merged = mergePolygonGeometries(triGroup);
        const parts = key.split(':');
        const avgSortKey = triGroup.reduce((sum, g) => sum + (g.sortKey || 0), 0) / triGroup.length;
        const polyFillOffset = parts[1] === 'transportation' ? -0.5 : 0;
        result.fills.push({
            positions: merged.positions,
            indices: merged.indices,
            layerName: parts[1],
            color: parseInt(parts[2], 16),
            opacity: parseFloat(parts[3]),
            renderOrder: (LAYER_RENDER_ORDER[parts[1]] ?? 1) + polyFillOffset + Math.min(avgSortKey * 0.001, 0.4)
        });
    }

    for (const entry of linesMap) {
        const key = entry[0], lineGroup = entry[1];
        const positions = createLinePositions(lineGroup.rings.map(r => r.ring));
        if (!positions) continue;
        const parts = key.split(':');
        const avgSortKey = lineGroup.rings.reduce((sum, r) => sum + (r.sortKey || 0), 0) / lineGroup.rings.length;
        result.lines.push({
            positions,
            layerName: parts[1],
            color: parseInt(parts[2], 16),
            // РЁРёСЂРёРЅР° РєР°Рє РєСЂРёРІР°СЏ; С‚РѕС‡РЅРѕРµ Р·РЅР°С‡РµРЅРёРµ РІС‹С‡РёСЃР»РёС‚ РіР»Р°РІРЅС‹Р№ РїРѕС‚РѕРє.
            width: lineGroup.width,
            widthAdd: lineGroup.widthAdd || 0,
            hideBelow: lineGroup.hideBelow ?? null,
            dash: lineGroup.dash,
            dashZ: lineGroup.dashZ ?? null,
            renderOrder: lineGroup.renderOrder + Math.min(avgSortKey * 0.001, 0.4)
        });
    }

    for (const entry of strokesMap) {
        const key = entry[0], strokeGroup = entry[1];
        const positions = createLinePositions(strokeGroup.map(s => s.ring));
        if (!positions) continue;
        const parts = key.split(':');
        const avgSortKey = strokeGroup.reduce((sum, s) => sum + (s.sortKey || 0), 0) / strokeGroup.length;
        result.strokes.push({
            positions,
            layerName: parts[1],
            color: parseInt(parts[2], 16),
            width: parseFloat(parts[3]),
            renderOrder: (LAYER_RENDER_ORDER[parts[1]] ?? 1) + 1 + Math.min(avgSortKey * 0.001, 0.4)
        });
    }

    // в”Ђв”Ђ Р”РµРґСѓРї РќР• РІС‹РїРѕР»РЅСЏРµС‚СЃСЏ Р·РґРµСЃСЊ в”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђ
    // Р“РµРѕРјРµС‚СЂРёСЏ СѓР¶Рµ РїРѕСЃС‚СЂРѕРµРЅР°; С‚Р°Р№Р» СѓС…РѕРґРёС‚ РІ РіР»Р°РІРЅС‹Р№ РїРѕС‚РѕРє СЃСЂР°Р·Сѓ, Р° РїРѕРёСЃРє
    // СЃРѕРІРїР°РґР°СЋС‰РёС… РіСЂР°РЅРµР№ РІС‹РЅРѕСЃРёС‚СЃСЏ РІ РѕС‚РґРµР»СЊРЅС‹Р№ С€Р°Рі РїРѕСЃР»Рµ РѕС‚РїСЂР°РІРєРё
    // (СЃРј. postDedupResult / СЃРѕРѕР±С‰РµРЅРёРµ 'dedup' РІ РІРѕСЂРєРµСЂРµ).
    // buildings СЃРѕС…СЂР°РЅСЏСЋС‚СЃСЏ РЅР° РѕР±СЉРµРєС‚Рµ С‚Р°Р№Р»Р°, С‡С‚РѕР±С‹ РґРµРґСѓРї РјРѕРі РёС… РІР·СЏС‚СЊ РїРѕР·Р¶Рµ.
    result.shiftJobs = [];
    // РЎС‹СЂС‹Рµ Р·РґР°РЅРёСЏ вЂ” РґР»СЏ РѕС‚Р»РѕР¶РµРЅРЅРѕРіРѕ РґРµРґСѓРїР°. Р’ РіР»Р°РІРЅС‹Р№ РїРѕС‚РѕРє РќР• СѓС…РѕРґСЏС‚:
    // РІРѕСЂРєРµСЂ РІС‹СЂРµР·Р°РµС‚ РїРѕР»Рµ __buildings РїРµСЂРµРґ postMessage.
    result.__buildings = buildings;
    result.buildings = buildings.map((b) => ({
        positions: b.positions,
        normals: b.normals,
        edgePositions: b.edgePositions,
        layerName: 'building',
        color: b.color,
        stroke: b.stroke,
        renderOrder: b.renderOrder,
        origin: b.origin,
        faces: b.faces,
        // РРЅРґРµРєСЃС‹ С‚СЂРµСѓРіРѕР»СЊРЅРёРєРѕРІ, РЅР°Р№РґРµРЅРЅС‹С… РєР°Рє СЃРѕРІРїР°РґР°СЋС‰РёРµ (РґР»СЏ РґРёР°РіРЅРѕСЃС‚РёС‡РµСЃРєРѕР№ СЂР°СЃРєСЂР°СЃРєРё).
        matched: b.matched ?? null,
        shifts: b.shifts ?? null,
    }));

    result.is3d = is3d;
    // РџСЂРёРјРµРЅСЏРµРј СЂР°Р·Р±РёРµРЅРёРµ Рє Р»РёРЅРёСЏРј РџР•Р Р•Р” РѕС‚РїСЂР°РІРєРѕР№ РІ РіР»Р°РІРЅС‹Р№ РїРѕС‚РѕРє
    for (const line of result.lines) {
        line.positions = subdivideLinePositions(line.positions, maxSegLen);
    }

    // РўРѕ Р¶Рµ РґР»СЏ С€С‚СЂРёС…РѕРІ (strokes)
    for (const stroke of result.strokes) {
        stroke.positions = subdivideLinePositions(stroke.positions, maxSegLen);
    }

    // в”Ђв”Ђ Р“Р»РѕР±СѓСЃ: РµРґРёРЅС‹Р№ РїСЂРѕС…РѕРґ СЃС„РµСЂРёР·Р°С†РёРё в”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђв”Ђ
    if (globeParams) {
        sphereizeTileResult(result, globeParams, z, centerX, centerZ, tileSizeX, tileSizeY);
    }

    return result;
}

/**
 * РџРѕР»СЏСЂРЅРѕРµ РїСЂРѕРґР»РµРЅРёРµ Р·Р°Р»РёРІРєРё. Р“СЂР°РЅРёС‡РЅС‹Рµ СЂС‘Р±СЂР° С‚СЂРµСѓРіРѕР»СЊРЅРёРєРѕРІ РЅР° РІРµСЂС…РЅРµР№
 * (y=0 в†’ СЃРµРІРµСЂ) РёР»Рё РЅРёР¶РЅРµР№ (y=n-1 в†’ СЋРі) РіСЂР°РЅРёС†Рµ С‚Р°Р№Р»Р° СЃРѕРµРґРёРЅСЏСЋС‚СЃСЏ РІРµРµСЂРѕРј
 * СЃ РїРѕР»СЋСЃРЅРѕР№ РІРµСЂС€РёРЅРѕР№. РџРѕР»СЋСЃРЅР°СЏ РІРµСЂС€РёРЅР° СЃС‚Р°РІРёС‚СЃСЏ РІ РїР»РѕСЃРєРѕСЃС‚СЊ РіСЂР°РЅРёС†С‹ РЅР°
 * РєСЂР°СЋ С‚Р°Р№Р»Р°: globeLonLat РїСЂРё extendN/extendS РїРµСЂРµРІРѕРґРёС‚ РµС‘ РІ С€РёСЂРѕС‚Сѓ В±90.
 * Р“РµРѕРјРµС‚СЂРёСЏ РѕСЃС‚Р°С‘С‚СЃСЏ РїР»РѕСЃРєРѕР№ РґРѕ СЃС„РµСЂРёР·Р°С†РёРё (РєР°Рє Рё РІСЃС‘ РѕСЃС‚Р°Р»СЊРЅРѕРµ).
 */
function extendFillToPoles(fill, ctx, centerWX, centerWZ, tileSizeY, globeParams, geoPolarRings) {
    const pos = fill.positions;
    const idx = fill.indices;
    if (!pos || !idx || !pos.length || !idx.length) return;
    const halfY = tileSizeY / 2;

    const extra = [];
    const extraIdx = [];
    const nVerts = pos.length / 3;

    for (const side of [globeParams.extendN ? 1 : 0, globeParams.extendS ? -1 : 0]) {
        if (!side) continue;
        // РџРѕР»РЅС‹Р№ РґРёСЃРє РЅРµ Р·Р°РІРёСЃРёС‚ РѕС‚ С‚РѕРіРѕ, РєР°СЃР°РµС‚СЃСЏ Р»Рё Р·Р°Р»РёРІРєР° РєСЂР°СЏ С‚Р°Р№Р»Р°:
        // РєРѕР»СЊС†Рѕ Рё РїРѕР»СЋСЃ СЃС‚СЂРѕСЏС‚СЃСЏ РІСЃРµРіРґР° РґР»СЏ РїРѕР»СЋСЃРЅРѕРіРѕ С‚Р°Р№Р»Р°.

        // РџРѕР»РЅС‹Р№ РґРёСЃРє РїРѕ Р”РћР›Р“РћРўРђРњ: РєРѕР»СЊС†Рѕ lon = -180..180 РЅР° РєСЂР°РµРІРѕР№ С€РёСЂРѕС‚Рµ,
        // РІРµРµСЂ Рє РїРѕР»СЋСЃСѓ. tile-local x С‚Р°Р№Р»Р° РїРѕРєСЂС‹РІР°РµС‚ Р»РёС€СЊ СЃРµРєС‚РѕСЂ РґРѕР»РіРѕС‚ вЂ”
        // РѕС‚СЃСЋРґР° СѓР·РєРёР№ РєР»РёРЅ РІРјРµСЃС‚Рѕ РѕРєСЂСѓР¶РЅРѕСЃС‚Рё. РљРѕР»СЊС†Рѕ Р·Р°РґР°С‘Рј РїСЂСЏРјРѕ РІ
        // Р“Р•РћР“Р РђР¤РР§Р•РЎРљРРҐ РєРѕРѕСЂРґРёРЅР°С‚Р°С…, РјРёРЅСѓСЏ tile-x.
        // РљРѕР»СЊС†Рѕ Рё РїРѕР»СЋСЃ Р·Р°РґР°СЋС‚СЃСЏ Р“Р•РћР“Р РђР¤РР§Р•РЎРљР (lon, lat). РС… РїРѕР·РёС†РёРё РІ
        // РїР»РѕСЃРєРёС… РєРѕРѕСЂРґРёРЅР°С‚Р°С… Р·РґРµСЃСЊ РЅРµ РЅСѓР¶РЅС‹: sphereizeTileResult РїРµСЂРµСЃС‡РёС‚Р°РµС‚
        // РёС… РЅР°РїСЂСЏРјСѓСЋ С‡РµСЂРµР· globePoint (СЃРј. geoPolarRings).
        const RING = 256;
        const latEdgeDeg = side > 0 ? ctx.maxLatDeg : -ctx.maxLatDeg;
        const base = nVerts + extra.length / 3;
        for (let s = 0; s < RING; s++) {
            extra.push(0, 0, 0);                     // Р·Р°РіР»СѓС€РєР°, РїРµСЂРµР·Р°РїРёС€РµС‚СЃСЏ
        }
        const poleIdx = base + RING;
        extra.push(0, 0, 0);                          // Р·Р°РіР»СѓС€РєР° РїРѕР»СЋСЃР°
        for (let s = 0; s < RING; s++) {
            const s1 = (s + 1) % RING;
            extraIdx.push(base + s, base + s1, poleIdx);
        }
        geoPolarRings.push({
            base, RING, poleIdx,
            latEdgeDeg, pole: side > 0 ? 90 : -90,
        });
    }

    if (!extra.length) return;
    const merged = new Float32Array(pos.length + extra.length);
    merged.set(pos);
    merged.set(extra, pos.length);
    const allIdx = new Uint32Array(idx.length + extraIdx.length);
    allIdx.set(idx);
    allIdx.set(extraIdx, idx.length);
    fill.positions = merged;
    fill.indices = allIdx;
}

/**
 * РџРµСЂРµРІРѕРґРёС‚ РІСЃРµ РїРѕР·РёС†РёРё СЂРµР·СѓР»СЊС‚Р°С‚Р° С‚Р°Р№Р»Р° РЅР° СЌР»Р»РёРїСЃРѕРёРґ.
 * Р’С‹Р·С‹РІР°РµС‚СЃСЏ РѕРґРёРЅ СЂР°Р· РІ РєРѕРЅС†Рµ processTile; С†РµРЅС‚СЂ С‚Р°Р№Р»Р° РІРѕР·РІСЂР°С‰Р°РµС‚СЃСЏ РІ
 * result.centerX/Y/Z (world-РѕСЃРё РіР»РѕР±СѓСЃР°), РїРѕР·РёС†РёРё вЂ” РѕС‚РЅРѕСЃРёС‚РµР»СЊРЅРѕ РЅРµРіРѕ.
 */
function sphereizeTileResult(result, globeParams, z, centerWX, centerWZ, tileSizeX, tileSizeY) {
    const ctx = makeGlobeContext(globeParams, z, 0, 0, tileSizeX, tileSizeY);
    const c = globeTileCenter(ctx, centerWX, centerWZ, tileSizeX, tileSizeY);
    if (!c) {
        result.fills = []; result.lines = []; result.strokes = []; result.buildings = [];
        result.points = []; result.textPoints = []; result.textLines = [];
        return;
    }

    // Р’РµСЂС€РёРЅС‹ РЅР° СЃС„РµСЂРµ РІ tile-local (РѕС‚РЅРѕСЃРёС‚РµР»СЊРЅРѕ centerWX/Z), Р·Р°С‚РµРј РјРёРЅСѓСЃ С†РµРЅС‚СЂ.
    const sph = (arr) => {
        const out = new Float32Array(arr.length);
        sphereizePositions(arr, ctx, centerWX, centerWZ, out);
        return recenterPositions(out, c.x, c.y, c.z);
    };

    // РџРѕР»СЏСЂРЅРѕРµ РїСЂРѕРґР»РµРЅРёРµ Р·Р°Р»РёРІРєРё: РіСЂР°РЅРёС‡РЅС‹Рµ СЂС‘Р±СЂР° РІРµСЂС…РЅРµРіРѕ/РЅРёР¶РЅРµРіРѕ СЂСЏРґР°
    // С‚Р°Р№Р»Р° СЃРѕРµРґРёРЅСЏРµРј РІРµРµСЂРѕРј СЃ РїРѕР»СЋСЃРѕРј (РІРµСЂС€РёРЅР° РїРѕР»СЋСЃР° вЂ” РЅР° СЌР»Р»РёРїСЃРѕРёРґРµ).
    for (const f of result.fills) {
        const geoPolarRings = [];
        // DEBUG: globeParams.debugNoPolarStrip = true вЂ” РѕС‚РєР»СЋС‡РёС‚СЊ РїРѕР»СЋСЃРЅС‹Рµ РїРѕР»РѕСЃС‹.
        if ((globeParams.extendN || globeParams.extendS) && !globeParams.debugNoPolarStrip) {
            extendFillToPoles(f, ctx, centerWX, centerWZ, tileSizeY, globeParams, geoPolarRings);
        }
        f.polar = !!(globeParams.extendN || globeParams.extendS);
        f.positions = sph(f.positions);
        // РџРѕР»РЅС‹Р№ РґРёСЃРє: РєРѕР»СЊС†Рѕ Рё РїРѕР»СЋСЃ вЂ” С‚РѕС‡РЅС‹Рµ РіРµРѕРіСЂР°С„РёС‡РµСЃРєРёРµ С‚РѕС‡РєРё СЌР»Р»РёРїСЃРѕРёРґР°,
        // РјРёРЅСѓСЏ tile-x (РѕРЅ РїРѕРєСЂС‹РІР°РµС‚ Р»РёС€СЊ СЃРµРєС‚РѕСЂ РґРѕР»РіРѕС‚).
        for (const r of geoPolarRings) {
            const q = [0, 0, 0];
            for (let s = 0; s < r.RING; s++) {
                const lon = -180 + (360 * s) / r.RING;
                globePoint(ctx, lon, r.latEdgeDeg, 0, q, 0);
                const k = (r.base + s) * 3;
                f.positions[k] = q[0] - c.x;
                f.positions[k + 1] = q[1] - c.y;
                f.positions[k + 2] = q[2] - c.z;
            }
            globePoint(ctx, 0, r.pole, 0, q, 0);
            const kp = r.poleIdx * 3;
            f.positions[kp] = q[0] - c.x;
            f.positions[kp + 1] = q[1] - c.y;
            f.positions[kp + 2] = q[2] - c.z;
        }
    }

    // в”Ђв”Ђ DEBUG (РІСЂРµРјРµРЅРЅРѕ): РїРѕР»СЋСЃРЅР°СЏ РїРѕР»РѕСЃР° РїРѕСЃР»Рµ СЃС„РµСЂРёР·Р°С†РёРё в”Ђв”Ђ
    if (globeParams.extendN || globeParams.extendS) {
        for (const f of result.fills) {
            const p = f.positions;
            const nv = p.length / 3;
            const nt = f.indices ? f.indices.length / 3 : 0;
            // РџРѕР»РѕСЃР° РґРѕР±Р°РІР»РµРЅР° РїРѕСЃР»РµРґРЅРµР№: SEG+1 РІРµСЂС€РёРЅ РєСЂР°СЏ Рё 1 РїРѕР»СЋСЃ.
            const from = Math.max(0, nv - 17);
            const rows = [];
            for (let i = from; i < nv; i++) {
                // РћР±СЂР°С‚РЅРѕ РІ ECEF: world (X, Y=Z_ecef, Z=-Y_ecef) в†’ (X, -Z, Y).
                const X = p[i * 3] + c.x;
                const Zw = p[i * 3 + 1] + c.y;
                const Yw = -(p[i * 3 + 2] + c.z);
                // РЎС„РµСЂРёС‡РµСЃРєР°СЏ С€РёСЂРѕС‚Р°: РґР»СЏ РѕС‚Р»Р°РґРєРё С‚РѕС‡РЅРѕСЃС‚Рё С…РІР°С‚Р°РµС‚, РЅР° РїРѕР»СЋСЃРµ
                // РѕРЅР° РїРѕРєР°Р·С‹РІР°РµС‚, РµСЃС‚СЊ Р»Рё РІРµСЂС€РёРЅС‹ РІ -90 РёР»Рё С‚РѕР»СЊРєРѕ РЅР° РєСЂР°СЋ.
                const lat = Math.atan2(Zw, Math.hypot(X, Yw)) / GLOBE_DEG;
                const lon = Math.atan2(Yw, X) / GLOBE_DEG;
                rows.push(i + ' lat=' + lat.toFixed(3) + ' lon=' + lon.toFixed(3));
            }
            console.log('[polar-debug] z=' + z + ' ' + (globeParams.extendS ? 'SOUTH' : 'NORTH') +
                ' layer=' + f.layerName + ' verts=' + nv + ' tris=' + nt, rows);
        }
    }
    // в”Ђв”Ђ /DEBUG в”Ђв”Ђ

    for (const b of result.buildings) {
        // РќРѕСЂРјР°Р»Рё вЂ” РїРѕ РџР›РћРЎРљРРњ РїРѕР·РёС†РёСЏРј (РЅСѓР¶РЅР° tile-РєРѕРѕСЂРґРёРЅР°С‚Р° РІРµСЂС€РёРЅС‹).
        const flatN = sphereizeBuildingNormals(b.normals, b.positions, ctx, centerWX, centerWZ);
        b.positions = sph(b.positions);
        b.normals = flatN;
        if (b.edgePositions) b.edgePositions = sph(b.edgePositions);
    }
    for (const l of result.lines) l.positions = sph(l.positions);
    for (const s of result.strokes) s.positions = sph(s.positions);

    // РўРѕС‡РєРё: CircleGeometry РѕСЂРёРµРЅС‚РёСЂСѓРµС‚СЃСЏ РїРѕ РіРµРѕРґРµР·РёС‡РµСЃРєРѕР№ РЅРѕСЂРјР°Р»Рё.
    // РўРѕС‡РєР° РІРЅРµ РґРѕРјРµРЅР° РїСЂРѕРµРєС†РёРё РѕС‚Р±СЂР°СЃС‹РІР°РµС‚СЃСЏ (Р° РЅРµ РѕСЃС‚Р°С‘С‚СЃСЏ РїР»РѕСЃРєРѕР№).
    const ll = [0, 0];
    const keptPoints = [];
    for (const p of result.points) {
        const wx = p.x + centerWX, wz = p.z + centerWZ;
        if (!globeLonLat(ctx, wx, wz, ll)) continue;
        const q = [0, 0, 0];
        globePoint(ctx, ll[0], ll[1], 0, q, 0);
        p.x = q[0] - c.x; p.y = q[1] - c.y; p.z = q[2] - c.z;
        p.normal = [0, 0, 0];
        globeNormal(ll[0], ll[1], p.normal, 0);
        keptPoints.push(p);
    }
    result.points = keptPoints;

    // РўРѕС‡РµС‡РЅС‹Рµ РїРѕРґРїРёСЃРё (POI): С‚Р° Р¶Рµ СЃС„РµСЂРёР·Р°С†РёСЏ, С‡С‚Рѕ Рё Сѓ С‚РѕС‡РµРє.
    const keptText = [];
    for (const tp of result.textPoints) {
        const wx = tp.x + centerWX, wz = tp.z + centerWZ;
        if (!globeLonLat(ctx, wx, wz, ll)) continue;
        const q = [0, 0, 0];
        globePoint(ctx, ll[0], ll[1], 0, q, 0);
        tp.x = q[0] - c.x; tp.y = q[1] - c.y; tp.z = q[2] - c.z;
        tp.normal = [0, 0, 0];
        globeNormal(ll[0], ll[1], tp.normal, 0);
        keptText.push(tp);
    }
    result.textPoints = keptText;
    // Р›РёРЅРµР№РЅС‹Рµ РїРѕРґРїРёСЃРё: РєР°Р¶РґР°СЏ С‚РѕС‡РєР° Р»РёРЅРёРё СЃС„РµСЂРёР·СѓРµС‚СЃСЏ. РўРѕС‡РєР° РІРЅРµ РґРѕРјРµРЅР°
    // РїСЂРѕРµРєС†РёРё СЂР°Р·СЂС‹РІР°РµС‚ Р»РёРЅРёСЋ вЂ” РєСѓСЃРєРё РєРѕСЂРѕС‡Рµ 2 С‚РѕС‡РµРє РѕС‚Р±СЂР°СЃС‹РІР°СЋС‚СЃСЏ.
    const keptLines = [];
    for (const tl of result.textLines) {
        const chains = [];
        let cur = [];
        for (const p of tl.points) {
            const wx = p.x + centerWX, wz = p.z + centerWZ;
            if (!globeLonLat(ctx, wx, wz, ll)) {
                if (cur.length >= 2) chains.push(cur);
                cur = [];
                continue;
            }
            const q = [0, 0, 0];
            globePoint(ctx, ll[0], ll[1], 0, q, 0);
            cur.push({ x: q[0] - c.x, y: q[1] - c.y, z: q[2] - c.z });
        }
        if (cur.length >= 2) chains.push(cur);
        // Р›РёРЅРёСЏ РјРѕР¶РµС‚ СЂР°СЃРїР°СЃС‚СЊСЃСЏ РЅР° РЅРµСЃРєРѕР»СЊРєРѕ РєСѓСЃРєРѕРІ; РєР°Р¶РґС‹Р№ вЂ” РѕС‚РґРµР»СЊРЅР°СЏ РїРѕРґРїРёСЃСЊ.
        for (const chain of chains) {
            keptLines.push({ ...tl, points: chain });
        }
    }
    result.textLines = keptLines;

    result.globe = true;
    result.centerX = c.x;
    result.centerY = c.y;
    result.centerZ = c.z;
}

/**
 * РќРѕСЂРјР°Р»Рё Р·РґР°РЅРёР№ РЅР° СЃС„РµСЂРµ.
 * РџР»РѕСЃРєРёРµ РЅРѕСЂРјР°Р»Рё СЌРєСЃС‚СЂСѓР·РёРё Р·Р°РґР°РЅС‹ РІ tile-local (x=РІРѕСЃС‚РѕРє, y=РІРІРµСЂС…, z=СЃРµРІРµСЂ
 * РЅР° РїР»РѕСЃРєРѕСЃС‚Рё). РќР° РіР»РѕР±СѓСЃРµ РёС… РЅСѓР¶РЅРѕ РїРѕРІРµСЂРЅСѓС‚СЊ РІ Р»РѕРєР°Р»СЊРЅС‹Р№ ENU-Р±Р°Р·РёСЃ РІРµСЂС€РёРЅС‹:
 *   east  = (-sinО», 0, cosО») РІ ECEF-РѕСЃСЏС…,
 *   north = (-sinП†В·cosО», cosП†, -sinП†В·sinО»),
 *   up    = РіРµРѕРґРµР·РёС‡РµСЃРєР°СЏ РЅРѕСЂРјР°Р»СЊ (cosП†В·cosО», sinП†, cosП†В·sinО»).
 * РС‚РѕРі вЂ” РЅРѕСЂРјР°Р»СЊ РІ world-РѕСЃСЏС… (X, Z, -Y). РљСЂС‹С€Р° (up) РѕСЃС‚Р°С‘С‚СЃСЏ В«РІРІРµСЂС…В»
 * РѕС‚РЅРѕСЃРёС‚РµР»СЊРЅРѕ РїРѕРІРµСЂС…РЅРѕСЃС‚Рё, СЃС‚РµРЅС‹ вЂ” РїРµСЂРїРµРЅРґРёРєСѓР»СЏСЂРЅС‹ РµР№.
 */
/**
 * РќРѕСЂРјР°Р»Рё Р·РґР°РЅРёР№ в†’ РіР»РѕР±СѓСЃ, РїРѕ РІРµСЂС€РёРЅР°Рј.
 * РџР»РѕСЃРєР°СЏ РЅРѕСЂРјР°Р»СЊ СЌРєСЃС‚СЂСѓР·РёРё (nx: РІРѕСЃС‚РѕРє, ny: РІРІРµСЂС…, nz: СЃРµРІРµСЂ вЂ” РІ tile-local)
 * РїРѕРІРѕСЂР°С‡РёРІР°РµС‚СЃСЏ РІ ENU-Р±Р°Р·РёСЃ РЎРђРњРћР™ РІРµСЂС€РёРЅС‹. Р”Р»СЏ СЌС‚РѕРіРѕ РЅСѓР¶РЅР° tile-РєРѕРѕСЂРґРёРЅР°С‚Р°
 * РІРµСЂС€РёРЅС‹, РїРѕСЌС‚РѕРјСѓ РІС‹Р·С‹РІР°РµС‚СЃСЏ РёР· sphereizeTileResult СЃ РёСЃС…РѕРґРЅС‹РјРё РїР»РѕСЃРєРёРјРё
 * РїРѕР·РёС†РёСЏРјРё (flatPos), РґРѕ РёС… СЃС„РµСЂРёР·Р°С†РёРё.
 */
function sphereizeBuildingNormals(nrm, flatPos, ctx, centerWX, centerWZ) {
    const out = new Float32Array(nrm.length);
    const ll = [0, 0];
    for (let i = 0; i < nrm.length; i += 3) {
        const wx = flatPos[i] + centerWX;
        const wz = flatPos[i + 2] + centerWZ;
        if (!globeLonLat(ctx, wx, wz, ll)) { out[i + 1] = 1; continue; }
        const sLo = Math.sin(ll[0] * GLOBE_DEG), cLo = Math.cos(ll[0] * GLOBE_DEG);
        const sLa = Math.sin(ll[1] * GLOBE_DEG), cLa = Math.cos(ll[1] * GLOBE_DEG);
        // Р‘Р°Р·РёСЃ (world = ECEF СЃ РѕСЃСЏРјРё X, Z, -Y):
        //   east  в†’ (-sLo, 0, -cLo)
        //   up    в†’ ( cLaВ·cLo, sLa, -cLaВ·sLo)
        //   north в†’ (-sLaВ·cLo, cLa, sLaВ·sLo)
        // РџР»РѕСЃРєРёР№ РјРёСЂ: +x вЂ” РІРѕСЃС‚РѕРє, +y вЂ” РІРІРµСЂС…, +z вЂ” Р®Р“ (world-Z = -projY).
        // РџРѕСЌС‚РѕРјСѓ flat z РїРµСЂРµРІРѕРґРёРј РІ -north, С‚.Рµ. north-РєРѕРјРїРѕРЅРµРЅС‚Р° = -fz.
        const fx = nrm[i], fy = nrm[i + 1], fz = -nrm[i + 2];
        out[i]     = fx * (-sLo)       + fy * (cLa * cLo)  + fz * (-sLa * cLo);
        out[i + 1] = fy * sLa          + fz * cLa;
        out[i + 2] = fx * (-cLo)       + fy * (-cLa * sLo) + fz * (sLa * sLo);
    }
    return out;
}
`;
}
