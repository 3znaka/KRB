// Ручная разметка совмещения кружков и черт векторных знаков. Данные — symbols-review-data.js.
const CIRC = (f) => [6, 7, 64, 65].includes(f.chain);
const root = document.getElementById('root');

window.SYMBOLS.forEach((s, idx) => {
  const wrap = document.createElement('div');
  wrap.className = 'sym';

  const left = document.createElement('div');
  left.innerHTML = '<b>' + (idx + 1) + '. ' + s.file + ' ' + s.code + '</b><br>' + s.name + '<br>';
  const cv = document.createElement('canvas');
  cv.width = 360; cv.height = 360;
  left.appendChild(cv);

  const ctl = document.createElement('div');
  ctl.className = 'ctl';
  ctl.innerHTML =
    '<label>Сдвиг кружков X: <span class="vx">0</span></label>' +
    '<input class="dx" type="range" min="-12000" max="12000" step="50" value="0">' +
    '<label>Сдвиг кружков Y: <span class="vy">0</span></label>' +
    '<input class="dy" type="range" min="-12000" max="12000" step="50" value="0">' +
    '<label>Масштаб: <span class="vs">0.01</span></label>' +
    '<input class="sc" type="range" min="0.002" max="0.03" step="0.0005" value="0.01">' +
    '<pre class="info"></pre>' +
    '<div class="out"></div>';

  wrap.appendChild(left);
  wrap.appendChild(ctl);
  root.appendChild(wrap);

  const ctx = cv.getContext('2d');
  const dxS = ctl.querySelector('.dx');
  const dyS = ctl.querySelector('.dy');
  const scS = ctl.querySelector('.sc');
  const info = ctl.querySelector('.info');
  const out = ctl.querySelector('.out');

  function draw() {
    const dx = +dxS.value, dy = +dyS.value, sc = +scS.value;
    ctl.querySelector('.vx').textContent = dx;
    ctl.querySelector('.vy').textContent = dy;
    ctl.querySelector('.vs').textContent = sc;
    ctx.clearRect(0, 0, cv.width, cv.height);

    const ox = cv.width / 2, oy = cv.height / 2;
    const T = (x, y) => [ox + x * sc, oy + y * sc];

    // Черты — синим, в координатах файла.
    ctx.strokeStyle = '#1f78a0';
    ctx.fillStyle = '#1f78a0';
    ctx.lineWidth = 2;
    for (const f of s.fragments) {
      if (CIRC(f)) continue;
      ctx.beginPath();
      f.pts.forEach(function (p, k) {
        const q = T(p[0], p[1]);
        if (k) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]);
      });
      if (f.chain === 0) { ctx.closePath(); ctx.fill(); }
      ctx.stroke();
    }

    // Кружки — красным, центр сдвигается слайдерами, радиусы без изменений.
    ctx.strokeStyle = '#c0392b';
    ctx.lineWidth = 1.5;
    for (const f of s.fragments) {
      if (!CIRC(f) || f.pts.length < 2) continue;
      const c = f.pts[0], r = f.pts[1];
      const q = T(c[0] + dx, c[1] + dy);
      ctx.beginPath();
      ctx.ellipse(q[0], q[1], Math.max(0.5, Math.abs(r[0]) * sc), Math.max(0.5, Math.abs(r[1]) * sc), 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = '#000';
    ctx.fillRect(ox - 2, oy - 2, 4, 4);

    info.textContent =
      'привязка (x,y): ' + JSON.stringify([s.anchor[1], s.anchor[0]]) + '  (в файле: ' + JSON.stringify(s.anchor) + ')\n' +
      'первый кружок (в файле): ' + JSON.stringify(s.circleCentre) + '\n' +
      'base: ' + s.base + ', maxGabarit: ' + s.maxGabarit + ', chain7: ' + s.hasChain7;
    out.textContent = 'ИТОГ: сдвиг кружков (' + dx + ', ' + dy + ')';
  }

  dxS.addEventListener('input', draw);
  dyS.addEventListener('input', draw);
  scS.addEventListener('input', draw);
  draw();
});
