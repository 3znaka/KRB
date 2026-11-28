// rscParser.ts — декодер цифрового классификатора RSC (ГИС «Панорама», ПАРБ.00046-06 99 05).
// Перенесён из test/sxf/rsc.cjs. Читает заголовок, объекты, слои, семантики, палитру и стили PAR.

const RSC_SIG = 0x00435352; // "RSC"
const TAG_PAR = 0x00524150; // ".PAR"
const TAG_PAL = 0x004C4150; // ".PAL"

const LOC = ['LIN', 'SQR', 'DOT', 'TIT', 'VEC', 'PAT'] as const; // Таблица 5, прим. 1
const PRIM: Record<number, string> = {
    128: 'line', 129: 'dashed', 148: 'offsetDashed', 135: 'area', 153: 'hatch', 143: 'point',
};

export interface RscRgb { r: number; g: number; b: number; hex: string }
export interface RscColor { hex?: string; index?: number; r?: number; g?: number; b?: number }

/** Параметры примитива в фрагменте векторного знака (Таблица 35, поле «Тип параметров»). */
export interface RscSymbolPen {
    /** 128 — линия, 135 — площадь, 129 — пунктир. */
    kind: number;
    color?: RscColor;
    width?: number;
    dash?: number;
    gap?: number;
}

/** Фрагмент векторного знака (Таблица 35): цепочка точек в микронах от точки привязки. */
export interface RscSymbolFragment {
    /** Тип цепочки: 0 — площадь, 1 — линия, 6 — круг (площадной), 7 — окружность, 64 — эллипс, 66 — дуга… */
    chain: number;
    pen: RscSymbolPen | null;
    /** Выделенные точки (центр/радиусы для окружности, начало/конец для дуги) и вершины, в микронах. */
    points: Array<[number, number]>;
}

/** Векторный точечный знак (тип 149, Таблица 34). Координаты в микронах; 1 мкм = 1e-6 м. */
export interface RscVectorSymbol {
    kind: 'vector';
    /** Точка привязки (вертикаль, горизонталь), мкм. */
    anchor: [number, number];
    /** База знака по горизонтали, мкм. */
    base: number;
    /** Максимальный габарит знака, мкм. */
    maxGabarit: number;
    fragments: RscSymbolFragment[];
}

/** Растровый точечный знак (тип 143, Таблица 30): маска 32×32 по цветам. */
export interface RscRasterSymbol {
    kind: 'raster';
    /** Размер стороны знака, мкм (32 точки = size). */
    size: number;
    anchor: [number, number];
    /** По одной маске на цвет: 32 строки по 4 байта (бит на точку). */
    masks: Array<{ color: RscColor; bits: Uint8Array }>;
}

export type RscSymbol = RscVectorSymbol | RscRasterSymbol;

/**
 * Секция наборной линии (тип 158, Таблица 43). Секции идут подряд: длина(4) | номер примитива(4) |
 * длина отрезка(4) | параметры (len − 12). Секция 149 несёт векторный знак, 127 — пустой интервал,
 * 128 — линия.
 */
export interface RscDashSection {
    /** Номер примитива: 128 — линия, 127 — пустой интервал, 149 — векторный знак. */
    prim: number;
    /** Длина отрезка, занимаемого секцией, мкм. */
    length: number;
    /** Перо линии (для 128) или цвет/толщина. */
    pen?: RscSymbolPen;
    /** Векторный знак, вложенный в секцию (для 149). */
    symbol?: RscVectorSymbol;
}

export interface RscStyle {
    primitive: string | number;
    /** Знак точечного объекта (тип 149 или 143), если есть. */
    symbol?: RscSymbol;
    /** Секции наборной линии 158 (лесополосы и т. п.). */
    sections?: RscDashSection[];
    /** Завершающая секция набора (порядковый номер с 1). */
    sectionsEnd?: number;
    /** Максимальная толщина секций, мкм. */
    sectionsMaxWidth?: number;
    color?: RscColor;
    fillColor?: RscColor;
    width?: number;
    dash?: number;
    gap?: number;
    offset?: number;
    angle?: number;
    step?: number;
    /** Штриховка (153): цвет и толщина штриховой линии. */
    hatchColor?: RscColor;
    hatchWidth?: number;
    more?: RscStyle[];
}

export interface RscObject {
    code: number;
    internalId: number;
    idCode: number;
    shortName: string;
    name: string;
    localization: string;
    layer: number;
    scalable: boolean;
    minVisibility: number;
    maxVisibility: number;
    directionality: number;
    style: RscStyle | null;
}

export interface RscLayer {
    name: string;
    shortName: string;
    number: number;
    order: number;
}

export interface RscSemantic {
    code: number;
    valueType: number;
    repeatable: boolean;
    name: string;
    shortName: string;
    unit: string;
    size: number;
    precision: number;
}

export interface RscHeader {
    fileLength: number;
    version: number;
    encoding: number;
    language: number;
    maxObjectId: number;
    date: string;
    mapType: string;
    name: string;
    code: string;
    baseScale: number;
}

export interface RscClassifier {
    header: RscHeader;
    paletteName: string | null;
    palette: RscRgb[];
    objects: RscObject[];
    objectByCode: Map<number, RscObject>;
    /**
     * Все варианты кода с векторным знаком (149): один код классификатора может иметь несколько
     * записей (idCode), из них выводится одиночный векторный объект листа (VEC).
     */
    vectorByCode: Map<number, RscObject>;
    layers: RscLayer[];
    semantics: RscSemantic[];
    semanticByCode: Map<number, RscSemantic>;
}

export interface RscCodeEntry { name: string | null; shortName: string | null; layer: number | string | null }

function cp1251(bytes: Uint8Array): string {
    let end = bytes.indexOf(0);
    if (end < 0) end = bytes.length;
    return new TextDecoder('windows-1251').decode(bytes.subarray(0, end)).trim();
}

function toHex(r: number, g: number, b: number): string {
    return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
}

/**
 * Цвет RSC: индекс палитры хранится с старшим байтом 0xF0 (или 0x0F), младший — индекс.
 * Иначе значение — RGB 0x00RRGGBB (Приложение 1). Палитра «Стандартная» хранит байты B,G,R,0.
 */
export function colorFrom(value: number, palette: RscRgb[] | null): RscColor {
    const hi = (value >>> 24) & 0xFF;
    if (hi === 0xF0 || hi === 0x0F) {
        const idx = value & 0xFF;
        const rgb = palette && palette[idx];
        return rgb ? { r: rgb.r, g: rgb.g, b: rgb.b, hex: rgb.hex } : { index: idx };
    }
    // Прямой цвет 0x00RRGGBB — по Приложению 1 спецификации (RR в старшем байте).
    return {
        hex: toHex((value >> 16) & 0xFF, (value >> 8) & 0xFF, value & 0xFF),
    };
}

/** Перо фрагмента векторного знака (Таблица 35, «Параметры цепочки по ее типу»). */
function readSymbolPen(dv: DataView, b: Uint8Array, off: number, kind: number, plen: number, palette: RscRgb[] | null): RscSymbolPen | null {
    const u32 = (o: number) => dv.getUint32(o, true);
    switch (kind) {
        case 128: // линия: цвет, толщина (мкм)
            return { kind, color: colorFrom(u32(off), palette), width: u32(off + 4) };
        case 129: // пунктир: цвет, толщина, штрих, пробел
            return { kind, color: colorFrom(u32(off), palette), width: u32(off + 4), dash: u32(off + 8), gap: u32(off + 12) };
        case 135: // площадь: цвет заливки
            return { kind, color: colorFrom(u32(off), palette) };
        default:
            return plen >= 4 ? { kind } : null;
    }
}

/**
 * Векторный знак (тип 149, Таблицы 34–35). Параметры начинаются со смещения off (поле «Длина
 * параметров», N1). Фрагмент: тип цепочки(1) | тип параметров(1) | длина параметров(2) |
 * параметры(plen) | число точек(4) | точки X,Y(по 8).
 */
export function parseVectorSymbol(dv: DataView, b: Uint8Array, off: number, palette: RscRgb[] | null): RscVectorSymbol {
    const u32 = (o: number) => dv.getUint32(o, true);
    const i32 = (o: number) => dv.getInt32(o, true);
    const u16 = (o: number) => dv.getUint16(o, true);
    // Таблица 34: привязка (+4, +8), база (+12), максимальный габарит (+48), число фрагментов (+52).
    const nFrag = u32(off + 52);
    const fragments: RscSymbolFragment[] = [];
    // Таблица 35: тип цепочки(1) | тип параметров(1) | длина параметров(2) | параметры(N) |
    // число точек(4) | точки X,Y (по 4 байта со знаком).
    let f = off + 56;
    for (let k = 0; k < nFrag; k++) {
        if (f + 8 > b.length) break;
        const chain = b[f];
        const penKind = b[f + 1];
        const plen = u16(f + 2);
        const pen = readSymbolPen(dv, b, f + 4, penKind, plen, palette);
        const npts = u32(f + 4 + plen);
        if (npts > 512) break;                    // Таблица 35: число точек не более 512
        const pointsOff = f + 8 + plen;
        const points: Array<[number, number]> = [];
        for (let j = 0; j < npts; j++) points.push([i32(pointsOff + j * 8), i32(pointsOff + j * 8 + 4)]);
        // Порядок осей (X, Y) одинаков для всех фрагментов; координаты читаются как записаны в файле.
        fragments.push({ chain, pen, points });
        f = pointsOff + npts * 8;
    }
    return {
        kind: 'vector',
        anchor: [i32(off + 4), i32(off + 8)],
        base: i32(off + 12),
        maxGabarit: i32(off + 48),
        fragments,
    };
}

/**
 * Растровый знак (тип 143, Таблица 30): число цветов, размер стороны, привязка, затем по цвету:
 * цвет(4) + маска 32×32 (128 байт, бит на точку).
 */
export function parseRasterSymbol(dv: DataView, b: Uint8Array, off: number, palette: RscRgb[] | null): RscRasterSymbol {
    const u32 = (o: number) => dv.getUint32(o, true);
    const i32 = (o: number) => dv.getInt32(o, true);
    const nColors = u32(off + 4);
    const size = u32(off + 8);
    const anchor: [number, number] = [i32(off + 12), i32(off + 16)];
    const masks: Array<{ color: RscColor; bits: Uint8Array }> = [];
    let m = off + 20;
    for (let k = 0; k < nColors && k < 16; k++) {
        masks.push({ color: colorFrom(u32(m), palette), bits: b.slice(m + 4, m + 4 + 128) });
        m += 132;
    }
    return { kind: 'raster', size, anchor, masks };
}

/**
 * Составная площадь (код 147): вложенные перья. Структура подтверждена сырыми байтами:
 * после заголовка идут пары (тип пера, длина, параметры). Заливка — перо 135 (цвет),
 * контур — перо 128 (цвет и толщина). Читаем, пока перья корректны.
 */
function parseFill147(dv: DataView, off: number, palette: RscRgb[] | null): { fill?: RscColor; color?: RscColor; width?: number; symbol?: RscVectorSymbol } {
    const out: { fill?: RscColor; color?: RscColor; width?: number; symbol?: RscVectorSymbol } = {};
    const u16 = (o: number) => dv.getUint16(o, true);
    const u32 = (o: number) => dv.getUint32(o, true);
    // Сырые байты (sveta.rsc): после сигнатуры 0x7FFF7FFE идут длина вложенной записи, число перьев,
    // затем перья. Перо: длина(2) | тип(2) | параметры. Заливка — тип 0xA7 (167), контур — 128.
    const start = off;
    const total = u32(start);
    const count = u32(start + 4);
    let p = start + 8;
    const end = Math.min(dv.byteLength, start + total);
    for (let k = 0; k < count && p + 4 <= end; k++) {
        const plen = u16(p);
        const kind = u16(p + 2);
        if (plen < 4 || p + plen > end) break;
        // Заливка встречается в двух видах: тип 0xA7 (167) и тип 135 (площадь). Оба — цвет заливки.
        if ((kind === 0xA7 || kind === 135) && !out.fill && plen >= 8) {
            const v = u32(p + 4);
            if ((v >>> 24) === 0xF0) out.fill = colorFrom(v, palette);
        } else if (kind === 128 && !out.color && plen >= 12) {
            const v = u32(p + 4);
            if ((v >>> 24) === 0xF0) {
                out.color = colorFrom(v, palette);
                out.width = u32(p + 8);
            }
        } else if (kind === 149 && !out.symbol) {
            // Перо 149 внутри площади (проверено по sveta.rsc, коды 71132100 и 72340000): векторный знак.
            // Его цвет даёт заливку/узор площади; тело знака — от p + 4 (как у точечного знака).
            try { out.symbol = parseVectorSymbol(dv, new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength), p + 4, palette); } catch { /* пропуск */ }
        }
        p += plen;
    }
    return out;
}

/**
 * Наборная штриховая линия (158, Таблица 43). Параметры: N1 | число секций(4) | завершающая(4) |
 * макс. толщина(4) | резерв(4) | далее секции. prm — начало параметров записи.
 */
export function parseDashSections(dv: DataView, b: Uint8Array, prm: number, palette: RscRgb[] | null): { sections: RscDashSection[]; end: number; maxWidth: number } {
    const u32 = (o: number) => dv.getUint32(o, true);
    const nSec = u32(prm + 4);
    const sections: RscDashSection[] = [];
    let s = prm + 20;
    const end = Math.min(b.length, prm + u32(prm));
    for (let k = 0; k < nSec && k < 64 && s + 12 <= end; k++) {
        const len = u32(s);
        if (len < 12 || s + len > end) break;
        const prim = u32(s + 4);
        const seg = u32(s + 8);
        const sec: RscDashSection = { prim, length: seg };
        if (prim === 128) {
            // Линия: цвет и толщина (мкм) — как у записи линии.
            sec.pen = { kind: 128, color: colorFrom(u32(s + 12), palette), width: u32(s + 16) };
        } else if (prim === 149) {
            // Векторный знак: параметры знака начинаются с s+12 (Таблица 34).
            try { sec.symbol = parseVectorSymbol(dv, b, s + 12, palette); } catch { /* пропуск */ }
        }
        sections.push(sec);
        s += len;
    }
    return { sections, end: u32(prm + 8), maxWidth: u32(prm + 12) };
}

/** Разбор классификатора RSC целиком. */
export function parseRsc(buffer: ArrayBuffer): RscClassifier {
    const dv = new DataView(buffer);
    const b = new Uint8Array(buffer);
    const u32 = (o: number) => dv.getUint32(o, true);
    const u16 = (o: number) => dv.getUint16(o, true);
    const i32 = (o: number) => dv.getInt32(o, true);

    if (u32(0) !== RSC_SIG) throw new Error('RSC: не классификатор (нет сигнатуры)');

    const header: RscHeader = {
        fileLength: u32(4),
        version: u32(8),
        encoding: u32(12),
        language: u32(24),
        maxObjectId: u32(28),
        date: cp1251(b.subarray(32, 40)),
        mapType: cp1251(b.subarray(40, 72)),
        name: cp1251(b.subarray(72, 104)),
        code: cp1251(b.subarray(104, 112)),
        baseScale: u32(112),
    };

    // Таблицы: смещение (от начала файла), длина, число записей (Таблицы 2–3)
    const tbl = {
        objects: { off: u32(120), len: u32(124) },
        semantics: { off: u32(132), count: u32(140) },
        segments: { off: u32(180), len: u32(184) },
    };

    // Смещения таблиц в заголовке по Таблице 3 не совпадают с фактическими данными,
    // поэтому палитру и стили ищем по тегам (.PAL, .PAR) — как и в проверенном прототипе.
    const findTag = (tagVal: number): number => {
        for (let o = 0; o + 4 <= b.length; o++) if (u32(o) === tagVal) return o + 4;
        return -1;
    };

    const palette: RscRgb[] = [];
    let paletteName: string | null = null;
    const palOff = findTag(TAG_PAL);
    if (palOff > 0) {
        for (let i = 0; i < 256; i++) {
            const o = palOff + i * 4;
            // Порядок байт палитры: R, G, B (индексы 13/0 подтверждают: фонтаны — синие, ямы — коричневые).
            const R = b[o], G = b[o + 1], B = b[o + 2];
            palette.push({ r: R, g: G, b: B, hex: toHex(R, G, B) });
        }
        paletteName = cp1251(b.subarray(palOff + 1024, palOff + 1056));
    }

    // Таблица объектов (Таблица 5)
    const objects: RscObject[] = [];
    const objByCode = new Map<number, RscObject>();
    let o = tbl.objects.off;
    const oEnd = tbl.objects.off + tbl.objects.len;
    while (o + 8 <= oEnd) {
        const L = u32(o);
        if (L < 112 || o + L > oEnd) break;
        const rec: RscObject = {
            code: u32(o + 4),
            internalId: u32(o + 8),
            idCode: u32(o + 12),
            shortName: cp1251(b.subarray(o + 16, o + 48)),
            name: cp1251(b.subarray(o + 48, o + 80)),
            localization: LOC[b[o + 80]] || String(b[o + 80]),
            layer: b[o + 81],
            scalable: !!b[o + 82],
            minVisibility: b[o + 83],
            maxVisibility: 15 - b[o + 84],
            directionality: b[o + 86],
            style: null,
        };
        objects.push(rec);
        if (!objByCode.has(rec.code)) objByCode.set(rec.code, rec);
        o += L;
    }
    // Векторные варианты (с знаком 149) — по коду, без потери вариантов с одинаковым кодом.
    const vecByCode = new Map<number, RscObject>();

    // Таблица PAR: стили по внутреннему коду объекта
    const styleByInternal = new Map<number, RscStyle>();
    const parOff = findTag(TAG_PAR);
    if (parOff > 0) {
        let p = parOff;
        let guard = 0;
        while (p + 8 <= b.length && guard++ < 100000) {
            const L = u32(p);
            if (L < 8 || L > 100000) break;
            const internal = u16(p + 4);
            const fn = u16(p + 6);
            const prm = p + 8;
            const style: RscStyle = { primitive: PRIM[fn] || fn };
            if (fn === 128 || fn === 129 || fn === 148) {
                style.color = colorFrom(u32(prm), palette);
                style.width = u32(prm + 4);
                if (fn === 129 || fn === 148) {
                    style.dash = u32(prm + 8);
                    style.gap = u32(prm + 12);
                }
                if (fn === 148) style.offset = i32(prm + 16);
            } else if (fn === 147) {
                // Составная площадь (Таблица 31–36 по аналогии): вложенные перья — заливка (135) и контур (128).
                // Проверено по сырым байтам: заливка — индекс палитры, контур — линия с толщиной в мкм.
                // Параметры записи 147 начинаются с сигнатуры 0x7FFF7FFE: длина, число перьев, перья.
                const sub = parseFill147(dv, prm + 4, palette);
                if (sub.fill) style.fillColor = sub.fill;
                if (sub.color) style.color = sub.color;
                if (sub.width != null) style.width = sub.width;
                // Площадь из векторного знака (перо 149): знак сохраняем, цвет его первого пера — заливка.
                if (sub.symbol) {
                    style.symbol = sub.symbol;
                    if (!style.fillColor) {
                        const pen = sub.symbol.fragments.find(f => f.pen?.color)?.pen;
                        if (pen?.color) style.fillColor = pen.color;
                    }
                }
            } else if (fn === 135) {
                style.fillColor = colorFrom(u32(prm), palette);
            } else if (fn === 153) {
                style.angle = u32(prm + 4);
                style.step = u32(prm + 8);
                // Штриховая линия (перо 128) внутри параметров: цвет и толщина в мкм (Таблица 29).
                if (u32(prm + 12) === 128 || u16(prm + 12) === 128) {
                    style.hatchColor = colorFrom(u32(prm + 16), palette);
                    style.hatchWidth = u32(prm + 20);
                }
            } else if (fn === 149) {
                // Векторный точечный знак (Таблица 34). Ошибки разбора не должны ронять классификатор.
                try { style.symbol = parseVectorSymbol(dv, b, prm, palette); } catch { /* пропуск */ }
            } else if (fn === 143) {
                // Растровый точечный знак 32×32 (Таблица 30).
                try { style.symbol = parseRasterSymbol(dv, b, prm, palette); } catch { /* пропуск */ }
            } else if (fn === 158) {
                // Наборная линия (Таблица 43): секции штрихов, пробелов и знаков по метрике.
                try {
                    const d = parseDashSections(dv, b, prm, palette);
                    style.sections = d.sections;
                    style.sectionsEnd = d.end;
                    style.sectionsMaxWidth = d.maxWidth;
                } catch { /* пропуск */ }
            }
            const prev = styleByInternal.get(internal);
            if (!prev) styleByInternal.set(internal, style);
            else (prev.more ??= []).push(style);
            p += L;
        }
    }
    for (const obj of objects) obj.style = styleByInternal.get(obj.internalId) ?? null;
    for (const obj of objects) {
        // Только векторные варианты (LOC = VEC): точечный знак того же кода (DOT) сюда не попадает.
        if (obj.localization === 'VEC' && obj.style?.symbol?.kind === 'vector' && !vecByCode.has(obj.code)) {
            vecByCode.set(obj.code, obj);
        }
    }

    // Слои (Таблица 11)
    const layers: RscLayer[] = [];
    let s = tbl.segments.off;
    const sEnd = tbl.segments.off + tbl.segments.len;
    while (s + 60 <= sEnd) {
        const L = u32(s);
        if (L < 60 || s + L > sEnd) break;
        layers.push({
            name: cp1251(b.subarray(s + 4, s + 36)),
            shortName: cp1251(b.subarray(s + 36, s + 52)),
            number: b[s + 52],
            order: b[s + 53],
        });
        s += L;
    }

    // Семантики (Таблица 7): постоянная длина 84 байта
    const semantics: RscSemantic[] = [];
    for (let i = 0; i < tbl.semantics.count; i++) {
        const q = tbl.semantics.off + i * 84;
        if (q + 84 > b.length) break;
        semantics.push({
            code: u32(q),
            valueType: u16(q + 4),
            repeatable: !!b[q + 6],
            name: cp1251(b.subarray(q + 8, q + 40)),
            shortName: cp1251(b.subarray(q + 40, q + 56)),
            unit: cp1251(b.subarray(q + 56, q + 64)),
            size: u16(q + 64),
            precision: b[q + 66],
        });
    }

    return {
        header,
        paletteName,
        palette,
        objects,
        objectByCode: objByCode,
        vectorByCode: vecByCode,
        layers,
        semantics,
        semanticByCode: new Map(semantics.map(x => [x.code, x])),
    };
}

/** Таблица соответствия classCode -> название (для JSON рядом с GeoJSON). */
export function buildCodeTable(cls: RscClassifier): Record<number, RscCodeEntry> {
    const table: Record<number, RscCodeEntry> = {};
    for (const [code, entry] of cls.objectByCode) {
        table[code] = { name: entry.name, shortName: entry.shortName, layer: entry.layer };
    }
    return table;
}
