// Проверка фиксированной шкалы на уровне ядра: цвета зависят от диапазона.
import { HeatmapGrid, colorizeValue, rasterizeGrid } from '../js/HeatmapField.js';

let fails = 0;
const check = (name, ok, extra = '') => {
    if (!ok) fails++;
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${extra}`);
};

// Поле 0..10 в сетке
const g = new HeatmapGrid({ lonMin: 0, lonMax: 10, latMin: 0, latMax: 10, width: 11, height: 11 });
g.fill((lon) => lon);

const autoRange = g.range();
check('авто-диапазон', autoRange.min === 0 && autoRange.max === 10, JSON.stringify(autoRange));

// Одна и та же точка при разных диапазонах должна давать разные цвета.
const v = 5;
const cAuto  = colorizeValue(v, autoRange, { palette: 'viridis' }).slice(0, 3).join(',');
const cFixed = colorizeValue(v, { min: 0, max: 100 }, { palette: 'viridis' }).slice(0, 3).join(',');
check('значение 5 при авто (середина) ≠ при фикс 0..100 (начало)', cAuto !== cFixed, `${cAuto} vs ${cFixed}`);

// При фиксированной шкале одним диапазоном две разные сетки дают те же цвета.
const g2 = new HeatmapGrid({ lonMin: 0, lonMax: 10, latMin: 0, latMax: 10, width: 11, height: 11 });
g2.fill((lon) => lon * 0.5);   // другие данные, 0..5

const fixed = { min: 0, max: 10 };
const a1 = rasterizeGrid(g,  fixed, { palette: 'viridis' });
const a2 = rasterizeGrid(g2, fixed, { palette: 'viridis' });
check('фикс. шкала: длина одинакова', a1.length === a2.length);

// точка lon=2 → v=2 в g, v=1 в g2 → цвета должны различаться (разные значения)
const i2 = 2 * 4;
check('разные значения при одной шкале → разные цвета',
    a1.slice(i2, i2 + 3).join(',') !== a2.slice(i2, i2 + 3).join(','));

// но значение lon=5 в g2 (v=2.5) и lon=2.5 в g нет — проверяем эквивалентность
// значения 2.5 при фикс. шкале должно дать одинаковый цвет независимо от сетки
const i_g  = 5 * 4;        // g: lon=5 → v=5
const i_g2 = 10 * 4;       // g2: lon=10 → v=5
check('одинаковое значение + фикс. шкала → одинаковый цвет',
    a1.slice(i_g, i_g + 3).join(',') === a2.slice(i_g2, i_g2 + 3).join(','));

console.log(`\nИтого FAIL: ${fails}`);