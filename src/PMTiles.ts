// PMTiles.ts — чтение PMTiles v3 архивов по HTTP Range (спека: "spec (1).md").
//
// Используется тайловыми слоями (растр `texture`, вектор `url`), когда источник
// задан прямой ссылкой на .pmtiles, а не шаблоном {z}/{x}/{y}.

const HEADER_SIZE = 127;
const MAGIC = [0x50, 0x4d, 0x54, 0x69, 0x6c, 0x65, 0x73]; // "PMTiles"

export const PMTILES_TILE_TYPE = {
    UNKNOWN: 0x00,
    MVT: 0x01,
    PNG: 0x02,
    JPEG: 0x03,
    WEBP: 0x04,
    AVIF: 0x05,
    MAPLIBRE_MVT: 0x06,
} as const;

const COMPRESSION = {
    UNKNOWN: 0x00,
    NONE: 0x01,
    GZIP: 0x02,
    BROTLI: 0x03,
    ZSTD: 0x04,
} as const;

interface PMTilesEntry {
    tileId: number;
    offset: number;
    length: number;
    runLength: number;
}

interface PMTilesHeader {
    rootOffset: number;
    rootLength: number;
    metadataOffset: number;
    metadataLength: number;
    leafDirOffset: number;
    leafDirLength: number;
    tileDataOffset: number;
    tileDataLength: number;
    clustered: boolean;
    internalCompression: number;
    tileCompression: number;
    tileType: number;
    minZoom: number;
    maxZoom: number;
}

/** Проверка: является ли строка прямой ссылкой на .pmtiles (без шаблона). */
export function isPMTilesUrl(url: unknown): boolean {
    if (typeof url !== 'string' || !url) return false;
    if (/\{[zxy]\}/.test(url)) return false;
    const path = url.split(/[?#]/, 1)[0];
    return /\.pmtiles$/i.test(path);
}

/* ---------- Низкоуровневые утилиты ---------- */

function readUint64LE(view: DataView, off: number): number {
    // Для координат тайлов и смещений в браузерных архивах значения < 2^53.
    const lo = view.getUint32(off, true);
    const hi = view.getUint32(off + 4, true);
    return hi * 0x100000000 + lo;
}

function readVarint(buf: Uint8Array, pos: { p: number }): number {
    let val = 0;
    let mul = 1;
    for (let i = 0; i < 10; i++) {
        const b = buf[pos.p++];
        if (b === undefined) throw new Error('PMTiles: varint overflow');
        val += (b & 0x7f) * mul;
        if ((b & 0x80) === 0) return val;
        mul *= 128;
    }
    throw new Error('PMTiles: bad varint');
}

/** Преобразование (z, x, y) → TileID по кривой Гильберта (спека, раздел 4.1). */
export function zxyToTileId(z: number, x: number, y: number): number {
    if (z < 0 || z > 31) throw new Error('PMTiles: zoom out of range');
    // Сумма количеств тайлов всех предыдущих уровней: (4^z - 1) / 3.
    let acc = 0;
    for (let t = 0; t < z; t++) acc += Math.pow(4, t);
    const n = Math.pow(2, z);
    let rx = 0, ry = 0, d = 0;
    let xx = x, yy = y;
    for (let s = n / 2; s >= 1; s /= 2) {
        rx = (xx & s) > 0 ? 1 : 0;
        ry = (yy & s) > 0 ? 1 : 0;
        d += s * s * ((3 * rx) ^ ry);
        // rotate (стандартный xy2d: поворот относительно полного размера n)
        if (ry === 0) {
            if (rx === 1) {
                xx = n - 1 - xx;
                yy = n - 1 - yy;
            }
            const tmp = xx; xx = yy; yy = tmp;
        }
    }
    return acc + d;
}

async function decompress(data: ArrayBuffer, compression: number): Promise<ArrayBuffer> {
    if (compression === COMPRESSION.NONE || compression === COMPRESSION.UNKNOWN) return data;
    if (compression === COMPRESSION.GZIP) {
        if (typeof DecompressionStream === 'undefined') {
            throw new Error('PMTiles: DecompressionStream недоступен для gzip');
        }
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
        return await new Response(stream).arrayBuffer();
    }
    throw new Error(`PMTiles: неподдерживаемая компрессия (${compression})`);
}

function decodeDirectory(buf: Uint8Array): PMTilesEntry[] {
    const pos = { p: 0 };
    const n = readVarint(buf, pos);
    const entries: PMTilesEntry[] = new Array(n);

    let lastId = 0;
    for (let i = 0; i < n; i++) {
        lastId += readVarint(buf, pos);
        entries[i] = { tileId: lastId, offset: 0, length: 0, runLength: 0 };
    }
    for (let i = 0; i < n; i++) entries[i].runLength = readVarint(buf, pos);
    for (let i = 0; i < n; i++) entries[i].length = readVarint(buf, pos);
    for (let i = 0; i < n; i++) {
        const v = readVarint(buf, pos);
        if (v === 0 && i > 0) {
            entries[i].offset = entries[i - 1].offset + entries[i - 1].length;
        } else {
            entries[i].offset = v - 1;
        }
    }
    return entries;
}

/** Поиск записи для tileId: точное совпадение или run, либо указатель на leaf. */
function findTile(entries: PMTilesEntry[], tileId: number): PMTilesEntry | null {
    let lo = 0, hi = entries.length - 1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const e = entries[mid];
        if (e.tileId === tileId) return e;
        if (e.tileId < tileId) lo = mid + 1; else hi = mid - 1;
    }
    // hi — последняя запись с tileId < искомого
    if (hi < 0) return null;
    const e = entries[hi];
    if (e.runLength === 0) return e;                       // указатель на leaf directory
    if (tileId - e.tileId < e.runLength) return e;         // тайл внутри run
    return null;
}

/* ---------- Публичный класс ---------- */

export class PMTilesSource {
    readonly url: string;
    private _headerPromise: Promise<PMTilesHeader> | null = null;
    private _rootPromise: Promise<PMTilesEntry[]> | null = null;
    private _leafCache = new Map<number, Promise<PMTilesEntry[]>>();
    private _header: PMTilesHeader | null = null;
    private _metadata: any = null;

    constructor(url: string) {
        this.url = url;
    }

    get header(): PMTilesHeader | null { return this._header; }
    get metadata(): any { return this._metadata; }

    /** Инициализация: header + root directory + metadata. Идемпотентно. */
    init(): Promise<PMTilesHeader> {
        if (!this._headerPromise) {
            this._headerPromise = this._loadHeader().catch((err) => {
                this._headerPromise = null;
                throw err;
            });
        }
        return this._headerPromise;
    }

    private async _loadHeader(): Promise<PMTilesHeader> {
        // Один запрос: header + root directory лежат в первых 16 KiB.
        const first = await this._range(0, 16384);
        if (first.byteLength < HEADER_SIZE) throw new Error('PMTiles: архив слишком короткий');
        const view = new DataView(first);
        const bytes = new Uint8Array(first);
        for (let i = 0; i < MAGIC.length; i++) {
            if (bytes[i] !== MAGIC[i]) throw new Error('PMTiles: неверная сигнатура');
        }
        const version = bytes[7];
        if (version !== 3) throw new Error(`PMTiles: версия ${version} не поддерживается (нужна 3)`);

        const h: PMTilesHeader = {
            rootOffset: readUint64LE(view, 8),
            rootLength: readUint64LE(view, 16),
            metadataOffset: readUint64LE(view, 24),
            metadataLength: readUint64LE(view, 32),
            leafDirOffset: readUint64LE(view, 40),
            leafDirLength: readUint64LE(view, 48),
            tileDataOffset: readUint64LE(view, 56),
            tileDataLength: readUint64LE(view, 64),
            clustered: bytes[96] === 1,
            internalCompression: bytes[97],
            tileCompression: bytes[98],
            tileType: bytes[99],
            minZoom: bytes[100],
            maxZoom: bytes[101],
        };
        this._header = h;

        // root directory — в первых 16 KiB, берём из уже загруженного буфера если влезает
        const rootBytes = h.rootOffset + h.rootLength <= first.byteLength
            ? first.slice(h.rootOffset, h.rootOffset + h.rootLength)
            : await this._range(h.rootOffset, h.rootLength);
        const rootDec = await decompress(rootBytes, h.internalCompression);
        this._rootPromise = Promise.resolve(decodeDirectory(new Uint8Array(rootDec)));

        // metadata (JSON) — опционально, ошибки не фатальны
        if (h.metadataLength > 0) {
            try {
                const mBytes = await this._range(h.metadataOffset, h.metadataLength);
                const mDec = await decompress(mBytes, h.internalCompression);
                this._metadata = JSON.parse(new TextDecoder().decode(mDec));
            } catch (e) {
                console.warn('PMTiles: не удалось прочитать metadata', e);
            }
        }
        return h;
    }

    /** Возвращает байты тайла (z, x, y) или null, если его нет в архиве. */
    async getTile(z: number, x: number, y: number): Promise<ArrayBuffer | null> {
        const h = await this.init();
        if (z < h.minZoom || z > h.maxZoom) return null;

        const tileId = zxyToTileId(z, x, y);
        let entries = await this._rootPromise!;
        let entry = findTile(entries, tileId);

        // Один уровень leaf-директорий (спека рекомендует не больше одного).
        if (entry && entry.runLength === 0) {
            entries = await this._leaf(entry.offset, entry.length);
            entry = findTile(entries, tileId);
        }
        if (!entry || entry.runLength === 0) return null;

        const absOffset = h.tileDataOffset + entry.offset;
        const raw = await this._range(absOffset, entry.length);
        // Тайлы сжимаются по TileCompression (не InternalCompression).
        return await decompress(raw, h.tileCompression);
    }

    /** Тип тайлов архива (PNG/JPEG/WebP/AVIF/MVT/...). */
    get tileType(): number { return this._header?.tileType ?? PMTILES_TILE_TYPE.UNKNOWN; }

    private _leaf(offset: number, length: number): Promise<PMTilesEntry[]> {
        let p = this._leafCache.get(offset);
        if (!p) {
            const h = this._header!;
            p = (async () => {
                const abs = h.leafDirOffset + offset;
                const raw = await this._range(abs, length);
                const dec = await decompress(raw, h.internalCompression);
                return decodeDirectory(new Uint8Array(dec));
            })();
            this._leafCache.set(offset, p);
            // Не держим бесконечно: при ошибке удаляем из кэша.
            p.catch(() => this._leafCache.delete(offset));
        }
        return p;
    }

    private async _range(offset: number, length: number): Promise<ArrayBuffer> {
        const resp = await fetch(this.url, {
            headers: { Range: `bytes=${offset}-${offset + length - 1}` },
        });
        if (!resp.ok && resp.status !== 206) {
            throw new Error(`PMTiles: HTTP ${resp.status} при Range-запросе`);
        }
        const buf = await resp.arrayBuffer();
        // Сервер без поддержки Range вернёт 200 со всем файлом — вырезаем нужное.
        if (resp.status === 200 && buf.byteLength !== length) {
            return buf.slice(offset, offset + length);
        }
        return buf;
    }
}

/**
 * Байты векторного тайла (z, x, y) для источника VectorTile.url:
 *  • .pmtiles → Range-чтение из архива;
 *  • шаблон {z}/{x}/{y} → обычный fetch.
 * Бросает ошибку при HTTP-ошибке (как и прежний fetch-путь).
 */
export async function fetchVectorTileBytes(
    source: string, z: number, x: number, y: number,
): Promise<ArrayBuffer | null> {
    if (isPMTilesUrl(source)) {
        return await getPMTilesSource(source).getTile(z, x, y);
    }
    const url = source
        .replaceAll('{z}', String(z))
        .replaceAll('{x}', String(x))
        .replaceAll('{y}', String(y));
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${url}`);
    return await resp.arrayBuffer();
}

/* ---------- Ключи тайлов для кэшей ---------- */

/** Синтетический ключ тайла: `<archiveUrl>#pmtiles/z/x/y`. Не попадает в сеть. */
export function pmtilesTileKey(archiveUrl: string, z: number, x: number, y: number): string {
    return `${archiveUrl}#pmtiles/${z}/${x}/${y}`;
}

/** Разбор ключа из pmtilesTileKey; null, если ключ обычный URL. */
export function parsePMTilesTileKey(key: string):
    { url: string; z: number; x: number; y: number } | null {
    const m = /^(.*)#pmtiles\/(\d+)\/(\d+)\/(\d+)$/.exec(key ?? '');
    if (!m) return null;
    return { url: m[1], z: +m[2], x: +m[3], y: +m[4] };
}

/* ---------- Реестр источников (по URL) ---------- */

const _sources = new Map<string, PMTilesSource>();

/** Общий экземпляр источника на URL — заголовок/директории читаются один раз. */
export function getPMTilesSource(url: string): PMTilesSource {
    let s = _sources.get(url);
    if (!s) {
        s = new PMTilesSource(url);
        _sources.set(url, s);
    }
    return s;
}
