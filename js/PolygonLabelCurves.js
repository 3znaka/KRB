// @ts-nocheck
/**
 * Подписи внутри полигона вдоль Безье-линий (картографическая «разрядка»).
 *
 * buildLabeledCurves(ring, options) -> { curves, labels }
 *
 * ring    — массив точек {x, y} (замкнутый контур в экранных/плоских координатах, без повторения первой точки)
 * options:
 *   count       — количество строк (по умолчанию — число слов в тексте)
 *   gap         — зазор между строками, в em (умолчание 35/16)
 *   center      — положение группы строк по высоте, 0..1 (умолчание 0.5)
 *   margin      — отступ подписи от границы, в em (умолчание 25/16)
 *   smoothing   — степень сглаживания, 0..100 (умолчание 46)
 *   text        — текст подписи (слова раскладываются по строкам)
 *   fontSize    — размер шрифта в px; все расстояния считаются в em от него
 *   measureText — функция (символ) -> ширина в px; по умолчанию 0.6*fontSize
 *
 * Возвращает:
 *   curves — массив линий; каждая линия — массив сегментов {p0, c1, c2, p3}
 *   labels — массив { line, text, chars: [{ch, x, y, angle}] }
 */
const DEFAULTS = {
    count: null,
    gap: 35 / 16,
    center: 0.5,
    margin: 25 / 16,
    smoothing: 46,
    maxTiltDeg: 45,
    text: '',
    fontSize: 16,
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
function closestOnSegment(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    let t = len2 === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    return { x: a.x + t * dx, y: a.y + t * dy };
}
function distToBoundary(p, poly) {
    let best = Infinity, bestPt = null;
    for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const c = closestOnSegment(p, a, b);
        const d = Math.hypot(p.x - c.x, p.y - c.y);
        if (d < best) {
            best = d;
            bestPt = c;
        }
    }
    return { d: best, pt: bestPt };
}
function toBezierSegments(pts) {
    const segs = [];
    for (let i = 0; i < pts.length - 1; i++) {
        const p0 = pts[Math.max(0, i - 1)];
        const p1 = pts[i];
        const p2 = pts[i + 1];
        const p3 = pts[Math.min(pts.length - 1, i + 2)];
        segs.push({
            p0: p1,
            c1: { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 },
            c2: { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 },
            p3: p2,
        });
    }
    return segs;
}
function bezierPoint(s, t) {
    const u = 1 - t;
    return {
        x: u * u * u * s.p0.x + 3 * u * u * t * s.c1.x + 3 * u * t * t * s.c2.x + t * t * t * s.p3.x,
        y: u * u * u * s.p0.y + 3 * u * u * t * s.c1.y + 3 * u * t * t * s.c2.y + t * t * t * s.p3.y,
    };
}
function curveInsideTol(segs, poly, tol) {
    const SAMPLES = 30;
    for (const s of segs) {
        for (let k = 0; k <= SAMPLES; k++) {
            const p = bezierPoint(s, k / SAMPLES);
            if (!pointInPolygon(p.x, p.y, poly) && distToBoundary(p, poly).d > tol)
                return false;
        }
    }
    return true;
}
function simplifyPath(pts, eps) {
    if (pts.length < 3)
        return pts;
    let maxD = 0, idx = 0;
    const a = pts[0], b = pts[pts.length - 1];
    const dx = b.x - a.x, dy = b.y - a.y;
    const L = Math.hypot(dx, dy) || 1e-9;
    for (let i = 1; i < pts.length - 1; i++) {
        const d = Math.abs(dy * pts[i].x - dx * pts[i].y + b.x * a.y - b.y * a.x) / L;
        if (d > maxD) {
            maxD = d;
            idx = i;
        }
    }
    if (maxD > eps) {
        const l = simplifyPath(pts.slice(0, idx + 1), eps);
        const r = simplifyPath(pts.slice(idx), eps);
        return l.slice(0, -1).concat(r);
    }
    return [a, b];
}
function centroidOf(pts) {
    let x = 0, y = 0;
    for (const p of pts) {
        x += p.x;
        y += p.y;
    }
    return { x: x / pts.length, y: y / pts.length };
}
function rotatePts(pts, a, c) {
    const cs = Math.cos(a), sn = Math.sin(a);
    return pts.map(p => {
        const dx = p.x - c.x, dy = p.y - c.y;
        return { x: c.x + dx * cs - dy * sn, y: c.y + dx * sn + dy * cs };
    });
}
function yAtX(segs) {
    const samples = [];
    for (const s of segs) {
        for (let k = 0; k <= 40; k++)
            samples.push(bezierPoint(s, k / 40));
    }
    samples.sort((a, b) => a.x - b.x);
    return (x) => {
        if (x < samples[0].x || x > samples[samples.length - 1].x)
            return null;
        let lo = 0, hi = samples.length - 1;
        while (hi - lo > 1) {
            const mid = (lo + hi) >> 1;
            if (samples[mid].x <= x)
                lo = mid;
            else
                hi = mid;
        }
        const a = samples[lo], b = samples[hi];
        const f = b.x === a.x ? 0 : (x - a.x) / (b.x - a.x);
        return a.y + (b.y - a.y) * f;
    };
}
function crossesPrev(segs, prevYAt, minGap) {
    for (const s of segs) {
        for (let k = 0; k <= 40; k++) {
            const p = bezierPoint(s, k / 40);
            const yp = prevYAt(p.x);
            if (yp !== null && p.y < yp + minGap)
                return true;
        }
    }
    return false;
}
// ---------- Поиск пути внутри полигона (Дейкстра по «середине коридоров») ----------
function findPath(poly, zone, stepPx) {
    const STEP = stepPx;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of poly) {
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
    }
    const W = Math.ceil((maxX - minX) / STEP) + 1;
    const H = Math.ceil((maxY - minY) / STEP) + 1;
    const inside = new Uint8Array(W * H);
    for (let j = 0; j < H; j++)
        for (let i = 0; i < W; i++) {
            inside[j * W + i] = pointInPolygon(minX + i * STEP, minY + j * STEP, poly) ? 1 : 0;
        }
    const INF = 1e9;
    const D = new Float64Array(W * H);
    for (let i = 0; i < W * H; i++)
        D[i] = inside[i] ? INF : 0;
    const diag = Math.SQRT2;
    for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
            const k = y * W + x;
            if (!inside[k])
                continue;
            let v = D[k];
            if (x > 0)
                v = Math.min(v, D[k - 1] + 1);
            if (y > 0)
                v = Math.min(v, D[k - W] + 1);
            if (x > 0 && y > 0)
                v = Math.min(v, D[k - W - 1] + diag);
            if (x < W - 1 && y > 0)
                v = Math.min(v, D[k - W + 1] + diag);
            D[k] = v;
        }
    for (let y = H - 1; y >= 0; y--)
        for (let x = W - 1; x >= 0; x--) {
            const k = y * W + x;
            if (!inside[k])
                continue;
            let v = D[k];
            if (x < W - 1)
                v = Math.min(v, D[k + 1] + 1);
            if (y < H - 1)
                v = Math.min(v, D[k + W] + 1);
            if (x < W - 1 && y < H - 1)
                v = Math.min(v, D[k + W + 1] + diag);
            if (x > 0 && y < H - 1)
                v = Math.min(v, D[k + W - 1] + diag);
            D[k] = v;
        }
    if (zone) {
        for (let j = 0; j < H; j++)
            for (let i = 0; i < W; i++) {
                const xPx = minX + i * STEP, yPx = minY + j * STEP;
                const outOfBand = zone.y0 !== undefined && (yPx < zone.y0 || yPx > zone.y1);
                const blockedCell = zone.blocked ? zone.blocked(xPx, yPx) : false;
                if (outOfBand || blockedCell)
                    inside[j * W + i] = 0;
            }
    }
    const comp = new Int32Array(W * H).fill(-1);
    const compSizes = [];
    let compCount = 0;
    for (let s = 0; s < W * H; s++) {
        if (!inside[s] || comp[s] >= 0)
            continue;
        const stack = [s];
        comp[s] = compCount;
        let size = 0;
        while (stack.length) {
            const n = stack.pop();
            size++;
            const x = n % W, y = (n - x) / W;
            for (let dy = -1; dy <= 1; dy++)
                for (let dx = -1; dx <= 1; dx++) {
                    if (!dx && !dy)
                        continue;
                    const nx = x + dx, ny = y + dy;
                    if (nx < 0 || ny < 0 || nx >= W || ny >= H)
                        continue;
                    const m = ny * W + nx;
                    if (inside[m] && comp[m] < 0) {
                        comp[m] = compCount;
                        stack.push(m);
                    }
                }
        }
        compSizes.push(size);
        compCount++;
    }
    if (compCount === 0)
        return null;
    let bestComp = 0;
    for (let c = 1; c < compCount; c++)
        if (compSizes[c] > compSizes[bestComp])
            bestComp = c;
    let maxDVal = 0;
    for (let i = 0; i < W * H; i++)
        if (comp[i] === bestComp && D[i] < INF && D[i] > maxDVal)
            maxDVal = D[i];
    if (maxDVal <= 0)
        return null;
    const threshold = Math.max(1, maxDVal * 0.4);
    let mx = 0, my = 0;
    for (const p of poly) {
        mx += p.x;
        my += p.y;
    }
    mx /= poly.length;
    my /= poly.length;
    let sxx = 0, syy = 0, sxy = 0;
    for (const p of poly) {
        const dx = p.x - mx, dy = p.y - my;
        sxx += dx * dx;
        syy += dy * dy;
        sxy += dx * dy;
    }
    const tr = sxx + syy, det = sxx * syy - sxy * sxy;
    const lambda = tr / 2 + Math.sqrt(Math.max(0, tr * tr / 4 - det));
    let ax = sxy, ay = lambda - sxx;
    if (Math.abs(ax) < 1e-9 && Math.abs(ay) < 1e-9) {
        ax = 1;
        ay = 0;
    }
    const alen = Math.hypot(ax, ay);
    ax /= alen;
    ay /= alen;
    let start = -1, end = -1, minProj = Infinity, maxProj = -Infinity;
    for (let k = 0; k < W * H; k++) {
        if (comp[k] !== bestComp || D[k] < threshold)
            continue;
        const x = k % W, y = (k - x) / W;
        const proj = (minX + x * STEP - mx) * ax + (minY + y * STEP - my) * ay;
        if (proj < minProj) {
            minProj = proj;
            start = k;
        }
        if (proj > maxProj) {
            maxProj = proj;
            end = k;
        }
    }
    if (start < 0 || end < 0 || start === end)
        return null;
    const dist = new Float64Array(W * H).fill(Infinity);
    const prev = new Int32Array(W * H).fill(-1);
    const done = new Uint8Array(W * H);
    dist[start] = 0;
    const heap = [[0, start]];
    const push = (d, n) => {
        heap.push([d, n]);
        let i = heap.length - 1;
        while (i > 0) {
            const p = (i - 1) >> 1;
            if (heap[p][0] <= heap[i][0])
                break;
            [heap[p], heap[i]] = [heap[i], heap[p]];
            i = p;
        }
    };
    const pop = () => {
        const top = heap[0], last = heap.pop();
        if (heap.length) {
            heap[0] = last;
            let i = 0;
            for (;;) {
                const l = 2 * i + 1, r = l + 1;
                let m = i;
                if (l < heap.length && heap[l][0] < heap[m][0])
                    m = l;
                if (r < heap.length && heap[r][0] < heap[m][0])
                    m = r;
                if (m === i)
                    break;
                [heap[m], heap[i]] = [heap[i], heap[m]];
                i = m;
            }
        }
        return top;
    };
    const nbrs = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, diag], [-1, 1, diag], [1, -1, diag], [-1, -1, diag]];
    while (heap.length) {
        const [d, n] = pop();
        if (done[n])
            continue;
        done[n] = 1;
        if (n === end)
            break;
        const x = n % W, y = (n - x) / W;
        for (const [dx, dy, w] of nbrs) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H)
                continue;
            const m = ny * W + nx;
            if (!inside[m])
                continue;
            const cost = w / Math.max(1, D[m] * D[m]);
            const nd = d + cost;
            if (nd < dist[m]) {
                dist[m] = nd;
                prev[m] = n;
                push(nd, m);
            }
        }
    }
    if (dist[end] === Infinity)
        return null;
    const path = [];
    for (let n = end; n !== -1; n = prev[n]) {
        const x = n % W, y = (n - x) / W;
        path.push({ x: minX + x * STEP, y: minY + y * STEP });
    }
    path.reverse();
    return path;
}
// ---------- Кривая одной линии ----------
function buildCurve(poly, zone, env) {
    const raw = findPath(poly, zone, env.stepPx);
    if (!raw || raw.length < 2)
        return null;
    const simp = simplifyPath(raw, env.simplifyPx);
    if (simp.length < 2)
        return null;
    const onBoundaryAllowed = (p) => {
        const b = distToBoundary(p, poly).pt;
        if (!zone || !zone.blocked || !zone.blocked(b.x, b.y))
            return b;
        let best = null, bestD = Infinity;
        for (let i = 0; i < poly.length; i++) {
            const a = poly[i], c = poly[(i + 1) % poly.length];
            for (let t = 0; t <= 1; t += 0.02) {
                const q = { x: a.x + (c.x - a.x) * t, y: a.y + (c.y - a.y) * t };
                if (zone.blocked(q.x, q.y))
                    continue;
                if (zone.y0 !== undefined && (q.y < zone.y0 || q.y > zone.y1))
                    continue;
                const d = Math.hypot(q.x - p.x, q.y - p.y);
                if (d < bestD) {
                    bestD = d;
                    best = q;
                }
            }
        }
        return best || b;
    };
    simp[0] = onBoundaryAllowed(simp[0]);
    simp[simp.length - 1] = onBoundaryAllowed(simp[simp.length - 1]);
    const K = Math.min(14, simp.length);
    const ctrl = [];
    for (let k = 0; k < K; k++) {
        const idx = Math.round((k / (K - 1)) * (simp.length - 1));
        ctrl.push(simp[idx]);
    }
    const level = env.smoothing / 100;
    const MAX_ITERS = 8;
    const iters = Math.round(level * MAX_ITERS);
    const chaikin = (pts, n) => {
        let cur = pts;
        for (let it = 0; it < n; it++) {
            const next = [cur[0]];
            for (let i = 0; i < cur.length - 1; i++) {
                const a = cur[i], b = cur[i + 1];
                next.push({ x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y });
                next.push({ x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y });
            }
            next.push(cur[cur.length - 1]);
            cur = next;
        }
        return cur;
    };
    const pull = (pts, k) => pts.map((p, i) => {
        if (i === 0 || i === pts.length - 1)
            return p;
        const mx = (pts[i - 1].x + pts[i + 1].x) / 2;
        const my = (pts[i - 1].y + pts[i + 1].y) / 2;
        return { x: p.x + (mx - p.x) * k, y: p.y + (my - p.y) * k };
    });
    const candidateAt = (n) => chaikin(pull(ctrl, level * 0.6), n);
    let current = null;
    for (let n = iters; n >= 0; n--) {
        const candidate = candidateAt(n);
        if (curveInsideTol(toBezierSegments(candidate), poly, env.tolPx)) {
            current = candidate;
            break;
        }
    }
    if (!current)
        current = ctrl.slice();
    const result = toBezierSegments(current);
    if (!curveInsideTol(result, poly, env.tolPx))
        return null;
    return result;
}
// ---------- Несколько линий ----------
function buildCurves(poly, env) {
    // Приоритет — горизонталь: полосы сначала строятся в экранной горизонтали.
    // Если ни одна подпись не прошла (узкая вертикальная область), пробуем экранную вертикаль
    // как запасной вариант. Поиска длинной стороны нет: ориентации фиксированы (0° и 90°).
    const horizontal = buildCurvesAt(poly, env, 0);
    if (horizontal)
        return horizontal;
    return buildCurvesAt(poly, env, Math.PI / 2);
}
function buildCurvesAt(poly, env, angle) {
    const N = env.count;
    const center = centroidOf(poly);
    const rot = rotatePts(poly, -angle, center);
    const back = a => rotatePts(a, angle, center);
    let minY = Infinity, maxY = -Infinity;
    for (const p of rot) {
        minY = Math.min(minY, p.y);
        maxY = Math.max(maxY, p.y);
    }
    const H = maxY - minY;
    const gapPx = env.gapPx;
    const centerPct = env.center;
    const bands = [];
    for (let k = 0; k < N; k++)
        bands.push(minY + H * ((k + 0.5) / N));
    const shift = (centerPct - 0.5) * H;
    const MARGIN = gapPx;
    const result = [];
    let prevYAt = null;
    for (let k = 0; k < N; k++) {
        const yc = bands[k] + shift;
        // Полоса не шире высоты строки: иначе одна полоса на весь полигон уходит в вертикаль.
        const bandHalf = Math.min(Math.max(4 * env.unit, H / (2 * N) - MARGIN / 2), 2 * env.unit);
        const y0 = Math.max(minY, yc - bandHalf);
        const y1 = Math.min(maxY, yc + bandHalf);
        const zone = { y0, y1 };
        if (prevYAt) {
            zone.blocked = (xPx, yPx) => {
                const yu = prevYAt(xPx);
                return yu !== null && yPx < yu + MARGIN;
            };
        }
        const seg = buildCurve(rot, zone, env);
        if (!seg)
            continue;
        if (prevYAt && crossesPrev(seg, prevYAt, MARGIN * 0.75))
            continue;
        result.push(seg);
        prevYAt = yAtX(seg);
    }
    if (result.length === 0)
        return null;
    const out = result.map(segs => segs.map(s => ({
        p0: back([s.p0])[0], c1: back([s.c1])[0], c2: back([s.c2])[0], p3: back([s.p3])[0],
    })));
    const inside = out.filter(segs => curveInsideTol(segs, poly, env.tolPx));
    // Приоритет горизонтали: линии, чья общая ориентация (хорда) наклонена больше
    // maxTiltDeg к горизонтали, отбрасываем. Изгибы самой кривой при этом сохраняются.
    // Фильтр применяется к горизонтальному варианту. Вертикальный (запасной) вариант
    // по определению наклонён на 90°, поэтому его фильтр не ограничивает.
    if (angle !== 0)
        return inside.length ? inside : null;
    const level = inside.filter(segs => tiltOfChord(segs) <= env.maxTiltDeg);
    return level.length ? level : null;
}
// Наклон хорды кривой к горизонтали, в градусах, в диапазоне [0, 90].
// Подпись может быть перевёрнута, поэтому направление приводится к «вправо».
function tiltOfChord(segs) {
    const a = segs[0].p0, b = segs[segs.length - 1].p3;
    const dx = b.x - a.x, dy = b.y - a.y;
    const deg = Math.abs(Math.atan2(dy, dx) * 180 / Math.PI);
    return deg > 90 ? 180 - deg : deg;
}
// ---------- Раскладка текста вдоль линии ----------
function curveLength(segs) {
    let len = 0, prev = null;
    for (const s of segs) {
        for (let k = 0; k <= 40; k++) {
            const p = bezierPoint(s, k / 40);
            if (prev)
                len += Math.hypot(p.x - prev.x, p.y - prev.y);
            prev = p;
        }
    }
    return len;
}
function reverseSegs(segs) {
    return segs.slice().reverse().map(s => ({ p0: s.p3, c1: s.c2, c2: s.c1, p3: s.p0 }));
}
function pointAtLength(segs, s) {
    let acc = 0, prev = null;
    for (const seg of segs) {
        for (let k = 0; k <= 40; k++) {
            const p = bezierPoint(seg, k / 40);
            if (prev) {
                const d = Math.hypot(p.x - prev.x, p.y - prev.y);
                if (acc + d >= s) {
                    const f = d === 0 ? 0 : (s - acc) / d;
                    const tan = { x: p.x - prev.x, y: p.y - prev.y };
                    return { x: prev.x + tan.x * f, y: prev.y + tan.y * f, ang: Math.atan2(tan.y, tan.x) };
                }
                acc += d;
            }
            prev = p;
        }
    }
    return { x: prev.x, y: prev.y, ang: 0 };
}
function dirFor(segs) {
    const f = segs[0].p0, l = segs[segs.length - 1].p3;
    const dx = l.x - f.x, dy = l.y - f.y;
    const vertical = Math.abs(dx) < Math.abs(dy) * 0.5;
    return vertical ? (dy < 0) : (dx < 0);
}
// Измеряет строку на линии: длину пути, ширины букв и трекинг, при котором буквы
// доходят до отступов margin с обеих сторон. Раскладка здесь не выполняется.
function measureLine(segs, text, env, widthOf) {
    const flip = dirFor(segs);
    const path = flip ? reverseSegs(segs) : segs;
    const L = curveLength(path);
    const chars = [...text];
    const widths = chars.map(widthOf);
    const textWidth = widths.reduce((a, b) => a + b, 0);
    const n = chars.length;
    // Разрядка до границ: полезная длина (L - 2*margin) делится на n-1 промежутков.
    const usable = Math.max(0, L - 2 * env.marginPx);
    const spare = Math.max(0, usable - textWidth);
    const tracking = n > 1 ? spare / (n - 1) : 0;
    const fits = textWidth <= usable || n <= 1;
    return { path, L, chars, widths, n, tracking, fits };
}
// Выкладывает буквы строки с заданным трекингом (общим для всех строк полигона).
// Строка выводится ЦЕЛИКОМ или не выводится: обрезанная подпись хуже её отсутствия.
function placeLine(m, ring, env, tracking) {
    const { path, L, chars, widths, n } = m;
    // Буква должна стоять ВНУТРИ полигона (центр внутри контура). margin здесь не применяется:
    // он задаёт зазор между строками (см. builtOverlap) и отступ концов полосы (см. usable/used),
    // а не расстояние до внешней границы — иначе тонкие полосы отвергались бы целиком.
    const glyphInside = (s, w) => {
        const c = pointAtLength(path, s);
        return pointInPolygon(c.x, c.y, ring);
    };
    // Центрируем строку по линии: занятая длина = сумма ширин букв + (n-1) промежутков
    // с общим трекингом. Симметричный остаток делим поровну слева и справа.
    const textWidth = widths.reduce((a, b) => a + b, 0);
    const used = textWidth + Math.max(0, n - 1) * tracking;
    const placed = [];
    let cursor = (L - used) / 2;
    for (let i = 0; i < n; i++) {
        const w = widths[i];
        const s = cursor + w / 2;
        const inside = s - w / 2 >= 0 && s + w / 2 <= L && glyphInside(s, w);
        if (!inside)
            return { glyphs: [], complete: false };
        placed.push({ ch: chars[i], s, w });
        cursor = s + w / 2 + tracking;
    }
    const glyphs = placed.map(p => {
        const c = pointAtLength(path, p.s);
        // w — уже измеренная ширина: вызывающий не измеряет букву повторно.
        return { ch: p.ch, x: c.x, y: c.y, angle: c.ang, w: p.w };
    });
    return { glyphs, complete: true };
}
// Проверяет, что буквы разных строк не перекрываются. Каждая буква занимает
// прямоугольник fontSize x fontSize вокруг центра; пересечение любых двух букв
// из разных строк — признак наложения строк, и тогда подпись не показываем.
function builtOverlap(lines, fontSize) {
    const half = fontSize / 2;
    for (let a = 0; a < lines.length; a++) {
        for (let b = a + 1; b < lines.length; b++) {
            for (const ca of lines[a].chars) {
                for (const cb of lines[b].chars) {
                    if (Math.abs(ca.x - cb.x) < 2 * half * 0.9 && Math.abs(ca.y - cb.y) < 2 * half * 0.9) {
                        return true;
                    }
                }
            }
        }
    }
    return false;
}
// ---------- Публичная функция ----------
export function buildLabeledCurves(ring, options) {
    if (!Array.isArray(ring) || ring.length < 3)
        throw new Error('ring: нужен массив из >= 3 точек');
    // Переопределяем умолчания только заданными полями (undefined не затирает DEFAULTS).
    const given = {};
    for (const k of Object.keys(options || {})) {
        if (options[k] !== undefined)
            given[k] = options[k];
    }
    const opt = Object.assign({}, DEFAULTS, given);
    const fontSize = opt.fontSize;
    const unit = fontSize;
    const words = (opt.text || '').trim().split(/\s+/).filter(Boolean);
    // По умолчанию — число слов в подписи (как просили: «Московская область» → 2 строки).
    // DEFAULTS.count = 1 подменяет пустое значение, поэтому смотрим на исходный options.
    const explicitCount = options && options.count != null ? options.count : null;
    const count = explicitCount != null ? explicitCount : Math.max(1, words.length);
    const env = {
        unit,
        count: Math.max(1, Math.floor(count)),
        gapPx: opt.gap * unit,
        center: opt.center,
        marginPx: opt.margin * unit,
        smoothing: Math.max(0, Math.min(100, opt.smoothing)),
        maxTiltDeg: Math.max(0, Math.min(90, opt.maxTiltDeg)),
        fontPx: fontSize,
        stepPx: unit * 0.25,
        simplifyPx: unit * 0.375,
        tolPx: unit * 0.09,
    };
    const curves = buildCurves(ring, env);
    if (!curves)
        return { curves: null, labels: [] };
    const widthOf = opt.measureText
        ? opt.measureText
        : (ch => 0.6 * fontSize);
    const labels = [];
    if (words.length) {
        const chordOf = segs => ({ a: segs[0].p0, b: segs[segs.length - 1].p3 });
        const chords = curves.map(segs => ({ segs, ch: chordOf(segs) }));
        let gx = 0, gy = 0;
        for (const c of chords) {
            let vx = c.ch.b.x - c.ch.a.x, vy = c.ch.b.y - c.ch.a.y;
            if (gx * vx + gy * vy < 0) {
                vx = -vx;
                vy = -vy;
            }
            gx += vx;
            gy += vy;
        }
        let groupAngle = Math.atan2(gy, gx);
        if (Math.cos(groupAngle) < 0)
            groupAngle += Math.PI;
        let cx = 0, cy = 0, cn = 0;
        for (const c of chords) {
            cx += c.ch.a.x + c.ch.b.x;
            cy += c.ch.a.y + c.ch.b.y;
            cn += 2;
        }
        const pivot = { x: cx / cn, y: cy / cn };
        const ordered = chords
            .map(c => {
            const ma = rotatePts([c.ch.a], -groupAngle, pivot)[0];
            const mb = rotatePts([c.ch.b], -groupAngle, pivot)[0];
            return { segs: c.segs, rotY: (ma.y + mb.y) / 2 };
        })
            .sort((p, q) => p.rotY - q.rotY);
        // Слова раскладываем по строкам: одно слово на строку; если строк меньше, чем слов,
        // лишние слова докладываются в последнюю строку.
        // Строк может оказаться меньше запрошенного: полосы, не влезшие в полигон, отброшены.
        // Тогда слова переносятся на имеющиеся строки, а не сливаются в одну молча.
        // Группировка слов с учётом ДЛИНЫ полос (а не поровну): самая длинная полоса берёт
        // столько слов подряд, сколько в неё помещается; остальные — по той же логике.
        // Так короткая полоса не получит строку, которая в неё не влезает.
        // Каждая полоса получает минимум одно слово, слова идут по порядку (сохраняя смысл).
        // Если слов больше, чем полос, лишние докладываются в последнюю полосу.
        // Длина полосы здесь не решает распределение (иначе всё уходило в одну строку);
        // она проверяется ниже: строка, не влезающая в свою полосу, даёт отказ.
        // Слова режем на последовательные куски (порядок в подписи сохраняется), затем куски
        // назначаем полосам по ДЛИНЕ: самый широкий кусок — на самую длинную полосу.
        // Так длинные полосы не простаивают, а короткие не получают строку, которая не влезает.
        // Порядок чтения задан: строки сверху вниз (по rotY) получают куски текста по порядку.
        // Длина полосы не переставляет строки. Если строка не влезает в свою полосу,
        // подпись не выводится (см. проверку ниже) — лучше пусто, чем криво.
        const lineCount = ordered.length;
        const groups = ordered.map(() => []);
        const per = Math.ceil(words.length / lineCount);
        let wi = 0;
        for (let li = 0; li < lineCount && wi < words.length; li++) {
            const take = Math.min(per, words.length - wi);
            for (let k = 0; k < take; k++)
                groups[li].push(words[wi++]);
        }
        for (; wi < words.length; wi++)
            groups[lineCount - 1].push(words[wi]);
        // Перенос хвоста вверх: если строка не влезает в свою полосу, её последнее слово
        // переносится в конец предыдущей строки (с пробелом). Порядок чтения сохраняется,
        // полосы не переставляются. Повторяем, пока все строки не влезут.
        const fitsLine = (li) => {
            const txt = groups[li].join(' ');
            if (!txt)
                return true;
            return measureLine(ordered[li].segs, txt, env, widthOf).fits;
        };
        for (let guard = 0; guard < words.length * lineCount; guard++) {
            const bad = groups.findIndex((g, li) => g.length && !fitsLine(li));
            if (bad < 0)
                break;
            // Переносить некуда (первая строка сверху или в строке одно слово) — подпись
            // не выводим: дальше проверка ниже вернёт причину.
            // Переносить можно и единственное слово: из самой верхней строки переносить некуда.
            if (bad === 0)
                break;
            const moved = groups[bad].pop();
            if (moved === undefined)
                break;
            // Перенос вверх: в конец предыдущей строки. Если предыдущая пуста, она просто получает слово.
            groups[bad - 1].push(moved);
        }
        // ВРЕМЕННАЯ ДИАГНОСТИКА: состояние групп после переноса.
        if (typeof globalThis !== 'undefined') {
            globalThis.__plcGroups = { groups: groups.map(g => g.join(' ')), bands: ordered.map(o => measureLine(o.segs, ' ', env, widthOf).L.toFixed(0)), usableMargin: env.marginPx.toFixed(1) };
        }
        // 1) Измеряем все строки и берём ОДИН трекинг для полигона — минимальный из рассчитанных.
        const measured = [];
        ordered.forEach((item, li) => {
            const take = groups[li];
            if (!take.length)
                return;
            measured.push({ item, text: take.join(' '), m: measureLine(item.segs, take.join(' '), env, widthOf) });
        });
        if (!measured.length)
            return { curves, labels, failReason: 'нет строк' };
        const notFit = measured.find(x => !x.m.fits);
        if (notFit) {
            const bandIdx = curves.indexOf(notFit.item.segs);
            const L = notFit.m.L.toFixed(0), usable = (notFit.m.L - 2 * env.marginPx).toFixed(0);
            const textW = notFit.m.widths.reduce((a, b) => a + b, 0).toFixed(0);
            return {
                curves, labels,
                failReason: `строка "${notFit.text}" не влезает в полосу ${bandIdx}: ширина текста ${textW}px, ` +
                    `полезный участок ${usable}px (длина полосы ${L}px, margin ${env.marginPx.toFixed(0)}px)`,
            };
        }
        const tracking = Math.min(...measured.map(x => x.m.tracking));
        // 2) Выкладываем все строки с общим трекингом. Строка целиком или ни одна.
        const built = [];
        for (const x of measured) {
            const { glyphs, complete } = placeLine(x.m, ring, env, tracking);
            if (!complete) {
                return { curves, labels, failReason: `строка "${x.text}": буква выходит за контур (центр ближе margin к границе)` };
            }
            built.push({ line: curves.indexOf(x.item.segs), text: x.text, chars: glyphs });
        }
        // 3) Строки одного полигона не должны накладываться друг на друга.
        if (builtOverlap(built, fontSize)) {
            return { curves, labels, failReason: 'строки накладываются друг на друга' };
        }
        labels.push(...built);
    }
    return { curves, labels, failReason: labels.length ? null : 'не нашлось ни одной полосы для строк' };
}
export const DEFAULT_LABEL_CURVE_OPTIONS = DEFAULTS;
/**
 * ДИАГНОСТИКА: объясняет, почему подпись не вывелась. Возвращает причину на
 * каждом этапе: полосы, фильтр наклона, раскладка строк, наложение.
 */
export function explainLabel(ring, options) {
    const report = { reason: null, bands: [], lines: [] };
    if (!Array.isArray(ring) || ring.length < 3) {
        report.reason = 'контур короче 3 точек';
        return report;
    }
    const res = buildLabeledCurves(ring, options);
    report.groups = globalThis.__plcGroups ?? null;
    if (res.labels.length) {
        report.reason = 'OK: подпись выведена';
        report.lines = res.labels.map(l => l.text);
        return report;
    }
    if (!res.curves) {
        report.reason = 'не удалось построить ни одной полосы (findPath/curveInsideTol)';
        return report;
    }
    report.bands = res.curves.map((segs, i) => {
        const a = segs[0].p0, b = segs[segs.length - 1].p3;
        return { band: i, tilt: tiltOfChord(segs).toFixed(1), from: [a.x | 0, a.y | 0], to: [b.x | 0, b.y | 0] };
    });
    const hasLevel = report.bands.some(b => +b.tilt <= 45);
    report.reason = hasLevel
        ? (res.failReason || 'неизвестно')
        : 'все полосы наклонены больше 45° — горизонтальная подпись не строится';
    return report;
}
