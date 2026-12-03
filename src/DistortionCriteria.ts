/**
 * Критерии оптимальности картографических проекций — формулы из учебника.
 *
 * Входы: a ≥ b — главные частные масштабы в точке (см. distortionAt).
 *   μ(α)² = a²·cos²α + b²·sin²α — масштаб по азимуту α (от главного направления).
 *
 * Интегралы по α — (1/2π)∫₀^{2π} dα, численно по равномерной сетке из N направлений.
 */

/** Число направлений для интегралов по α. */
export const DIRECTIONS = 9;

/** μ(α) — частный масштаб по азимуту α. */
export function muAt(a: number, b: number, alpha: number): number {
    const c = Math.cos(alpha), s = Math.sin(alpha);
    return Math.sqrt(a * a * c * c + b * b * s * s);
}

/** Среднее значение f(α) по направлениям: (1/2π)∫ f dα ≈ (1/N)·Σ f(αᵢ), αᵢ = 2πi/N. */
function meanOverDirections(f: (alpha: number) => number, n = DIRECTIONS): number {
    let s = 0;
    for (let i = 0; i < n; i++) s += f((2 * Math.PI * i) / n);
    return s / n;
}

/** Эйри, первая форма: ε² = ½[(a − 1)² + (b − 1)²]. */
export function eiryHistorical(a: number, b: number): number {
    return 0.5 * ((a - 1) ** 2 + (b - 1) ** 2);
}

/** Эйри, вторая форма: ε² = ½[(a/b − 1)² + (ab − 1)²]. */
export function eiryReduced(a: number, b: number): number {
    const r = a / b - 1, q = a * b - 1;
    return 0.5 * (r * r + q * q);
}

/** Эйри–Каврайского: ε² = ½[ln²a + ln²b]. */
export function eiryKavraisky(a: number, b: number): number {
    const la = Math.log(a), lb = Math.log(b);
    return 0.5 * (la * la + lb * lb);
}

/** Иордан: ε² = (1/2π)∫₀^{2π} (μ(α) − 1)² dα. */
export function jordanAllDirections(a: number, b: number): number {
    return meanOverDirections((al) => {
        const d = muAt(a, b, al) - 1;
        return d * d;
    });
}

/** Иордан–Каврайского: ε² = (1/2π)∫₀^{2π} ln²μ(α) dα. */
export function jordanKavraiskyAllDirections(a: number, b: number): number {
    return meanOverDirections((al) => {
        const l = Math.log(muAt(a, b, al));
        return l * l;
    });
}

/**
 * Клингач: ε² = [p_ω·(a/b − 1)² + p_p·(ab − 1)²] / (p_ω + p_p).
 * Веса задают соотношение искажений углов (p_ω) и площадей (p_p).
 */
export function klingach(a: number, b: number, pOmega = 1, pP = 1): number {
    const r = a / b - 1, q = a * b - 1;
    const den = pOmega + pP;
    if (!(den > 0)) return NaN;
    return (pOmega * r * r + pP * q * q) / den;
}

/** Конусова: α = arctg[(a/b − 1)/(ab − 1)] — угол, в радианах. */
export function konusova(a: number, b: number): number {
    const r = a / b - 1, q = a * b - 1;
    return Math.atan2(r, q);
}