# Third-Party Notices

KRB (KOROBOK — 3D map rendering library) is distributed under the MIT License
(see [LICENSE](LICENSE)), Copyright (c) 2026 Danila Dodonov.

This file lists third-party software that is included in, bundled with, or
required to build KRB, together with the copyright notices and license terms
that must accompany redistributions of that software.

---

## 1. Runtime components

### 1.1 three.js — MIT

- Version: 0.160.0 (npm `three`); a build of it is vendored in `src/js_TP/tpb.js`
  (header: `Copyright 2010-2023 Three.js Authors`, SPDX: MIT)
- Copyright © 2010-2023 three.js authors
- Upstream: https://github.com/mrdoob/three.js

```
The MIT License

Copyright © 2010-2023 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### 1.2 @mapbox/vector-tile — BSD-3-Clause

- Version: 1.3.1 (npm); vendored in `src/js_TP/tpb.js`
- Copyright (c) 2014, Mapbox
- Upstream: https://github.com/mapbox/vector-tile-js

```
Copyright (c) 2014, Mapbox

All rights reserved.

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

    * Redistributions of source code must retain the above copyright notice,
      this list of conditions and the following disclaimer.
    * Redistributions in binary form must reproduce the above copyright notice,
      this list of conditions and the following disclaimer in the documentation
      and/or other materials provided with the distribution.
    * Neither the name of Mapbox nor the names of its contributors
      may be used to endorse or promote products derived from this software
      without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR
CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING
NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### 1.3 pbf — BSD-3-Clause

- Version: 3.2.1 (npm); used by the vector-tile code
- Copyright (c) 2017, Mapbox
- Upstream: https://github.com/mapbox/pbf

```
Copyright (c) 2017, Mapbox
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this
  list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.

* Neither the name of pbf nor the names of its
  contributors may be used to endorse or promote products derived from
  this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### 1.4 ieee754 — BSD-3-Clause

- Version: 1.2.1 (npm, transitive of pbf); also embedded in `src/js_TP/tpb.js`
- Copyright 2008 Fair Oaks Labs, Inc. (package author: Feross Aboukhadijeh)
- Upstream: https://github.com/feross/ieee754

```
Copyright 2008 Fair Oaks Labs, Inc.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### 1.5 @mapbox/point-geometry — ISC

- Version: 0.1.0 (npm, transitive of vector-tile)
- Copyright (c) 2015, Mapbox

```
Copyright (c) 2015, Mapbox

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### 1.6 protocol-buffers-schema, resolve-protobuf-schema — MIT

- protocol-buffers-schema 3.6.1 — Copyright (c) Mathias Buus
- resolve-protobuf-schema 2.1.0 — Copyright (c) Mathias Buus (@mafintosh)
- Used transitively through pbf. Their MIT license texts are identical in form
  to section 1.1 above; the copyright line is as stated here.

### 1.7 cdt2d — MIT

- Version: 1.0.0 (npm); a copy is vendored in `src/js_TP/cdt2d.js`
- Copyright (c) 2015 Mikola Lysenko
- Upstream: https://github.com/mikolalysenko/cdt2d

```
The MIT License (MIT)

Copyright (c) 2015 Mikola Lysenko

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

The npm dependencies of cdt2d (binary-search-bounds, robust-in-sphere,
robust-orientation, robust-scale, robust-subtract, robust-sum, two-product,
two-sum) are all MIT, Copyright (c) Mikola Lysenko, with the same license text
as above.

### 1.8 earcut — ISC

- Vendored in `src/js_TP/earcut.js` (upstream: mapbox/earcut)
- Copyright (c) 2016, Mapbox
- Upstream version and exact license text: see https://github.com/mapbox/earcut/blob/master/LICENSE

### 1.9 proj4 — MIT

- Vendored in `src/js_TP/proj4.js` (upstream: proj4js/proj4js)
- Copyright (c) proj4js contributors
- Upstream version and exact license text: see https://github.com/proj4js/proj4js/blob/master/LICENSE.md

### 1.10 geotiff.js — MIT (with bundled components)

- Vendored in `src/js_TP/geotiff.bundle.js` and `src/js_TP/geotiff.worker.js`
  (upstream: geotiffjs/geotiff.js)
- Copyright (c) geotiff.js contributors (MIT)
- The bundle includes **pako 2.2.0** (MIT AND Zlib; Copyright (C) 2014-2017
  Vitaly Puzrin and Andrei Tuputcyn, Copyright (C) 2016-2018 Vitaly Puzrin)
- The bundle also includes code marked
  `Copyright 2015-2021 Esri. Licensed under the Apache License, Version 2.0`.
  The full Apache-2.0 text is reproduced in section 2.1.
- Upstream version and exact license text: see https://github.com/geotiffjs/geotiff.js/blob/master/LICENSE

### 1.11 Google Draco decoder/encoder — Apache-2.0

- Vendored in `src/js_TP/draco/` (draco_decoder.js/.wasm, draco_encoder.js,
  draco_wasm_wrapper.js)
- Copyright Google LLC. Licensed under the Apache License, Version 2.0.
- Upstream: https://github.com/google/draco
- The full Apache-2.0 text is reproduced in section 2.1.

---

## 2. Build-time / development tools (not shipped in the runtime bundle)

### 2.1 Apache License 2.0 — full text

Used by: TypeScript (build), Google Draco (runtime, vendored), Esri code
(runtime, inside geotiff.js bundle).

- TypeScript 5.9.3 — Copyright (c) Microsoft Corporation (`LICENSE.txt` in the
  npm package). Upstream: https://github.com/microsoft/TypeScript
- Google Draco — Copyright Google LLC
- Esri — Copyright 2015-2021 Esri

The complete Apache License, Version 2.0 is available at
http://www.apache.org/licenses/LICENSE-2.0 and is reproduced in the
`LICENSE.txt` file of the TypeScript npm package.

### 2.2 esbuild — MIT

- Versions: 0.25.12 (root), 0.28.1 (src_for_tpb)
- Copyright (c) 2020 Evan Wallace
- Upstream: https://github.com/evanw/esbuild

---

## 3. Notes

- Versions of vendored components (proj4, earcut, geotiff.js, the three.js
  build inside `tpb.js`) are not all recorded in the vendored files. Verify
  them against the upstream repositories before a release.
- The `src_for_tpb/package.json` manifest declares `"license": "ISC"`. KRB
  itself is MIT; that field should be corrected to MIT.
