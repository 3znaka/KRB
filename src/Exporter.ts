// @ts-nocheck
/** Экспорт 3D-объектов карты (KRB.Image и др.) в GLB с нормализацией координат. */
import { THREE, GLTFExporter } from './js_TP/tpb.js';

/** Мировая позиция объекта: _centroidWorld, среднее _worldPositions или getWorldPosition. @private */
function getObjectWorldPosition(obj, mesh) {
    if (obj._centroidWorld && obj._centroidWorld.isVector3) {
        return obj._centroidWorld.clone();
    }
    if (Array.isArray(obj._worldPositions) && obj._worldPositions.length > 0) {
        const sum = new THREE.Vector3();
        for (const p of obj._worldPositions) {
            if (p && p.isVector3) {
                sum.add(p);
            }
        }
        if (sum.lengthSq() > 0) {
            sum.divideScalar(obj._worldPositions.length);
            return sum;
        }
    }
    const worldPos = new THREE.Vector3();
    mesh.getWorldPosition(worldPos);
    return worldPos;
}

/** Сдвигает позиции так, чтобы центроид оказался в начале координат. @private */
function computeNormalizedPositions(items) {
    if (!items.length) return [];

    const center = new THREE.Vector3();
    for (const { worldPos } of items) {
        center.add(worldPos);
    }
    center.divideScalar(items.length);

    return items.map(({ worldPos }) => worldPos.clone().sub(center));
}

/** Экспортирует объекты (с `_mesh`) в GLB и скачивает файл; возвращает Blob. */
export async function exportToGLB(objects, options = {}) {
    const {
        normalize = true,
        filename = 'exported.glb',
        binary = true,
        onProgress = null,
        onSuccess = null,
        onError = null
    } = options;

    if (!Array.isArray(objects) || objects.length === 0) {
        const error = new Error('exportToGLB: objects должен быть непустым массивом');
        if (onError) onError(error);
        throw error;
    }

    // 1. Собираем меши и корректные мировые позиции
    const items = [];
    for (const obj of objects) {
        const mesh = obj._mesh || (obj.getObject3D && obj.getObject3D());
        if (!mesh || !mesh.isObject3D) {
            console.warn('exportToGLB: пропущен объект без _mesh или isObject3D', obj);
            continue;
        }

        const worldPos = getObjectWorldPosition(obj, mesh);
        items.push({ mesh, worldPos });
    }

    if (!items.length) {
        const error = new Error('exportToGLB: ни один объект не содержит валидный Three.js меш');
        if (onError) onError(error);
        throw error;
    }

    // 2. Нормализация позиций (если требуется)
    let adjustedPositions;
    if (normalize) {
        adjustedPositions = computeNormalizedPositions(items);
    } else {
        adjustedPositions = items.map(({ worldPos }) => worldPos.clone());
    }

    // 3. Создаём сцену и добавляем клоны
    const exportScene = new THREE.Scene();
    let exportedCount = 0;

    for (let i = 0; i < items.length; i++) {
        const { mesh } = items[i];
        const clone = mesh.clone(true);

        clone.position.copy(adjustedPositions[i]);
        clone.quaternion.copy(mesh.quaternion);
        clone.scale.copy(mesh.scale);
        clone.updateMatrixWorld(true);

        exportScene.add(clone);
        exportedCount++;
    }

    // 4. Экспорт через GLTFExporter
    const exporter = new GLTFExporter();

    try {
        const result = await new Promise((resolve, reject) => {
            exporter.parse(
                exportScene,
                resolve,
                reject,
                {
                    binary,
                    // Можно передать onProgress, если поддерживается
                    ...(onProgress ? { onProgress } : {})
                }
            );
        });

        // 5. Создание Blob, скачивание и вызов onSuccess
        const blob = new Blob([result], { type: binary ? 'model/gltf-binary' : 'model/gltf+json' });

        // Всегда скачиваем файл
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        if (onSuccess) {
            onSuccess(blob);
        }

        console.log(`exportToGLB: успешно экспортировано ${exportedCount} объектов`);
        return blob;
    } catch (error) {
        console.error('exportToGLB: ошибка экспорта', error);
        if (onError) onError(error);
        throw error;
    }
}