// src/DistortionCriteria.ts
function muAt(a, b, alpha) {
  const c = Math.cos(alpha), s = Math.sin(alpha);
  return Math.sqrt(a * a * c * c + b * b * s * s);
}
function eiryReduced(a, b) {
  const r = a / b - 1, q = a * b - 1;
  return 0.5 * (r * r + q * q);
}
function eiryHistorical(a, b) {
  return 0.5 * ((a - 1) ** 2 + (b - 1) ** 2);
}
function eiryAllDirections(a, b, samples = 360) {
  let s = 0;
  for (let i = 0; i < samples; i++) {
    const alpha = 2 * Math.PI * i / samples;
    const d = muAt(a, b, alpha) - 1;
    s += d * d;
  }
  return s / samples;
}
function eiryKavraisky(a, b) {
  const la = Math.log(a), lb = Math.log(b);
  return 0.5 * (la * la + lb * lb);
}
function jordanAllDirections(a, b, samples = 360) {
  let s = 0;
  for (let i = 0; i < samples; i++) {
    const alpha = 2 * Math.PI * i / samples;
    const l = Math.log(muAt(a, b, alpha));
    s += l * l;
  }
  return s / samples;
}
function jordanArea(a, b) {
  const l = Math.log(a * b);
  return l * l;
}
function jordanKavraiskyAllDirections(a, b, samples = 360) {
  const sp = Math.sqrt(a * b);
  let s = 0;
  for (let i = 0; i < samples; i++) {
    const alpha = 2 * Math.PI * i / samples;
    const l = Math.log(muAt(a, b, alpha) / sp);
    s += l * l;
  }
  return s / samples;
}
function chebyshevLog(a, b) {
  return Math.log(a / b);
}

// src/Distortion.ts
var MIN_COS_LAT = 1e-12;
var DEFAULT_DLON_DEG = 1e-4;
var DEFAULT_DLAT_DEG = 1e-4;
var WGS84_A = 6378137;
var WGS84_E2 = 0.0066943799901413165;
function curvatureRadii(phiRad, a, e2) {
  const s = Math.sin(phiRad);
  const w = 1 - e2 * s * s;
  const N = a / Math.sqrt(w);
  const M = a * (1 - e2) / (w * Math.sqrt(w));
  return { M, N };
}
function resolveEllipsoid(proj, options) {
  const manual = options.ellipsoid;
  const src = manual ?? proj?.ellipsoid;
  let a = NaN;
  let e2 = NaN;
  if (src) {
    a = src.a;
    if (src.e2 != null) {
      e2 = src.e2;
    } else if (src.b != null && src.a > 0) {
      const f = (src.a - src.b) / src.a;
      e2 = 2 * f - f * f;
    }
  }
  if (!(a > 0)) {
    a = proj?.meanRadius > 0 ? proj.meanRadius : WGS84_A;
    e2 = 0;
  }
  if (!Number.isFinite(e2)) {
    e2 = proj?.ellipsoid?.e2 ?? (proj?.meanRadius > 0 ? 0 : WGS84_E2);
  }
  return { a, e2 };
}
function distortionAt(proj, lon, lat, options = {}) {
  if (!proj || typeof proj.fromLonLat !== "function") return null;
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  if (Math.abs(lat) >= 90) return null;
  const dLon = options.dLonDeg ?? DEFAULT_DLON_DEG;
  const dLat = options.dLatDeg ?? DEFAULT_DLAT_DEG;
  const fwd = typeof proj.fromLonLatUnclamped === "function" ? (ll) => proj.fromLonLatUnclamped(ll) : (ll) => proj.fromLonLat(ll);
  const pLonLo = fwd([lon - dLon, lat]);
  const pLonHi = fwd([lon + dLon, lat]);
  const pLatLo = fwd([lon, lat - dLat]);
  const pLatHi = fwd([lon, lat + dLat]);
  if (!pLonLo || !pLonHi || !pLatLo || !pLatHi) return null;
  for (const p2 of [pLonLo, pLonHi, pLatLo, pLatHi]) {
    if (!Number.isFinite(p2[0]) || !Number.isFinite(p2[1])) return null;
  }
  const dLonRad = dLon * 2 * Math.PI / 180;
  const dLatRad = dLat * 2 * Math.PI / 180;
  const xLam = (pLonHi[0] - pLonLo[0]) / dLonRad;
  const yLam = (pLonHi[1] - pLonLo[1]) / dLonRad;
  const xPhi = (pLatHi[0] - pLatLo[0]) / dLatRad;
  const yPhi = (pLatHi[1] - pLatLo[1]) / dLatRad;
  const { a: ellA, e2 } = resolveEllipsoid(proj, options);
  const phiRad = lat * Math.PI / 180;
  const { M, N } = curvatureRadii(phiRad, ellA, e2);
  const cosLat = Math.cos(phiRad);
  if (Math.abs(cosLat) < MIN_COS_LAT) return null;
  const groundLam = N * cosLat;
  const groundPhi = M;
  const xScale = xLam / groundLam;
  const yScale = yPhi / groundPhi;
  const m = Math.hypot(xPhi / groundPhi, yPhi / groundPhi);
  const n = Math.hypot(xLam / groundLam, yLam / groundLam);
  const dot = xLam * xPhi + yLam * yPhi;
  const denomTheta = m * groundPhi * (n * groundLam);
  const cosTheta = denomTheta > 0 ? dot / denomTheta : 0;
  const thetaRad = Math.acos(Math.max(-1, Math.min(1, cosTheta)));
  const theta = thetaRad * 180 / Math.PI;
  const epsilon = Math.abs(theta - 90);
  const areaMap = Math.abs(xLam * yPhi - xPhi * yLam);
  const areaGround = groundLam * groundPhi;
  const p = areaGround > 0 ? areaMap / areaGround : NaN;
  const sumSq = m * m + n * n;
  const ab = p;
  const disc = Math.max(0, sumSq * sumSq - 4 * ab * ab);
  const a2 = (sumSq + Math.sqrt(disc)) / 2;
  const b2 = (sumSq - Math.sqrt(disc)) / 2;
  const aMaj = Math.sqrt(Math.max(0, a2));
  const bMin = Math.sqrt(Math.max(0, b2));
  const asb = aMaj + bMin;
  const ellipRatio = asb > 0 ? (aMaj - bMin) / asb : 0;
  const isConformal = Math.abs(ellipRatio) < 1e-7;
  const omega = bMin > 0 ? 2 * Math.asin(Math.max(-1, Math.min(1, isConformal ? 0 : ellipRatio))) * 180 / Math.PI : NaN;
  const formK = bMin > 0 ? isConformal ? 1 : aMaj / bMin : NaN;
  const alpha0 = computeAlpha0(xLam, yLam, xPhi, yPhi, groundLam, groundPhi);
  const areaPercent = Number.isFinite(p) ? (Math.sqrt(Math.abs(p)) - 1) * 100 : NaN;
  return {
    lon,
    lat,
    m,
    n,
    a: aMaj,
    b: bMin,
    theta,
    epsilon,
    omega,
    p,
    k: formK,
    alpha0,
    areaPercent,
    omegaDeg: omega,
    M,
    N,
    cosLat
  };
}
function computeAlpha0(xLam, yLam, xPhi, yPhi, groundLam, groundPhi) {
  const det = xLam * yPhi - xPhi * yLam;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-300) return 0;
  if (!Number.isFinite(groundLam) || !Number.isFinite(groundPhi) || !(groundLam > 0) || !(groundPhi > 0)) return 0;
  const i00 = yPhi / det, i01 = -xPhi / det;
  const i10 = -yLam / det, i11 = xLam / det;
  const sl = groundLam * groundLam;
  const sp = groundPhi * groundPhi;
  const a00 = i00 * sl, a01 = i10 * sp;
  const a10 = i01 * sl, a11 = i11 * sp;
  const t00 = a00 * i00 + a01 * i10;
  const t01 = a00 * i01 + a01 * i11;
  const t11 = a10 * i01 + a11 * i11;
  const tt = (t00 + t11) / 2;
  const detT = t00 * t11 - t01 * t01;
  const disc = Math.sqrt(Math.max(0, tt * tt - detT));
  const lSel = tt - disc;
  let u, v;
  const scaleT = Math.max(Math.abs(t00), Math.abs(t11), Math.abs(t01));
  if (Math.abs(t01) > 1e-12 * scaleT) {
    u = t01;
    v = lSel - t00;
  } else {
    u = t00 <= t11 ? 1 : 0;
    v = t00 <= t11 ? 0 : 1;
  }
  const cn = Math.hypot(u, v);
  if (!(cn > 0)) return 0;
  u /= cn;
  v /= cn;
  const mNorm = Math.hypot(xPhi, yPhi);
  if (!(mNorm > 0)) return 0;
  const cosA = (u * xPhi + v * yPhi) / mNorm;
  const deg = Math.acos(Math.max(-1, Math.min(1, Math.abs(cosA)))) * 180 / Math.PI;
  return Number.isFinite(deg) ? deg : 0;
}

// src/HeatmapSources.ts
var SCALE_MAX_DEFAULT = 10;
var ANGLE_MAX_DEFAULT = 90;
function distortionField(projection, opts = {}) {
  const exact = distortionFieldExact(projection, opts);
  const coarse = opts.coarse ?? 90;
  const b = opts.bounds ?? { lonMin: -180, lonMax: 180, latMin: -89.9, latMax: 89.9 };
  const W = Math.max(2, Math.floor(coarse * 2)), H = Math.max(2, Math.floor(coarse));
  const vals = new Float64Array(W * H);
  const dLon = (b.lonMax - b.lonMin) / (W - 1);
  const dLat = (b.latMax - b.latMin) / (H - 1);
  for (let y = 0; y < H; y++) {
    const lat = b.latMin + y * dLat;
    for (let x = 0; x < W; x++) {
      const v = exact(b.lonMin + x * dLon, lat);
      vals[y * W + x] = v === null || !Number.isFinite(v) ? NaN : v;
    }
  }
  return (lon, lat) => {
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
    if (lon < b.lonMin || lon > b.lonMax || lat < b.latMin || lat > b.latMax) return null;
    const fx = (lon - b.lonMin) / dLon, fy = (lat - b.latMin) / dLat;
    const x0 = Math.min(W - 2, Math.floor(fx)), y0 = Math.min(H - 2, Math.floor(fy));
    const tx = fx - x0, ty = fy - y0;
    const v00 = vals[y0 * W + x0], v10 = vals[y0 * W + x0 + 1];
    const v01 = vals[(y0 + 1) * W + x0], v11 = vals[(y0 + 1) * W + x0 + 1];
    if (Number.isNaN(v00) || Number.isNaN(v10) || Number.isNaN(v01) || Number.isNaN(v11)) return null;
    return (1 - ty) * ((1 - tx) * v00 + tx * v10) + ty * ((1 - tx) * v01 + tx * v11);
  };
}
function distortionFieldExact(projection, opts = {}) {
  const metric = opts.metric ?? "total";
  const omegaRef = opts.omegaRef ?? 45;
  const scaleMax = opts.scaleMax ?? SCALE_MAX_DEFAULT;
  const angleMax = opts.angleMax ?? ANGLE_MAX_DEFAULT;
  const dOpts = { dLonDeg: opts.dLonDeg, dLatDeg: opts.dLatDeg };
  return (lon, lat) => {
    const r = distortionAt(projection, lon, lat, dOpts);
    if (!r) return null;
    switch (metric) {
      // Частный масштаб в точке: h = √(m·n) = √p. 1 — без искажения,
      // меньше 1 — сжатие, больше 1 — растяжение.
      case "scale":
        return Math.min(scaleMax, Math.sqrt(Math.max(0, r.p)));
      case "m":
        return Math.min(scaleMax, r.m);
      case "n":
        return Math.min(scaleMax, r.n);
      case "angles":
        return Math.min(angleMax, r.omega);
      // Критерии оптимальности (учебник): локальные меры по главным масштабам a, b.
      case "eiry-reduced":
        return eiryReduced(r.a, r.b);
      case "eiry-historical":
        return eiryHistorical(r.a, r.b);
      case "eiry-all":
        return eiryAllDirections(r.a, r.b);
      case "eiry-kavraisky":
        return eiryKavraisky(r.a, r.b);
      case "jordan-all":
        return jordanAllDirections(r.a, r.b);
      case "jordan-area":
        return jordanArea(r.a, r.b);
      case "jordan-kavraisky":
        return jordanKavraiskyAllDirections(r.a, r.b);
      case "chebyshev":
        return chebyshevLog(r.a, r.b);
      case "shape":
        return Math.abs(r.k - 1);
      // Устаревшая эмпирическая метрика (отношение площадей −1). Оставлена для совместимости;
      // клампится, иначе у полюсов даёт сотни тысяч и растягивает шкалу.
      case "area":
        return Math.min(scaleMax * scaleMax, Math.abs(r.p - 1));
      case "total": {
        const h = Math.min(scaleMax, Math.sqrt(Math.max(0, r.p)));
        const dh = h - 1;
        const dw = Math.min(angleMax, r.omega) / omegaRef;
        return Math.sqrt(dh * dh + dw * dw);
      }
      default:
        return null;
    }
  };
}
var DISTORTION_METRIC_LABELS = {
  area: "\u0418\u0441\u043A\u0430\u0436\u0435\u043D\u0438\u0435 \u043F\u043B\u043E\u0449\u0430\u0434\u0438",
  angles: "\u0418\u0441\u043A\u0430\u0436\u0435\u043D\u0438\u0435 \u0443\u0433\u043B\u043E\u0432",
  shape: "\u0418\u0441\u043A\u0430\u0436\u0435\u043D\u0438\u0435 \u0444\u043E\u0440\u043C",
  scale: "\u041C\u0430\u0441\u0448\u0442\u0430\u0431 \u043F\u043B\u043E\u0449\u0430\u0434\u0438",
  m: "\u041C\u0430\u0441\u0448\u0442\u0430\u0431 \u043F\u043E \u043C\u0435\u0440\u0438\u0434\u0438\u0430\u043D\u0443",
  n: "\u041C\u0430\u0441\u0448\u0442\u0430\u0431 \u043F\u043E \u043F\u0430\u0440\u0430\u043B\u043B\u0435\u043B\u0438",
  total: "\u041E\u0431\u0449\u0430\u044F \u0441\u0442\u0435\u043F\u0435\u043D\u044C \u0438\u0441\u043A\u0430\u0436\u0435\u043D\u0438\u044F"
};
function pointsField(points, opts = {}) {
  const radius = opts.radiusKm ?? 300;
  const kernel = opts.kernel ?? "gaussian";
  const areaWeighted = opts.areaWeighted !== false;
  const R = 6371;
  const softness = Math.min(1, Math.max(0, opts.softness ?? 0.5));
  const a = 0.5 + 6 * softness;
  const gaussEdge = Math.exp(-a);
  const pts = points.filter((p) => p && Number.isFinite(p.lon) && Number.isFinite(p.lat)).map((p) => ({
    lon: p.lon,
    lat: p.lat,
    w: Number.isFinite(p.weight) ? p.weight : 1
  }));
  let peak = 0;
  const valueAt = (lon, lat) => {
    let sum = 0;
    const cosLat = Math.cos(lat * Math.PI / 180);
    for (const p of pts) {
      const dLon = Math.abs(p.lon - lon);
      if (dLon > 180) continue;
      const quick = dLon * 111 * Math.max(0.01, cosLat);
      if (quick > radius * 1.5) continue;
      const d = haversineKm(p.lon, p.lat, lon, lat, R);
      if (d > radius) continue;
      const t = d / radius;
      let k;
      if (kernel === "linear") {
        k = 1 - t;
      } else if (kernel === "constant") {
        k = 1;
      } else {
        k = (Math.exp(-a * t * t) - gaussEdge) / (1 - gaussEdge);
      }
      sum += p.w * k;
    }
    if (areaWeighted && cosLat > 1e-6) {
      sum /= Math.max(0.02, cosLat);
    }
    return sum;
  };
  if (opts.normalize !== false && pts.length > 0) {
    const sample = pts.filter((_, i) => i % Math.max(1, Math.floor(pts.length / 40)) === 0).slice(0, 40);
    for (const p of sample) {
      const v = valueAt(p.lon, p.lat);
      if (v > peak) peak = v;
    }
  }
  return (lon, lat) => {
    const v = valueAt(lon, lat);
    if (opts.normalize !== false && peak > 0) return v / peak;
    return v;
  };
}
function haversineKm(lon1, lat1, lon2, lat2, R) {
  const p = Math.PI / 180;
  const dLat = (lat2 - lat1) * p;
  let dLon = (lon2 - lon1) * p;
  if (dLon > Math.PI) dLon -= 2 * Math.PI;
  if (dLon < -Math.PI) dLon += 2 * Math.PI;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * p) * Math.cos(lat2 * p) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}
function polygonsField(polygons, opts = {}) {
  const outside = opts.outside === void 0 ? null : opts.outside;
  const feather = opts.featherKm ?? 0;
  const R = 6371;
  const items = polygons.map((pg) => {
    let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
    for (const [lon, lat] of pg.ring) {
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    return { pg, minLon, maxLon, minLat, maxLat };
  });
  return (lon, lat) => {
    let best = null;
    let bestDist = Infinity;
    for (const it of items) {
      if (lon >= it.minLon && lon <= it.maxLon && lat >= it.minLat && lat <= it.maxLat) {
        if (pointInRing(lon, lat, it.pg.ring) && !isInHoles(lon, lat, it.pg.holes)) {
          return it.pg.value;
        }
      }
      if (feather > 0) {
        const d = distanceToRingKm(lon, lat, it.pg.ring, R);
        if (d < bestDist) {
          bestDist = d;
          best = it.pg;
        }
      }
    }
    if (feather > 0 && best && bestDist <= feather) {
      const t = 1 - bestDist / feather;
      const base = outside ?? 0;
      return base + (best.value - base) * t;
    }
    return outside;
  };
}
function defaultIdwRadiusKm(points) {
  const pts = points.filter((p) => Number.isFinite(p.lon) && Number.isFinite(p.lat));
  if (pts.length < 2) return 300;
  let sum = 0;
  for (const a of pts) {
    let best = Infinity;
    for (const b of pts) {
      if (a === b) continue;
      const d = haversineKm(a.lon, a.lat, b.lon, b.lat, 6371);
      if (d < best) best = d;
    }
    sum += best;
  }
  return Math.max(50, sum / pts.length * 2.5);
}
function idwField(points, opts = {}) {
  const pts = points.filter((p) => p && Number.isFinite(p.lon) && Number.isFinite(p.lat)).map((p) => ({ lon: p.lon, lat: p.lat, v: Number.isFinite(p.weight) ? p.weight : 1 }));
  if (!pts.length) return () => null;
  const power = opts.power ?? 2;
  const R = 6371;
  return (lon, lat) => {
    let num = 0, den = 0;
    for (const p of pts) {
      const d = haversineKm(p.lon, p.lat, lon, lat, R);
      if (d < 1e-9) return p.v;
      const w = 1 / Math.pow(d, power);
      num += w * p.v;
      den += w;
    }
    return den > 0 ? num / den : null;
  };
}
function countField(points, opts = {}) {
  const cellM = (opts.cellKm ?? 50) * 1e3;
  const R = 6371e3;
  const latRef = points.length ? points.reduce((s, p) => s + p.lat, 0) / points.length : 0;
  const kx = Math.PI / 180 * R * Math.cos(latRef * Math.PI / 180);
  const ky = Math.PI / 180 * R;
  const keyOf = (lon, lat) => {
    const cx = Math.floor(lon * kx / cellM);
    const cy = Math.floor(lat * ky / cellM);
    return `${cx}:${cy}`;
  };
  const areaKm2 = cellM * cellM / 1e6;
  const scale = opts.density ? 1 / areaKm2 : 1;
  const cells = /* @__PURE__ */ new Map();
  for (const p of points) {
    if (!p || !Number.isFinite(p.lon) || !Number.isFinite(p.lat)) continue;
    const w = Number.isFinite(p.weight) ? p.weight : 1;
    const k = keyOf(p.lon, p.lat);
    cells.set(k, (cells.get(k) ?? 0) + w);
  }
  if (!cells.size) return () => null;
  return (lon, lat) => {
    const v = cells.get(keyOf(lon, lat));
    return (v === void 0 ? 0 : v) * scale;
  };
}
function hexbinField(points, opts = {}) {
  const r = (opts.cellKm ?? 50) * 1e3;
  const aggregate = opts.aggregate ?? "sum";
  const R = 6371e3;
  const latRef = points.length ? points.reduce((s, p) => s + p.lat, 0) / points.length : 0;
  const kx = Math.PI / 180 * R * Math.cos(latRef * Math.PI / 180);
  const ky = Math.PI / 180 * R;
  const toXY = (lon, lat) => [lon * kx, lat * ky];
  const colOf = (x) => Math.round(x / (1.5 * r));
  const cellKeyOf = (x, y) => {
    const j0 = colOf(x);
    let best = "", bestD = Infinity;
    for (let j = j0 - 1; j <= j0 + 1; j++) {
      const xc = 1.5 * r * j;
      const kc = Math.round(y / (Math.sqrt(3) * r) - 0.5 * ((j % 2 + 2) % 2));
      for (let k = kc - 1; k <= kc + 1; k++) {
        const yc = Math.sqrt(3) * r * (k + 0.5 * ((j % 2 + 2) % 2));
        const d = (x - xc) ** 2 + (y - yc) ** 2;
        if (d < bestD) {
          bestD = d;
          best = `${j}:${k}`;
        }
      }
    }
    return best;
  };
  const keyOf = (lon, lat) => {
    const [x, y] = toXY(lon, lat);
    return cellKeyOf(x, y);
  };
  const sum = /* @__PURE__ */ new Map();
  const cnt = /* @__PURE__ */ new Map();
  for (const p of points) {
    if (!p || !Number.isFinite(p.lon) || !Number.isFinite(p.lat)) continue;
    const w = Number.isFinite(p.weight) ? p.weight : 1;
    const k = keyOf(p.lon, p.lat);
    sum.set(k, (sum.get(k) ?? 0) + w);
    cnt.set(k, (cnt.get(k) ?? 0) + 1);
  }
  if (!sum.size) return () => null;
  const valueOf = (k) => {
    const s = sum.get(k);
    if (s === void 0) return void 0;
    if (aggregate === "count") return cnt.get(k);
    if (aggregate === "mean") return s / cnt.get(k);
    return s;
  };
  return (lon, lat) => {
    const v = valueOf(keyOf(lon, lat));
    return v === void 0 ? 0 : v;
  };
}
function polygonCoverField(polygons) {
  const items = polygons.map((pg) => {
    const outer = pg.rings[0] ?? [];
    let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
    for (const [lon, lat] of outer) {
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    return { outer, holes: pg.rings.slice(1), w: pg.weight, minLon, maxLon, minLat, maxLat };
  });
  return (lon, lat) => {
    let sum = 0, hit = false;
    for (const it of items) {
      if (lon < it.minLon || lon > it.maxLon || lat < it.minLat || lat > it.maxLat) continue;
      if (pointInRing(lon, lat, it.outer) && !isInHoles(lon, lat, it.holes)) {
        sum += it.w;
        hit = true;
      }
    }
    return hit ? sum : null;
  };
}
function pointInRing(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    if (yi > lat !== yj > lat && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}
function isInHoles(lon, lat, holes) {
  if (!holes) return false;
  for (const h of holes) if (pointInRing(lon, lat, h)) return true;
  return false;
}
function distanceToRingKm(lon, lat, ring, R) {
  let best = Infinity;
  const p = Math.PI / 180;
  const cosLat = Math.cos(lat * p);
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const ax = (a[0] - lon) * p * cosLat * R;
    const ay = (a[1] - lat) * p * R;
    const bx = (b[0] - lon) * p * cosLat * R;
    const by = (b[1] - lat) * p * R;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? -(ax * dx + ay * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(ax + dx * t, ay + dy * t);
    if (d < best) best = d;
  }
  return best;
}
export {
  ANGLE_MAX_DEFAULT,
  DISTORTION_METRIC_LABELS,
  SCALE_MAX_DEFAULT,
  countField,
  defaultIdwRadiusKm,
  distortionField,
  distortionFieldExact,
  hexbinField,
  idwField,
  pointsField,
  polygonCoverField,
  polygonsField
};
