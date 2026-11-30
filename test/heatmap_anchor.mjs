// Проверка привязки: какие координаты дают разные пути для одной точки.
// Эмулируем: project() (доменные) + worldGroup.position → мировые.
const A = 6378137, D2R = Math.PI / 180;

// Меркатор, как Projection.fromLonLat (в домене мира, с учётом worldScale)
const WORLD_HALF_X = 20037508.342789244;
const projHalfX = Math.PI * A;            // halfExtentX меркатора
const worldScale = WORLD_HALF_X / projHalfX;   // = 1 для меркатора

function projectDomain(lon, lat) {
    const x = A * lon * D2R * worldScale;
    const y = A * Math.log(Math.tan(Math.PI / 4 + lat * D2R / 2)) * worldScale;
    return [x, -y];   // KRВ: project возвращает [x, -y]
}

// Сцена: мир сдвинут на wg. worldGroup.position = -(camera target) или подобное.
const wg = { x: 1234567, y: 0, z: -765432 };

// 1) Как делает HeatmapLayer (после фикса): вершины = project(), группа в мире.
const localPixel = projectDomain(10, 20);
const sceneAfterFix = { x: localPixel[0] + wg.x, z: localPixel[1] + wg.z };

// 2) Как делает projectSurfacePoint (плоский режим): x + wg.x
const sceneGeoTiff = { x: projectDomain(10, 20)[0] + wg.x, z: projectDomain(10, 20)[1] + wg.z };

console.log('HeatmapLayer (фикс) × worldGroup =', sceneAfterFix.x.toFixed(1), sceneAfterFix.z.toFixed(1));
console.log('projectSurfacePoint           =', sceneGeoTiff.x.toFixed(1), sceneGeoTiff.z.toFixed(1));
const ok = Math.abs(sceneAfterFix.x - sceneGeoTiff.x) < 1e-6 && Math.abs(sceneAfterFix.z - sceneGeoTiff.z) < 1e-6;
console.log(ok ? 'OK: привязка совпадает' : 'FAIL: расхождение');

// 3) Старое (ошибочное) поведение: добавляли wg к вершине и группе → двойной сдвиг
const sceneBug = { x: localPixel[0] + wg.x + wg.x, z: localPixel[1] + wg.z + wg.z };
console.log('старое (двойной сдвиг)        =', sceneBug.x.toFixed(1), sceneBug.z.toFixed(1),
    '→ сдвиг', (sceneBug.x - sceneGeoTiff.x).toFixed(0), (sceneBug.z - sceneGeoTiff.z).toFixed(0));