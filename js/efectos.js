/* Efectos: partículas reutilizadas, fuego en las plumas, estelas, destellos, sombras y textos.
 * Todo el fuego se suma con mezcla aditiva y se mantiene por debajo de la silueta de los
 * personajes en intensidad: informa (carga, acierto, alcance) sin taparlos.
 */
(function () {
  'use strict';
  const B = window.Brasa, U = B.U;
  const E = (B.Efectos = {});

  // ------------------------------------------------------------ partículas (pool fijo)
  const N = 420;
  const pool = new Array(N);
  for (let i = 0; i < N; i++) pool[i] = { vivo: false };
  let libreIdx = 0;
  E.stats = { activas: 0, picos: 0 };

  function nueva() {
    for (let k = 0; k < N; k++) {
      const i = (libreIdx + k) % N;
      if (!pool[i].vivo) { libreIdx = (i + 1) % N; return pool[i]; }
    }
    // si se llena, recicla la más vieja (índice siguiente)
    const p = pool[libreIdx]; libreIdx = (libreIdx + 1) % N; return p;
  }
  function emitir(o) {
    const p = nueva();
    p.vivo = true; p.t = 0;
    p.tipo = o.tipo; p.spr = o.spr || null;
    p.x = o.x; p.y = o.y; p.vx = o.vx || 0; p.vy = o.vy || 0;
    p.ay = o.ay || 0; p.drag = o.drag || 0;
    p.vida = o.vida; p.s0 = o.s0; p.s1 = o.s1 == null ? o.s0 : o.s1;
    p.rot = o.rot || 0; p.vrot = o.vrot || 0; p.a = o.a == null ? 1 : o.a;
    p.add = o.add !== false; p.col = o.col || null; p.flick = o.flick || 0; p.fase = U.rnd() * 10;
    p.alinear = !!o.alinear; p.suelo = o.suelo || false;
    return p;
  }
  E.emitir = emitir;

  // ------------------------------------------------------------ listas transitorias
  const flashes = [];   // sprites que destellan y se disipan
  const textos = [];
  const estelas = [];
  let sombraAterriza = 0, sombraX = 0;

  E.reset = function () {
    pool.forEach(function (p) { p.vivo = false; });
    flashes.length = 0; textos.length = 0; estelas.length = 0;
  };

  // ------------------------------------------------------------ emisores de juego
  E.polvoPaso = function (x, y, v, sp) {
    const n = 2 + Math.round(sp * 3);
    for (let i = 0; i < n; i++) {
      emitir({ tipo: 'polvo', x: x + U.rr(-14, 14), y: -2, vx: -Math.sign(v || 1) * U.rr(10, 50) * (0.5 + sp) + U.rr(-20, 20), vy: U.rr(-30, -8),
        drag: 3, vida: U.rr(0.35, 0.6), s0: U.rr(5, 8), s1: U.rr(16, 26), a: 0.32 + 0.2 * sp, add: false, col: [120, 92, 66] });
    }
    if (sp > 0.55 && U.rnd() < 0.5) brasaSuelta(x, -10, 0.6);
  };

  function brasaSuelta(x, y, f) {
    emitir({ tipo: 'brasa', spr: 'halo_ambar', x: x, y: y, vx: U.rr(-40, 40), vy: U.rr(-160, -60) * f, ay: -40, drag: 1.2,
      vida: U.rr(0.5, 1.1), s0: U.rr(0.13, 0.22), s1: 0.02, a: 0.95, flick: 18 });
  }

  E.chispaCarga = function (nivel) {
    const pl = B.Gallo.plumasMundo();
    const f = pl[nivel - 1];
    if (!f) return;
    const r = f[0];
    for (let i = 0; i < 6 + nivel * 3; i++) {
      const q = f[Math.floor(U.rnd() * f.length)];
      emitir({ tipo: 'brasa', spr: 'halo_fuego', x: q[0], y: q[1], vx: U.rr(-60, 60), vy: U.rr(-180, -60), ay: -60, drag: 2,
        vida: U.rr(0.35, 0.8), s0: U.rr(0.15, 0.28), s1: 0.02, flick: 20 });
    }
    flashes.push({ spr: 'halo_ambar', x: r[0], y: r[1], t: 0, dur: 0.25, s0: 1.2, s1: 3 + nivel, a: 0.6, rot: 0 });
  };

  E.despegue = function (x, c) {
    for (let i = 0; i < 6 + c * 8; i++) {
      emitir({ tipo: 'polvo', x: x + U.rr(-20, 20), y: -3, vx: U.rr(-160, -30), vy: U.rr(-60, -10), drag: 4,
        vida: U.rr(0.3, 0.55), s0: U.rr(6, 10), s1: U.rr(20, 34), a: 0.4, add: false, col: [128, 96, 68] });
    }
    for (let i = 0; i < 3 + c * 10; i++) brasaSuelta(x + U.rr(-10, 30), -U.rr(5, 40), 1 + c);
    if (c > 0.05) estelas.push({ t: 0, dur: 0.42 + 0.2 * c, c: c });
  };

  E.aterrizaje = function (x, c) {
    sombraAterriza = 1; sombraX = x;
    for (let i = 0; i < 7; i++) {
      emitir({ tipo: 'polvo', x: x + U.rr(-30, 30), y: -3, vx: U.rr(-120, 120), vy: U.rr(-50, -10), drag: 4,
        vida: U.rr(0.35, 0.6), s0: U.rr(6, 10), s1: U.rr(22, 36), a: 0.38, add: false, col: [126, 95, 68] });
    }
    // brasa de aterrizaje: gotas de rescoldo que caen y rebotan
    for (let i = 0; i < 3 + Math.round((c || 0) * 4); i++) {
      emitir({ tipo: 'gota', spr: 'fx_garra_rescoldo', x: x + U.rr(-25, 25), y: -U.rr(40, 90), vx: U.rr(-50, 50), vy: U.rr(-120, 10), ay: 900,
        vida: U.rr(0.35, 0.55), s0: 0.16, s1: 0.06, a: 0.9, suelo: true, alinear: true });
    }
    for (let i = 0; i < 5; i++) brasaSuelta(x + U.rr(-30, 30), -6, 0.7);
  };

  // impacto: destello concentrado, esquirlas direccionales, ceniza que se disipa
  E.impacto = function (o) {
    const f = o.fuerza, x = o.x, y = o.y;
    const cert = o.res === 'certero';
    flashes.push({ spr: 'fx_chispa_nucleo', x: x, y: y, t: 0, dur: 0.16 + 0.08 * f, s0: 0.22 + 0.1 * f, s1: 0.5 + 0.22 * f, a: 1, rot: U.rr(-0.4, 0.4) });
    flashes.push({ spr: 'halo_blanco', x: x, y: y, t: 0, dur: 0.1, s0: 0.9, s1: 2.0 + 0.8 * f, a: cert ? 0.85 : 0.55, rot: 0 });
    flashes.push({ spr: 'halo_fuego', x: x, y: y, t: 0, dur: 0.24 + 0.12 * f, s0: 1.4, s1: 2.6 + 1.4 * f, a: 0.42, rot: 0 });
    if (cert || o.carga > 0.6) flashes.push({ spr: 'fx_chispa_contacto', x: x + 6, y: y, t: 0, dur: 0.28, s0: 0.3, s1: 0.62 + 0.2 * f, a: 0.85, rot: U.rr(-0.3, 0.3) });
    const ns = Math.round(6 + 10 * f);
    for (let i = 0; i < ns; i++) {
      // hacia la derecha (empujadas por la garra) en abanico
      const ang = U.rr(-1.05, 0.7) + (U.rnd() < 0.18 ? Math.PI : 0);
      const v = U.rr(260, 760) * (0.7 + 0.5 * f);
      emitir({ tipo: 'esquirla', spr: 'fx_esquirla_' + (i % 6), x: x, y: y, vx: Math.cos(ang) * v, vy: Math.sin(ang) * v, ay: 700, drag: 2.2,
        vida: U.rr(0.25, 0.5), s0: U.rr(0.12, 0.2), s1: 0.03, alinear: true });
    }
    for (let i = 0; i < 4 + 5 * f; i++) {
      emitir({ tipo: 'ceniza', spr: 'fx_ceniza_' + (i % 6), x: x + U.rr(-10, 10), y: y + U.rr(-10, 10), vx: U.rr(-60, 140), vy: U.rr(-160, 20), ay: 120, drag: 1.6,
        vida: U.rr(0.8, 1.5), s0: U.rr(0.22, 0.36), s1: 0.05, vrot: U.rr(-5, 5), rot: U.rr(0, 6), flick: 9 });
    }
    for (let i = 0; i < 6 + 8 * f; i++) brasaSuelta(x + U.rr(-15, 15), y + U.rr(-10, 10), 1.3);
  };

  E.sobrecarga = function (x, y) {
    flashes.push({ spr: 'halo_turquesa', x: x, y: y, t: 0, dur: 0.6, s0: 2, s1: 11, a: 0.85, rot: 0 });
    flashes.push({ spr: 'fx_chispa_contacto', x: x, y: y, t: 0, dur: 0.45, s0: 0.5, s1: 1.2, a: 0.8, rot: 0.3 });
    for (let i = 0; i < 40; i++) {
      const ang = U.rr(0, Math.PI * 2), v = U.rr(200, 650);
      emitir({ tipo: 'brasa', spr: i % 2 ? 'halo_turquesa' : 'halo_ambar', x: x, y: y, vx: Math.cos(ang) * v, vy: Math.sin(ang) * v - 120, ay: 200, drag: 1.5,
        vida: U.rr(0.6, 1.3), s0: U.rr(0.15, 0.3), s1: 0.02, flick: 12 });
    }
  };

  E.texto = function (t, x, y, col, tam, dur) {
    // evita textos encimados: desplaza hacia arriba si hay uno reciente
    // si ya hay un texto reciente en el mismo sitio, el nuevo sube un poco
    let dy = 0;
    for (let i = 0; i < textos.length; i++) {
      const o = textos[i];
      if (o.t < 0.3 && Math.abs(o.x - x) < 30 && Math.abs(o.y - (y + dy)) < 30) dy -= (tam || 34) * 1.1;
    }
    textos.push({ t: 0, s: t, x: x, y: y + dy, col: col, tam: tam || 34, dur: dur || 0.9 });
    if (textos.length > 6) textos.shift();
  };

  // ------------------------------------------------------------ actualización
  E.update = function (dt) {
    let n = 0;
    for (let i = 0; i < N; i++) {
      const p = pool[i];
      if (!p.vivo) continue;
      p.t += dt;
      if (p.t >= p.vida) { p.vivo = false; continue; }
      n++;
      const dg = Math.exp(-p.drag * dt);
      p.vx *= dg; p.vy = p.vy * dg + p.ay * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.rot += p.vrot * dt;
      if (p.suelo && p.y > -2) { p.y = -2; p.vy *= -0.3; p.vx *= 0.5; }
    }
    E.stats.activas = n;
    E.stats.picos = Math.max(E.stats.picos, n);
    for (let i = flashes.length - 1; i >= 0; i--) { flashes[i].t += dt; if (flashes[i].t >= flashes[i].dur) flashes.splice(i, 1); }
    for (let i = textos.length - 1; i >= 0; i--) { textos[i].t += dt; if (textos[i].t >= textos[i].dur) textos.splice(i, 1); }
    for (let i = estelas.length - 1; i >= 0; i--) { estelas[i].t += dt; if (estelas[i].t >= estelas[i].dur) estelas.splice(i, 1); }
    sombraAterriza = Math.max(0, sombraAterriza - dt * 5);
    // brasas de reposo: el calor del combo y la carga sueltan chispas de las plumas
    const G = B.Gallo.s;
    const fuego = Math.max(G.calor * 0.6, G.estado === 'carga' ? 0.4 + G.carga : 0);
    if (fuego > 0.02 && U.rnd() < dt * (3 + 22 * fuego)) {
      const pl = B.Gallo.plumasMundo();
      const f = pl[Math.floor(U.rnd() * 3)];
      const q = f[Math.floor(U.rr(0.3, 1) * (f.length - 1))];
      brasaSuelta(q[0], q[1], 0.6 + fuego);
    }
  };

  // ------------------------------------------------------------ dibujo
  E.dibujarSombras = function (ctx) {
    const R = B.R, G = B.Gallo;
    const h = G.alturaCentro();
    const pies = G.piesMundo();
    let cx = 0;
    pies.forEach(function (p) { cx += p[0]; });
    cx /= pies.length;
    const c = G.centroMundo();
    // en el aire la sombra sigue al cuerpo, se encoge y aclara con la altura
    const xs = h > 4 ? c[0] - 10 : cx + 8;
    const k = U.clamp(h / 220, 0, 1);
    if (h > 4) R.centrado(ctx, 'sombra_vuelo', xs, 2, 1.9 - 0.7 * k, 0, 0.8 - 0.45 * k);
    else R.centrado(ctx, 'sombra_apoyo', xs, 2, 1.45, 0, 0.85);
    // sombras de contacto de cada pie (oscuras y pequeñas)
    if (h <= 4) pies.forEach(function (p) { if (p[1] > -6) R.centrado(ctx, 'sombra_suave', p[0] + 6, 1, 0.55, 0, 0.55); });
    if (sombraAterriza > 0) R.centrado(ctx, 'sombra_aterrizaje', sombraX + 20, 2, 1.4 + 0.5 * (1 - sombraAterriza), 0, sombraAterriza * 0.8);
  };

  // fuego que recorre las plumas (cinta pintada estirada sobre cada pluma)
  E.dibujarPlumas = function (ctx) {
    const G = B.Gallo, S = G.s, R = B.R;
    const vis = G.ultimaVisual || G.visualActual();
    const pl = G.plumasMundo(vis);
    const t = B.tiempo;
    const calor = S.calor;
    const cargando = S.estado === 'carga';
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 3; k++) {
      const f = S.fuego[k], pts = pl[k];
      // intensidad: fuego activo + brasas del calor del combo
      const latido = 0.85 + 0.15 * Math.sin(t * (cargando ? 14 : 5) + k * 1.7);
      let I = f.i * (f.e > 0 ? 1 : 0) * latido;
      const brasa = calor * 0.5 * (0.7 + 0.3 * U.noise1(t * 3 + k * 5));
      const e = f.e > 0 ? f.e : brasa > 0.02 ? 1 : 0;
      const d = f.d;
      I = Math.max(I, brasa);
      if (I < 0.02 || e <= 0) continue;
      const nSeg = pts.length - 1;
      const cinta = 'fx_cinta_' + k;
      for (let j = 0; j < nSeg; j++) {
        const u0 = j / nSeg, u1 = (j + 1) / nSeg;
        if (u0 >= e || u1 <= d) continue;
        const a0 = Math.max(u0, d), a1 = Math.min(u1, e);
        const q0 = pts[j], q1 = pts[j + 1];
        const fa = (a0 - u0) / (u1 - u0), fb = (a1 - u0) / (u1 - u0);
        const x0 = U.lerp(q0[0], q1[0], fa), y0 = U.lerp(q0[1], q1[1], fa);
        const x1 = U.lerp(q0[0], q1[0], fb), y1 = U.lerp(q0[1], q1[1], fb);
        // más fino hacia la punta, se atenúa en la raíz (escondida bajo las plumas)
        const um = (a0 + a1) / 2;
        const raiz = U.smooth(um / 0.14);
        const ancho = 10 + q0[2] * 1.15;
        R.tramo(ctx, cinta, a0, a1, x0, y0, x1, y1, ancho * 1.6, I * raiz);
        if (j % 2 === 0) R.centrado(ctx, 'halo_fuego', (x0 + x1) / 2, (y0 + y1) / 2, (q0[2] * 2.2 + 16) / 64 * 2.4, 0, 0.16 * I * raiz);
      }
      // frente de ignición: punto brillante que avanza raíz -> punta
      if (f.e > 0 && f.e < 1) {
        const idx = Math.min(nSeg - 1, Math.floor(f.e * nSeg));
        const fr = f.e * nSeg - idx;
        const x = U.lerp(pts[idx][0], pts[idx + 1][0], fr), y = U.lerp(pts[idx][1], pts[idx + 1][1], fr);
        R.centrado(ctx, 'halo_blanco', x, y, 0.55, 0, 0.9);
        R.centrado(ctx, 'halo_ambar', x, y, 1.1, 0, 0.7);
      }
    }
    // reflejo de obsidiana: un destello azul recorre la pluma superior
    if (S.reflejoT < 0) S.reflejoT = cargando && S.nivel >= 3 ? 0.9 : U.rr(3.5, 6.5);
    const rk = 1 - U.clamp(S.reflejoT / 0.9, 0, 1);
    if (S.reflejoT < 0.9 && S.reflejoT > 0) {
      const pts = pl[0];
      const u = U.smooth(rk);
      const idx = Math.min(pts.length - 2, Math.floor(u * (pts.length - 1)));
      const q = pts[idx], q1 = pts[idx + 1];
      const ang = Math.atan2(q1[1] - q[1], q1[0] - q[0]);
      R.centrado(ctx, 'fx_reflejo_obsidiana', q[0], q[1] - q[2] * 0.4, 0.16, ang, 0.55 * Math.sin(Math.PI * rk));
    }
    // carga completa: pulso de las tres plumas
    if (cargando && S.nivel >= 3) {
      const r = pl[1][Math.floor(pl[1].length * 0.5)];
      R.centrado(ctx, 'halo_fuego', r[0], r[1], 3.4 + 0.5 * Math.sin(t * 16), 0, 0.22);
    }
    if (S.destello > 0) {
      const r = pl[1][4];
      R.centrado(ctx, 'halo_ambar', r[0], r[1], 2.5, 0, S.destello * 0.5);
    }
    ctx.restore();
  };

  E.dibujarEstelas = function (ctx) {
    const G = B.Gallo, S = G.s, R = B.R;
    if (!estelas.length) return;
    const p = R.piezas.fx_estela_tres_curvas;
    const c = G.centroMundo();
    const v = S.vel || [1, 0];
    const ang = Math.atan2(v[1], Math.max(60, Math.abs(v[0]))) * 0.6;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < estelas.length; i++) {
      const e = estelas[i];
      const k = e.t / e.dur;
      const a = (k < 0.15 ? k / 0.15 : 1 - U.smooth((k - 0.15) / 0.85)) * (0.45 + 0.55 * e.c);
      ctx.save();
      ctx.translate(c[0] - 40, c[1] + 10);
      ctx.rotate(ang);
      ctx.scale(-0.75 - 0.25 * e.c, 0.75 + 0.2 * e.c);   // espejada: la estela queda detrás
      ctx.globalAlpha = a;
      ctx.drawImage(p.img, p.x, p.y, p.w, p.h, -20, -p.h * 0.85, p.w, p.h);
      ctx.restore();
    }
    ctx.restore();
  };

  E.dibujarParticulas = function (ctx, aditivas) {
    const R = B.R;
    ctx.save();
    ctx.globalCompositeOperation = aditivas ? 'lighter' : 'source-over';
    for (let i = 0; i < N; i++) {
      const p = pool[i];
      if (!p.vivo || p.add !== aditivas) continue;
      const k = p.t / p.vida;
      let a = p.a * (k < 0.12 ? k / 0.12 : 1 - U.smooth((k - 0.12) / 0.88));
      if (p.flick) a *= 0.7 + 0.3 * Math.sin(p.fase + p.t * p.flick);
      const s = U.lerp(p.s0, p.s1, k);
      if (a <= 0.01) continue;
      if (p.spr) {
        const rot = p.alinear ? Math.atan2(p.vy, p.vx) + (p.tipo === 'gota' ? -Math.PI / 2 : 0) : p.rot;
        R.centrado(ctx, p.spr, p.x, p.y, s, rot, a);
      } else if (p.col) {
        ctx.globalAlpha = a;
        ctx.fillStyle = 'rgb(' + p.col[0] + ',' + p.col[1] + ',' + p.col[2] + ')';
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, s, s * 0.55, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  };

  E.dibujarFlashes = function (ctx) {
    const R = B.R;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < flashes.length; i++) {
      const f = flashes[i];
      const k = f.t / f.dur;
      const s = U.lerp(f.s0, f.s1, U.easeOut3(k));
      R.centrado(ctx, f.spr, f.x, f.y, s, f.rot, f.a * (1 - U.smooth(k)));
    }
    ctx.restore();
  };

  // textos en espacio de pantalla (los pasa la escena con su conversión)
  E.dibujarTextos = function (ctx, aPantalla, escala) {
    for (let i = 0; i < textos.length; i++) {
      const t = textos[i];
      const k = t.t / t.dur;
      const p = aPantalla(t.x, t.y - 60 * U.easeOut(k));
      const pop = k < 0.18 ? U.backOut(k / 0.18, 2.4) : 1;
      const a = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
      const tam = Math.max(14, t.tam * escala) * (0.6 + 0.4 * pop);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.font = '800 ' + tam.toFixed(1) + 'px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(3, tam * 0.16);
      ctx.strokeStyle = 'rgba(25,10,4,0.85)';
      ctx.strokeText(t.s, p[0], p[1]);
      ctx.fillStyle = t.col;
      ctx.fillText(t.s, p[0], p[1]);
      ctx.restore();
    }
  };
})();
