/**
 * Критерии оптимальности картографических проекций (локальная мера искажения).
 *
 * Формулы — по учебнику (критерии Эйри, Эйри–Каврайского, Иордана, Иордана–Каврайского).
 * Входы — главные частные масштабы a ≥ b в точке (см. distortionAt):
 *   μ(α)² = a²·cos²α + b²·sin²α — масштаб длин по азимуту α (эллипс Тиссо),
 *   p = a·b — частный масштаб площадей.
 *
 * Функции возвращают локальное значение критерия в точке; территориальный (интегральный)
 * вариант получается усреднением по области (см. averageOverRegion).
 */

/** μ(α) — частный масштаб длин по азимуту α (радианы от главного направления a). */
export function muAt(a: number, b: number, alpha: number): number {
    const c = Math.cos(alpha), s = Math.sin(alpha);
    return Math.sqrt(a * a * c * c + b * b * s * s);
}

/** Эйри, приведённая форма: ε² = ½[(a/b − 1)² + (ab − 1)²]. */
export function eiryReduced(a: number, b: number): number {
    const r = a / b - 1, q = a * b - 1;
    return 0.5 * (r * r + q * q);
}

/** Эйри, историческая форма (по главным направлениям): ε² = ½[(a−1)² + (b−1)²]. */
export function eiryHistorical(a: number, b: number): number {
    return 0.5 * ((a - 1) ** 2 + (b - 1) ** 2);
}

/**
 * Эйри, по всем направлениям: ε₀² = (1/2π)∫₀^{2π}(μ(α) − 1)² dα.
 * Интеграл считается численно (равномерная сетка по α, N точек).
 */
export function eiryAllDirections(a: number, b: number, samples = 360): number {
    let s = 0;
    for (let i = 0; i < samples; i++) {
        const alpha = (2 * Math.PI * i) / samples;
        const d = muAt(a, b, alpha) - 1;
        s += d * d;
    }
    return s / samples;
}

/** Эйри–Каврайского: ε² = ½(ln²a + ln²b). Почти не зависит от выбора главного масштаба. */
export function eiryKavraisky(a: number, b: number): number {
    const la = Math.log(a), lb = Math.log(b);
    return 0.5 * (la * la + lb * lb);
}

/** Иордан, по всем направлениям: (1/2π)∫ ln²μ(α) dα. */
export function jordanAllDirections(a: number, b: number, samples = 360): number {
    let s = 0;
    for (let i = 0; i < samples; i++) {
        const alpha = (2 * Math.PI * i) / samples;
        const l = Math.log(muAt(a, b, alpha));
        s += l * l;
    }
    return s / samples;
}

/** Иордан, через масштаб площадей: ln²p, p = ab. */
export function jordanArea(a: number, b: number): number {
    const l = Math.log(a * b);
    return l * l;
}

/**
 * Иордан–Каврайского: (1/2π)∫ ln²ν(α) dα, где ν = μ/√p — приведённый масштаб Каврайского.
 */
export function jordanKavraiskyAllDirections(a: number, b: number, samples = 360): number {
    const sp = Math.sqrt(a * b);
    let s = 0;
    for (let i = 0; i < samples; i++) {
        const alpha = (2 * Math.PI * i) / samples;
        const l = Math.log(muAt(a, b, alpha) / sp);
        s += l * l;
    }
    return s / samples;
}

/**
 * Чебышёв (минимаксный): отношение наибольшего к наименьшему частному масштабу длин,
 * max_α μ(α) / min_α μ(α) = a / b. Возвращает ln(a/b) — значение, которое минимизирует
 * критерий Чебышёва (|ln μ| по области). При a = b (конформно) — 0.
 */
export function chebyshevLog(a: number, b: number): number {
    return Math.log(a / b);
}

/** Территориальное среднее значение локальной меры по набору точек (среднее по области). */
export function averageOverRegion(values: Array<number | null>): number | null {
    let s = 0, n = 0;
    for (const v of values) {
        if (v === null || !Number.isFinite(v)) continue;
        s += v; n++;
    }
    return n ? s / n : null;
}

/** Имена критериев для UI и выбора метрики. */
export const CRITERIA_LABELS: Record<string, string> = {
    'eiry-reduced':        'Эйри (приведённый)',
    'eiry-historical':     'Эйри (исторический)',
    'eiry-all':            'Эйри (по всем направлениям)',
    'eiry-kavraisky':      'Эйри–Каврайского',
    'jordan-all':          'Иордан (по всем направлениям)',
    'jordan-area':         'Иордан (через площади)',
    'jordan-kavraisky':    'Иордан–Каврайского',
    'chebyshev':           'Чебышёв (ln a/b)',
};
