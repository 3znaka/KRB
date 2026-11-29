// parseStyle.ts — разбор MapLibre Style Spec (style.json) в нормализованную модель.
//
// Модуль не делает запросов по сети и не рисует: он принимает уже загруженный
// JSON-объект (или URL, загружаемый вызывающим кодом) и возвращает проверенную
// структуру. Рендер подключается на следующих этапах.
//
// Что делает:
//  • проверяет version === 8 и наличие обязательных полей;
//  • подставляет apiKey во все URL стиля (sources, glyphs, sprite);
//  • собирает sources и layers в порядке отрисовки;
//  • сохраняет glyphs/sprite/center/zoom/metadata без изменений.

export class StyleParseError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'StyleParseError';
    }
}

export type LayerType =
    | 'background' | 'fill' | 'line' | 'symbol' | 'circle'
    | 'raster' | 'hillshade' | 'fill-extrusion' | 'heatmap' | 'sky';

export interface StyleSource {
    id: string;
    type: 'vector' | 'raster' | 'raster-dem' | 'geojson' | 'image' | 'video' | string;
    url?: string;
    tiles?: string[];
    attribution?: string;
    minzoom?: number;
    maxzoom?: number;
    bounds?: [number, number, number, number];
    /** Исходный объект источника без изменений (для полей, которые не разобраны). */
    raw: Record<string, any>;
}

export interface StyleLayer {
    id: string;
    type: LayerType | string;
    source?: string;
    sourceLayer?: string;
    minzoom?: number;
    maxzoom?: number;
    /** Порядковый номер в стиле — определяет порядок отрисовки. */
    index: number;
    filter?: any;
    layout: Record<string, any>;
    paint: Record<string, any>;
    metadata?: Record<string, any>;
    raw: Record<string, any>;
}

export interface ParsedStyle {
    name?: string;
    version: 8;
    sources: Record<string, StyleSource>;
    layers: StyleLayer[];
    glyphs?: string;
    sprite?: string;
    center?: [number, number];
    zoom?: number;
    bearing?: number;
    pitch?: number;
    metadata: Record<string, any>;
    /** Исходный style.json после подстановки ключа (для диагностики). */
    raw: Record<string, any>;
}

export interface ParseStyleOptions {
    /** Ключ, который подставляется во все URL стиля (sources, glyphs, sprite). */
    apiKey?: string;
    /** Имя параметра, куда подставляется ключ. По умолчанию 'key' (как у MapTiler). */
    apiKeyParam?: string;
}

/** Добавляет параметр ключа к URL, если его там ещё нет. */
export function withApiKey(url: string, apiKey: string | undefined, param = 'key'): string {
    if (!apiKey || typeof url !== 'string' || url.length === 0) return url;
    // Не дублируем: если ключ уже в URL — оставляем как есть.
    const re = new RegExp(`[?&]${param}=`);
    if (re.test(url)) return url;
    const sep = url.includes('?') ? '&' : '?';
    return `${url}${sep}${param}=${encodeURIComponent(apiKey)}`;
}

function assertObject(value: unknown, what: string): asserts value is Record<string, any> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new StyleParseError(`${what}: ожидался объект`);
    }
}

function parseSources(raw: unknown, apiKey: string | undefined, param: string): Record<string, StyleSource> {
    assertObject(raw, 'sources');
    const out: Record<string, StyleSource> = {};
    for (const [id, src] of Object.entries(raw)) {
        assertObject(src, `source "${id}"`);
        const type = String(src.type ?? '');
        if (!type) throw new StyleParseError(`source "${id}": не задан type`);
        out[id] = {
            id,
            type,
            url: typeof src.url === 'string' ? withApiKey(src.url, apiKey, param) : undefined,
            tiles: Array.isArray(src.tiles)
                ? src.tiles.map((t: string) => withApiKey(t, apiKey, param))
                : undefined,
            attribution: typeof src.attribution === 'string' ? src.attribution : undefined,
            minzoom: typeof src.minzoom === 'number' ? src.minzoom : undefined,
            maxzoom: typeof src.maxzoom === 'number' ? src.maxzoom : undefined,
            bounds: Array.isArray(src.bounds) && src.bounds.length === 4
                ? (src.bounds.map(Number) as [number, number, number, number])
                : undefined,
            raw: src,
        };
    }
    return out;
}

function parseLayers(raw: unknown): StyleLayer[] {
    if (!Array.isArray(raw)) throw new StyleParseError('layers: ожидался массив');
    const seen = new Set<string>();
    return raw.map((layer, index) => {
        assertObject(layer, `layer #${index}`);
        const id = String(layer.id ?? '');
        if (!id) throw new StyleParseError(`layer #${index}: не задан id`);
        if (seen.has(id)) throw new StyleParseError(`layer "${id}": повторяющийся id`);
        seen.add(id);
        const type = String(layer.type ?? '');
        if (!type) throw new StyleParseError(`layer "${id}": не задан type`);
        return {
            id,
            type,
            source: typeof layer.source === 'string' ? layer.source : undefined,
            sourceLayer: typeof layer['source-layer'] === 'string' ? layer['source-layer'] : undefined,
            minzoom: typeof layer.minzoom === 'number' ? layer.minzoom : undefined,
            maxzoom: typeof layer.maxzoom === 'number' ? layer.maxzoom : undefined,
            index,
            filter: layer.filter,
            layout: layer.layout ?? {},
            paint: layer.paint ?? {},
            metadata: layer.metadata,
            raw: layer,
        };
    });
}

/**
 * Разбирает style.json. Бросает StyleParseError при нарушении обязательной структуры.
 */
export function parseStyle(input: unknown, options: ParseStyleOptions = {}): ParsedStyle {
    assertObject(input, 'style');
    if (input.version !== 8) {
        throw new StyleParseError(`поддерживается только version 8, получено ${input.version}`);
    }
    const param = options.apiKeyParam ?? 'key';
    const apiKey = options.apiKey;

    const sources = parseSources(input.sources ?? {}, apiKey, param);
    const layers = parseLayers(input.layers ?? []);

    // Ссылки слоёв на несуществующие источники — ошибка стиля.
    for (const layer of layers) {
        if (layer.source !== undefined && !sources[layer.source]) {
            throw new StyleParseError(`layer "${layer.id}": источник "${layer.source}" не объявлен`);
        }
    }

    return {
        name: typeof input.name === 'string' ? input.name : undefined,
        version: 8,
        sources,
        layers,
        glyphs: typeof input.glyphs === 'string' ? withApiKey(input.glyphs, apiKey, param) : undefined,
        sprite: typeof input.sprite === 'string' ? withApiKey(input.sprite, apiKey, param) : undefined,
        center: Array.isArray(input.center) ? (input.center as [number, number]) : undefined,
        zoom: typeof input.zoom === 'number' ? input.zoom : undefined,
        bearing: typeof input.bearing === 'number' ? input.bearing : undefined,
        pitch: typeof input.pitch === 'number' ? input.pitch : undefined,
        metadata: (input.metadata ?? {}) as Record<string, any>,
        raw: input,
    };
}
