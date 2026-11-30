// Проверка независящей от Three.js части тепловых карт.
import { HeatmapGrid, colorizeValue, rasterizeGrid, normalize } from '../js/HeatmapField.js';
import { distortionField, pointsField, polygonsField, DISTORTION_METRIC_LABELS } from '../js/HeatmapSources.js';

const A = 6378137, D2R = Math.PI / 180;
let fails = 0;
const check = (name, ok, extra = '') => {
    if (!ok) fails++;
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${extra}`);
};

// 1) Сетка: индексы и билинейная интерполяция
const g = new HeatmapGrid({ lonMin: 0, lonMax: 10, latMin: 0, latMax: 10, width: 3, height: 3 });
g.fill((lon, lat) => lon * 10 + lat);
check('grid размеры', g.width === 3 && g.height === 3);
check('grid центр интерполяции', Math.abs(g.sample(5, 5) - 55) < 1e-9, `got ${g.sample(5, 5)}`);
check('grid угол', Math.abs(g.sample(0, 0) - 0) < 1e-9);
check('grid вне границ → null', g.sample(-1, 5) === null);

// 2) Диапазон
const gr = g.range();
check('range', Math.abs(gr.min - 0) < 1e-9 && Math.abs(gr.max - 110) < 1e-9, JSON.stringify(gr));

// 3) Раскраска: непрерывная и ступенчатая
const ramp = colorizeValue(0.5, { min: 0, max: 1 }, { palette: 'viridis' });
check('colorize continuous → rgba', ramp.length === 4 && ramp[3] === 255);
const steps = new Set();
for (const v of [0.01, 0.24, 0.26, 0.49, 0.51, 0.99]) {
    steps.add(colorizeValue(v, { min: 0, max: 1 }, { palette: 'grayscale', mode: 'steps', steps: 5 }).join(','));
}
check('steps даёт ≤5 цветов', steps.size <= 5, `уникальных=${steps.size}`);
check('nodata → прозрачный', colorizeValue(null, { min: 0, max: 1 }, {}).join(',') === '0,0,0,0');

// 4) log-нормировка
check('normalize linear', Math.abs(normalize(5, { min: 0, max: 10 }) - 0.5) < 1e-9);
const lg = normalize(100, { min: 1, max: 10000 }, { logScale: true });
check('normalize log', Math.abs(lg - 0.5) < 1e-9, `got ${lg}`);

// 5) rasterize
const rgba = rasterizeGrid(g, gr, { palette: 'viridis' }, 0.5);
check('rasterize длина', rgba.length === 3 * 3 * 4);
check('rasterize alpha = 0.5', rgba[3] === 128, `got ${rgba[3]}`);

// 6) distortionField: Меркатор — конформная, ω=0, p растёт
const merc = {
    ellipsoid: { a: A, b: A, e2: 0 },
    fromLonLat: ([lon, lat]) => [A * lon * D2R, A * Math.log(Math.tan(Math.PI / 4 + lat * D2R / 2))],
};
const fAng = distortionField(merc, { metric: 'angles' });
const fArea = distortionField(merc, { metric: 'area' });
const fTotal = distortionField(merc, { metric: 'total' });
check('merc angles ≈ 0', fAng(0, 45) < 1e-5, `got ${fAng(0, 45)}`);
check('merc area > 0', fArea(0, 45) > 0.9, `got ${fArea(0, 45)}`);
check('merc area экватор ≈ 0', fArea(0, 0) < 1e-6, `got ${fArea(0, 0)}`);
check('merc total растёт с широтой', fTotal(0, 60) > fTotal(0, 30), `${fTotal(0, 30)} → ${fTotal(0, 60)}`);
check('все метрики имеют подписи', Object.keys(DISTORTION_METRIC_LABELS).length === 7);

// 7) Plate Carrée: искажение углов растёт, площадь тоже
const eqr = { ellipsoid: { a: A, b: A, e2: 0 }, fromLonLat: ([lon, lat]) => [A * lon * D2R, A * lat * D2R] };
const eAng = distortionField(eqr, { metric: 'angles' });
check('equirect angles растёт', eAng(0, 60) > eAng(0, 30) && eAng(0, 30) > 1, `${eAng(0, 30)} → ${eAng(0, 60)}`);

// 8) pointsField: точка в центре даёт максимум, вдали — меньше
const pts = [{ lon: 0, lat: 0, weight: 2 }, { lon: 30, lat: 30 }];
const pf = pointsField(pts, { radiusKm: 2000, normalize: true });
const at0 = pf(0, 0), atFar = pf(90, 0);
check('pointsField максимум в центре', at0 > atFar && at0 > 0, `${at0.toFixed(3)} vs ${atFar.toFixed(3)}`);
check('pointsField нормализован ≈1', Math.abs(at0 - 1) < 1e-6, `got ${at0}`);

// 9) polygonsField: внутри/снаружи
const square = { ring: [[0, 0], [10, 0], [10, 10], [0, 10]], value: 42 };
const polyf = polygonsField([square], { outside: null });
check('полигон внутри = 42', polyf(5, 5) === 42);
check('полигон снаружи = null', polyf(20, 20) === null);
const polyFeather = polygonsField([square], { outside: 0, featherKm: 500 });
const near = polyFeather(10.5, 5);
check('feather даёт промежуточное значение', near > 0 && near < 42, `got ${near}`);

console.log(`\nИтого FAIL: ${fails}`);