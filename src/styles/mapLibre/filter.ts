// filter.ts — фильтры слоёв MapLibre Style Spec.
//
// Поддерживаются оба формата:
//  • legacy:     ["==", "key", value], ["in", "key", v1, v2], ["has", "key"], ...
//  • expression: ["==", ["get", "key"], value], ["in", ["get", "key"], ["literal", [...]]], ...
//
// Legacy-форма сводится к выражению: строковый ключ первого аргумента
// заменяется на ["get", key], а ["geometry-type"] и ["$type"] — на свои выражения.

import { evaluateExpression, ExpressionError, type EvalContext } from './expression.js';

type Filter = any;

const LEGACY_COMPARISON = new Set(['==', '!=', '<', '<=', '>', '>=']);
const LEGACY_IN = new Set(['in', '!in']);

/**
 * Приводит фильтр legacy-формы к expression-форме.
 * Фильтры уже в expression-форме возвращаются без изменений.
 */
export function normalizeFilter(filter: Filter): Filter {
    if (!Array.isArray(filter) || filter.length === 0) return filter;
    const [op, ...args] = filter;

    if (op === 'all' || op === 'any' || op === 'none') {
        const inner = args.map(normalizeFilter);
        return op === 'none' ? ['!', ['any', ...inner]] : [op, ...inner];
    }

    if (op === '!') return ['!', normalizeFilter(args[0])];

    if (op === 'has' || op === '!has') {
        const expr = ['has', args[0]];
        return op === '!has' ? ['!', expr] : expr;
    }

    if (LEGACY_COMPARISON.has(op) || LEGACY_IN.has(op)) {
        // legacy: первый аргумент — строковый ключ; в expression-форме — ["get", key].
        // Для in/!in значения идут плоским списком после ключа — форма совпадает
        // с expression-вариантом, поэтому дополнительных преобразований не нужно.
        const [first, ...rest] = args;
        const lhs = typeof first === 'string' ? ['get', first] : first;
        return [op, lhs, ...rest];
    }

    return filter;
}

/** Вычисляет фильтр. Пустой или отсутствующий фильтр пропускает всё. */
export function evaluateFilter(filter: Filter, ctx: EvalContext): boolean {
    if (filter === undefined || filter === null) return true;
    const normalized = normalizeFilter(filter);
    try {
        return Boolean(evaluateExpression(normalized, ctx));
    } catch (err) {
        // Ошибка выражения в фильтре не должна валить весь слой: фича отбрасывается.
        if (err instanceof ExpressionError) return false;
        throw err;
    }
}
