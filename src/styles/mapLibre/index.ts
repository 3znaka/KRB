// Публичная точка входа этапа A: интерпретатор MapLibre Style Spec.
// Модуль самодостаточен и пока не подключён к рендеру.

export {
    evaluateExpression,
    isExpression,
    parseColor,
    ExpressionError,
    SUPPORTED_OPERATORS,
    type EvalContext,
} from './expression.js';
export { normalizeFilter, evaluateFilter } from './filter.js';
export {
    parseStyle,
    withApiKey,
    StyleParseError,
    type ParsedStyle,
    type StyleLayer,
    type StyleSource,
    type LayerType,
    type ParseStyleOptions,
} from './parseStyle.js';
