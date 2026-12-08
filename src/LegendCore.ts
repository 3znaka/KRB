// LegendCore.ts
// Публичное ядро легенды: не зависит от GeoJSON. Используется GeoJSONLayer, GeoTiffLayer
// и любыми другими модулями.
//  - MapLegend         — объект легенды: шаблоны {{…}}, mount/render/destroy.
//  - buildClassLegend  — дискретные классы (окошки) по breaks + палитре.
//  - buildGradientLegend — непрерывная шкала (канвас) с подписями в реальных значениях.
//  - форматтеры чисел и диапазонов по умолчанию (русские).

import {
    type DiagramData, type DiagramRenderParams,
    type DiagramOrientation,
    type DiagramScaleInfo,
    type CoinSpec,
    getDiagramType,
} from './DiagramTypes.js';
import { sampleColorRamp, parseColorToRGBA } from './ColorRamps.js';

// ─────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────

export interface LegendFieldInfo {
    key: string;
    label: string;
    color: string;
}

export interface LegendFormatContext {
    isFirst: boolean;
    isLast: boolean;
    index: number;
    total: number;
}

export interface LegendFormatOptions {
    number?: (v: number) => string;
    range?: (
        lo: number | undefined,
        hi: number | undefined,
        ctx: LegendFormatContext,
    ) => string;
}

export interface LegendClassInfo {
    key: string;
    label: string;
    color: string;
    index: number;
    lo?: number;
    hi?: number;
}

/** Непрерывная шкала: отметки подписей и цвета градиента. */
export interface LegendGradientInfo {
    /** CSS-градиент, готовый для style.background. */
    css: string;
    /** Канвас с градиентом (dpr учтён). */
    canvas: HTMLCanvasElement;
    /** Подписи в реальных значениях: позиция t ∈ [0,1] и текст. */
    ticks: Array<{ t: number; value: number; label: string }>;
    min: number;
    max: number;
    orientation: 'horizontal' | 'vertical';
}

export interface LegendOptions {
    target?: string | HTMLElement;
    title?: string;
    template?: string;
    /** Пример-иллюстрация (только для диаграмм; у GeoJSON-адаптера). */
    example?: unknown;
    onReady?: (legend: MapLegend) => void;
    showExample?: boolean;
    dpr?: number;
    format?: LegendFormatOptions;
    /** Инлайн-стили отметок и подписей шкалы (переопределяют значения KRB.css). */
    styles?: GradientTickStyles;
    /** @internal Используется только на уровне GeoJSONLayerOptions. */
    legendToOptions?: (ctx: any) => Partial<LegendOptions> | null | undefined;
}

// ─────────────────────────────────────────────────────────────────
// Русские форматтеры по умолчанию
// ─────────────────────────────────────────────────────────────────

export function defaultFormatNumber(v: number): string {
    if (!isFinite(v)) return String(v);
    const abs  = Math.abs(v);
    const sign = v < 0 ? '-' : '';

    const fmt = (unit: number, suffix: string) => {
        const s = abs / unit;
        const rounded = s >= 100 ? Math.round(s) : Math.round(s * 10) / 10;
        return sign + String(rounded).replace('.', ',') + ' ' + suffix;
    };

    if (abs >= 1e12) return fmt(1e12, 'трлн.');
    if (abs >= 1e9)  return fmt(1e9,  'млрд.');
    if (abs >= 1e6)  return fmt(1e6,  'млн.');
    if (abs >= 10000) {
        if (Math.round(abs / 1000) >= 1000) return fmt(1e6, 'млн.');
        return fmt(1000, 'тыс.');
    }
    // Небольшие дробные значения (температура, доли) — с одним знаком после запятой.
    if (abs !== 0 && abs < 10 && !Number.isInteger(v)) {
        return sign + String(Math.round(abs * 10) / 10).replace('.', ',');
    }
    return sign + String(Math.round(abs));
}

export function defaultFormatRange(
    lo: number | undefined,
    hi: number | undefined,
    ctx: LegendFormatContext,
    fmt: (v: number) => string,
): string {
    const fmtLo = lo != null ? fmt(lo) : '…';
    const fmtHi = hi != null ? fmt(hi) : '…';

    if (ctx.isFirst) return `до ${fmtHi}`;
    if (ctx.isLast)  return `${fmtLo} и более`;
    return `от ${fmtLo} до ${fmtHi}`;
}

// ─────────────────────────────────────────────────────────────────
// Разбор тега шаблона: {{name key=value key2="строка"}}
// ─────────────────────────────────────────────────────────────────

/**
 * Разбирает содержимое тега на имя и атрибуты.
 * Возвращает [name, attrs]; attrs === null, если атрибутов нет (обычная подстановка).
 * Значения: true/false → boolean, число → number, иначе строка (в кавычках или без).
 */
export function parseTag(tag: string): [string, Record<string, string | number | boolean> | null] {
    const m = tag.match(/^(\S+)(.*)$/);
    if (!m) return [tag, null];
    const name = m[1];
    const rest = m[2].trim();
    if (!rest) return [name, null];

    const attrs: Record<string, string | number | boolean> = {};
    const re = /([\w-]+)=(?:"([^"]*)"|'([^']*)'|(\S+))/g;
    let a: RegExpExecArray | null;
    while ((a = re.exec(rest)) !== null) {
        const raw = a[2] ?? a[3] ?? a[4];
        attrs[a[1]] = coerceAttr(raw);
    }
    return [name, Object.keys(attrs).length ? attrs : null];
}

function coerceAttr(raw: string): string | number | boolean {
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    if (raw.trim() !== '' && isFinite(Number(raw))) return Number(raw);
    return raw;
}

/** Стили отметок и подписей: инлайн-переопределение опцией styles (см. LegendOptions.styles). */
export interface GradientTickStyles {
    /** Класс-обёртка ряда отметок (по умолчанию krb-legend-ticks). */
    ticks?: string;
    /** Инлайн CSS линии отметки. */
    tick?: string;
    /** Инлайн CSS подписи. */
    label?: string;
    /** Класс отметки (по умолчанию krb-legend-tick). */
    tickClass?: string;
    /** Класс подписи (по умолчанию krb-legend-tick-label). */
    labelClass?: string;
}

// ─────────────────────────────────────────────────────────────────
// MapLegend
// ─────────────────────────────────────────────────────────────────

/** Ключи, которые нельзя перезаписывать полями легенды (служебные свойства объекта). */
const RESERVED = new Set([
    'layer', 'kind', 'diagramType', 'title', 'fields', 'example', 'classes',
    'unitPx', 'unitValue', 'maxCols', 'orientation', 'shape', 'coins', 'scale',
    'breaks', 'colors', 'valueExpr', 'gradient',
    'mount', 'render', 'destroy', 'update',
    '_target', '_renderedEl', '_template',
    '_render', '_extractBlock', '_truthy', '_resolvePath',
]);

export class MapLegend {
    /** Источник легенды (слой карты или иной модуль); ядро его не читает. */
    readonly layer: any;
    readonly kind: string;
    readonly diagramType: string;
    title: string;
    readonly fields: Record<string, LegendFieldInfo> = {};
    /**
     * Порядок вывода полей — в том порядке, в котором их добавили. Объект `fields`
     * порядок не гарантирует: ключи, похожие на целые числа ("1", "2"), JS сортирует
     * по возрастанию раньше остальных.
     */
    private _fieldOrder: string[] = [];
    classes?: LegendClassInfo[];

    example: HTMLCanvasElement | null = null;
    unitPx?: number;
    unitValue?: number;
    maxCols?: number;
    orientation?: DiagramOrientation;
    shape?: 'square' | 'circle';
    /** Готовые кружки-монетки для типа 'coin' (шаблон: {{#each coins}}{{html}}{{value}}{{/each}}). */
    coins?: CoinSpec[];
    /** Полное описание масштаба — {{scale.text}}, {{scale.valueText}}, {{scale.unitLabel}}. */
    scale?: DiagramScaleInfo | null = null;
    breaks?: number[];
    colors?: string[];
    valueExpr?: string;
    /** Непрерывная шкала — {{gradient}} в шаблоне. */
    gradient?: LegendGradientInfo | null = null;
    /** Инлайн-переопределение стилей отметок (см. GradientTickStyles). */
    styles?: GradientTickStyles;
    /** Форматтер подписей шкалы (для пересчёта отметок в setRange). */
    gradientFormat?: (v: number) => string;
    /** Выводить отметки в стандартной разметке (без своего шаблона). */
    showTicks = false;

    private _target: HTMLElement | null = null;
    private _renderedEl: HTMLElement | null = null;
    private _template: string | null;

    constructor(init: {
        layer?: any;
        kind?: string;
        diagramType?: string;
        title?: string;
        template?: string;
        fields?: LegendFieldInfo[];
    }) {
        this.layer       = init.layer ?? null;
        this.kind        = init.kind ?? 'custom';
        this.diagramType = init.diagramType ?? this.kind;
        this.title       = init.title ?? '';
        this._template   = init.template ?? null;

        for (const f of init.fields ?? []) this.addField(f);
    }

    /** Добавляет поле в конец списка вывода; повторный ключ обновляет запись на месте. */
    addField(f: LegendFieldInfo): void {
        if (!(f.key in this.fields)) this._fieldOrder.push(f.key);
        this.fields[f.key] = f;
        if (!RESERVED.has(f.key) && !(f.key in this)) {
            (this as any)[f.key] = { color: f.color, label: f.label };
        }
    }

    // ── API ──────────────────────────────────────────────────────

    render(): string {
        return this._template ? this._interpolate(this._template) : this._defaultRender();
    }

    mount(target: string | HTMLElement): this {
        const el = typeof target === 'string'
            ? (document.getElementById(target)
                ?? document.querySelector<HTMLElement>(target))
            : target;
        if (!el) {
            console.warn('MapLegend.mount: target not found', target);
            return this;
        }
        this._target = el;
        el.innerHTML = this.render();

        if (this.example) {
            const markers = el.querySelectorAll('[data-krb-example]');
            markers.forEach(m => m.replaceWith(this.example!));
            if (!markers.length) {
                const c = el.querySelector('.krb-legend-example');
                if (c) c.appendChild(this.example);
            }
        }
        if (this.gradient) {
            const markers = el.querySelectorAll('[data-krb-gradient]');
            markers.forEach(m => m.replaceWith(this.gradient!.canvas));
        }
        this._renderedEl = el;
        return this;
    }

    /**
     * Задаёт диапазон шкалы и breaks, когда данные стали известны. Канвас не перестраивается:
     * пересчитываются только отметки. Если шкалы нет — ничего не делает.
     */
    setRange(min: number, max: number, breaks?: number[], roundEdges = false): this {
        if (!this.gradient) return this;
        const fmt = this.gradientFormat ?? defaultFormatNumber;
        this.gradient.min = min;
        this.gradient.max = max;
        this.gradient.ticks = layoutGradientTicks(min, max, breaks, fmt, roundEdges);
        if (breaks) this.breaks = breaks;
        // Перерисовываем уже смонтированную разметку, если она есть.
        if (this._target) this.mount(this._target);
        return this;
    }

    destroy(): void {
        if (this._renderedEl) this._renderedEl.innerHTML = '';
        this._target = null;
        this._renderedEl = null;
    }

    // ── template engine ─────────────────────────────────────────

    private _interpolate(tpl: string): string {
        return this._render(tpl, this);
    }

    private _render(tpl: string, scope: any): string {
        let out = '';
        let i = 0;
        while (i < tpl.length) {
            const open = tpl.indexOf('{{', i);
            if (open < 0) { out += tpl.slice(i); break; }
            out += tpl.slice(i, open);

            const close = tpl.indexOf('}}', open);
            if (close < 0) { out += tpl.slice(open); break; }

            const tag = tpl.slice(open + 2, close).trim();
            const afterOpen = close + 2;

            if (tag.startsWith('#each ')) {
                const path = tag.slice(6).trim();
                const block = this._extractBlock(tpl, afterOpen, 'each');
                if (!block) { out += tpl.slice(open, afterOpen); i = afterOpen; continue; }
                const arr = this._resolvePath(path, scope);
                if (Array.isArray(arr)) {
                    out += arr.map((item, idx) => {
                        const itemScope: any =
                            (item && typeof item === 'object')
                                ? Object.assign(Object.create(null), item, { this: item })
                                : { this: item };
                        itemScope['@index']  = idx;
                        itemScope['@number'] = idx + 1;
                        itemScope['@first']  = idx === 0;
                        itemScope['@last']   = idx === arr.length - 1;
                        return this._render(block.body, itemScope);
                    }).join('');
                }
                i = block.endIdx;
                continue;
            }

            if (tag.startsWith('#each-reverse ')) {
                const path = tag.slice(14).trim();
                const block = this._extractBlock(tpl, afterOpen, 'each-reverse');
                if (!block) { out += tpl.slice(open, afterOpen); i = afterOpen; continue; }
                const arr = this._resolvePath(path, scope);
                if (Array.isArray(arr)) {
                    const reversed = arr.slice().reverse();
                    out += reversed.map((item, idx) => {
                        const itemScope: any =
                            (item && typeof item === 'object')
                                ? Object.assign(Object.create(null), item, { this: item })
                                : { this: item };
                        itemScope['@index']  = idx;
                        itemScope['@number'] = idx + 1;
                        itemScope['@first']  = idx === 0;
                        itemScope['@last']   = idx === reversed.length - 1;
                        return this._render(block.body, itemScope);
                    }).join('');
                }
                i = block.endIdx;
                continue;
            }

            if (tag.startsWith('#if ')) {
                const path = tag.slice(4).trim();
                const block = this._extractBlock(tpl, afterOpen, 'if');
                if (!block) { out += tpl.slice(open, afterOpen); i = afterOpen; continue; }
                if (this._truthy(this._resolvePath(path, scope))) {
                    out += this._render(block.body, scope);
                }
                i = block.endIdx;
                continue;
            }

            if (tag.startsWith('#unless ')) {
                const path = tag.slice(8).trim();
                const block = this._extractBlock(tpl, afterOpen, 'unless');
                if (!block) { out += tpl.slice(open, afterOpen); i = afterOpen; continue; }
                if (!this._truthy(this._resolvePath(path, scope))) {
                    out += this._render(block.body, scope);
                }
                i = block.endIdx;
                continue;
            }

            if (tag.startsWith('/')) {
                out += tpl.slice(open, afterOpen);
                i = afterOpen;
                continue;
            }

            // {{name attr=value …}}: имя — путь, остальное — атрибуты (см. parseTagAttrs).
            const [name, attrs] = parseTag(tag);
            if (name === 'gradient' && attrs !== null) {
                out += this._renderGradient(attrs);
                i = afterOpen;
                continue;
            }

            const v = this._resolvePath(tag, scope);
            if (v instanceof HTMLCanvasElement) out += `<span data-krb-example></span>`;
            // {{gradient}} — объект шкалы: подставляем плейсхолдер, канвас вставит mount().
            else if (tag === 'gradient' && v && typeof v === 'object') out += `<span data-krb-gradient></span>`;
            else if (v == null)                 out += '';
            else if (typeof v === 'object')     out += JSON.stringify(v);
            else                                out += String(v);

            i = afterOpen;
        }
        return out;
    }

    private _extractBlock(
        tpl: string, start: number,
        kind: 'each' | 'each-reverse' | 'if' | 'unless',
    ): { body: string; endIdx: number } | null {
        const openTag  = `{{#${kind} `;
        const closeTag = `{{/${kind}}}`;
        let depth = 1;
        let i = start;

        while (i < tpl.length) {
            const nextOpen  = tpl.indexOf(openTag,  i);
            const nextClose = tpl.indexOf(closeTag, i);
            if (nextClose < 0) return null;

            if (nextOpen >= 0 && nextOpen < nextClose) {
                depth++;
                i = nextOpen + openTag.length;
            } else {
                depth--;
                if (depth === 0) {
                    return {
                        body:   tpl.slice(start, nextClose),
                        endIdx: nextClose + closeTag.length,
                    };
                }
                i = nextClose + closeTag.length;
            }
        }
        return null;
    }

    /**
     * {{gradient}} / {{gradient ticks=true}}: плейсхолдер канваса + (опционально) отметки.
     * Отметки — абсолютно позиционированные элементы с left = t·100%.
     */
    private _renderGradient(attrs: Record<string, string | number | boolean>): string {
        const g = this.gradient;
        if (!g) return '';
        return this._gradientWrap(g, attrs.ticks === true);
    }

    /**
     * Контейнер шкалы: канвас и отметки внутри одного блока с position: relative.
     * Отметки позиционируются поверх канваса (абсолютно), поэтому лежат над шкалой.
     */
    private _gradientWrap(g: LegendGradientInfo, withTicks: boolean): string {
        const ticks = withTicks ? this._renderTicks(g) : '';
        return `<div class="krb-legend-gradient" data-krb-gradient-wrap>` +
            `<span data-krb-gradient></span>${ticks}</div>`;
    }

    /** Разметка отметок: класс — из styles.ticks или по умолчанию; инлайн — из styles. */
    private _renderTicks(g: LegendGradientInfo): string {
        const s: GradientTickStyles = this.styles ?? {};
        const horizontal = g.orientation === 'horizontal';
        const wrapCls  = s.ticks ?? 'krb-legend-ticks';
        const tickCls  = s.tickClass ?? 'krb-legend-tick';
        const labelCls = s.labelClass ?? 'krb-legend-tick-label';
        // Одна строка style на элемент: позиция + пользовательский инлайн (он идёт последним и побеждает).
        const pos = (t: number) => horizontal
            ? `left:${(t * 100).toFixed(2)}%`
            : `bottom:${(t * 100).toFixed(2)}%`;
        const styleAttr = (base: string, extra?: string) =>
            ` style="${base}${extra ? ';' + extra : ''}"`;

        const items = g.ticks.map(k =>
            `<span class="${tickCls}"${styleAttr(pos(k.t), s.tick)}></span>` +
            `<span class="${labelCls}"${styleAttr(pos(k.t), s.label)}>${k.label}</span>`,
        ).join('');
        return `<div class="${wrapCls}" data-krb-ticks>${items}</div>`;
    }

    private _truthy(v: any): boolean {
        if (Array.isArray(v)) return v.length > 0;
        return !!v;
    }

    private _resolvePath(path: string, scope: any): any {
        const parts = path.split('.');
        let cur: any = scope;
        for (const p of parts) {
            if (cur == null) return undefined;
            if (typeof cur === 'object' && p in cur) {
                cur = cur[p];
            } else if (cur !== this && p in (this as any)) {
                cur = (this as any)[p];   // fallback: {{unitValue}} внутри #each
            } else {
                return undefined;
            }
        }
        return cur;
    }

    private _defaultRender(): string {
        const p: string[] = [];
        if (this.title)   p.push(`<div class="krb-legend-title">${this.title}</div>`);
        if (this.example) p.push(`<div class="krb-legend-example"></div>`);
        if (this.gradient) p.push(this._gradientWrap(this.gradient, this.showTicks));

        const items = this._fieldOrder
            .map(k => this.fields[k])
            .map(f => `<div><span class="krb-legend-swatch" style="background:${f.color}"></span>${f.label}</div>`);
        if (items.length) p.push(`<div class="krb-legend-fields">${items.join('')}</div>`);

        const footer: string[] = [];
        if (this.scale?.text) {
            footer.push(this.scale.text);
        } else {
            if (this.unitValue != null) footer.push(`1 символ = ${this.unitValue}`);
            if (this.unitPx    != null) footer.push(`1 ед. = ${this.unitPx}px`);
        }
        if (footer.length) p.push(`<div class="krb-legend-footer">${footer.join(' · ')}</div>`);

        return p.join('');
    }
}

// ─────────────────────────────────────────────────────────────────
// Дискретная легенда: классы → окошки
// ─────────────────────────────────────────────────────────────────

/** Hex-строка из RGBA-массива палитры. */
export function rgbaToHex(rgba: number[]): string {
    return `#${((1 << 24) + (rgba[0] << 16) + (rgba[1] << 8) + rgba[2]).toString(16).slice(1)}`;
}

/**
 * Дискретная легенда: один класс — одно окошко.
 * Цвет класса — `colors[i]`, либо берётся из палитры `ramp` в середине каждого интервала
 * (t = (i + 0.5) / n), как принято для картограмм.
 */
export function buildClassLegend(opts: {
    breaks: number[];
    colors?: string[];
    ramp?: any;
    labels?: string[];
    title?: string;
    template?: string;
    format?: LegendFormatOptions;
    layer?: any;
}): MapLegend {
    const legend = new MapLegend({
        layer: opts.layer,
        kind: 'classes',
        diagramType: 'classes',
        title: opts.title,
        template: opts.template,
        fields: [],
    });
    const breaks = opts.breaks ?? [];
    legend.breaks = breaks;

    if (breaks.length < 2) return legend;

    const n = breaks.length - 1;
    const colors: string[] = opts.colors ?? [];
    if (!opts.colors && opts.ramp) {
        for (let i = 0; i < n; i++) {
            colors.push(rgbaToHex(sampleColorRamp(opts.ramp, (i + 0.5) / n)));
        }
    }
    legend.colors = colors;

    const fmtNumber = opts.format?.number ?? defaultFormatNumber;
    const fmtRange  = opts.format?.range;

    const classes: LegendClassInfo[] = [];
    for (let i = 0; i < n; i++) {
        const key = `class${i}`;
        const lo = breaks[i];
        const hi = breaks[i + 1];
        const ctx: LegendFormatContext = {
            isFirst: i === 0, isLast: i === n - 1, index: i, total: n,
        };
        const label = opts.labels?.[i]
            ?? (fmtRange ? fmtRange(lo, hi, ctx) : defaultFormatRange(lo, hi, ctx, fmtNumber));
        const color = colors[i];
        classes.push({ key, label, color, index: i, lo, hi });
        legend.addField({ key, label, color });
        (legend as any)[key] = { color, label };
    }
    legend.classes = classes;
    return legend;
}

/**
 * Дискретная легенда по категориям: одно значение — один цвет и подпись.
 * Для качественных растров (landuse, классы почв и т.п.).
 */
export function buildCategoryLegend(opts: {
    categories: Array<{ value: number; label: string; color: string }>;
    title?: string;
    template?: string;
    layer?: any;
}): MapLegend {
    const legend = new MapLegend({
        layer: opts.layer,
        kind: 'categories',
        diagramType: 'categories',
        title: opts.title,
        template: opts.template,
        fields: [],
    });
    legend.classes = opts.categories.map((c, i) => {
        const key = `cat${c.value}`;
        legend.addField({ key, label: c.label, color: c.color });
        (legend as any)[key] = { color: c.color, label: c.label };
        return { key, label: c.label, color: c.color, index: i, lo: c.value, hi: c.value };
    });
    legend.colors = opts.categories.map(c => c.color);
    legend.breaks = [];
    return legend;
}

// ─────────────────────────────────────────────────────────────────
// Непрерывная легенда: градиент + подписи в реальных значениях
// ─────────────────────────────────────────────────────────────────

/**
 * Круглое значение, ближайшее к v, лежащее ВНУТРИ [min, max].
 * direction 'up' — берём ближайшее круглое не меньше v (для минимума);
 * 'down' — не больше v (для максимума). Если круглого внутри нет — возвращаем v.
 */
function roundInside(v: number, min: number, max: number, direction: 'up' | 'down'): number {
    if (!Number.isFinite(v) || v === 0) return v;
    const abs = Math.abs(v);
    const base = Math.floor(Math.log10(abs));
    const mantissas = [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 6, 7, 7.5, 8, 9, 10];
    let best: number | null = null;
    for (let e = base - 1; e <= base + 1; e++) {
        const p = Math.pow(10, e);
        for (const m of mantissas) {
            for (const sign of [1, -1]) {
                const c = sign * m * p;
                if (c < min || c > max) continue;
                if (direction === 'up' && c < v) continue;
                if (direction === 'down' && c > v) continue;
                if (best === null || Math.abs(c - v) < Math.abs(best - v)) best = c;
            }
        }
    }
    return best ?? v;
}

/**
 * Размечает непрерывную шкалу. Позиция значения v на шкале — t = (v − min) / (max − min),
 * поэтому подписи стоят на настоящих границах классов (breaks), а не на равных долях.
 * Если breaks не заданы — подписи на концах и посередине.
 */
export function layoutGradientTicks(
    min: number,
    max: number,
    breaks?: number[],
    fmt: (v: number) => string = defaultFormatNumber,
    /** Округлять края до ровных значений внутри диапазона (только при pretty). */
    roundEdges = false,
): Array<{ t: number; value: number; label: string }> {
    const span = max - min;
    const toT = (v: number) => (span > 0 ? (v - min) / span : 0);
    // С breaks: отметки на внутренних границах классов (как в окошках) плюс края,
    // но край подписывается ближайшим «ровным» значением ВНУТРИ диапазона:
    // неровный минимум -51 даёт отметку -50, а не сырое -51.
    // Без breaks: края и середина (запасной вариант).
    let values: number[];
    if (breaks && breaks.length >= 3) {
        const inner = breaks.slice(1, -1).filter(v => v > min && v < max);
        // Края: при roundEdges — ровное значение внутри; иначе — сырой минимум/максимум.
        const edgeLo = roundEdges ? roundInside(min, min, max, 'up') : min;
        const edgeHi = roundEdges ? roundInside(max, min, max, 'down') : max;
        values = [edgeLo, ...inner, edgeHi];
    } else {
        values = [min, (min + max) / 2, max];
    }
    // Убираем почти совпадающие отметки: подпись не должна перекрываться.
    const ticks: Array<{ t: number; value: number; label: string }> = [];
    for (const v of values) {
        const t = toT(v);
        if (ticks.length && t - ticks[ticks.length - 1].t < 0.06) continue;
        ticks.push({ t, value: v, label: fmt(v) });
    }
    return ticks;
}

/**
 * Канвас шкалы по одной только палитре. Не зависит от данных растра —
 * его можно построить сразу, до чтения растра.
 */
export function buildGradientCanvas(opts: {
    ramp: any;
    orientation?: 'horizontal' | 'vertical';
    width?: number;
    height?: number;
    dpr?: number;
}): { canvas: HTMLCanvasElement; css: string; orientation: 'horizontal' | 'vertical' } {
    const orientation = opts.orientation ?? 'horizontal';
    const horizontal = orientation === 'horizontal';
    const width = opts.width ?? (horizontal ? 240 : 18);
    const height = opts.height ?? (horizontal ? 14 : 180);
    const dpr = opts.dpr ?? (typeof window !== 'undefined' ? window.devicePixelRatio : 1);

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(dpr, dpr);

    const grad = horizontal
        ? ctx.createLinearGradient(0, 0, width, 0)
        : ctx.createLinearGradient(0, height, 0, 0); // низ — минимум
    const stops = 64;
    const cssStops: string[] = [];
    for (let i = 0; i <= stops; i++) {
        const t = i / stops;
        const c = sampleColorRamp(opts.ramp, t);
        const a = (c[3] ?? 255) / 255;
        grad.addColorStop(t, `rgba(${c[0]},${c[1]},${c[2]},${a})`);
        cssStops.push(`rgb(${c[0]},${c[1]},${c[2]}) ${(t * 100).toFixed(1)}%`);
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    const css = `linear-gradient(${horizontal ? 'to right' : 'to top'}, ${cssStops.join(', ')})`;
    return { canvas, css, orientation };
}

/**
 * Непрерывная легенда: канвас-градиент по палитре + подписи.
 * Градиент рисуется по стопам палитры; отметки — по breaks (если заданы).
 */
export function buildGradientLegend(opts: {
    ramp: any;
    min: number;
    max: number;
    breaks?: number[];
    orientation?: 'horizontal' | 'vertical';
    width?: number;
    height?: number;
    dpr?: number;
    title?: string;
    template?: string;
    format?: LegendFormatOptions;
    layer?: any;
    /** Выводить отметки в стандартной разметке (без своего шаблона). */
    ticks?: boolean;
    /** Инлайн-стили отметок (переопределяют KRB.css). */
    styles?: GradientTickStyles;
    /** Округлять края до ровных значений (pretty). */
    roundEdges?: boolean;
}): MapLegend {
    const fmt = opts.format?.number ?? defaultFormatNumber;
    const { canvas, css, orientation } = buildGradientCanvas(opts);
    const ticks = layoutGradientTicks(opts.min, opts.max, opts.breaks, fmt, opts.roundEdges === true);

    const legend = new MapLegend({
        layer: opts.layer,
        kind: 'gradient',
        diagramType: 'gradient',
        title: opts.title,
        template: opts.template,
        fields: [],
    });
    legend.gradient = { css, canvas, ticks, min: opts.min, max: opts.max, orientation };
    legend.breaks = opts.breaks ?? [];
    legend.styles = opts.styles;
    legend.showTicks = opts.ticks === true;
    legend.gradientFormat = fmt;
    return legend;
}

// ─────────────────────────────────────────────────────────────────
// Канвас диаграммы (общий рендер для адаптеров)
// ─────────────────────────────────────────────────────────────────

export function renderDiagramCanvas(
    typeName: string,
    data: DiagramData[],
    opts: Partial<DiagramRenderParams>,
    dpr: number,
): HTMLCanvasElement {
    const def = getDiagramType(typeName);
    const params = { data, width: 0, height: 0, dpr, unitPx: 1, ...opts } as DiagramRenderParams;
    const size = def.computeSize(params);
    params.width  = size.width;
    params.height = size.height;

    const canvas = document.createElement('canvas');
    canvas.width  = Math.max(1, Math.round(size.width  * dpr));
    canvas.height = Math.max(1, Math.round(size.height * dpr));
    canvas.style.width  = `${size.width}px`;
    canvas.style.height = `${size.height}px`;

    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.scale(dpr, dpr);
    def.render(ctx, params);
    return canvas;
}

export { parseColorToRGBA };
