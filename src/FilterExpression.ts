// FilterExpression.ts — безопасный компилятор JS-подобных фильтров фич.
//
// Строка → токены → AST → функция. Никакого eval / new Function / with:
// выражение интерпретируется по дереву, поэтому его можно принимать из
// любого источника (конфиг, ввод пользователя) без риска исполнения кода.
//
// Поддерживаемый синтаксис:
//   литералы:      число, 'строка' / "строка", true, false, null
//   поля:          name, population, a.b (вложенные свойства)
//   встроенные:    geometry, geometryType (тип геометрии), feature.id, props.x
//   сравнения:     ===  ==  !==  !=  <  <=  >  >=   (одиночный '=' = '===')
//   логика:        &&  ||  !   и скобки
//   списки:        поле in ('a', 'b')   поле !in ('a', 'b')
//   наличие:       has(поле)   (поле задано и не undefined)
//
// Отсутствующее поле даёт undefined; сравнение с undefined — обычное.

import type { GeoJSONFeature } from './GeojsonUtils.js';

export class FilterSyntaxError extends Error {
    constructor(message: string, readonly position: number, readonly source: string) {
        super(`${message} at position ${position}: ${source}`);
        this.name = 'FilterSyntaxError';
    }
}

// ─── Токенизатор ─────────────────────────────────────────────────────

type Token =
    | { kind: 'num'; value: number; pos: number }
    | { kind: 'str'; value: string; pos: number }
    | { kind: 'id'; value: string; pos: number }
    | { kind: 'op'; value: string; pos: number }
    | { kind: 'punct'; value: '(' | ')' | ',' | '.'; pos: number }
    | { kind: 'eof'; pos: number };

const OPERATORS = ['===', '!==', '==', '!=', '<=', '>=', '&&', '||', '<', '>', '=', '!'];

function tokenize(src: string): Token[] {
    const out: Token[] = [];
    let i = 0;
    while (i < src.length) {
        const ch = src[i];
        if (/\s/.test(ch)) { i++; continue; }

        if (ch === "'" || ch === '"') {
            const start = i++;
            let value = '';
            while (i < src.length && src[i] !== ch) {
                if (src[i] === '\\' && i + 1 < src.length) { value += src[i + 1]; i += 2; }
                else value += src[i++];
            }
            if (i >= src.length) throw new FilterSyntaxError('Unterminated string', start, src);
            i++; // закрывающая кавычка
            out.push({ kind: 'str', value, pos: start });
            continue;
        }

        if (/[0-9]/.test(ch)) {
            const start = i;
            while (i < src.length && /[0-9.]/.test(src[i])) i++;
            const text = src.slice(start, i);
            const value = Number(text);
            if (!Number.isFinite(value)) throw new FilterSyntaxError(`Bad number "${text}"`, start, src);
            out.push({ kind: 'num', value, pos: start });
            continue;
        }

        // Идентификаторы — Unicode-буквы (кириллица и др.), цифры, _ и $; первый символ не цифра.
        if (/[\p{L}_$]/u.test(ch)) {
            const start = i;
            while (i < src.length && /[\p{L}\p{N}_$]/u.test(src[i])) i++;
            out.push({ kind: 'id', value: src.slice(start, i), pos: start });
            continue;
        }

        if (ch === '(' || ch === ')' || ch === ',' || ch === '.') {
            out.push({ kind: 'punct', value: ch, pos: i });
            i++;
            continue;
        }

        const op = OPERATORS.find(o => src.startsWith(o, i));
        if (op) {
            out.push({ kind: 'op', value: op, pos: i });
            i += op.length;
            continue;
        }

        throw new FilterSyntaxError(`Unexpected character "${ch}"`, i, src);
    }
    out.push({ kind: 'eof', pos: src.length });
    return out;
}

// ─── AST ─────────────────────────────────────────────────────────────

type Node =
    | { type: 'lit'; value: string | number | boolean | null }
    | { type: 'ident'; name: string }
    | { type: 'member'; object: Node; prop: string }
    // nation."Эльфы" — значение по ключу из массива строк вида "Ключ: число"
    | { type: 'keyed'; object: Node; key: string }
    | { type: 'not'; arg: Node }
    | { type: 'and' | 'or'; left: Node; right: Node }
    | { type: 'cmp'; op: '===' | '!==' | '<' | '<=' | '>' | '>='; left: Node; right: Node }
    | { type: 'in'; negated: boolean; left: Node; list: Node[] }
    | { type: 'has'; arg: Node };

// ─── Парсер (рекурсивный спуск) ──────────────────────────────────────
// Приоритет: || < && < сравнение/in < унарное ! < первичное.

class Parser {
    private i = 0;
    constructor(private readonly tokens: Token[], private readonly src: string) {}

    parse(): Node {
        const node = this.parseOr();
        const t = this.peek();
        if (t.kind !== 'eof') this.fail(t, 'Unexpected token');
        return node;
    }

    private peek(): Token { return this.tokens[this.i]; }
    private next(): Token { return this.tokens[this.i++]; }

    private isOp(t: Token, value: string): boolean { return t.kind === 'op' && t.value === value; }
    private isId(t: Token, value: string): boolean { return t.kind === 'id' && t.value === value; }

    private expectPunct(value: '(' | ')' | ','): void {
        const t = this.next();
        if (t.kind !== 'punct' || t.value !== value) this.fail(t, `Expected "${value}"`);
    }

    private fail(t: Token, message: string): never {
        throw new FilterSyntaxError(message, t.pos, this.src);
    }

    private parseOr(): Node {
        let left = this.parseAnd();
        while (this.isOp(this.peek(), '||')) {
            this.next();
            left = { type: 'or', left, right: this.parseAnd() };
        }
        return left;
    }

    private parseAnd(): Node {
        let left = this.parseComparison();
        while (this.isOp(this.peek(), '&&')) {
            this.next();
            left = { type: 'and', left, right: this.parseComparison() };
        }
        return left;
    }

    private parseComparison(): Node {
        const left = this.parseUnary();
        const t = this.peek();

        // поле in (...) / поле !in (...)
        if (this.isId(t, 'in')) {
            this.next();
            return { type: 'in', negated: false, left, list: this.parseList() };
        }
        if (this.isOp(t, '!') && this.tokens[this.i + 1]?.kind === 'id' &&
            (this.tokens[this.i + 1] as { value: string }).value === 'in') {
            this.next(); this.next();
            return { type: 'in', negated: true, left, list: this.parseList() };
        }

        if (t.kind === 'op') {
            const map: Record<string, '===' | '!==' | '<' | '<=' | '>' | '>='> = {
                '===': '===', '==': '===', '!==': '!==', '!=': '!==',
                '<': '<', '<=': '<=', '>': '>', '>=': '>=', '=': '===',
            };
            const op = map[t.value];
            if (op) {
                this.next();
                return { type: 'cmp', op, left, right: this.parseUnary() };
            }
        }
        return left;
    }

    private parseList(): Node[] {
        this.expectPunct('(');
        const items: Node[] = [];
        if (this.peek().kind === 'punct' && (this.peek() as { value: string }).value === ')') {
            this.next();
            return items;
        }
        for (;;) {
            items.push(this.parseUnary());
            const t = this.next();
            if (t.kind === 'punct' && t.value === ')') break;
            if (t.kind !== 'punct' || t.value !== ',') this.fail(t, 'Expected "," or ")" in list');
        }
        return items;
    }

    private parseUnary(): Node {
        const t = this.peek();
        if (this.isOp(t, '!')) {
            this.next();
            return { type: 'not', arg: this.parseUnary() };
        }
        return this.parsePrimary();
    }

    private parsePrimary(): Node {
        const t = this.next();

        if (t.kind === 'num' || t.kind === 'str') return { type: 'lit', value: t.value };

        if (t.kind === 'punct' && t.value === '(') {
            const inner = this.parseOr();
            this.expectPunct(')');
            return inner;
        }

        if (t.kind === 'id') {
            if (t.value === 'true') return { type: 'lit', value: true };
            if (t.value === 'false') return { type: 'lit', value: false };
            if (t.value === 'null') return { type: 'lit', value: null };
            if (t.value === 'has' && this.isPunct(this.peek(), '(')) {
                this.next();
                const arg = this.parseOr();
                this.expectPunct(')');
                return { type: 'has', arg };
            }
            // Идентификатор, затем цепочка через точку: a.b.c или nation."Эльфы"
            let node: Node = { type: 'ident', name: t.value };
            while (this.isPunct(this.peek(), '.')) {
                this.next();
                const p = this.next();
                if (p.kind === 'str') {
                    node = { type: 'keyed', object: node, key: p.value };
                } else if (p.kind === 'id') {
                    // Без кавычек ключ-идентификатор трактуется так же, как строковый: nation.Эльфы ≡ nation."Эльфы".
                    // Обычные вложенные свойства (a.b) через точку работают прежде, потому что
                    // lookupKeyed возвращает undefined для не-массивов, а getOwn — для объектов.
                    node = { type: 'keyed', object: node, key: p.value };
                } else {
                    this.fail(p, 'Expected property name or "key" after "."');
                }
            }
            return node;
        }

        this.fail(t, 'Unexpected token');
    }

    private isPunct(t: Token, value: string): boolean {
        return t.kind === 'punct' && t.value === value;
    }
}

// ─── Интерпретатор ───────────────────────────────────────────────────

const getOwn = (obj: unknown, key: string): unknown => {
    if (obj === null || typeof obj !== 'object') return undefined;
    return Object.prototype.hasOwnProperty.call(obj, key)
        ? (obj as Record<string, unknown>)[key]
        : undefined;
};

interface Scope {
    feature: GeoJSONFeature;
    props: Record<string, unknown>;
    geometry: string | null;
}

// Идентификаторы, которые не читаются из свойств. Остальное — поле props.
const resolveIdent = (name: string, s: Scope): unknown => {
    switch (name) {
        case 'feature': return s.feature;
        case 'props': return s.props;
        case 'geometry':
        case 'geometryType': return s.geometry;
        default: return getOwn(s.props, name);
    }
};

/**
 * Достаёт число по ключу из массива строк вида "Ключ: число".
 * Ключ сопоставляется точно (до первого ':'), пробелы вокруг допускаются.
 * Нет массива, нет ключа или значение не число — undefined, без исключения.
 */
const lookupKeyed = (container: unknown, key: string): number | undefined => {
    if (!Array.isArray(container)) return undefined;
    for (const item of container) {
        if (typeof item !== 'string') continue;
        const sep = item.indexOf(':');
        if (sep < 0) continue;
        if (item.slice(0, sep).trim() !== key) continue;
        const raw = item.slice(sep + 1).trim();
        if (raw === '') return undefined;
        const num = Number(raw);
        return Number.isFinite(num) ? num : undefined;
    }
    return undefined;
};

const evaluate = (node: Node, s: Scope): unknown => {
    switch (node.type) {
        case 'lit': return node.value;
        case 'ident': return resolveIdent(node.name, s);
        case 'member': return getOwn(evaluate(node.object, s), node.prop);
        case 'keyed': {
            const obj = evaluate(node.object, s);
            // Массив строк "Ключ: число" — поиск по ключу; обычный объект — свойство.
            if (Array.isArray(obj)) return lookupKeyed(obj, node.key);
            return getOwn(obj, node.key);
        }
        case 'not': return !truthy(evaluate(node.arg, s));
        case 'and': return truthy(evaluate(node.left, s)) && truthy(evaluate(node.right, s));
        case 'or': return truthy(evaluate(node.left, s)) || truthy(evaluate(node.right, s));
        case 'has': return evaluate(node.arg, s) !== undefined;
        case 'in': {
            const value = evaluate(node.left, s);
            const hit = node.list.some(item => evaluate(item, s) === value);
            return node.negated ? !hit : hit;
        }
        case 'cmp': {
            const a = evaluate(node.left, s);
            const b = evaluate(node.right, s);
            switch (node.op) {
                case '===': return a === b;
                case '!==': return a !== b;
                case '<': return (a as number) < (b as number);
                case '<=': return (a as number) <= (b as number);
                case '>': return (a as number) > (b as number);
                case '>=': return (a as number) >= (b as number);
            }
        }
    }
};

const truthy = (v: unknown): boolean => Boolean(v);

// ─── Публичный API ───────────────────────────────────────────────────

/**
 * Компилирует JS-подобное условие в предикат по фиче.
 * Синтаксическая ошибка бросает FilterSyntaxError (с позицией), а не
 * молча возвращает пустой фильтр — решение о политике принимает вызывающий.
 */
export const compileFilterExpression = (expr: string): (f: GeoJSONFeature) => boolean => {
    const ast = new Parser(tokenize(expr), expr).parse();
    return (feature) => {
        const props = (feature.properties ?? {}) as Record<string, unknown>;
        const scope: Scope = {
            feature,
            props,
            geometry: feature.geometry?.type ?? null,
        };
        return truthy(evaluate(ast, scope));
    };
};
