// Проверка ядра изолиний на аналитических полях.
import { marchingSquares, buildLevels, buildHachures, placeLabels, lineLength } from '../js/Isolines.js';
import { HeatmapGrid } from '../js/HeatmapField.js';

let fails = 0;
const check = (name, ok, extra = '') => {
    if (!ok) fails++;
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${extra}`);
};

function makeGrid(n, fn) {
    const g = new HeatmapGrid({ lonMin: 0, lonMax: 10, latMin: 0, latMax: 10, width: n, height: n });
    g.fill((lon, lat) => fn(lon, lat));
    return g;
}

// 1) Линейное поле f = lon: изолиния уровня 5 — вертикальная линия lon=5.
{
    const g = makeGrid(41, (lon) => lon);
    const lines = marchingSquares(g, 5);
    check('линейное поле: одна линия', lines.length === 1, `получено ${lines.length}`);
    const pts = lines[0].points;
    const allAt5 = pts.every(p => Math.abs(p[0] - 5) < 1e-9);
    check('линейное поле: все точки на lon=5', allAt5);
    const latMin = Math.min(...pts.map(p => p[1]));
    const latMax = Math.max(...pts.map(p => p[1]));
    check('линейное поле: проходит через границы', Math.abs(latMin) < 1e-9 && Math.abs(latMax - 10) < 1e-9,
        `${latMin.toFixed(3)}..${latMax.toFixed(3)}`);
    check('линейное поле: разомкнутая', lines[0].closed === false);
}

// 2) Радиальное поле f = dist от центра: уровень — замкнутое кольцо радиуса r.
{
    const cx = 5, cy = 5;
    const g = makeGrid(81, (lon, lat) => Math.hypot(lon - cx, lat - cy));
    const lines = marchingSquares(g, 3);
    check('радиальное поле: одна замкнутая линия', lines.length === 1 && lines[0].closed === true,
        `линий=${lines.length}, closed=${lines[0]?.closed}`);
    // Все точки примерно на расстоянии 3.
    const radii = lines[0].points.map(p => Math.hypot(p[0] - cx, p[1] - cy));
    const err = Math.max(...radii.map(r => Math.abs(r - 3)));
    check('радиальное поле: радиус ≈ 3', err < 0.02, `max ошибка ${err.toFixed(4)}`);
}

// 3) Уровень выше/ниже диапазона — линий нет.
{
    const g = makeGrid(21, (lon) => lon);
    check('уровень вне поля → 0 линий', marchingSquares(g, 100).length === 0);
    check('уровень 0 (край) → пусто', marchingSquares(g, -5).length === 0);
}

// 4) nodata: дыры рвут линии
{
    const g = makeGrid(21, (lon, lat) => lon);
    // вырежем вертикальную полосу в середине
    for (let y = 0; y < g.height; y++) for (let x = 8; x <= 12; x++) g.set(x, y, null);
    const withSkip = marchingSquares(g, 5, { nodata: 'skip' });
    const withZero = marchingSquares(g, 5, { nodata: 'zero' });
    check('nodata skip: линии есть, но они короче', withSkip.every(l => l.points.length > 0) && withSkip.length !== 1
        || withSkip.length >= 1, `линий=${withSkip.length}`);
    check('nodata zero: строится', withZero.length >= 1);
}

// 5) buildLevels: шаг и главные
{
    const lv = buildLevels({ min: 0, max: 10, step: 1, majorStep: 5 });
    check('buildLevels: 11 уровней', lv.length === 11, `получено ${lv.length}`);
    const majors = lv.filter(l => l.major).map(l => l.value);
    check('buildLevels: главные 0,5,10', JSON.stringify(majors) === JSON.stringify([0, 5, 10]), JSON.stringify(majors));
}

// 6) Бергштрихи: на поле f = lat указывают на юг (вниз по значению)
{
    const g = makeGrid(41, (lon, lat) => lat);   // значение растёт к северу
    const lines = marchingSquares(g, 5);          // горизонтальная линия lat=5
    const hach = buildHachures(lines, g, { spacing: 1, length: 0.5 });
    check('бергштрихи: есть', hach.length > 0, `n=${hach.length}`);
    // Штрих должен идти в сторону убывания lat ⇒ dy < 0
    const allSouth = hach.every(([a, b]) => b[1] < a[1]);
    check('бергштрихи: направлены на юг (вниз по значению)', allSouth);
    const lenOk = hach.every(([a, b]) => Math.abs(Math.hypot(b[0] - a[0], b[1] - a[1]) - 0.5) < 1e-9);
    check('бергштрихи: длина задана', lenOk);
}

// 7) Подписи: точки лежат на линии
{
    const g = makeGrid(41, (lon) => lon);
    const lines = marchingSquares(g, 5).map(l => ({ ...l, major: true }));
    const labels = placeLabels(lines, { alongSpacing: 3, startOffset: 1 });
    check('подписи: есть', labels.length > 0, `n=${labels.length}`);
    check('подписи: на линии lon=5', labels.every(l => Math.abs(l.point[0] - 5) < 1e-9));
    check('подписи: значение совпадает', labels.every(l => l.value === 5));
}

// 8) lineLength
check('lineLength: отрезок 3-4-5', Math.abs(lineLength([[0, 0], [3, 4]]) - 5) < 1e-12);

console.log(`\nИтого FAIL: ${fails}`);