// Публичная точка входа этапа A: интерпретатор MapLibre Style Spec.
// Модуль самодостаточен и пока не подключён к рендеру.
export { evaluateExpression, isExpression, parseColor, ExpressionError, SUPPORTED_OPERATORS, } from './expression.js';
export { normalizeFilter, evaluateFilter } from './filter.js';
export { parseStyle, withApiKey, StyleParseError, } from './parseStyle.js';
