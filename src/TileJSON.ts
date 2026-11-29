// TileJSON.ts — разбор TileJSON 2.x/3.x (tiles.json) для тайловых источников.
//
// Из документа берётся шаблон `tiles[0]` (растр или векторный pbf) либо ссылка
// на .pmtiles, если она указана. Результат передаётся слоям, которые после
// этого работают так же, как при прямом шаблоне/PMTiles.

import { isPMTilesUrl } from './PMTiles.js';

export interface TileJsonInfo {
    /** Шаблон {z}/{x}/{y} или прямая ссылка на .pmtiles. */
    tileSource: string;
    format: string | null;
    minzoom: number | null;
    maxzoom: number | null;
    bounds: [number, number, number, number] | null;
    attribution: string | null;
    name: string | null;
    vectorLayers: any[] | null;
    raw: any;
}

/** Похоже ли на tiles.json: не шаблон и не .pmtiles, а JSON-документ TileJSON. */
export function isTileJsonUrl(url: unknown): boolean {
    if (typeof url !== 'string' || !url) return false;
    if (/\{[zxy]\}/.test(url)) return false;
    if (isPMTilesUrl(url)) return false;
    const path = url.split(/[?#]/, 1)[0];
    return /\.json$/i.test(path) || /tiles\.json$/i.test(path);
}

function pickTileSource(doc: any): string {
    const tiles = Array.isArray(doc?.tiles) ? doc.tiles : [];
    const fromTiles = tiles.find((t: any) => typeof t === 'string' && t.length > 0);
    if (fromTiles) return fromTiles;
    // Некоторые серверы отдают только ссылку на архив
    if (typeof doc?.pmtiles === 'string' && doc.pmtiles) return doc.pmtiles;
    throw new Error('TileJSON: в документе нет поля tiles/pmtiles');
}

/** Загружает и разбирает tiles.json. Бросает ошибку при сетевой/формат-ошибке. */
export async function resolveTileJson(url: string): Promise<TileJsonInfo> {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`TileJSON: HTTP ${resp.status} для ${url}`);
    const doc = await resp.json();
    const tileSource = pickTileSource(doc);

    const num = (v: any): number | null => (Number.isFinite(Number(v)) && v !== null && v !== '')
        ? Number(v) : null;
    const bounds = Array.isArray(doc.bounds) && doc.bounds.length === 4
        ? (doc.bounds.map(Number) as [number, number, number, number])
        : null;

    return {
        tileSource,
        format: typeof doc.format === 'string' ? doc.format : null,
        minzoom: num(doc.minzoom),
        maxzoom: num(doc.maxzoom),
        bounds,
        attribution: typeof doc.attribution === 'string' ? doc.attribution : null,
        name: typeof doc.name === 'string' ? doc.name : null,
        vectorLayers: Array.isArray(doc.vector_layers) ? doc.vector_layers : null,
        raw: doc,
    };
}

/** Кэш документов по URL: один fetch на tiles.json, сколько бы слоёв его ни использовали. */
const _cache = new Map<string, Promise<TileJsonInfo>>();

export function getTileJson(url: string): Promise<TileJsonInfo> {
    let p = _cache.get(url);
    if (!p) {
        p = resolveTileJson(url).catch((err) => {
            _cache.delete(url);
            throw err;
        });
        _cache.set(url, p);
    }
    return p;
}
