// expression.ts — вычисление выражений MapLibre Style Spec.
//
// Выражение — это массив вида ["op", ...args]. Литералы (числа, строки,
// булевы, массивы, не начинающиеся с оператора) возвращаются как есть.
// Модуль самостоятельный: в существующий путь рендера не подключён.
//
// Поддерживаемые операторы — см. EXPRESSION_OPS. Незнакомый оператор
// приводит к ExpressionError, а не к молчаливому undefined: так ошибки
// в стиле видны сразу.

export class ExpressionError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ExpressionError';
    }
}

/** Контекст вычисления: свойства фичи, зум и тип геометрии. */
export interface EvalContext {
    /** Свойства фичи. */
    properties: Record<string, any>;
    /** Текущий зум карты (можно дробный). */
    zoom: number;
    /** 1 — Point, 2 — LineString, 3 — Polygon (как в MVT). */
    geometryType?: 1 | 2 | 3 | number;
    /** Идентификатор фичи, если есть. */
    id?: string | number;
}

type Expr = any;
type Evaluator = (args: Expr[], ctx: EvalContext) => any;

/* ───────────────────────── helpers ───────────────────────── */

const GEOMETRY_NAMES: Record<number, string> = { 1: 'Point', 2: 'LineString', 3: 'Polygon' };

function isOperatorArray(x: unknown): x is Expr[] {
    return Array.isArray(x) && x.length > 0 && typeof x[0] === 'string';
}

/** Поддерживаемые MapLibre-интерполяции кривой. */
function interpolateFactor(type: Expr, input: number, lower: number, upper: number): number {
    if (upper === lower) return 0;
    const t = (input - lower) / (upper - lower);
    if (!Array.isArray(type) || type.length === 0) return t;
    switch (type[0]) {
        case 'linear':
            return t;
        case 'exponential': {
            const base = Number(type[1]);
            if (!Number.isFinite(base)) throw new ExpressionError('interpolate: exponential base');
            // base = 1 — предел формулы равен линейной интерполяции (избегаем 0/0).
            if (Math.abs(base - 1) < 1e-9) return t;
            if (Math.abs(base) < 1e-9) return t;
            return (Math.pow(base, input - lower) - 1) / (Math.pow(base, upper - lower) - 1);
        }
        case 'cubic-bezier': {
            // Упрощение: линейная интерполяция. Точная кубическая кривая — отдельная задача.
            return t;
        }
        default:
            throw new ExpressionError(`interpolate: неизвестный тип "${type[0]}"`);
    }
}

function lerp(a: any, b: any, t: number): any {
    if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * t;
    if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
        return a.map((v: number, i: number) => v + (b[i] - v) * t);
    }
    // Цвета-строки: пара hex/hsl/rgb интерполируется через RGB-координаты.
    if (typeof a === 'string' && typeof b === 'string') {
        const ca = parseColor(a), cb = parseColor(b);
        if (ca && cb) {
            const r = Math.round(ca[0] + (cb[0] - ca[0]) * t);
            const g = Math.round(ca[1] + (cb[1] - ca[1]) * t);
            const bl = Math.round(ca[2] + (cb[2] - ca[2]) * t);
            const alpha = ca[3] + (cb[3] - ca[3]) * t;
            return alpha < 1 ? `rgba(${r}, ${g}, ${bl}, ${alpha})` : `rgb(${r}, ${g}, ${bl})`;
        }
    }
    return t < 0.5 ? a : b;
}

/**
 * Разбор цвета в RGBA. Поддерживает #rgb, #rrggbb, rgb(), rgba(), hsl(), hsla().
 * Возвращает null, если формат не распознан.
 */
export function parseColor(s: string): [number, number, number, number] | null {
    const str = s.trim();
    if (str[0] === '#') {
        let h = str.slice(1);
        if (h.length === 3) h = h.split('').map((c) => c + c).join('');
        if (h.length !== 6) return null;
        const n = parseInt(h, 16);
        if (Number.isNaN(n)) return null;
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
    }
    const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(str);
    if (rgb) {
        return [+rgb[1], +rgb[2], +rgb[3], rgb[4] !== undefined ? +rgb[4] : 1];
    }
    const hsl = /^hsla?\(\s*([\d.]+)\s*,\s*([\d.]+)%\s*,\s*([\d.]+)%\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(str);
    if (hsl) {
        const [r, g, b] = hslToRgb(+hsl[1], +hsl[2] / 100, +hsl[3] / 100);
        return [r, g, b, hsl[4] !== undefined ? +hsl[4] : 1];
    }
    return null;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
    const hh = ((h % 360) + 360) % 360 / 360;
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const f = (t: number) => {
        let tt = t;
        if (tt < 0) tt += 1;
        if (tt > 1) tt -= 1;
        if (tt < 1 / 6) return p + (q - p) * 6 * tt;
        if (tt < 1 / 2) return q;
        if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
        return p;
    };
    return [Math.round(f(hh + 1 / 3) * 255), Math.round(f(hh) * 255), Math.round(f(hh - 1 / 3) * 255)];
}

/** Сравнение значений одного типа; для разных типов — строгое равенство. */
function compare(a: any, b: any): number {
    if (a === b) return 0;
    if (typeof a === typeof b) return a < b ? -1 : 1;
    return NaN;
}

/* ───────────────────────── evaluator ───────────────────────── */

function evaluate(expr: Expr, ctx: EvalContext): any {
    if (!isOperatorArray(expr)) {
        // Литерал. Массив без строки-оператора в начале — тоже литерал.
        return expr;
    }
    const [op, ...args] = expr;
    const fn = EXPRESSION_OPS[op];
    if (!fn) throw new ExpressionError(`неизвестный оператор "${op}"`);
    return fn(args, ctx);
}

/** Вычисляет выражение в заданном контексте. */
export function evaluateExpression(expr: Expr, ctx: EvalContext): any {
    return evaluate(expr, ctx);
}

/** Проверяет, является ли значение выражением (массив с оператором). */
export function isExpression(x: unknown): boolean {
    return isOperatorArray(x);
}

/* ───────────────────────── operators ───────────────────────── */

const EXPRESSION_OPS: Record<string, Evaluator> = {
    // ── Данные ────────────────────────────────────────────────
    get: ([key], ctx) => {
        if (typeof key === 'object' && key !== null) {
            key = evaluate(key, ctx);
        }
        return ctx.properties[key as string];
    },
    has: ([key], ctx) => Object.prototype.hasOwnProperty.call(ctx.properties, key as string),
    'feature-state': () => undefined,
    id: (_args, ctx) => ctx.id,
    'geometry-type': (_args, ctx) => GEOMETRY_NAMES[ctx.geometryType as number],
    properties: (_args, ctx) => ({ ...ctx.properties }),
    zoom: (_args, ctx) => ctx.zoom,
    literal: ([value]) => value,

    // ── Типы ──────────────────────────────────────────────────
    'to-number': (args, ctx) => {
        for (const a of args) {
            const v = evaluate(a, ctx);
            const n = typeof v === 'number' ? v : Number(v);
            if (v !== null && v !== undefined && v !== '' && Number.isFinite(n)) return n;
        }
        throw new ExpressionError('to-number: не число');
    },
    'to-string': ([a], ctx) => {
        const v = evaluate(a, ctx);
        return v === null || v === undefined ? '' : String(v);
    },
    'to-boolean': ([a], ctx) => Boolean(evaluate(a, ctx)),
    'to-color': (args, ctx) => {
        for (const a of args) {
            const v = evaluate(a, ctx);
            if (typeof v === 'string' && parseColor(v)) return v;
        }
        throw new ExpressionError('to-color: не цвет');
    },
    'to-rgba': ([a], ctx) => {
        const c = parseColor(String(evaluate(a, ctx)));
        if (!c) throw new ExpressionError('to-rgba: не цвет');
        return c;
    },
    typeof: ([a], ctx) => {
        const v = evaluate(a, ctx);
        if (v === null) return 'null';
        if (Array.isArray(v)) return 'array';
        return typeof v;
    },

    // ── Логика ────────────────────────────────────────────────
    '!': ([a], ctx) => !evaluate(a, ctx),
    all: (args, ctx) => args.every((a) => evaluate(a, ctx)),
    any: (args, ctx) => args.some((a) => evaluate(a, ctx)),
    case: (args, ctx) => {
        // ["case", cond1, val1, ..., fallback]
        for (let i = 0; i + 1 < args.length; i += 2) {
            if (evaluate(args[i], ctx)) return evaluate(args[i + 1], ctx);
        }
        if (args.length % 2 === 1) return evaluate(args[args.length - 1], ctx);
        throw new ExpressionError('case: нет значения по умолчанию');
    },
    coalesce: (args, ctx) => {
        for (const a of args) {
            const v = evaluate(a, ctx);
            if (v !== undefined && v !== null) return v;
        }
        return undefined;
    },

    // ── Сравнение ─────────────────────────────────────────────
    '==': ([a, b], ctx) => evaluate(a, ctx) === evaluate(b, ctx),
    '!=': ([a, b], ctx) => evaluate(a, ctx) !== evaluate(b, ctx),
    '<': ([a, b], ctx) => compare(evaluate(a, ctx), evaluate(b, ctx)) < 0,
    '<=': ([a, b], ctx) => compare(evaluate(a, ctx), evaluate(b, ctx)) <= 0,
    '>': ([a, b], ctx) => compare(evaluate(a, ctx), evaluate(b, ctx)) > 0,
    '>=': ([a, b], ctx) => compare(evaluate(a, ctx), evaluate(b, ctx)) >= 0,
    in: (args, ctx) => {
        // ["in", needle, haystack...] или ["in", needle, ["literal", [..]]]
        const needle = evaluate(args[0], ctx);
        const rest = args.slice(1);
        if (rest.length === 1 && Array.isArray(evaluate(rest[0], ctx))) {
            return (evaluate(rest[0], ctx) as any[]).includes(needle);
        }
        return rest.some((r) => evaluate(r, ctx) === needle);
    },
    '!in': (args, ctx) => !EXPRESSION_OPS.in(args, ctx),

    // ── Строки ────────────────────────────────────────────────
    concat: (args, ctx) => args.map((a) => {
        const v = evaluate(a, ctx);
        return v === null || v === undefined ? '' : String(v);
    }).join(''),
    upcase: ([a], ctx) => String(evaluate(a, ctx)).toUpperCase(),
    downcase: ([a], ctx) => String(evaluate(a, ctx)).toLowerCase(),

    // ── Математика ────────────────────────────────────────────
    '+': (args, ctx) => args.reduce((s, a) => s + Number(evaluate(a, ctx)), 0),
    '-': (args, ctx) => args.length === 1
        ? -Number(evaluate(args[0], ctx))
        : Number(evaluate(args[0], ctx)) - Number(evaluate(args[1], ctx)),
    '*': (args, ctx) => args.reduce((p, a) => p * Number(evaluate(a, ctx)), 1),
    '/': ([a, b], ctx) => Number(evaluate(a, ctx)) / Number(evaluate(b, ctx)),
    '%': ([a, b], ctx) => Number(evaluate(a, ctx)) % Number(evaluate(b, ctx)),
    '^': ([a, b], ctx) => Math.pow(Number(evaluate(a, ctx)), Number(evaluate(b, ctx))),
    abs: ([a], ctx) => Math.abs(Number(evaluate(a, ctx))),
    min: (args, ctx) => Math.min(...args.map((a) => Number(evaluate(a, ctx)))),
    max: (args, ctx) => Math.max(...args.map((a) => Number(evaluate(a, ctx)))),
    round: ([a], ctx) => Math.round(Number(evaluate(a, ctx))),
    floor: ([a], ctx) => Math.floor(Number(evaluate(a, ctx))),
    ceil: ([a], ctx) => Math.ceil(Number(evaluate(a, ctx))),

    // ── Ветвление по значению ─────────────────────────────────
    match: (args, ctx) => {
        // ["match", input, label1, out1, label2, out2, ..., fallback]
        // Пары (метка, значение) идут после input; fallback — одиночный последний аргумент.
        // Значит fallback есть, когда количество аргументов после input нечётно.
        const input = evaluate(args[0], ctx);
        const hasFallback = (args.length - 1) % 2 === 1;
        const pairsEnd = hasFallback ? args.length - 1 : args.length;
        for (let i = 1; i + 1 < pairsEnd; i += 2) {
            const labels = args[i];
            const matched = Array.isArray(labels)
                ? labels.some((l: any) => l === input)
                : labels === input;
            if (matched) return evaluate(args[i + 1], ctx);
        }
        if (hasFallback) return evaluate(args[args.length - 1], ctx);
        throw new ExpressionError('match: нет значения по умолчанию');
    },

    // ── Зум-зависимые функции ─────────────────────────────────
    step: (args, ctx) => {
        // ["step", input, out0, stop1, out1, stop2, out2, ...]
        const input = Number(evaluate(args[0], ctx));
        let result = evaluate(args[1], ctx);
        for (let i = 2; i + 1 < args.length; i += 2) {
            if (input >= Number(args[i])) result = evaluate(args[i + 1], ctx);
            else break;
        }
        return result;
    },
    interpolate: (args, ctx) => {
        // ["interpolate", type, input, stop1, out1, stop2, out2, ...]
        const type = args[0];
        const input = Number(evaluate(args[1], ctx));
        const pairs: Array<[number, any]> = [];
        for (let i = 2; i + 1 < args.length; i += 2) {
            pairs.push([Number(args[i]), args[i + 1]]);
        }
        if (pairs.length === 0) throw new ExpressionError('interpolate: нет стопов');
        if (input <= pairs[0][0]) return evaluate(pairs[0][1], ctx);
        const last = pairs[pairs.length - 1];
        if (input >= last[0]) return evaluate(last[1], ctx);
        for (let i = 0; i < pairs.length - 1; i++) {
            const [z0, v0] = pairs[i];
            const [z1, v1] = pairs[i + 1];
            if (input >= z0 && input <= z1) {
                const t = interpolateFactor(type, input, z0, z1);
                return lerp(evaluate(v0, ctx), evaluate(v1, ctx), t);
            }
        }
        return evaluate(last[1], ctx);
    },
    'interpolate-hcl': (args, ctx) => EXPRESSION_OPS.interpolate(args, ctx),
    'interpolate-lab': (args, ctx) => EXPRESSION_OPS.interpolate(args, ctx),
};

/** Список поддерживаемых операторов (для диагностики и тестов). */
export const SUPPORTED_OPERATORS: readonly string[] = Object.freeze(Object.keys(EXPRESSION_OPS));
