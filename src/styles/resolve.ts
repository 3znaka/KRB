// styles/resolve.ts
import type { TileSpec, Theme } from './types.js';

export function resolveStyle(spec: TileSpec, theme: Theme): Record<string, any> {
  const result: Record<string, any> = {};

for (const [layerName, layerStyle] of Object.entries(theme.layers)) {
  const style = structuredClone(layerStyle);
  const specLayer = spec.layers[layerName];
  if (specLayer?.sourceLayer) style.sourceLayer = specLayer.sourceLayer;
  result[layerName] = style;
}

  const poiSpec = spec.layers.poi;
  const poiStyle = result.poi;

  if (poiSpec?.poiClasses && poiStyle) {
    const iconValues: Record<string, string> = {};
    const classColors: Record<string, string> = {};

    for (const [cls, info] of Object.entries(poiSpec.poiClasses)) {
      const icon = theme.poiIconOverrides?.[cls] ?? info.icon ?? cls;
      iconValues[cls] = icon;
      classColors[cls] = theme.poiCategories[info.category] ?? theme.poiCategories.other ?? '#888888';
    }

    poiStyle.iconImage = {
      type: 'match',
      by: 'class',
      values: iconValues,
      _default: theme.poiDefaultIcon ?? 'marker',
    };
    poiStyle.classColors = classColors;
  }

  return result;
}

/**
 * Для схемы MapTiler v4: размножает стиль каждого ключа темы на все исходные
 * слои v4 (`sourceLayer` — один исходный слой на стиль). Ключи без соответствия
 * пропускаются. Стиль без sourceLayer в теме наследует имя ключа.
 */
export function expandStylesForMapTilerV4(
    styles: Record<string, any>,
    map: Record<string, string[]>,
): Record<string, any> {
    const out: Record<string, any> = {};
    for (const [key, style] of Object.entries(styles)) {
        const sources = map[key];
        if (!sources || sources.length === 0) continue;
        sources.forEach((src, i) => {
            const clone = structuredClone(style);
            clone.sourceLayer = src;
            // Категория = имя слоя, если в v4 у слоя нет поля class (см. воркер).
            clone.classFromLayer = true;
            // Для первого источника сохраняем исходное имя ключа (подписи, порядок
            // слоёв и фильтры в LAYER_RENDER_ORDER опираются на него).
            out[i === 0 ? key : `${key}__${src}`] = clone;
        });
    }
    return out;
}

// Экспортируем «собранный» дефолт — совместим с тем, что раньше лежало
// в vectorTileDefaults.ts.
import { OPENMAPTILES_SPEC } from './spec.openmaptiles.js';
import { LIGHT_THEME } from './theme.light.js';

export const DEFAULT_STYLES = resolveStyle(OPENMAPTILES_SPEC, LIGHT_THEME);
export const LAYER_RENDER_ORDER = LIGHT_THEME.layerOrder;