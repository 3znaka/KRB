# Third-Party Notices

KRB (KOROBOK — 3D map rendering library) is distributed under the MIT License
(see [LICENSE](LICENSE)), Copyright (c) 2026 Danila Dodonov.

This file lists third-party software that is included in, bundled with, or
required to build KRB, together with the copyright notices and license terms
that must accompany redistributions of that software.

---

## 1. Runtime components

### 1.1 three.js — MIT

- Version: 0.160.0 (npm `three`, `src_for_tpb/node_modules/three`); compiled into
  `src/js_TP/tpb.js` via `src_for_tpb/vendor-entry-full.js`
  (header: `Copyright 2010-2023 Three.js Authors`, SPDX: MIT)
- Copyright © 2010-2023 three.js authors
- Upstream: https://github.com/mrdoob/three.js

Full license text: [LICENSES/three-0.160.0.txt](LICENSES/three-0.160.0.txt).

### 1.2 @mapbox/vector-tile — BSD-3-Clause

- Version: 1.3.1 (npm, `src_for_tpb/node_modules/@mapbox/vector-tile`); compiled
  into `src/js_TP/tpb.js` via `src_for_tpb/vendor-entry-full.js`
- Copyright (c) 2014, Mapbox
- Upstream: https://github.com/mapbox/vector-tile-js

Copyright (c) 2014, Mapbox. Full license text: [LICENSES/vector-tile-1.3.1.txt](LICENSES/vector-tile-1.3.1.txt).

### 1.3 pbf — BSD-3-Clause

- Version: 3.2.1 (npm); used by the vector-tile code
- Copyright (c) 2017, Mapbox
- Upstream: https://github.com/mapbox/pbf

Copyright (c) 2017, Mapbox. Full license text: [LICENSES/pbf-3.2.1.txt](LICENSES/pbf-3.2.1.txt).

### 1.4 ieee754 — BSD-3-Clause

- Version: 1.2.1 (npm, `src_for_tpb/node_modules/ieee754`, transitive of pbf);
  compiled into `src/js_TP/tpb.js`
- Copyright 2008 Fair Oaks Labs, Inc. (package author: Feross Aboukhadijeh)
- Upstream: https://github.com/feross/ieee754

Copyright 2008 Fair Oaks Labs, Inc. Full license text: [LICENSES/ieee754-1.2.1.txt](LICENSES/ieee754-1.2.1.txt).

### 1.5 @mapbox/point-geometry — ISC

- Version: 0.1.0 (npm, transitive of vector-tile)
- Copyright (c) 2015, Mapbox

Copyright (c) 2015, Mapbox. Full license text: [LICENSES/point-geometry-0.1.0.txt](LICENSES/point-geometry-0.1.0.txt).

### 1.6 protocol-buffers-schema, resolve-protobuf-schema — MIT

- protocol-buffers-schema 3.6.1 — Copyright (c) 2014 Mathias Buus
- resolve-protobuf-schema 2.1.0 — Copyright (c) 2014 Mathias Buus (@mafintosh)
- Used transitively through pbf.

Copyright (c) 2014 Mathias Buus. Full license text: [LICENSES/protocol-buffers-schema-3.6.1.txt](LICENSES/protocol-buffers-schema-3.6.1.txt).

### 1.7 cdt2d — MIT

- Version: 1.0.0 (npm); a copy is vendored in `src/js_TP/cdt2d.js`
- Copyright (c) 2015 Mikola Lysenko
- Upstream: https://github.com/mikolalysenko/cdt2d

Copyright (c) 2015 Mikola Lysenko. Full license text: [LICENSES/cdt2d-1.0.0.txt](LICENSES/cdt2d-1.0.0.txt)
(also covers its MIT dependencies binary-search-bounds, robust-*, two-product, two-sum).

### 1.8 earcut — ISC

- Version: **3.2.4** (npm `earcut`, `https://registry.npmjs.org/earcut/-/earcut-3.2.4.tgz`)
- Vendored in `src/js_TP/earcut.js` (verbatim upstream `src/earcut.js`);
  used by `src/PolygonUtils.ts` and `src/sxf/sxfWorker.ts`.
- Upstream: https://github.com/mapbox/earcut

Copyright (c) 2026, Mapbox. Full license text: [LICENSES/earcut-3.2.4.txt](LICENSES/earcut-3.2.4.txt).

### 1.9 proj4 — MIT

- Version: **2.23.0** (npm `proj4`, `https://registry.npmjs.org/proj4/-/proj4-2.23.0.tgz`)
- Vendored in `src/js_TP/proj4.js` (ESM build of `lib/index.js`, `version`
  set to `2.23.0`; used by `src/Projections.ts`).
- Upstream: https://github.com/proj4js/proj4js

Full license text: [LICENSES/proj4-2.23.0.txt](LICENSES/proj4-2.23.0.txt).

Runtime dependencies bundled into `proj4.js`: `mgrs` 1.0.0 — [LICENSES/mgrs-1.0.0.txt](LICENSES/mgrs-1.0.0.txt);
`wkt-parser` 1.9.0 — [LICENSES/wkt-parser-1.9.0.txt](LICENSES/wkt-parser-1.9.0.txt).

### 1.10 geotiff.js — MIT (with bundled components)

- Version: **3.0.5** (npm `geotiff`, `https://registry.npmjs.org/geotiff/-/geotiff-3.0.5.tgz`)
- Vendored in `src/js_TP/geotiff.bundle.js` and `src/js_TP/geotiff.worker.js`
  (built from the npm package `dist-module` by esbuild; the worker is the
  package's `worker/decoder.js`). Used by `src/geotiff-loader.ts`,
  `src/geotiff-entry.ts`, `src/GeoTiffLayer.ts`.
- Upstream: https://github.com/geotiffjs/geotiff.js

Copyright (c) 2015 EOX IT Services GmbH. Full license text: [LICENSES/geotiff-3.0.5.txt](LICENSES/geotiff-3.0.5.txt).

Runtime dependencies bundled into `geotiff.bundle.js`: `lerc` 3.0.0,
`pako` 2.2.0, `zstddec` 0.2.0, `quick-lru` 6.1.2, `xml-utils` 1.10.2,
`web-worker` 1.5.0, `parse-headers` 2.0.6, `@petamoriken/float16` 3.9.3 —
see section 1.12.

- The bundle also includes code marked
  `Copyright 2015-2021 Esri. Licensed under the Apache License, Version 2.0`.
  The full Apache-2.0 text is in [LICENSE-APACHE](LICENSE-APACHE) (section 2.1).

### 1.12 Runtime dependencies of proj4 and geotiff.js (bundled)

These packages are imported by `src/js_TP/proj4.js` and
`src/js_TP/geotiff.bundle.js` (and therefore shipped in the `dist/` bundles).
Each entry gives the exact version, the license, and the full license text (or,
where the text is Apache-2.0, a reference to [LICENSE-APACHE](LICENSE-APACHE)).

#### mgrs 1.0.0 — MIT (used by proj4)

- Upstream: https://github.com/proj4js/mgrs
- Full license text: [LICENSES/mgrs-1.0.0.txt](LICENSES/mgrs-1.0.0.txt)

#### wkt-parser 1.9.0 — MIT (used by proj4)

- Upstream: https://github.com/proj4js/wkt-parser
- Full license text: [LICENSES/wkt-parser-1.9.0.txt](LICENSES/wkt-parser-1.9.0.txt)

#### lerc 3.0.0 — Apache-2.0 (used by geotiff.js)

- Copyright 2015-2021 Esri. Full license text: [LICENSES/lerc-3.0.0.txt](LICENSES/lerc-3.0.0.txt)
  (Apache-2.0 text in [LICENSE-APACHE](LICENSE-APACHE)).

#### pako 2.2.0 — MIT AND Zlib (used by geotiff.js)

- Full license text (MIT, plus the zlib note): [LICENSES/pako-2.2.0.txt](LICENSES/pako-2.2.0.txt)

#### zstddec 0.2.0 — MIT AND BSD-3-Clause (used by geotiff.js)

- Copyright (c) 2020 Don McCurdy (MIT) and Copyright (c) 2016-present Yann
  Collet, Facebook, Inc. (BSD-3-Clause, bundled Zstandard decoder).
- Full license texts: [LICENSES/zstddec-0.2.0.txt](LICENSES/zstddec-0.2.0.txt)
  (includes the embedded regenerator-runtime note).

#### quick-lru 6.1.2 — MIT (used by geotiff.js)

- Copyright (c) Sindre Sorhus. Full license text: [LICENSES/quick-lru-6.1.2.txt](LICENSES/quick-lru-6.1.2.txt)

#### xml-utils 1.10.2 — CC0-1.0 (used by geotiff.js)

- Public domain dedication (CC0 1.0). Full text: [LICENSES/xml-utils-1.10.2.txt](LICENSES/xml-utils-1.10.2.txt)

#### web-worker 1.5.0 — Apache-2.0 (used by geotiff.js)

- Copyright 2020 Google LLC. Full license text: [LICENSES/web-worker-1.5.0.txt](LICENSES/web-worker-1.5.0.txt)
  (Apache-2.0 text in [LICENSE-APACHE](LICENSE-APACHE)).

#### parse-headers 2.0.6 — MIT (declared dependency of geotiff.js)

- Listed in geotiff's `dependencies`; verified not present in the shipped
  browser bundle `src/js_TP/geotiff.bundle.js`. Full text: [LICENSES/parse-headers-2.0.6.txt](LICENSES/parse-headers-2.0.6.txt)

#### @petamoriken/float16 3.9.3 — MIT (used by geotiff.js)

- Copyright (c) 2017-2025 Kenta Moriuchi. Full license text: [LICENSES/float16-3.9.3.txt](LICENSES/float16-3.9.3.txt)

### 1.11 Google Draco decoder/encoder — Apache-2.0

- Version: not recorded in the vendored files (`src/js_TP/draco/`:
  `draco_decoder.js`, `draco_decoder.wasm`, `draco_encoder.js`,
  `draco_wasm_wrapper.js`). The vendored files carry no license header.
- Copyright Google LLC. Licensed under the Apache License, Version 2.0.
- Upstream: https://github.com/google/draco
- Full Apache-2.0 text: [LICENSE-APACHE](LICENSE-APACHE).

---

## 2. Build-time / development tools (not shipped in the runtime bundle)

### 2.1 Apache License 2.0 — full text

The complete text of the Apache License, Version 2.0 is in
[LICENSE-APACHE](LICENSE-APACHE) (also at http://www.apache.org/licenses/LICENSE-2.0).
It applies to:

- Google Draco (runtime, vendored) — section 1.11;
- lerc, web-worker and the Esri code inside `geotiff.bundle.js` (runtime) —
  sections 1.10 and 1.12;
- TypeScript 5.9.3 (build-time only) — Copyright (c) Microsoft Corporation,
  license file `LICENSE.txt` in the npm package.

The Esri copyright notice (`Copyright 2015-2021 Esri`) is present in the header
of `src/js_TP/geotiff.bundle.js`.

### 2.2 esbuild — MIT (build-time only)

- Versions: 0.25.12 (root `node_modules`), 0.28.1 (`src_for_tpb/node_modules`)
- Copyright (c) 2020 Evan Wallace
- Upstream: https://github.com/evanw/esbuild
- Full license text: `node_modules/esbuild/LICENSE.md`

---

## 3. Notes

- Versions of the vendored runtime components:
  three.js 0.160.0, @mapbox/vector-tile 1.3.1, pbf 3.2.1, ieee754 1.2.1
  (sections 1.1–1.4, built into `src/js_TP/tpb.js`); earcut 3.2.4 (1.8),
  proj4 2.23.0 (1.9), geotiff 3.0.5 (1.10). Draco has no recorded version (1.11).
- Full license texts for all dependencies are in the [LICENSES/](LICENSES/)
  directory, one file per package; each section above links to its file.
- `src/js_TP/tpb.js` is built from `src_for_tpb/vendor-entry-full.js`.
- `src_for_tpb/package.json` and the root `package.json` declare
  `"license": "MIT"`, matching the project license.
