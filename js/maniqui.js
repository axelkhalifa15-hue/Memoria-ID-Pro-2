/* Maniquí rúnico: física de balanceo, capas (base fija, poste+torso, casco), runas y venas.
 *
 * El torso gira alrededor de la base del poste como un muelle amortiguado; el casco
 * tiene su propio muelle (llega tarde y rebota). Los fotogramas 'reaccion' y
 * 'recuperacion' se funden según la fase del balanceo para dar la torsión del arte.
 */
(function () {
  'use strict';
  const B = window.Brasa, U = B.U, CFG = B.CFG;
  const D = (B.Maniqui = {});

  let I, Md, K;                 // info del manifiesto, matriz base (px originales -> mundo), escala
  const s = (D.s = {
    th: 0, w: 0, phi: 0, wphi: 0, energia: 0, sobrecarga: 0,
    venas: [], luz: 0, luzX: 0, luzY: 0, runaPulso: 0, runaLock: 0, runaVis: 0, runaSep: 80,
    giroT: 0, ultimoGolpe: -9, crujido: 0,
  });
  let w0, z0, wh, zh;

  D.init = function () {
    I = B.R.man.dummy.info;
    K = I.world_per_px;
    Md = B.Gallo.mk(I.post_cx, I.ground_y, 0, 0, 0, K, K);
    w0 = 2 * Math.PI * CFG.maniqui.frec; z0 = CFG.maniqui.amort;
    wh = 2 * Math.PI * CFG.maniqui.cascoFrec; zh = CFG.maniqui.cascoAmort;
    D.reset();
  };
  D.reset = function () {
    s.th = 0; s.w = 0; s.phi = 0; s.wphi = 0; s.energia = 0; s.venas.length = 0; s.luz = 0;
  };

  // px originales -> mundo con el giro del torso
  function matTorso(th) { return mul(Md, rot(I.post_cx, I.base_top, th)); }
  function rot(px, py, a) { return B.Gallo.mk(px, py, px, py, a, 1, 1); }
  function mul(m, n) {
    return { a: m.a * n.a + m.c * n.b, b: m.b * n.a + m.d * n.b, c: m.a * n.c + m.c * n.d, d: m.b * n.c + m.d * n.d, e: m.a * n.e + m.c * n.f + m.e, f: m.b * n.e + m.d * n.f + m.f };
  }
  const ap = (m, x, y) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];

  // punto de impacto: borde frontal del pecho, junto al diamante rúnico
  const OBJ_PX = () => [I.diamond[0] - 14, I.diamond[1] + 12];

  // ángulo previsto dentro de t segundos (integración rápida del muelle)
  function prever(t) {
    let th = s.th, w = s.w;
    const h = 1 / 240, n = Math.ceil(t / h);
    for (let i = 0; i < n; i++) { const a = -w0 * w0 * th - 2 * z0 * w0 * w; w += a * h; th += w * h; }
    return { th: th, w: w };
  }

  D.objetivo = function (t) {
    const p = t > 0 ? prever(t) : s;
    const o = OBJ_PX();
    return ap(matTorso(p.th), o[0], o[1]);
  };
  D.diamante = function () { return ap(matTorso(s.th), I.diamond[0], I.diamond[1]); };
  // frente del maniquí a la altura de la cabeza del gallo (para el muro)
  D.frenteX = function () {
    const m = matTorso(s.th);
    return ap(m, 378, 420)[0];
  };
  // velocidad (normalizada) con que el frente vuelve hacia el gallo
  D.velocidadHacia = function (t) {
    const p = t > 0 ? prever(t) : s;
    const brazo = (I.base_top - 420) * K;      // u entre el pivote y la altura del pecho
    return (-p.w * brazo) / 160;
  };

  // golpe recibido: impulso angular, casco que latiguea, venas y luz
  D.golpe = function (o) {
    const f = o.fuerza;
    s.w += 1.6 * f + (o.contra ? 0.4 : 0);
    s.wphi += -2.6 * f;
    s.luz = Math.min(1.4, 0.7 + 0.5 * f);
    s.luzX = o.x; s.luzY = o.y;
    s.runaPulso = 1;
    s.ultimoGolpe = B.tiempo;
    s.crujido = f;
    // venas: nacen en el punto de impacto (en coordenadas del torso)
    const inv = invertir(matTorso(s.th));
    const lp = ap(inv, o.x, o.y);
    if (s.venas.length >= 3) s.venas.shift();
    s.venas.push({ x: lp[0], y: lp[1], t: 0, f: f, dur: 0.9 + 0.5 * f });
    const ganancia = { certero: 0.15, bueno: 0.1, rozado: 0.055, ahogado: 0.06 }[o.res] * (1 + 0.7 * o.carga) * (o.contra ? 1.3 : 1);
    s.energia = Math.min(1, s.energia + ganancia);
    if (s.energia >= 1) {
      s.energia = 0;
      s.sobrecarga = 1;
      s.w += 2.2;
      B.evento('sobrecarga', {});
      if (B.Juego) B.Juego.sobrecarga();
    }
  };
  function invertir(m) {
    const det = m.a * m.d - m.b * m.c;
    return { a: m.d / det, b: -m.b / det, c: -m.c / det, d: m.a / det, e: (m.c * m.f - m.d * m.e) / det, f: (m.b * m.e - m.a * m.f) / det };
  }

  D.update = function (dt) {
    // balanceo (semi-implícito); topes suaves
    const a = -w0 * w0 * s.th - 2 * z0 * w0 * s.w;
    s.w += a * dt; s.th += s.w * dt;
    if (s.th > 0.32) { s.th = 0.32; s.w = Math.min(s.w, 0) - Math.abs(s.w) * 0.3; }
    if (s.th < -0.16) { s.th = -0.16; s.w = Math.max(s.w, 0) + Math.abs(s.w) * 0.3; }
    // casco: arrastrado por la aceleración del torso
    const ah = -wh * wh * s.phi - 2 * zh * wh * s.wphi - a * 0.55;
    s.wphi += ah * dt; s.phi += s.wphi * dt;
    s.phi = U.clamp(s.phi, -0.22, 0.22);
    s.luz = Math.max(0, s.luz - dt * 3.4);
    s.runaPulso = Math.max(0, s.runaPulso - dt * 2.2);
    s.sobrecarga = Math.max(0, s.sobrecarga - dt * 0.8);
    for (let i = s.venas.length - 1; i >= 0; i--) { s.venas[i].t += dt; if (s.venas[i].t > s.venas[i].dur) s.venas.splice(i, 1); }
    // crujido de la madera al volver con fuerza
    if (s.crujido > 0.4 && s.w < -1.2) { if (B.Audio) B.Audio.crujido(s.crujido); s.crujido = 0; }
    // runa de proximidad
    const G = B.Gallo;
    const c = G.s.estado === 'carga' ? G.s.carga : 0;
    const visibleEstado = G.s.estado === 'libre' || G.s.estado === 'carga' || G.s.estado === 'prep' || G.s.estado === 'recupera' || G.s.estado === 'flexion';
    const err = G.errorDistancia(c);
    const ae = Math.abs(err);
    const vis = visibleEstado ? U.clamp(1 - (ae - 60) / 260, 0, 1) : 0;
    s.runaVis = U.expDecay(s.runaVis, vis, 8, dt);
    const lock = ae <= CFG.atq.tolCertero ? 1 : 0;
    if (lock && !s.lockOn && visibleEstado) { B.evento('runa_lock', { err: Math.round(err) }); if (B.Audio) B.Audio.runa(); }
    s.lockOn = !!lock;
    s.runaLock = U.expDecay(s.runaLock, lock, 14, dt);
    const sepObj = 20 + Math.min(ae, 260) * 0.42;
    s.runaSep = U.expDecay(s.runaSep, sepObj, 16, dt);
    s.runaErr = err;
  };

  D.info = function () { return { th: s.th, w: s.w, phi: s.phi, energia: s.energia, frente: D.frenteX() }; };

  // ------------------------------------------------------------ dibujo
  D.dibujar = function (ctx) {
    const R = B.R;
    const Mt = matTorso(s.th);
    const Mh = mul(Mt, rot(I.collar[0], I.collar[1], s.phi));
    // peso de los fotogramas de torsión según la fase del balanceo
    const amp = U.clamp(Math.abs(s.th) / 0.16, 0, 1);
    const wReac = s.w > 0 ? amp : 0, wRec = s.w <= 0 ? amp * 0.85 : 0;
    const m0 = ctx.getTransform();
    // sombra de la base
    ctx.save();
    R.centrado(ctx, 'sombra_apoyo', 0, 2, 1.65, 0, 0.75);
    ctx.restore();
    // casco (detrás del collar)
    ctx.transform(Mh.a, Mh.b, Mh.c, Mh.d, Mh.e, Mh.f);
    R.dibujar(ctx, 'maniqui_casco_0');
    if (wReac > 0.01) { ctx.globalAlpha = wReac; R.dibujar(ctx, 'maniqui_casco_1'); }
    if (wRec > 0.01) { ctx.globalAlpha = wRec; R.dibujar(ctx, 'maniqui_casco_2'); }
    ctx.globalAlpha = 1;
    ctx.setTransform(m0);
    ctx.transform(Mt.a, Mt.b, Mt.c, Mt.d, Mt.e, Mt.f);
    R.dibujar(ctx, 'maniqui_torso_0');
    if (wReac > 0.01) { ctx.globalAlpha = wReac; R.dibujar(ctx, 'maniqui_torso_1'); }
    if (wRec > 0.01) { ctx.globalAlpha = wRec; R.dibujar(ctx, 'maniqui_torso_2'); }
    ctx.globalAlpha = 1;
    // venas de energía (fuego por la veta de la madera), recortadas al torso
    dibujarVenas(ctx);
    ctx.setTransform(m0);
    ctx.transform(Md.a, Md.b, Md.c, Md.d, Md.e, Md.f);
    R.dibujar(ctx, 'maniqui_base');
    ctx.setTransform(m0);
  };

  // silueta aproximada del torso en px originales (para recortar las venas)
  const TORSO_POLY = [[430, 345], [520, 318], [700, 318], [790, 350], [800, 470], [760, 600], [745, 700], [745, 760], [500, 760], [495, 700], [470, 600], [430, 520], [422, 440]];

  function dibujarVenas(ctx) {
    const R = B.R;
    const base = s.energia;
    if (!s.venas.length && base < 0.02 && s.sobrecarga < 0.02) return;
    ctx.save();
    ctx.beginPath();
    TORSO_POLY.forEach(function (p, i) { if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
    ctx.closePath();
    ctx.clip();
    ctx.globalCompositeOperation = 'lighter';
    const p = R.piezas.fx_eco_madera;
    // brillo residual de la energía acumulada (late suavemente)
    const resid = base * (0.28 + 0.1 * Math.sin(B.tiempo * 7)) + s.sobrecarga * 0.8;
    if (resid > 0.01) {
      ctx.globalAlpha = resid;
      ctx.drawImage(p.img, p.x, p.y, p.w, p.h, 440, 400, 340, 170);
      ctx.globalAlpha = resid * 0.7;
      ctx.drawImage(p.img, p.x, p.y, p.w, p.h, 450, 560, 300, 150);
    }
    for (let i = 0; i < s.venas.length; i++) {
      const v = s.venas[i];
      const k = v.t / v.dur;
      const crece = U.easeOut3(v.t / 0.2);           // se propaga desde el impacto
      const a = (k < 0.25 ? 1 : 1 - U.smooth((k - 0.25) / 0.75)) * (0.6 + 0.5 * v.f);
      const w = 360 * (0.8 + 0.3 * v.f), h = w * p.h / p.w;
      ctx.globalAlpha = Math.min(1, a);
      const sw = p.w * crece;
      ctx.drawImage(p.img, p.x, p.y, sw, p.h, v.x - 8, v.y - h * 0.55, w * crece, h);
      // segunda rama hacia abajo, más tenue
      ctx.globalAlpha = Math.min(1, a * 0.55);
      ctx.save();
      ctx.translate(v.x, v.y);
      ctx.rotate(0.55);
      ctx.drawImage(p.img, p.x, p.y, sw, p.h, -8, -h * 0.5, w * 0.8 * crece, h * 0.8);
      ctx.restore();
    }
    ctx.restore();
  }

  // runas y luces: se dibujan por encima de todo (aditivo)
  D.dibujarLuces = function (ctx) {
    const R = B.R;
    const Mt = matTorso(s.th);
    const dm = ap(Mt, I.diamond[0], I.diamond[1]);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // diamante: brillo base + proximidad + pulso del golpe
    const pulso = 0.5 + 0.5 * Math.sin(B.tiempo * 3.1);
    const dI = 0.22 + 0.18 * pulso + 0.55 * s.runaVis * (0.5 + 0.5 * s.runaLock) + 0.9 * s.runaPulso + 0.25 * s.energia;
    R.centrado(ctx, 'halo_turquesa', dm[0], dm[1], 0.9 + 0.5 * s.runaPulso, 0, Math.min(1, dI * 0.8));
    R.centrado(ctx, 'halo_blanco', dm[0], dm[1], 0.22 + 0.2 * s.runaPulso, 0, Math.min(1, dI * 0.5));
    // chevrones de proximidad: convergen sobre el diamante en la distancia ideal
    if (s.runaVis > 0.02) {
      const cerca = s.runaErr > CFG.atq.tolBueno;   // demasiado cerca: más tenue
      const a = s.runaVis * (cerca ? 0.45 : 0.9) * (0.75 + 0.25 * Math.sin(B.tiempo * (s.runaLock > 0.5 ? 11 : 4)));
      const sep = s.runaSep;
      const esc = 0.22 + 0.04 * s.runaLock;
      const th = s.th;
      const ux = Math.cos(th), uy = Math.sin(th);
      R.centrado(ctx, 'fx_runa_izq', dm[0] - ux * sep, dm[1] - uy * sep, esc, th, a);
      R.centrado(ctx, 'fx_runa_der', dm[0] + ux * sep, dm[1] + uy * sep, esc, th, a);
      if (s.runaLock > 0.05) R.centrado(ctx, 'halo_turquesa', dm[0], dm[1], 2.2, 0, 0.35 * s.runaLock * s.runaVis);
    }
    // luz cálida localizada del impacto sobre la madera
    if (s.luz > 0.01) {
      R.centrado(ctx, 'halo_fuego', s.luzX, s.luzY, 2.1 * (0.6 + 0.4 * s.luz), 0, Math.min(1, s.luz * 0.42));
    }
    if (s.sobrecarga > 0.01) {
      R.centrado(ctx, 'halo_turquesa', dm[0] + 20, dm[1] + 60, 7 * (1.2 - 0.4 * s.sobrecarga), 0, s.sobrecarga * 0.6);
    }
    ctx.restore();
  };
})();
