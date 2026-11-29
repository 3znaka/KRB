// spec.maptiler-v4.ts — соответствие слоёв MapTiler Planet v4 (tiles.json v4)
// нашим ключам темы (см. spec.openmaptiles.ts).
//
// Один ключ темы может покрывать несколько исходных слоёв v4: в каждом случае
// для каждого исходного слоя создаётся отдельный стиль с тем же оформлением
// и своим `sourceLayer`. Воркер при этом не меняется (sourceLayer — строка).

import type { TileSpec } from './types.js';

/** Ключ темы → исходные слои v4, которые на него переходят. */
export const MAPTILER_V4_LAYER_MAP: Record<string, string[]> = {
    landcover:            ['vegetation', 'scrub', 'wood', 'forest', 'wetland', 'ice', 'rock', 'sand'],
    landuse:              ['farmland', 'residential', 'commercial', 'industrial', 'cemetery',
                           'hospital', 'education', 'military', 'construction', 'leisure', 'dam', 'pier'],
    landuse_amenity:      ['education', 'hospital', 'commercial'],
    landuse_recreation:   ['leisure', 'grass'],
    park:                 ['protected_area'],
    water:                ['water'],
    waterway:             ['waterway'],
    building:             ['building'],
    transportation:       ['road', 'railway', 'aerialway', 'ferry', 'pedestrian', 'pathway',
                           'subway', 'aviation_line', 'traffic_control', 'bridge'],
    aeroway:              ['aviation'],
    boundary:             ['country_border', 'country_border_disputed', 'sub_border'],
    water_name:           ['water_label', 'water_centroid'],
    transportation_name:  ['road_label', 'railway_label', 'pathway_label', 'pedestrian_label',
                           'aerialway_label', 'subway_label', 'ferry_label', 'bridge_label'],
    poi:                  ['poi_food', 'poi_healthcare', 'poi_shopping', 'poi_culture',
                           'poi_education', 'poi_public', 'poi_sport', 'poi_transport',
                           'poi_tourism', 'poi_station', 'poi_accommodation', 'poi_industrial'],
    place:                ['place_label', 'town_label', 'city_label', 'country_label',
                           'state_label', 'island_label', 'continent_label',
                           'country_disputed_label', 'archipelago_label'],
    // В v4 нет вершин и аэродромных подписей отдельным слоем.
    mountain_peak:        [],
    aerodrome_label:      [],
    housenumber:          ['building_number'],
};

/** Ключи темы, которые v4 не покрывает: их стили просто не создаются. */
export function isMapTilerV4Vector(vectorLayers: any[] | null | undefined): boolean {
    if (!Array.isArray(vectorLayers) || vectorLayers.length === 0) return false;
    const ids = new Set(vectorLayers.map((l: any) => l?.id));
    // Признак v4: есть слои poi_* и road_label (в OMT их нет).
    return ids.has('road_label') && ids.has('poi_food');
}

/** Спецификация, совместимая с resolveStyle: один исходный слой на ключ темы. */
export const MAPTILER_V4_SPEC: TileSpec = {
    name: 'MapTiler Planet v4',
    layers: Object.fromEntries(
        Object.keys(MAPTILER_V4_LAYER_MAP).map((key) => [key, { geometry: 'polygon' as const }]),
    ) as TileSpec['layers'],
};
