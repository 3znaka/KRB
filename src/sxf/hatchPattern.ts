// hatchPattern.ts — штриховка площадей классификатора (тип 153) в экранных пикселях.
//
// Паттерн рисуется один раз на стиль: наклонные линии под углом angle с шагом stepPx (в пикселях
// экрана). Так штриховка не зависит от масштаба карты, как во внемасштабных знаках ГИС «Панорама».

export interface HatchStyle {
    /** Угол наклона штриховки, градусы (0 — горизонтально, по часовой стрелке). */
    angle: number;
    /** Шаг между линиями, пиксели экрана. */
    stepPx: number;
    /** Цвет линий. */
    color: string;
    /** Толщина линий, пиксели. */
    widthPx: number;
}

const cache = new Map<string, HTMLCanvasElement>();

/** Пиксельный размер плитки паттерна: кратен шагу, чтобы линии стыковались без швов. */
function tileSize(stepPx: number, angle: number): number {
    const s = Math.max(4, Math.round(stepPx));
    // Для поворота на 0/90° достаточно s, для 45° — s·√2, округлённо.
    const k = Math.abs(Math.sin((angle * Math.PI) / 180)) + Math.abs(Math.cos((angle * Math.PI) / 180));
    return Math.max(8, Math.round(s * Math.max(1, k)));
}

/** Canvas-плитка штриховки для стиля (кэшируется). */
export function hatchTile(style: HatchStyle): HTMLCanvasElement {
    const key = `${style.angle}|${style.stepPx}|${style.color}|${style.widthPx}`;
    const cached = cache.get(key);
    if (cached) return cached;

    const size = tileSize(style.stepPx, style.angle);
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
        ctx.clearRect(0, 0, size, size);
        ctx.strokeStyle = style.color;
        ctx.lineWidth = Math.max(1, style.widthPx);
        // Линии в плитке: поворот вокруг центра, периодичность по size.
        ctx.translate(size / 2, size / 2);
        ctx.rotate((-style.angle * Math.PI) / 180);
        const span = size * 2;
        for (let x = -span; x <= span; x += style.stepPx) {
            ctx.beginPath();
            ctx.moveTo(x, -span);
            ctx.lineTo(x, span);
            ctx.stroke();
        }
    }
    cache.set(key, canvas);
    return canvas;
}

/** Очистка кэша штриховок (при смене классификатора). */
export function clearHatchCache(): void {
    cache.clear();
}
