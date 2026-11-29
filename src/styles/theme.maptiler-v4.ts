// theme.maptiler-v4.ts — оформление слоёв MapTiler Planet v4 по исходным слоям.
//
// В отличие от OMT-темы, стиль задаётся для КАЖДОГО слоя v4 отдельно: у v4
// категория часто совпадает с именем слоя (wood, forest, vegetation…), а не с
// полем class. Поэтому цвет привязан к слою, а не к классу внутри него.
//
// Ключи — имена исходных слоёв v4 (см. vector_layers из tiles.json).
// Формат значений совпадает с theme.light.ts и читается воркером без изменений.

const POLY = { type: 'geometry', in: [3] } as const;
const LINE = { type: 'geometry', in: [2] } as const;
const POINT = { type: 'geometry', in: [1] } as const;

export const MAPTILER_V4_THEME_LAYERS: Record<string, any> = {
    // ── Покрытие (landcover) ───────────────────────────────────────────
    // Палитра и непрозрачность ближе к эталону MapTiler.
    vegetation:  { filter: POLY, color: 0xa8c97a, opacity: 0.95 },
    scrub:       { filter: POLY, color: 0xc9b38a, opacity: 0.95 },
    wood:        { filter: POLY, color: 0x6fa85a, opacity: 1 },
    forest:      { filter: POLY, color: 0x5f9c4e, opacity: 1 },
    grass:       { filter: POLY, color: 0xd6e6a0, opacity: 1 },
    wetland:     { filter: POLY, color: 0x9fd6c4, opacity: 0.95 },
    ice:         { filter: POLY, color: 0xffffff, opacity: 1 },
    rock:        { filter: POLY, color: 0xd9b8a8, opacity: 0.95 },
    sand:        { filter: POLY, color: 0xf2e3b3, opacity: 1 },
    farmland:    { filter: POLY, color: 0xe6e0b0, opacity: 0.95 },

    // ── Землепользование (landuse) ─────────────────────────────────────
    residential:  { filter: POLY, color: 0xf1d8d8, opacity: 1 },
    commercial:   { filter: POLY, color: 0xf0c0c0, opacity: 1 },
    industrial:   { filter: POLY, color: 0xe6d0e0, opacity: 0.95 },
    construction: { filter: POLY, color: 0xe0dcc8, opacity: 0.9 },
    cemetery:     { filter: POLY, color: 0xc8dcc0, opacity: 1 },
    military:     { filter: POLY, color: 0xe8c4c0, opacity: 0.9 },
    dam:          { filter: POLY, color: 0xe6d0e0, opacity: 0.95 },
    pier:         { filter: POLY, color: 0xf8f4f0, opacity: 1 },
    hospital:     { filter: POLY, color: 0xffc8dc, opacity: 1 },
    education:    { filter: POLY, color: 0xf0e0c0, opacity: 1 },
    leisure:      { filter: POLY, color: 0xb8e0a0, opacity: 1 },

    // ── Охраняемые территории ─────────────────────────────────────────
    protected_area: { filter: POLY, color: 0xb8dca0, opacity: 0.85 },

    // ── Вода ──────────────────────────────────────────────────────────
    water: {
        filter: POLY, color: 0xa6e4e4,
        opacity: { type: 'match', by: 'intermittent', values: { 1: 0.85, _default: 1 } },
    },
    water_centroid: { filter: POINT, color: '#74aee9', radius: 0,
        textColor: '#74aee9', fontSize: '13px', textFontStyle: 'italic', textPriority: 40 },
    waterway: {
        filter: LINE, color: 0xa0c8f0,
        width: { type: 'zoom', stops: [[10, 0.8], [20, 6]] },
        textColor: '#74aee9', fontSize: '14px', textFontStyle: 'italic',
        textPlacement: 'along', textZoomMin: 10, textZoomMax: 21, textPriority: 50,
    },

    // ── Здания ────────────────────────────────────────────────────────
    building: { filter: POLY, color: 0xf2eae2, opacity: 1 },

    // ── Дороги и транспорт ────────────────────────────────────────────
    road: {
        filter: LINE, color: 0xffffff,
        width: { type: 'zoom', stops: [[10, 0.5], [16, 3], [20, 12]] },
    },
    railway: {
        filter: LINE, color: 0x9a9a9a,
        width: { type: 'zoom', stops: [[10, 0.4], [16, 1.5], [20, 4]] },
    },
    pathway:   { filter: LINE, color: 0xf0f0f0, width: { type: 'zoom', stops: [[14, 0.5], [20, 3]] } },
    pedestrian:{ filter: POLY, color: 0xf0f0f0, opacity: 1 },
    aviation:  { filter: POLY, color: 0xe8e8e8, opacity: 1 },
    aviation_line: { filter: LINE, color: 0xd0d0d0, width: { type: 'zoom', stops: [[10, 0.5], [20, 4]] } },
    ferry:     { filter: LINE, color: 0x6c9fb6, width: 1, dash: [2, 2] },
    bridge:    { filter: POLY, color: 0xffeaaa, opacity: 1 },
    subway:    { filter: LINE, color: 0x8e8e8e, width: 1 },
    aerialway: { filter: LINE, color: 0x888888, width: 1 },
    traffic_control: { filter: LINE, color: 0x9a9a9a, width: 1 },

    // ── Границы ───────────────────────────────────────────────────────
    country_border: { filter: LINE, color: 0x888888, width: { type: 'zoom', stops: [[2, 0.5], [10, 1.2]] } },
    country_border_disputed: { filter: LINE, color: 0x888888, width: 1, dash: [3, 3] },
    sub_border:     { filter: LINE, color: 0xaaaaaa, width: { type: 'zoom', stops: [[6, 0.3], [12, 0.8]] } },

    // ── Здания: номера домов и POI (точки) ────────────────────────────
    building_number: { filter: POINT, color: 0x888888, radius: 0,
        textColor: '#666666', fontSize: '11px', textPriority: 90 },
    poi_food:       { filter: POINT, color: 0xc02fd6, radius: 3, textColor: '#666666', fontSize: '12px', textPriority: 60 },
    poi_shopping:   { filter: POINT, color: 0xc02fd6, radius: 3, textColor: '#666666', fontSize: '12px', textPriority: 60 },
    poi_healthcare: { filter: POINT, color: 0xe0245e, radius: 3, textColor: '#666666', fontSize: '12px', textPriority: 60 },
    poi_education:  { filter: POINT, color: 0x7b4fd6, radius: 3, textColor: '#666666', fontSize: '12px', textPriority: 60 },
    poi_culture:    { filter: POINT, color: 0xc02fd6, radius: 3, textColor: '#666666', fontSize: '12px', textPriority: 60 },
    poi_public:     { filter: POINT, color: 0x7b4fd6, radius: 3, textColor: '#666666', fontSize: '12px', textPriority: 60 },
    poi_sport:      { filter: POINT, color: 0x3fa35a, radius: 3, textColor: '#666666', fontSize: '12px', textPriority: 60 },
    poi_transport:  { filter: POINT, color: 0x5a6a8a, radius: 3, textColor: '#666666', fontSize: '12px', textPriority: 60 },
    poi_tourism:    { filter: POINT, color: 0xd9a23a, radius: 3, textColor: '#666666', fontSize: '12px', textPriority: 60 },
    poi_accommodation: { filter: POINT, color: 0x9a6ad0, radius: 3, textColor: '#666666', fontSize: '12px', textPriority: 60 },
    poi_station:    { filter: POINT, color: 0x404040, radius: 3, textColor: '#444444', fontSize: '12px', textPriority: 70 },
    poi_industrial: { filter: POINT, color: 0x908070, radius: 3, textColor: '#666666', fontSize: '12px', textPriority: 60 },

    // ── Подписи мест ──────────────────────────────────────────────────
    place_label:   { filter: POINT, textColor: '#333333', fontSize: '13px', textPriority: 60 },
    town_label:    { filter: POINT, textColor: '#333333', fontSize: '13px', textPriority: 60 },
    city_label:    { filter: POINT, textColor: '#222222', fontSize: '15px', textPriority: 70 },
    country_label: { filter: POINT, textColor: '#222222', fontSize: '16px', textPriority: 90 },
    state_label:   { filter: POINT, textColor: '#555555', fontSize: '12px', textPriority: 50 },
    island_label:  { filter: POINT, textColor: '#555555', fontSize: '12px', textPriority: 40 },
    archipelago_label: { filter: LINE, textColor: '#555555', fontSize: '13px', textPriority: 40 },
    continent_label:   { filter: POINT, textColor: '#444444', fontSize: '18px', textPriority: 95 },
    country_disputed_label: { filter: POINT, textColor: '#555555', fontSize: '12px', textPriority: 50 },
    protected_area_major_label: { filter: LINE, textColor: '#3a6b2a', fontSize: '13px', textPriority: 45 },
    protected_area_minor_label: { filter: POINT, textColor: '#3a6b2a', fontSize: '12px', textPriority: 40 },

    // ── Подписи дорог и транспорта ────────────────────────────────────
    road_label:      { filter: LINE, textColor: '#555555', fontSize: '12px', textPlacement: 'along', textPriority: 50 },
    railway_label:   { filter: LINE, textColor: '#555555', fontSize: '12px', textPlacement: 'along', textPriority: 40 },
    pathway_label:   { filter: LINE, textColor: '#555555', fontSize: '11px', textPlacement: 'along', textPriority: 30 },
    pedestrian_label:{ filter: LINE, textColor: '#555555', fontSize: '11px', textPlacement: 'along', textPriority: 30 },
    subway_label:    { filter: LINE, textColor: '#555555', fontSize: '11px', textPlacement: 'along', textPriority: 30 },
    ferry_label:     { filter: LINE, textColor: '#555555', fontSize: '11px', textPlacement: 'along', textPriority: 30 },
    aerialway_label: { filter: LINE, textColor: '#555555', fontSize: '11px', textPlacement: 'along', textPriority: 30 },
    bridge_label:    { filter: POINT, textColor: '#555555', fontSize: '11px', textPriority: 30 },
    water_label:     { filter: LINE, textColor: '#74aee9', fontSize: '13px', textFontStyle: 'italic', textPlacement: 'along', textPriority: 50 },
    military_label:  { filter: POINT, textColor: '#7a4a4a', fontSize: '12px', textPriority: 40 },
};
