/**
 * Поле метрики искажения на поверхности: значение μ(λ, φ) и его производные.
 *
 * Чистые функции, без состояния и без зависимостей от карты. Все углы внутри
 * модуля — РАДИАНЫ; градусы — только на границе (вход/выход пользователя).
 *
 * μ вычисляется по прямым формулам проекции через Distortion.distortionAt.
 * Производные — центральными разностями по μ; переход в метры поверхности:
 *   ∂μ/∂s_λ = (∂μ/∂λ) / (N·cosφ),   ∂μ/∂s_φ = (∂μ/∂φ) / M.
 */
import { distortionAt } from './Distortion.js';
import { eiryReduced, eiryHistorical, eiryKavraisky, jordanAllDirections, jordanKavraiskyAllDirections, klingach, konusova } from './DistortionCriteria.js';
export const RAD = Math.PI / 180;
/**
 * Ограничение значения пределом. 'saturate' — обрезка до предела. 'repeat' — значение
 * НЕ обрезается и не искажается: поле остаётся истинным искажением, а повтор узора
 * (цикл палитры с заданным шагом) задаётся при раскраске (см. HeatmapField.colorizeValue, repeat).
 */
export function limitValue(v, limit, mode = 'saturate') {
    if (!Number.isFinite(v) || !(limit > 0))
        return v;
    if (mode === 'repeat')
        return v;
    return Math.min(limit, v);
}
export const SCALE_MAX_DEFAULT = 10;
export const ANGLE_MAX_DEFAULT = 90;
const OMEGA_REF_DEFAULT = 45;
/** Эллипсоид проекции с безопасными значениями по умолчанию. */
export function ellipsoidOf(proj) {
    const e = proj.ellipsoid;
    let a = NaN;
    let e2 = NaN;
    if (e) {
        a = e.a;
        if (e.e2 != null)
            e2 = e.e2;
        else if (e.b != null && e.a > 0) {
            const f = (e.a - e.b) / e.a;
            e2 = 2 * f - f * f;
        }
    }
    if (!(a > 0)) {
        a = proj.meanRadius > 0 ? proj.meanRadius : 6378137;
        e2 = 0;
    }
    if (!Number.isFinite(e2))
        e2 = 0;
    return { a, e2 };
}
/** Радиусы кривизны на широте: M(φ) — меридиан, N·cosφ — параллель, метры. */
export function radii(latRad, ell) {
    const s = Math.sin(latRad);
    const w = 1 - ell.e2 * s * s;
    const N = ell.a / Math.sqrt(w);
    const M = (ell.a * (1 - ell.e2)) / (w * Math.sqrt(w));
    return { M, Nc: N * Math.cos(latRad) };
}
/** Значение метрики по градусам (внешний формат). Не используется внутри трассы. */
export function metricDeg(proj, metric, lonDeg, latDeg, opts = {}) {
    const r = distortionAt(proj, lonDeg, latDeg);
    if (!r)
        return null;
    const scaleMax = opts.scaleMax ?? SCALE_MAX_DEFAULT;
    const angleMax = opts.angleMax ?? ANGLE_MAX_DEFAULT;
    const mode = opts.clamp ?? 'saturate';
    const sc = (v) => limitValue(v, scaleMax, mode);
    const an = (v) => limitValue(v, angleMax, mode);
    switch (metric) {
        case 'scale': return sc(Math.sqrt(Math.max(0, r.p)));
        case 'm': return sc(r.m);
        case 'n': return sc(r.n);
        case 'angles': return an(r.omega);
        case 'eiry-reduced': return eiryReduced(r.a, r.b);
        case 'eiry-historical': return eiryHistorical(r.a, r.b);
        case 'eiry-kavraisky': return eiryKavraisky(r.a, r.b);
        case 'klingach': return klingach(r.a, r.b);
        case 'konusova': return konusova(r.a, r.b) * 180 / Math.PI;
        case 'jordan-all': return jordanAllDirections(r.a, r.b);
        case 'jordan-kavraisky': return jordanKavraiskyAllDirections(r.a, r.b);
        case 'shape': return Math.abs(r.k - 1);
        case 'area': return limitValue(Math.abs(r.p - 1), scaleMax * scaleMax, mode);
        case 'total': {
            const h = sc(Math.sqrt(Math.max(0, r.p)));
            const dh = h - 1;
            const dw = an(r.omega) / (opts.omegaRef ?? OMEGA_REF_DEFAULT);
            return Math.sqrt(dh * dh + dw * dw);
        }
        default: return null;
    }
}
/**
 * Значение метрики в радианах (внутреннее). Возвращает null вне домена.
 * Единственная точка перевода радиан → градусы для проекции.
 */
export function fieldAt(proj, metric, lonRad, latRad, opts = {}) {
    const v = metricDeg(proj, metric, lonRad / RAD, latRad / RAD, opts);
    return v === null || !Number.isFinite(v) ? null : v;
}
/**
 * Производные μ по метрическим осям поверхности, 1/м:
 *   gl = ∂μ/∂s_λ,  gf = ∂μ/∂s_φ.
 * Центральные разности по λ и φ с шагом h (радианы). Широта обрезается по maxLat.
 */
export function gradient(proj, metric, lonRad, latRad, ell, maxLatRad, opts = {}, h = 1e-7) {
    const { M, Nc } = radii(latRad, ell);
    if (!(M > 0) || !(Nc > 0))
        return null;
    const latUp = Math.min(maxLatRad, latRad + h);
    const latDn = Math.max(-maxLatRad, latRad - h);
    const span = latUp - latDn;
    if (!(span > 0))
        return null;
    const vL1 = fieldAt(proj, metric, lonRad + h, latRad, opts);
    const vL0 = fieldAt(proj, metric, lonRad - h, latRad, opts);
    const vF1 = fieldAt(proj, metric, lonRad, latUp, opts);
    const vF0 = fieldAt(proj, metric, lonRad, latDn, opts);
    if (vL1 === null || vL0 === null || vF1 === null || vF0 === null)
        return null;
    const dL = (vL1 - vL0) / (2 * h);
    const dF = (vF1 - vF0) / span;
    if (!Number.isFinite(dL) || !Number.isFinite(dF))
        return null;
    return { gl: dL / Nc, gf: dF / M };
}
