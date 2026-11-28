import type { RscVectorSymbol, RscSymbolFragment, RscColor } from './rscParser.js';
/**
 * Размер знака на экране: maxGabarit (мкм) переводится в мм бумажной карты и умножается на
 * SYMBOL_PX_PER_MM. Одинаковый коэффициент для всех знаков сохраняет их соотношения из классификатора.
 */
export const SYMBOL_PX_PER_MM = 30;
/** Минимальный размер знака на экране, px (точечные знаки; прежнее поведение). */
export const SYMBOL_MIN_PX = 8;
/** Максимальный размер знака на экране, px (точечные знаки; прежнее поведение). */
export const SYMBOL_MAX_PX = 96;
/** Размер canvas точечного знака (CSS-px) по его максимальному габариту. Не менять для DOT. */
export function symbolSizePx(maxGabaritMkm: number): number {
    const mm = Math.max(0, maxGabaritMkm) / 1000;
    const px = Math.round(mm * SYMBOL_PX_PER_MM);
    return Math.min(SYMBOL_MAX_PX, Math.max(SYMBOL_MIN_PX, px));
}
/**
 * Разрешение текстуры ВЕКТОРНОГО знака: пикселей на мм знака. Крупный знак получает больше пикселей,
 * поэтому не мылится при масштабировании меша. Ограничен видеопамятью (MAX_VECTOR_TEX_PX).
 */
export const SYMBOL_TEX_PX_PER_MM = 64;
const MAX_VECTOR_TEX_PX = 2048;
/** Размер текстуры векторного знака по его габариту (мкм). */
export function vectorTexSizePx(extentMkm: number): number {
    const mm = Math.max(0, extentMkm) / 1000;
    return Math.min(MAX_VECTOR_TEX_PX, Math.max(16, Math.round(mm * SYMBOL_TEX_PX_PER_MM)));
}
/** Габарит знака по фрагментам (мкм): наибольшее удаление точек от точки отсчёта. */
export function symbolFragmentExtent(sym: RscVectorSymbol): number {
    let m = 0;
    for (const f of sym.fragments) for (const [x, y] of f.points) m = Math.max(m, Math.abs(x), Math.abs(y));
    return m > 0 ? m : 1000;
}
const cache = new Map<string, HTMLCanvasElement>();
function cssColor(c: RscColor | undefined, fallback = '#545454'): string {
    if (!c) return fallback;
    if (c.hex) return c.hex;
    if (c.r != null && c.g != null && c.b != null) return `rgb(${c.r},${c.g},${c.b})`;
    return fallback;
}
/**
 * Габарит знака в микронах: по максимальному удалению точек от точки привязки. Нужен,
 * чтобы вписать знак в квадрат SYMBOL_PX. Берём max(maxGabarit, реальные точки).
 */
function symbolExtent(sym: RscVectorSymbol): number {
    let m = sym.maxGabarit > 0 ? sym.maxGabarit : 0;
    for (const f of sym.fragments) {
        for (const [x, y] of f.points) m = Math.max(m, Math.abs(x), Math.abs(y));
    }
    return m > 0 ? m : 1000;
}
/**
 * Рисует один фрагмент. Координаты фрагмента: точки привязки (anchor) — центр canvas,
 * ось Y вниз (как в canvas). Окружность: точка 0 — центр, точка 1 — радиусы (по X и по Y).
 */
function drawFragment(ctx: CanvasRenderingContext2D, f: RscSymbolFragment, scale: number, ox: number, oy: number): void {
    const pen = f.pen;
    const lw = pen?.width ? Math.max(1, pen.width * scale) : 1;
    const stroke = pen?.kind === 135 ? null : cssColor(pen?.color);
    const fill = pen?.kind === 135 ? cssColor(pen?.color) : null;
    ctx.beginPath();
    switch (f.chain) {
        case 7: // окружность: центр, радиусы
        case 6: // круг (площадной)
        case 64: // эллипс
        case 65: { // эллипс (площадной)
            if (f.points.length < 2) break;
            const [cx, cy] = f.points[0];
            const [rx, ry] = f.points[1];
            ctx.ellipse(ox + cx * scale, oy + cy * scale, Math.max(0.5, Math.abs(rx) * scale), Math.max(0.5, Math.abs(ry) * scale), 0, 0, Math.PI * 2);
            break;
        }
        case 1: // линия
        case 0: { // площадь (контур полигона)
            if (f.points.length < 2) break;
            ctx.moveTo(ox + f.points[0][0] * scale, oy + f.points[0][1] * scale);
            for (let i = 1; i < f.points.length; i++) ctx.lineTo(ox + f.points[i][0] * scale, oy + f.points[i][1] * scale);
            if (f.chain === 0) ctx.closePath();
            break;
        }
        default:
            // Прочие цепочки (дуги, текст) в первой версии не рисуются.
            return;
    }
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}
/**
 * Растеризует векторный знак в canvas. Возвращает canvas SYMBOL_PX × SYMBOL_PX.
 * Знак вписывается в квадрат с сохранением пропорций; привязка совпадает с центром квадрата.
 */
export function rasterizeVectorSymbol(key: string, sym: RscVectorSymbol, texture = false): HTMLCanvasElement {
    const cacheKey = texture ? `tex:${key}` : key;
    const cached = cache.get(cacheKey);
    if (cached) return cached;
    // Точечные подписи — прежний размер по maxGabarit; текстуры мешей — по габариту фрагментов и с разрешением.
    const cssPx = texture ? vectorTexSizePx(symbolFragmentExtent(sym)) : symbolSizePx(sym.maxGabarit);
    const canvas = document.createElement('canvas');
    const dpr = typeof window !== 'undefined' && window.devicePixelRatio ? Math.min(2, window.devicePixelRatio) : 1;
    const px = cssPx * dpr;
    canvas.width = px;
    canvas.height = px;
    canvas.style.width = cssPx + 'px';
    canvas.style.height = cssPx + 'px';
    const ctx = canvas.getContext('2d');
    if (ctx) {
        // Масштаб: микроны → пиксели так, чтобы габарит вписался в ~90% квадрата (как было до правки).
        const extent = symbolExtent(sym);
        const scale = (px * 0.45) / extent;
        ctx.clearRect(0, 0, px, px);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        // Координаты фрагментов отсчитаны от точки привязки (левый верхний угол знака, прим. 9
        // к Таблице 35). Центр знака — на половине габарита от привязки. Переносим центр знака в
        // центр canvas, иначе знак уезжает вправо-вниз и виден только угол.
        // Центр знака — центр bbox всех точек фрагментов: привязка и габарит дают разные центры
        // (для окружности центр совпадает с привязкой, для фонтанов — нет), bbox надёжнее.
        let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
        const grow = (x: number, y: number) => {
            if (x < minx) minx = x; if (x > maxx) maxx = x;
            if (y < miny) miny = y; if (y > maxy) maxy = y;
        };
        for (const f of sym.fragments) {
            const ellipse = f.chain === 6 || f.chain === 7 || f.chain === 64 || f.chain === 65;
            if (ellipse && f.points.length >= 2) {
                // Окружность/эллипс: точка 0 — центр, точка 1 — радиусы. Берём край, а не центр.
                const [ex, ey] = f.points[0];
                const [rx, ry] = f.points[1];
                grow(ex - Math.abs(rx), ey - Math.abs(ry));
                grow(ex + Math.abs(rx), ey + Math.abs(ry));
            } else {
                for (const [x, y] of f.points) grow(x, y);
            }
        }
        // Декодер отдаёт знак в системе центра (0,0): центрирование по bbox здесь не нужно.
        // Эталон центра — основной круг (окружность, chain 7): его центр помещаем в центр canvas.
        // Сдвигаем только точку-центр; радиусы (точка 1) не меняются.
        const base = sym.fragments.find(f => f.chain === 7 && f.points.length >= 2);
        const cx = base ? base.points[0][0] : 0;
        const cy = base ? base.points[0][1] : 0;
        // Порядок отрисовки: сначала заливки (перо площади, kind 135), затем линии (kind 128),
        // чтобы контуры не терялись под заливкой. Внутри группы — порядок хранения.
        const ordered = [
            ...sym.fragments.filter(f => f.pen?.kind !== 128),
            ...sym.fragments.filter(f => f.pen?.kind === 128),
        ];
        for (const f of ordered) {
            const ell = f.chain === 6 || f.chain === 7 || f.chain === 64 || f.chain === 65;
            const shifted = {
                ...f,
                // Подтверждено на тестовой странице: сдвиг только у центров кружков, черты без сдвига.
                points: f.points.map(([x, y], j) =>
                    ell && j === 0 ? [x - cx, y - cy] as [number, number] : [x, y] as [number, number]),
            };
            drawFragment(ctx, shifted, scale, px / 2, px / 2);
        }
    }
    cache.set(cacheKey, canvas);
    return canvas;
}
/** Масштаб Панорамы: 1 единица координат классификатора = 250 мкм (проверено по знакам 51410000, 51220000). */
export const PANO_UNIT_MKM = 250;

/**
 * Растр знака по правилу «Панорама» (проверено на 51410000 и 51220000):
 * - 1 ед. = PANO_UNIT_MKM мкм;
 * - окружности/круги — центр и радиусы абсолютно;
 * - линии и контуры — от базовой точки;
 * - базовая точка = anchor с переставленными осями (anchor.y, anchor.x).
 * Базовая точка попадает в центр canvas: это точка привязки спрайта. Знак вписывается
 * в квадрат по максимальному удалению точек от базы.
 * Возвращает canvas и сдвиг базы в пикселях (для размещения спрайта по метрике).
 */
export function rasterizePanoSymbol(key: string, sym: RscVectorSymbol, pxPerUnit: number, _physical = false): { canvas: HTMLCanvasElement; baseX: number; baseY: number } {
    const U = PANO_UNIT_MKM;
    const dpr = typeof window !== 'undefined' && window.devicePixelRatio ? Math.min(2, window.devicePixelRatio) : 1;
    const scale = pxPerUnit * dpr;                  // px на единицу Панорамы (тот же для всех знаков листа)
    const cacheKey = `pano:${key}:${scale}`;
    const cachedCanvas = cache.get(cacheKey);
    if (cachedCanvas) {
        const bp = (cachedCanvas as any)._basePx as [number, number];
        return { canvas: cachedCanvas, baseX: bp[0], baseY: bp[1] };
    }
    // База в единицах Панорамы: anchor с переставленными осями (anchor.y, anchor.x)
    const anchor = sym.anchor ?? [0, 0];
    const bx = anchor[1] / U;
    const by = anchor[0] / U;
    // Точки всех фрагментов в координатах канваса (ед. Панорамы → px, база — в начале отсчёта):
    // круги — абсолютно; линии/контуры — точка + база.
    const pts: [number, number][] = [];
    const shapes: Array<{ f: any; pts: [number, number][]; r?: [number, number] }> = [];
    for (const f of sym.fragments) {
        const isCirc = [6, 7, 64, 65].includes(f.chain) && f.points.length >= 2;
        if (isCirc) {
            const c: [number, number] = [f.points[0][0] / U, f.points[0][1] / U];
            const r: [number, number] = [Math.abs(f.points[1][0]) / U, Math.abs(f.points[1][1]) / U];
            shapes.push({ f, pts: [c], r });
            pts.push([c[0] - r[0], c[1] - r[1]], [c[0] + r[0], c[1] + r[1]]);
        } else if ((f.chain === 1 || f.chain === 0) && f.points.length >= 2) {
            const q = f.points.map(([x, y]: [number, number]) => [x / U + bx, y / U + by] as [number, number]);
            shapes.push({ f, pts: q });
            pts.push(...q);
        }
    }
    // Bbox всех фрагментов (ед. Панорамы). Канвас кадрируется по нему плюс поле.
    let minX = 0, maxX = 0, minY = 0, maxY = 0;   // включаем базу (0,0) — она должна быть внутри
    for (const [x, y] of pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    const pad = 1;                                 // поле в единицах Панорамы (линии не обрезаются)
    minX -= pad; minY -= pad; maxX += pad; maxY += pad;
    const w = Math.max(1, Math.ceil((maxX - minX) * scale));
    const h = Math.max(1, Math.ceil((maxY - minY) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.style.width = (w / dpr) + 'px';
    canvas.style.height = (h / dpr) + 'px';
    const ctx = canvas.getContext('2d');
    // Переход из единиц Панорамы в px канваса. База знака — (bx, by) в тех же единицах (линии уже
    // сдвинуты на неё), поэтому baseX/baseY — позиция именно базы, а не начала координат (0,0).
    const toPx = (x: number, y: number): [number, number] => [(x - minX) * scale, (y - minY) * scale];
    const baseX = (bx - minX) * scale;
    const baseY = (by - minY) * scale;
    if (ctx) {
        ctx.clearRect(0, 0, w, h);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const ordered = [...shapes.filter(s => s.f.pen?.kind !== 128), ...shapes.filter(s => s.f.pen?.kind === 128)];
        for (const s of ordered) {
            ctx.beginPath();
            const isCirc = [6, 7, 64, 65].includes(s.f.chain);
            if (isCirc && s.r) {
                const [cx, cy] = toPx(s.pts[0][0], s.pts[0][1]);
                ctx.ellipse(cx, cy, Math.max(0.5, s.r[0] * scale), Math.max(0.5, s.r[1] * scale), 0, 0, Math.PI * 2);
            } else {
                const p0 = toPx(s.pts[0][0], s.pts[0][1]);
                ctx.moveTo(p0[0], p0[1]);
                for (let i = 1; i < s.pts.length; i++) { const p = toPx(s.pts[i][0], s.pts[i][1]); ctx.lineTo(p[0], p[1]); }
                if (s.f.chain === 0) ctx.closePath();
            }
            const color = cssColor(s.f.pen?.color);
            if (s.f.pen?.kind === 135) { ctx.fillStyle = color; ctx.fill(); }
            else {
                ctx.strokeStyle = color;
                ctx.lineWidth = s.f.pen?.width ? Math.max(1, (s.f.pen.width / U) * scale) : 1;
                ctx.stroke();
            }
        }
    }
    (canvas as any)._basePx = [baseX, baseY];
    cache.set(cacheKey, canvas);
    return { canvas, baseX, baseY };
}

/** Очистка кэша (например, при смене классификатора). */
export function clearSymbolRasterCache(): void {
    cache.clear();
}
