/* Escena: lienzo y resolución, cámara (encuadre, sacudida), fondo, HUD y controles táctiles.
 * El mundo se dibuja con una sola matriz cámara; el HUD y los controles en píxeles CSS.
 */
(function () {
  'use strict';
  const B = window.Brasa, U = B.U, CFG = B.CFG;
  const Es = (B.Escena = {});

  let cv, ctx, W = 1, H = 1, rs = 1, fondo = null, fondoCtx = null;
  const cam = { x: -260, esc: 0.6, escObj: 0.6, sueloY: 400, trauma: 0, zoom: 1, zoomV: 0, punch: 0, sx: 0, sy: 0 };
  Es.cam = cam;
  Es.rsMax = Math.min(window.devicePixelRatio || 1, 2);
  Es.rs = Es.rsMax;

  Es.init = function (canvas) {
    cv = canvas;
    ctx = cv.getContext('2d', { alpha: false, desynchronized: true });
    Es.ctx = ctx;
    addEventListener('resize', ajustar);
    if (window.visualViewport) visualViewport.addEventListener('resize', ajustar);
    ajustar();
  };

  function ajustar() {
    const r = cv.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
    aplicarResolucion();
    calcularZonas();
    fondo = null;
    Es.W = W; Es.H = H;
  }
  Es.ajustar = ajustar;
  function aplicarResolucion() {
    rs = Es.rs;
    cv.width = Math.round(W * rs); cv.height = Math.round(H * rs);
  }
  // escalado dinámico de resolución si el rendimiento cae
  Es.cambiarResolucion = function (nuevo) {
    nuevo = U.clamp(nuevo, 1, Es.rsMax);
    if (Math.abs(nuevo - Es.rs) < 0.05) return;
    Es.rs = nuevo; aplicarResolucion(); fondo = null;
  };

  // ------------------------------------------------------------ disposición
  const L = (Es.layout = {});
  // márgenes seguros del sistema (muescas, barra de gestos, barras de la app que
  // se dibujan encima): los da CSS con env(safe-area-inset-*)
  function zonasSeguras() {
    try {
      const cs = getComputedStyle(document.documentElement);
      return ['t', 'r', 'b', 'l'].map(function (k) { return parseFloat(cs.getPropertyValue('--sa-' + k)) || 0; });
    } catch (_) { return [0, 0, 0, 0]; }
  }

  function calcularZonas() {
    const vertical = H > W * 1.05;
    const m = Math.min(W, H);
    const sa = zonasSeguras();
    L.sa = sa;
    L.vertical = vertical;
    L.rMov = U.clamp(m * (vertical ? 0.105 : 0.115), 38, 72);
    L.rGarra = U.clamp(m * (vertical ? 0.15 : 0.16), 52, 100);
    const pad = Math.max(18, m * 0.045);
    // márgenes seguros (muescas / barra de gestos)
    const sb = (vertical ? Math.max(pad, H * 0.03) : pad) + sa[2];
    const pl = pad + sa[3], pr = pad + sa[1], pt = pad + sa[0];
    L.movY = H - sb - L.rMov;
    L.izqX = pl + L.rMov;
    L.derX = L.izqX + L.rMov * 2 + Math.max(14, m * 0.03);
    L.garraX = W - pr - L.rGarra;
    L.garraY = H - sb - L.rGarra;
    const B_In = B.In.zonas;
    B_In.mover = { x1: Math.min(W * 0.5, L.derX + L.rMov * 1.9), y0: vertical ? H * 0.5 : H * 0.38, medio: (L.izqX + L.derX) / 2 };
    B_In.garra = { x0: Math.max(W * 0.55, L.garraX - L.rGarra * 2.0), y0: vertical ? H * 0.5 : H * 0.3 };
    const rb = U.clamp(m * 0.045, 18, 26);
    L.rBoton = rb;
    L.botones = [
      { id: 'pausa', x: W - pr - rb, y: pt + rb, r: rb + 6, accion: function () { B.Juego.alternarPausa(); } },
      { id: 'sonido', x: W - pr - rb * 3.4, y: pt + rb, r: rb + 6, accion: function () { B.Audio.alternar(); } },
      { id: 'pantalla', x: W - pr - rb * 5.8, y: pt + rb, r: rb + 6, accion: pantallaCompleta },
    ];
    if (!(document.fullscreenEnabled || document.webkitFullscreenEnabled)) L.botones.pop();
    B_In.botones = L.botones;
    cam.sueloFrac = vertical ? CFG.camara.sueloFracVert : CFG.camara.sueloFrac;
  }

  function pantallaCompleta() {
    const d = document, el = d.documentElement;
    const activo = d.fullscreenElement || d.webkitFullscreenElement;
    try {
      if (activo) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
      else {
        const p = (el.requestFullscreen || el.webkitRequestFullscreen).call(el, { navigationUI: 'hide' });
        if (p && p.then) p.then(function () { if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(function () {}); }).catch(function () {});
      }
    } catch (_) { /* sin pantalla completa */ }
  }

  // ------------------------------------------------------------ cámara
  Es.sacudir = function (t) { cam.trauma = Math.min(1, cam.trauma + t); };
  Es.golpeZoom = function (z) { cam.punch = Math.max(cam.punch, z); };

  Es.actualizarCamara = function (dt, inmediato) {
    const G = B.Gallo;
    const izq = G.s.Xcam - 340;
    const der = 190;
    const span = der - izq;
    const ancho = U.clamp(span + 120, CFG.camara.anchoMin, CFG.camara.anchoMax);
    // límite vertical: suelo -> por encima del casco y del salto
    const alto = 600;
    cam.escObj = Math.min(W / ancho, (H * cam.sueloFrac) / alto);
    const cx = (izq + der) / 2;
    if (inmediato) { cam.esc = cam.escObj; cam.x = cx; }
    cam.esc = U.expDecay(cam.esc, cam.escObj, 2.2, dt);
    cam.x = U.expDecay(cam.x, cx, 3, dt);
    // zoom leve al cargar y al golpear
    const cargando = G.s.estado === 'carga' ? G.s.carga : 0;
    const zObj = 1 + 0.035 * cargando;
    cam.zoom = U.expDecay(cam.zoom, zObj, 4, dt);
    cam.punch = Math.max(0, cam.punch - dt * 0.35);
    cam.trauma = Math.max(0, cam.trauma - dt * 1.7);
    const sh = cam.trauma * cam.trauma;
    const tt = B.tiempoReal || 0;
    cam.sx = sh * 13 * U.noise1(tt * 31 + 7);
    cam.sy = sh * 9 * U.noise1(tt * 29 + 51);
    cam.sueloY = H * cam.sueloFrac;
  };

  function matrizMundo() {
    const e = cam.esc * cam.zoom * (1 + cam.punch);
    // el foco del zoom es el punto medio entre gallo y maniquí
    return { e: e, ox: W / 2 - cam.x * e + cam.sx, oy: cam.sueloY + cam.sy };
  }
  Es.aPantalla = function (x, y) {
    const m = matrizMundo();
    return [m.ox + x * m.e, m.oy + y * m.e];
  };

  // ------------------------------------------------------------ fondo
  function generarFondo() {
    fondo = document.createElement('canvas');
    fondo.width = cv.width; fondo.height = cv.height;
    const g = (fondoCtx = fondo.getContext('2d'));
    g.setTransform(rs, 0, 0, rs, 0, 0);
    const sy = H * cam.sueloFrac;
    const cielo = g.createLinearGradient(0, 0, 0, sy);
    cielo.addColorStop(0, '#120c14');
    cielo.addColorStop(0.55, '#2a1719');
    cielo.addColorStop(0.86, '#57281a');
    cielo.addColorStop(1, '#7c3a1c');
    g.fillStyle = cielo; g.fillRect(0, 0, W, sy + 2);
    // brillo del horizonte
    const hz = g.createRadialGradient(W * 0.55, sy, 0, W * 0.55, sy, Math.max(W, H) * 0.7);
    hz.addColorStop(0, 'rgba(255,140,60,0.35)');
    hz.addColorStop(0.4, 'rgba(200,80,30,0.12)');
    hz.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = hz; g.fillRect(0, 0, W, sy);
    // colinas lejanas (dos capas)
    U.seed(77);
    [[0.18, '#1b1013', 0.32], [0.1, '#24130f', 0.2]].forEach(function (cap, ci) {
      g.fillStyle = cap[1];
      g.beginPath(); g.moveTo(0, sy);
      for (let x = 0; x <= W + 8; x += 8) {
        const n = U.noise1(x * 0.006 + ci * 13) * 0.6 + U.noise1(x * 0.017 + ci * 5) * 0.3;
        g.lineTo(x, sy - H * cap[2] * (0.55 + 0.45 * n));
      }
      g.lineTo(W, sy); g.closePath(); g.fill();
    });
    // suelo de tierra apisonada
    const tierra = g.createLinearGradient(0, sy, 0, H);
    tierra.addColorStop(0, '#4a2f1f');
    tierra.addColorStop(0.25, '#36231a');
    tierra.addColorStop(1, '#160e0b');
    g.fillStyle = tierra; g.fillRect(0, sy, W, H - sy);
    // charco de luz cálida donde ocurre la acción
    const luz = g.createRadialGradient(W * 0.5, sy + 6, 0, W * 0.5, sy + 6, W * 0.55);
    luz.addColorStop(0, 'rgba(255,170,90,0.22)');
    luz.addColorStop(1, 'rgba(255,170,90,0)');
    g.save(); g.translate(0, sy); g.scale(1, 0.22); g.translate(0, -sy);
    g.fillStyle = luz; g.fillRect(0, sy - W, W, W * 2); g.restore();
    // viñeta
    const vi = g.createRadialGradient(W / 2, H * 0.55, Math.min(W, H) * 0.3, W / 2, H * 0.55, Math.max(W, H) * 0.8);
    vi.addColorStop(0, 'rgba(0,0,0,0)'); vi.addColorStop(1, 'rgba(0,0,0,0.5)');
    g.fillStyle = vi; g.fillRect(0, 0, W, H);
  }

  // detalles del suelo en coordenadas del mundo (se mueven con la cámara)
  const piedras = [];
  (function () {
    U.seed(4242);
    for (let i = 0; i < 70; i++) piedras.push({ x: U.rr(-1700, 900), y: U.rr(4, 120), r: U.rr(2, 6), c: U.rr(0, 1) });
  })();

  // ------------------------------------------------------------ dibujo
  Es.dibujar = function () {
    if (!fondo || fondo.width !== cv.width) generarFondo();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.drawImage(fondo, 0, 0);
    const m = matrizMundo();
    ctx.setTransform(rs * m.e, 0, 0, rs * m.e, rs * m.ox, rs * m.oy);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    // línea del suelo y piedritas
    ctx.fillStyle = 'rgba(20,10,6,0.35)';
    for (let i = 0; i < piedras.length; i++) {
      const p = piedras[i];
      ctx.beginPath(); ctx.ellipse(p.x, p.y * (1 + p.y / 200), p.r * 1.6, p.r * 0.6, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,190,120,0.06)';
    ctx.fillRect(-3000, -1, 6000, 3);

    const G = B.Gallo, D = B.Maniqui, E = B.Efectos;
    E.dibujarSombras(ctx);
    E.dibujarParticulas(ctx, false);       // polvo (mezcla normal)
    E.dibujarEstelas(ctx);
    D.dibujar(ctx);
    G.dibujar(ctx);
    E.dibujarPlumas(ctx);
    D.dibujarLuces(ctx);
    E.dibujarParticulas(ctx, true);
    E.dibujarFlashes(ctx);
    // HUD en píxeles CSS
    ctx.setTransform(rs, 0, 0, rs, 0, 0);
    E.dibujarTextos(ctx, function (x, y) { return Es.aPantalla(x, y); }, U.clamp(m.e * 1.4, 0.55, 1.15));
    dibujarHUD();
    dibujarControles();
    if (B.Juego.pausado) dibujarPausa();
  };

  function txt(s, x, y, tam, col, al, peso) {
    ctx.font = (peso || 800) + ' ' + tam + 'px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = al || 'left';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = Math.max(2, tam * 0.14);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(20,8,4,0.7)';
    ctx.strokeText(s, x, y);
    ctx.fillStyle = col;
    ctx.fillText(s, x, y);
  }

  function dibujarHUD() {
    const J = B.Juego, m = Math.min(W, H);
    const sa = L.sa || [0, 0, 0, 0];
    const pad = Math.max(14, m * 0.035) + sa[3], padT = Math.max(14, m * 0.035) + sa[0];
    const t1 = U.clamp(m * 0.07, 22, 40);
    const pop = 1 + 0.25 * J.popPuntos;
    ctx.save();
    ctx.translate(pad, padT + t1 * 0.6);
    ctx.scale(pop, pop);
    txt(String(J.puntos), 0, 0, Math.round(t1), '#ffe2b0');
    ctx.restore();
    const t2 = Math.round(t1 * 0.48);
    let y = padT + t1 * 1.35;
    if (J.combo > 1) {
      const c = Math.min(1, J.combo / 10);
      txt('x' + J.combo + ' combo', pad, y, t2 + 2, 'rgb(255,' + Math.round(200 - 120 * c) + ',' + Math.round(110 - 90 * c) + ')');
      y += t2 * 1.25;
    }
    // barra de energía del maniquí (venas)
    const bw = Math.min(150, m * 0.3), bh = Math.max(5, t2 * 0.34);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(pad, y - bh / 2, bw, bh);
    const en = B.Maniqui.s.energia;
    const gr = ctx.createLinearGradient(pad, 0, pad + bw, 0);
    gr.addColorStop(0, '#ff8a2a'); gr.addColorStop(1, '#5ff2dc');
    ctx.fillStyle = gr;
    ctx.fillRect(pad, y - bh / 2, bw * en, bh);
    y += t2 * 1.1;
    txt('récord ' + J.record, pad, y, Math.round(t2 * 0.85), 'rgba(255,226,176,0.65)', 'left', 600);
    // botones del HUD
    L.botones.forEach(function (b) {
      ctx.save();
      ctx.globalAlpha = 0.75;
      ctx.fillStyle = 'rgba(20,10,8,0.45)';
      ctx.beginPath(); ctx.arc(b.x, b.y, L.rBoton, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,220,170,0.5)'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.fillStyle = '#ffe2b0'; ctx.strokeStyle = '#ffe2b0';
      const r = L.rBoton * 0.45;
      if (b.id === 'pausa') {
        if (J.pausado) { ctx.beginPath(); ctx.moveTo(b.x - r * 0.6, b.y - r); ctx.lineTo(b.x + r, b.y); ctx.lineTo(b.x - r * 0.6, b.y + r); ctx.closePath(); ctx.fill(); }
        else { ctx.fillRect(b.x - r * 0.75, b.y - r, r * 0.5, r * 2); ctx.fillRect(b.x + r * 0.25, b.y - r, r * 0.5, r * 2); }
      } else if (b.id === 'sonido') {
        const md = B.Audio.modo();
        ctx.beginPath();
        ctx.moveTo(b.x - r, b.y - r * 0.4); ctx.lineTo(b.x - r * 0.4, b.y - r * 0.4); ctx.lineTo(b.x + r * 0.2, b.y - r);
        ctx.lineTo(b.x + r * 0.2, b.y + r); ctx.lineTo(b.x - r * 0.4, b.y + r * 0.4); ctx.lineTo(b.x - r, b.y + r * 0.4); ctx.closePath(); ctx.fill();
        ctx.lineWidth = 2;
        if (md === 'nada') { ctx.beginPath(); ctx.moveTo(b.x + r * 0.5, b.y - r * 0.5); ctx.lineTo(b.x + r * 1.1, b.y + r * 0.5); ctx.moveTo(b.x + r * 1.1, b.y - r * 0.5); ctx.lineTo(b.x + r * 0.5, b.y + r * 0.5); ctx.stroke(); }
        else { ctx.beginPath(); ctx.arc(b.x + r * 0.2, b.y, r * 0.7, -0.8, 0.8); ctx.stroke(); if (md === 'todo') { ctx.beginPath(); ctx.arc(b.x + r * 0.2, b.y, r * 1.15, -0.8, 0.8); ctx.stroke(); } }
      } else if (b.id === 'pantalla') {
        ctx.lineWidth = 2;
        const q = r * 0.95;
        [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(function (s) {
          ctx.beginPath(); ctx.moveTo(b.x + s[0] * q, b.y + s[1] * q * 0.4); ctx.lineTo(b.x + s[0] * q, b.y + s[1] * q); ctx.lineTo(b.x + s[0] * q * 0.4, b.y + s[1] * q); ctx.stroke();
        });
      }
      ctx.restore();
    });
  }

  function circulo(x, y, r, on, color) {
    ctx.save();
    ctx.globalAlpha = 0.5 + 0.35 * on;
    const g = ctx.createRadialGradient(x, y - r * 0.3, r * 0.1, x, y, r);
    g.addColorStop(0, 'rgba(70,40,28,' + (0.55 + 0.25 * on) + ')');
    g.addColorStop(1, 'rgba(25,12,9,' + (0.5 + 0.2 * on) + ')');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r * (1 - 0.05 * on), 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 2 + 1.5 * on;
    ctx.strokeStyle = color || 'rgba(255,214,160,' + (0.45 + 0.4 * on) + ')';
    ctx.stroke();
    ctx.restore();
  }

  function dibujarControles() {
    const v = B.In.visual;
    const In = B.In;
    // ◀ ▶
    [['izq', L.izqX, -1], ['der', L.derX, 1]].forEach(function (b) {
      const on = v[b[0]];
      circulo(b[1], L.movY, L.rMov, on);
      const r = L.rMov * 0.36;
      ctx.save();
      ctx.globalAlpha = 0.75 + 0.25 * on;
      ctx.fillStyle = '#ffe2b0';
      ctx.beginPath();
      ctx.moveTo(b[1] + b[2] * r, L.movY);
      ctx.lineTo(b[1] - b[2] * r * 0.7, L.movY - r);
      ctx.lineTo(b[1] - b[2] * r * 0.7, L.movY + r);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    });
    // garra con anillo de carga
    const G = B.Gallo.s;
    const on = v.garra;
    const x = L.garraX, y = L.garraY, r = L.rGarra;
    circulo(x, y, r, on, 'rgba(255,170,90,' + (0.5 + 0.4 * on) + ')');
    const c = G.estado === 'carga' ? G.carga : 0;
    if (c > 0) {
      ctx.save();
      ctx.lineWidth = Math.max(4, r * 0.09);
      ctx.lineCap = 'round';
      ctx.strokeStyle = c >= 1 ? 'rgba(255,240,200,0.95)' : 'rgba(255,140,50,0.95)';
      ctx.beginPath(); ctx.arc(x, y, r * 0.88, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * c); ctx.stroke();
      for (let i = 1; i <= 3; i++) {
        const a = -Math.PI / 2 + Math.PI * 2 * (B.CFG.atq.cargaTiempo[i - 1] / B.CFG.atq.cargaTiempo[2]);
        ctx.fillStyle = G.nivel >= i ? '#fff1c8' : 'rgba(255,200,140,0.45)';
        ctx.beginPath(); ctx.arc(x + Math.cos(a) * r * 0.88, y + Math.sin(a) * r * 0.88, Math.max(3, r * 0.06), 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }
    // icono: tres zarpazos curvos
    ctx.save();
    ctx.globalAlpha = 0.8 + 0.2 * on;
    ctx.strokeStyle = '#ffd9a8';
    ctx.lineWidth = Math.max(3, r * 0.075);
    ctx.lineCap = 'round';
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.moveTo(x - r * 0.3 + i * r * 0.2, y + r * 0.32);
      ctx.quadraticCurveTo(x + i * r * 0.22, y - r * 0.05, x + r * 0.32 + i * r * 0.16, y - r * 0.34);
      ctx.stroke();
    }
    ctx.restore();
    // marcas de dedo activas (ayuda a ver la multitáctil sin estorbar)
    In.punteros.forEach(function (p) {
      ctx.save(); ctx.globalAlpha = 0.18; ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(p.x, p.y, 16, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    });
  }

  function dibujarPausa() {
    ctx.save();
    ctx.fillStyle = 'rgba(10,5,4,0.55)';
    ctx.fillRect(0, 0, W, H);
    const t = U.clamp(Math.min(W, H) * 0.09, 26, 48);
    txt('Pausa', W / 2, H / 2 - t * 0.4, Math.round(t), '#ffe2b0', 'center');
    txt('toca para seguir', W / 2, H / 2 + t * 0.6, Math.round(t * 0.42), 'rgba(255,226,176,0.8)', 'center', 600);
    ctx.restore();
  }
})();
