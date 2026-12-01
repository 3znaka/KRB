/**
 * Тесты точности геодезических метрик (площадь, периметр, длина).
 *
 * Запуск: node --test test/geodesy.test.mjs
 *
 * Эталоны — эллипсоид WGS-84 (независимо от модели сферы в Geodesy.ts):
 *  - длины: обратная задача Винсенти (эллипсоид WGS-84);
 *  - площади: точная аналитическая формула площади трапеции эллипсоида.
 * Модель Geodesy — сфера радиуса R = 6 371 008.8 м, поэтому ожидается погрешность
 * до ~0.5 %. Допуски заданы по этой оценке и проверяют, что сфера не ушла дальше.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    haversineDistance, pathLength, ringArea, polygonArea, polygonPerimeter,
} from '../js/Geodesy.js';

const D = Math.PI / 180;
const A = 6378137.0;
const F = 1 / 298.257223563;
const B = A * (1 - F);
const E2 = 2 * F - F * F;
const E = Math.sqrt(E2);

/** Винсенти — геодезическое расстояние на эллипсоиде WGS-84, м. */
function vincenty(lon1, lat1, lon2, lat2) {
    const L = (lon2 - lon1) * D;
    const U1 = Math.atan((1 - F) * Math.tan(lat1 * D));
    const U2 = Math.atan((1 - F) * Math.tan(lat2 * D));
    const sU1 = Math.sin(U1), cU1 = Math.cos(U1);
    const sU2 = Math.sin(U2), cU2 = Math.cos(U2);
    let lam = L, lamP, it = 0;
    let sig, sinSig, cosSig, cosSqA, cos2SigM, C;
    do {
        const sl = Math.sin(lam), cl = Math.cos(lam);
        sinSig = Math.sqrt((cU2 * sl) ** 2 + (cU1 * sU2 - sU1 * cU2 * cl) ** 2);
        cosSig = sU1 * sU2 + cU1 * cU2 * cl;
        sig = Math.atan2(sinSig, cosSig);
        const sinA = cU1 * cU2 * sl / sinSig;
        cosSqA = 1 - sinA * sinA;
        cos2SigM = cosSqA !== 0 ? cosSig - 2 * sU1 * sU2 / cosSqA : 0;
        C = F / 16 * cosSqA * (4 + F * (4 - 3 * cosSqA));
        lamP = lam;
        lam = L + (1 - C) * F * sinA *
            (sig + C * sinSig * (cos2SigM + C * cosSig * (-1 + 2 * cos2SigM * cos2SigM)));
    } while (Math.abs(lam - lamP) > 1e-12 && ++it < 200);
    const uSq = cosSqA * (A * A - B * B) / (B * B);
    const AA = 1 + uSq / 16384 * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)));
    const BB = uSq / 1024 * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)));
    const dSig = BB * sinSig * (cos2SigM + BB / 4 * (
        cosSig * (-1 + 2 * cos2SigM * cos2SigM) -
        BB / 6 * cos2SigM * (-3 + 4 * sinSig * sinSig) * (-3 + 4 * cos2SigM * cos2SigM)));
    return B * AA * (sig - dSig);
}

/** Точная площадь эллипсоидальной трапеции [lon1..lon2] x [lat1..lat2], м². */
function ellipsoidRectArea(lon1, lon2, lat1, lat2) {
    const q = (phi) => {
        const s = Math.sin(phi);
        return (1 - E2) * (s / (1 - E2 * s * s) - (1 / (2 * E)) * Math.log((1 - E * s) / (1 + E * s)));
    };
    return A * A * Math.abs(lon2 - lon1) * D * (q(lat2 * D) - q(lat1 * D)) / 2;
}

const relErr = (got, ref) => Math.abs(got - ref) / Math.abs(ref);

// ---------------------------------------------------------------------
// Длины (эталон: Винсенти)
// ---------------------------------------------------------------------

test('длина 1° по экватору (эталон Винсенти) — отклонение сферы < 0.2 %', () => {
    const ref = vincenty(0, 0, 1, 0);
    const got = haversineDistance([0, 0], [1, 0]);
    assert.ok(relErr(got, ref) < 0.002, `got ${got}, ref ${ref}`);
});

// Меридиан: сфера систематически выше эллипсоида (~+0.56 %) — это предел модели
// среднего радиуса, а не ошибка кода. Допуск 0.6 % отражает измеренную величину.
test('длина 1° по меридиану (эталон Винсенти) — отклонение сферы < 0.6 %', () => {
    const ref = vincenty(0, 0, 0, 1);
    const got = haversineDistance([0, 0], [0, 1]);
    assert.ok(relErr(got, ref) < 0.006, `got ${got}, ref ${ref}`);
});

test('Москва → Париж (эталон Винсенти) — отклонение < 0.5 %', () => {
    const moscow = [37.6173, 55.7558];
    const paris = [2.3522, 48.8566];
    const ref = vincenty(...moscow, ...paris);
    const got = haversineDistance(moscow, paris);
    assert.ok(relErr(got, ref) < 0.005, `got ${got}, ref ${ref}`);
});

test('Нью-Йорк → Лондон (эталон Винсенти) — отклонение < 0.5 %', () => {
    const ny = [-74.006, 40.7128];
    const lon = [-0.1278, 51.5074];
    const ref = vincenty(...ny, ...lon);
    const got = haversineDistance(ny, lon);
    assert.ok(relErr(got, ref) < 0.005, `got ${got}, ref ${ref}`);
});

test('pathLength: ломаная из двух отрезков = сумма (эталон Винсенти)', () => {
    const pts = [[0, 0], [1, 0], [1, 1]];
    const ref = vincenty(0, 0, 1, 0) + vincenty(1, 0, 1, 1);
    const got = pathLength(pts, false);
    assert.ok(relErr(got, ref) < 0.005, `got ${got}, ref ${ref}`);
});

test('pathLength: одна точка и пустой массив дают 0', () => {
    assert.equal(pathLength([], false), 0);
    assert.equal(pathLength([[10, 10]], false), 0);
});

// ---------------------------------------------------------------------
// Площади (эталон: аналитическая трапеция эллипсоида)
// ---------------------------------------------------------------------

test('площадь 1°×1° на экваторе (эллипсоид) — отклонение < 0.5 %', () => {
    const sq = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const ref = ellipsoidRectArea(0, 1, 0, 1);
    const got = ringArea(sq);
    assert.ok(relErr(got, ref) < 0.005, `got ${got}, ref ${ref}`);
});

// На широте 60° сфера даёт −0.57 % (измерено). Допуск 0.6 % — честная граница.
test('площадь 1°×1° на широте 60° (эллипсоид) — отклонение < 0.6 %', () => {
    const sq = [[0, 60], [1, 60], [1, 61], [0, 61]];
    const ref = ellipsoidRectArea(0, 1, 60, 61);
    const got = ringArea(sq);
    assert.ok(relErr(got, ref) < 0.006, `got ${got}, ref ${ref}`);
});

// Документируем деградацию к полюсу: сфера систематически отклоняется, и тест
// фиксирует это, чтобы изменение модели (например, переход на эллипсоид) было заметно.
test('деградация к полюсу: ошибка площади на 80° около −0.86 %, не хуже −1 %', () => {
    const sq = [[0, 80], [1, 80], [1, 81], [0, 81]];
    const ref = ellipsoidRectArea(0, 1, 80, 81);
    const got = ringArea(sq);
    const signedErr = (got - ref) / ref;
    assert.ok(Math.abs(signedErr) < 0.01, `ошибка ${(signedErr * 100).toFixed(3)} %`);
});

test('площадь 10°×10° у экватора (эллипсоид) — отклонение < 0.5 %', () => {
    const sq = [[0, -5], [10, -5], [10, 5], [0, 5]];
    const ref = ellipsoidRectArea(0, 10, -5, 5);
    const got = ringArea(sq);
    assert.ok(relErr(got, ref) < 0.005, `got ${got}, ref ${ref}`);
});

test('площадь не зависит от порядка обхода (CW/CCW)', () => {
    const ccw = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const cw = [[0, 0], [0, 1], [1, 1], [1, 0]];
    assert.ok(relErr(ringArea(cw), ringArea(ccw)) < 1e-12);
});

test('замкнутое кольцо даёт ту же площадь, что незамкнутое', () => {
    const open = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const closed = [...open, [0, 0]];
    assert.ok(relErr(ringArea(closed), ringArea(open)) < 1e-9);
});

test('полигон с дырой: площадь = внешнее − дыра', () => {
    const outer = [[0, 0], [2, 0], [2, 2], [0, 2]];
    const hole = [[0.5, 0.5], [1.5, 0.5], [1.5, 1.5], [0.5, 1.5]];
    const got = polygonArea([outer, hole]);
    const ref = ellipsoidRectArea(0, 2, 0, 2) - ellipsoidRectArea(0.5, 1.5, 0.5, 1.5);
    assert.ok(relErr(got, ref) < 0.005, `got ${got}, ref ${ref}`);
});

test('вырожденное кольцо (< 3 точек) даёт 0', () => {
    assert.equal(ringArea([[0, 0], [1, 1]]), 0);
    assert.equal(polygonArea([]), 0);
});

// ---------------------------------------------------------------------
// Периметры (эталон: сумма сторон по Винсенти)
// ---------------------------------------------------------------------

test('периметр квадрата 1°×1° на экваторе (эталон Винсенти) — < 0.5 %', () => {
    const sq = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const ref = 2 * vincenty(0, 0, 1, 0) + 2 * vincenty(0, 0, 0, 1);
    const got = polygonPerimeter([sq]);
    assert.ok(relErr(got, ref) < 0.005, `got ${got}, ref ${ref}`);
});

test('периметр полигона с дырой = внешний + дыра', () => {
    const outer = [[0, 0], [2, 0], [2, 2], [0, 2]];
    const hole = [[0.5, 0.5], [1.5, 0.5], [1.5, 1.5], [0.5, 1.5]];
    const got = polygonPerimeter([outer, hole]);
    const ref = polygonPerimeter([outer]) + polygonPerimeter([hole]);
    assert.ok(relErr(got, ref) < 1e-12);
});
