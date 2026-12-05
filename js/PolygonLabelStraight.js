// @ts-nocheck
/**
 * labelMode 'inside2': простая раскладка подписи внутри полигона.
 *
 * Идея: не повторять форму контура, а подобрать прямые (с небольшим изгибом) так,
 * чтобы они примерно делили высоту полигона поровну: одна строка — по центру,
 * две — на 1/3 и 2/3, и т.д. Для каждой строки перебираем кандидатов (сначала
 * горизонтальные, затем слегка выгнутые вверх, затем вниз) и берём самый длинный,
 * который целиком лежит внутри полигона. Общий трекинг — минимум по строкам.
 *
 * buildStraightLabels(ring, options) -> { curves, labels }
 * Формат результата совпадает с buildLabeledCurves (labels[i].chars = [{ch,x,y,angle}]).
 */
const DEFAULTS = {
    count: null,
    gap: 1, // зазор между строками, em
    margin: 1, // отступ концов строки от границы полигона, em
    bend: 1, // максимальный изгиб кандидата, em (стрелка по вертикали)
    lengthPriority: 0.97, // 0..1: 1 — длина важнее равномерности, 0 — равномерность важнее
    minTracking: 0.5, // минимальный трекинг, em; меньше — буквы накладываются, линия отбрасывается
    fontSize: 16,
    text: '',
    measureText: null,
};
// ---------- Геометрия ----------
function pointInPolygon(x, y, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi)
            inside = !inside;
    }
    return inside;
}
function ringBBox(ring) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of ring) {
        if (p.x < minX)
            minX = p.x;
        if (p.x > maxX)
            maxX = p.x;
        if (p.y < minY)
            minY = p.y;
        if (p.y > maxY)
            maxY = p.y;
    }
    return { minX, minY, maxX, maxY };
}
// Пересечение горизонтальной прямой y = const с контуром: отсортированные x.
function xsAtY(ring, y) {
    const xs = [];
    for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        if ((a.y > y) !== (b.y > y)) {
            xs.push(a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y));
        }
    }
    return xs.sort((p, q) => p - q);
}
// Кривая строки: квадратичная Безье от левой точки через управляющую (bend) к правой.
// Изгиб задаётся смещением средней точки по вертикали; сэмплируем в точки для проверки.
function curvePoints(x0, x1, yMid, bend, steps) {
    // Y концов — такой же, как у средней точки, плюс bend (квадратичная кривая
    // проходит через середину при управляющей точке на 2*bend).
    const pts = [];
    const yEnd = yMid;
    const yCtl = yMid + 2 * bend;
    for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        const x = (1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * ((x0 + x1) / 2) + t * t * x1;
        const y = (1 - t) * (1 - t) * yEnd + 2 * (1 - t) * t * yCtl + t * t * yEnd;
        pts.push({ x, y });
    }
    return pts;
}
// Полоса строки: кривая, сдвинутая вверх и вниз на половину высоты букв по нормали.
// Тогда буквы (высота fontSize) не выходят за контур, а не только их центры.
function bandEdges(pts, half) {
    const up = [], down = [];
    for (let i = 0; i < pts.length; i++) {
        const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
        let nx = -(b.y - a.y), ny = b.x - a.x;
        const len = Math.hypot(nx, ny) || 1;
        nx /= len;
        ny /= len;
        up.push({ x: pts[i].x + nx * half, y: pts[i].y + ny * half });
        down.push({ x: pts[i].x - nx * half, y: pts[i].y - ny * half });
    }
    return { up, down };
}
// Вся полоса строки (центр + оба края высотой буквы) внутри полигона?
// Быстрый отсев: если центр кривой вне bbox кольца — сразу нет.
function curveInside(pts, ring, half) {
    const { up, down } = bandEdges(pts, half);
    // Ранний выход на первом же выпавшем пробнике: большинство кандидатов отсеивается
    // на первых точках, а не после проверки всей полосы.
    for (let i = 0; i < pts.length; i++) {
        if (!pointInPolygon(pts[i].x, pts[i].y, ring))
            return false;
    }
    for (let i = 0; i < up.length; i++) {
        if (!pointInPolygon(up[i].x, up[i].y, ring))
            return false;
        if (!pointInPolygon(down[i].x, down[i].y, ring))
            return false;
    }
    return true;
}
// Минимальное расстояние между двумя кривыми (по точкам). Используется, чтобы
// изогнутые строки не налезали друг на друга.
function minDistance(a, b) {
    let best = Infinity;
    for (const p of a) {
        for (const q of b) {
            const d = Math.hypot(p.x - q.x, p.y - q.y);
            if (d < best)
                best = d;
        }
    }
    return best;
}
// Длина ломаной по точкам кривой.
function polyLength(pts) {
    let L = 0;
    for (let i = 1; i < pts.length; i++) {
        L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    }
    return L;
}
// Пересекает ли полоса кривой (с учётом половины высоты букв) хоть одно препятствие
// (экранный прямоугольник чужой подписи). Препятствия — { minX, minY, maxX, maxY }.
function curveHitsObstacles(pts, half, obstacles) {
    if (!obstacles || !obstacles.length)
        return false;
    // Грубый bbox кривой + полоса: если прямоугольники не пересекаются — сразу мимо.
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of pts) {
        if (p.x < minX)
            minX = p.x;
        if (p.x > maxX)
            maxX = p.x;
        if (p.y < minY)
            minY = p.y;
        if (p.y > maxY)
            maxY = p.y;
    }
    minX -= half;
    minY -= half;
    maxX += half;
    maxY += half;
    for (const ob of obstacles) {
        // Пересечение bbox: большинство препятствий отсеивается без перебора точек.
        if (ob.maxX < minX || ob.minX > maxX || ob.maxY < minY || ob.minY > maxY)
            continue;
        const { up, down } = bandEdges(pts, half);
        for (const p of up) {
            if (p.x >= ob.minX - half && p.x <= ob.maxX + half &&
                p.y >= ob.minY - half && p.y <= ob.maxY + half)
                return true;
        }
        for (const p of down) {
            if (p.x >= ob.minX - half && p.x <= ob.maxX + half &&
                p.y >= ob.minY - half && p.y <= ob.maxY + half)
                return true;
        }
        for (const p of pts) {
            if (p.x >= ob.minX && p.x <= ob.maxX && p.y >= ob.minY && p.y <= ob.maxY)
                return true;
        }
    }
    return false;
}
// Самая длинная допустимая кривая на высоте y (по всем внутренним отрезкам и изгибам).
// Возвращает null, если ни один вариант не вмещает текст. Кривая проверяется целиком
// вместе с полосой высоты букв (env.halfPx), а пересечение с уже выбранными строками
// отсекается в pickLines. Кривые, пересекающие чужие подписи (env.obstacles), отбрасываются.
function longestCurveAtHeight(ring, y, env, line) {
    const textWidth = line.textWidth;
    const textChars = line.nChars;
    const xs = xsAtY(ring, y);
    if (xs.length < 2)
        return null;
    let best = null;
    for (let i = 0; i + 1 < xs.length; i += 2) {
        const left = xs[i] + env.marginPx;
        const right = xs[i + 1] - env.marginPx;
        if (right - left <= 0)
            continue;
        // Прямая (0), затем изгибы вверх (+) и вниз (-) от малого к большему.
        const bends = [0];
        for (let b = env.stepPx; b <= env.maxBendPx; b += env.stepPx) {
            bends.push(+b);
            bends.push(-b);
        }
        for (const bend of bends) {
            const pts = curvePoints(left, right, y, bend, 32);
            // Дешёвые проверки первыми: длина и трекинг отсеивают большинство вариантов
            // до дорогой pointInPolygon по всем точкам кривой.
            const L = polyLength(pts);
            if (L < textWidth)
                continue;
            const nChars = textChars;
            const tracking = nChars > 1 ? (L - textWidth) / (nChars - 1) : 0;
            if (tracking < env.minTrackingPx)
                continue;
            if (!curveInside(pts, ring, env.halfPx))
                continue;
            if (curveHitsObstacles(pts, env.halfPx, env.obstacles))
                continue;
            if (!best || L > best.L)
                best = { pts, L, bend, y };
        }
    }
    return best;
}
// Подбор строк. Для каждой строки сканируем высоты полигона и берём допустимые кривые.
// Допускаются варианты длиной не короче lengthPriority * лучшей длины; среди них
// выбирается ближайший к целевой высоте равномерного деления.
//   lengthPriority = 1 — только самые длинные (длина важнее равномерности);
//   lengthPriority = 0 — любые допустимые (равномерность важнее длины).
// Уже занятые строки не пересекаем (нужен зазор gapPx).
// Быстрая проверка «кандидат слишком близко к уже выбранным строкам».
// Сначала bbox (отсекает большинство), затем прореженные точки вместо полного
// двойного перебора (раньше 33×33 на каждую пару).
function nearPicked(c, picks, minDist) {
    if (!picks.length)
        return false;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of c.pts) {
        if (p.x < minX)
            minX = p.x;
        if (p.x > maxX)
            maxX = p.x;
        if (p.y < minY)
            minY = p.y;
        if (p.y > maxY)
            maxY = p.y;
    }
    for (const picked of picks) {
        const q = picked._bbox;
        if (q && (q.maxX + minDist < minX || q.minX - minDist > maxX ||
            q.maxY + minDist < minY || q.minY - minDist > maxY))
            continue;
        if (minDistanceThinned(c.pts, picked.pts, minDist) < minDist)
            return true;
    }
    return false;
}
// Расстояние между ломаными по прореженным точкам: достаточно для проверки зазора.
function minDistanceThinned(a, b, limit) {
    const stepA = Math.max(1, Math.floor(a.length / 8));
    const stepB = Math.max(1, Math.floor(b.length / 8));
    let best = Infinity;
    for (let i = 0; i < a.length; i += stepA) {
        const p = a[i];
        for (let j = 0; j < b.length; j += stepB) {
            const q = b[j];
            const d = Math.hypot(p.x - q.x, p.y - q.y);
            if (d < best) {
                best = d;
                if (best <= limit)
                    return best; // уже меньше зазора — дальше не ищем
            }
        }
    }
    return best;
}
function pickLines(ring, N, bb, env, lines) {
    const H = bb.maxY - bb.minY;
    const picks = [];
    // Двухфазный скан: грубый (40 шагов) находит лучшую высоту, затем уточнение
    // вокруг неё (12 шагов). Полный перебор 200 высот на строку давал 30–90 мс.
    const coarseStep = Math.max(1, H / 40);
    const minDist = env.gapPx + 2 * env.halfPx;
    for (let i = 0; i < N; i++) {
        const target = bb.minY + H * (i + 1) / (N + 1);
        const cands = [];
        let bestY = null;
        let bestScanLen = -1;
        for (let y = bb.minY + coarseStep; y < bb.maxY; y += coarseStep) {
            const c = longestCurveAtHeight(ring, y, env, lines[i]);
            if (!c)
                continue;
            if (nearPicked(c, picks, minDist))
                continue;
            cands.push(c);
            if (c.L > bestScanLen) {
                bestScanLen = c.L;
                bestY = y;
            }
        }
        // Уточнение вокруг лучшей высоты (полшага в обе стороны, 12 проб).
        if (bestY != null) {
            const fineStep = Math.max(0.5, coarseStep / 12);
            const lo = Math.max(bb.minY + fineStep, bestY - coarseStep);
            const hi = Math.min(bb.maxY - fineStep, bestY + coarseStep);
            for (let y = lo; y <= hi; y += fineStep) {
                const c = longestCurveAtHeight(ring, y, env, lines[i]);
                if (!c)
                    continue;
                if (nearPicked(c, picks, minDist))
                    continue;
                cands.push(c);
            }
        }
        if (!cands.length)
            return null;
        const bestLen = Math.max(...cands.map(c => c.L));
        const near = cands.filter(c => c.L >= bestLen * env.lengthPriority);
        near.sort((a, b) => Math.abs(a.y - target) - Math.abs(b.y - target));
        const chosen = near[0];
        // Bbox выбранной строки — для быстрого отсева при выборе следующих строк.
        let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
        for (const p of chosen.pts) {
            if (p.x < bx0)
                bx0 = p.x;
            if (p.x > bx1)
                bx1 = p.x;
            if (p.y < by0)
                by0 = p.y;
            if (p.y > by1)
                by1 = p.y;
        }
        chosen._bbox = { minX: bx0, minY: by0, maxX: bx1, maxY: by1 };
        picks.push(chosen);
    }
    return picks;
}
// Разбиение текста на строки: по словам, по возможности поровну (как и раньше).
function splitWords(words, lineCount) {
    const groups = [];
    const n = Math.min(lineCount, words.length);
    const per = Math.ceil(words.length / n);
    for (let i = 0; i < words.length; i += per)
        groups.push(words.slice(i, i + per));
    return groups;
}
// Публичная функция.
export function buildStraightLabels(ring, options) {
    if (!Array.isArray(ring) || ring.length < 3)
        throw new Error('ring: нужен массив из >= 3 точек');
    const given = {};
    for (const k of Object.keys(options || {})) {
        if (options[k] !== undefined)
            given[k] = options[k];
    }
    const opt = Object.assign({}, DEFAULTS, given);
    const fontSize = opt.fontSize;
    const words = (opt.text || '').trim().split(/\s+/).filter(Boolean);
    const explicitCount = options && options.count != null ? options.count : null;
    const lineCount = Math.max(1, Math.floor(explicitCount != null ? explicitCount : words.length));
    const env = {
        unit: fontSize,
        marginPx: opt.margin * fontSize,
        gapPx: opt.gap * fontSize,
        halfPx: fontSize / 2,
        stepPx: fontSize * 0.5,
        maxBendPx: opt.bend * fontSize,
        lengthPriority: Math.max(0, Math.min(1, opt.lengthPriority)),
        minTrackingPx: opt.minTracking * fontSize,
        // Экранные прямоугольники чужих подписей (маркеры, линии): строки их обходят.
        obstacles: Array.isArray(options && options.obstacles) ? options.obstacles : null,
    };
    const widthOf = opt.measureText ? opt.measureText : (ch => 0.6 * fontSize);
    const bb = ringBBox(ring);
    if (!words.length || bb.maxY - bb.minY <= 0)
        return { curves: null, labels: [] };
    const groups = splitWords(words, lineCount);
    const N = groups.length;
    // Ширина текста каждой строки.
    const lineInfo = groups.map(g => {
        const text = g.join(' ');
        const chars = [...text];
        const widths = chars.map(widthOf);
        const textWidth = widths.reduce((a, b) => a + b, 0);
        return { text, chars, widths, textWidth };
    });
    // Строки подбираются с приоритетом длины; равномерность — только среди близких вариантов.
    const picked = pickLines(ring, N, bb, env, lineInfo.map(l => ({ textWidth: l.textWidth, nChars: l.chars.length })));
    if (!picked)
        return { curves: null, labels: [], failReason: 'строка не помещается внутрь полигона' };
    // Порядок чтения: строка с первым словом — самая верхняя полоса (меньший y — выше на экране).
    // Полосы сортируем по высоте; слова сохраняют исходный порядок.
    const picks = picked.slice().sort((a, b) => a.y - b.y);
    // Общий трекинг: минимум по строкам, чтобы у каждой строки буквы доходили до концов.
    let tracking = Infinity;
    for (let i = 0; i < N; i++) {
        const n = lineInfo[i].chars.length;
        const usable = picks[i].L;
        const t = n > 1 ? (usable - lineInfo[i].textWidth) / (n - 1) : 0;
        if (t < tracking)
            tracking = t;
    }
    if (!isFinite(tracking))
        tracking = 0;
    // Размещаем буквы по длине кривой (центрировано).
    const labels = [];
    const curves = [];
    for (let i = 0; i < N; i++) {
        const { pts, L } = picks[i];
        const info = lineInfo[i];
        const used = info.textWidth + Math.max(0, info.chars.length - 1) * tracking;
        let cursor = (L - used) / 2;
        const chars = [];
        for (let k = 0; k < info.chars.length; k++) {
            const w = info.widths[k];
            const s = cursor + w / 2;
            const at = pointAtLengthPts(pts, s);
            // w — уже измеренная ширина: вызывающий не измеряет букву повторно.
            chars.push({ ch: info.chars[k], x: at.x, y: at.y, angle: at.ang, w });
            cursor = s + w / 2 + tracking;
        }
        labels.push({ line: i, text: info.text, chars });
        curves.push(pts);
    }
    return { curves, labels };
}
// Точка на ломаной по длине s (рассчитано по пройденным сэмплам кривой).
function pointAtLengthPts(pts, s) {
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        const d = Math.hypot(b.x - a.x, b.y - a.y);
        if (acc + d >= s) {
            const f = d === 0 ? 0 : (s - acc) / d;
            return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, ang: Math.atan2(b.y - a.y, b.x - a.x) };
        }
        acc += d;
    }
    const last = pts[pts.length - 1];
    return { x: last.x, y: last.y, ang: 0 };
}
