// vectorTileDedupWorker.js
// Единый дедуп-воркер приложения. Принимает здания тайла, возвращает план сдвигов.
// Сообщения:
//   { type:'plan', id, buildings:[{positions,normals,faces,origin}], matchTol, shiftTol }
//   → { id, ok:true, jobs, masks } | { id, ok:false, error }
import { planBuildingDedup } from './vectorTileDedup.js';
self.onmessage = (e) => {
    const msg = e.data;
    if (!msg || msg.type !== 'plan')
        return;
    try {
        const { jobs, masks } = planBuildingDedup(msg.buildings, msg.matchTol, msg.shiftTol);
        self.postMessage({ id: msg.id, ok: true, jobs, masks });
    }
    catch (err) {
        self.postMessage({ id: msg.id, ok: false, error: String(err && err.message || err) });
    }
};
