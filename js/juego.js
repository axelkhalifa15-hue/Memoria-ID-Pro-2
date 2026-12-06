/* Bucle principal y reglas de puntuación.
 * Simulación en subpasos fijos (≤ 1/120 s) dentro de cada fotograma: el juego avanza
 * igual a 30, 60, 90 o 120 Hz. El hitstop congela gallo y maniquí; los efectos siguen
 * a cámara lenta para que el impacto "respire".
 */
(function () {
  'use strict';
  const B = window.Brasa, U = B.U, CFG = B.CFG;
  const J = (B.Juego = {
    puntos: 0, record: 0, mejorCombo: 0, combo: 0, popPuntos: 0, pausado: false,
    hitstop: 0, escalaTiempo: 1, fps: 60, frameMs: 16.7, prueba: false,
  });
  B.tiempo = 0; B.tiempoReal = 0;

  try {
    J.record = parseInt(localStorage.getItem('brasa.record') || '0', 10) || 0;
    J.mejorCombo = parseInt(localStorage.getItem('brasa.combo') || '0', 10) || 0;
  } catch (_) { /* sin almacenamiento */ }

  const TXT = {
    certero: ['¡Certero!', '#fff0c2', 46], bueno: ['Bueno', '#ffc27a', 36],
    rozado: ['Rozado', '#e5a36f', 30], ahogado: ['Muy cerca', '#e5a36f', 30],
  };
  const PTS = { certero: 100, bueno: 60, rozado: 25, ahogado: 30 };

  J.impacto = function (o) {
    const mult = 1 + Math.min(2, (o.combo - 1) * 0.15);
    let p = PTS[o.res] * (1 + 1.2 * o.carga) * mult;
    if (o.contra) p *= 1.5;
    p = Math.round(p / 5) * 5;
    J.puntos += p;
    J.combo = o.combo;
    J.popPuntos = 1;
    J.hitstop = o.hitstop;
    B.Maniqui.golpe(o);
    B.Efectos.impacto(o);
    B.Audio.impacto(o);
    B.Audio.haptica(o.res === 'certero' ? 22 : 12);
    B.Escena.sacudir(0.28 + 0.22 * o.fuerza + (o.res === 'certero' ? 0.1 : 0));
    B.Escena.golpeZoom(0.012 + 0.018 * o.fuerza);
    const t = TXT[o.res];
    const tx = 95, ty = -430;
    let s = t[0];
    if (o.carga >= 0.99 && o.res === 'certero') s = '¡Brasa!';
    B.Efectos.texto(s, tx, ty, t[1], t[2] + (o.carga > 0.5 ? 6 : 0));
    B.Efectos.texto('+' + p, tx, ty + 46, 'rgba(255,226,176,0.9)', 24, 0.75);
    if (o.contra) B.Efectos.texto('¡Contra!', tx, ty - 50, '#7ff6e2', 28, 0.85);
    if (o.combo > J.mejorCombo) { J.mejorCombo = o.combo; guardar(); }
    if (J.puntos > J.record) { J.record = J.puntos; guardar(); }
  };
  J.fallo = function () {
    const G = B.Gallo.s;
    const c = B.Gallo.centroMundo();
    B.Efectos.texto('Corto', c[0] + 120, c[1] - 120, '#c9a48a', 30, 0.8);
    G.combo = 0; J.combo = 0;
  };
  J.sobrecarga = function () {
    const dm = B.Maniqui.diamante();
    const p = 500;
    J.puntos += p; J.popPuntos = 1.4;
    B.Efectos.sobrecarga(dm[0], dm[1]);
    B.Efectos.texto('¡Sobrecarga! +' + p, dm[0] - 40, dm[1] - 150, '#8ff8e6', 40, 1.3);
    B.Audio.sobrecarga();
    B.Escena.sacudir(0.5);
    if (J.puntos > J.record) { J.record = J.puntos; guardar(); }
  };
  function guardar() {
    try { localStorage.setItem('brasa.record', String(J.record)); localStorage.setItem('brasa.combo', String(J.mejorCombo)); } catch (_) { /* nada */ }
  }

  J.alternarPausa = function (forzar) {
    J.pausado = forzar == null ? !J.pausado : forzar;
    B.In.soltarTodo();
    if (!J.pausado) ultimo = performance.now();
  };
  document.addEventListener('visibilitychange', function () { if (document.hidden && !J.prueba) J.alternarPausa(true); });

  // ------------------------------------------------------------ paso de simulación
  function subpaso(h) {
    B.tiempoReal += h;
    if (J.hitstop > 0) {
      J.hitstop -= h;
      B.Efectos.update(h * 0.2);
      if (J.hitstop <= 0) { J.hitstop = 0; B.Gallo.finGolpe(); }
      return;
    }
    const d = h * J.escalaTiempo;
    B.tiempo += d;
    B.Gallo.update(d);
    B.Maniqui.update(d);
    B.Efectos.update(d);
  }

  J.avanzar = function (dt) {
    dt = Math.min(dt, CFG.sim.maxFrame);
    const n = Math.max(1, Math.ceil(dt * CFG.sim.hz - 1e-6));
    const h = dt / n;
    for (let i = 0; i < n; i++) subpaso(h);
    B.In.actualizarVisual(dt);
    B.Escena.actualizarCamara(dt);
    J.popPuntos = Math.max(0, J.popPuntos - dt * 4);
    J.combo = B.Gallo.s.combo;
  };

  // ------------------------------------------------------------ bucle
  let ultimo = 0, acumFps = 0, nFps = 0, lento = 0, rapido = 0;
  function frame(ts) {
    requestAnimationFrame(frame);
    if (!ultimo) ultimo = ts;
    const dtReal = (ts - ultimo) / 1000;
    ultimo = ts;
    if (!J.pausado) J.avanzar(dtReal);
    B.Audio.update();
    B.Audio.musica(Math.min(1, B.Gallo.s.calor * 1.2 + (J.combo > 2 ? 0.3 : 0)));
    const t0 = performance.now();
    B.Escena.dibujar();
    const coste = performance.now() - t0;
    // medición y escalado dinámico de resolución
    acumFps += dtReal; nFps++;
    if (acumFps >= 1) { J.fps = nFps / acumFps; acumFps = 0; nFps = 0; }
    J.frameMs = U.lerp(J.frameMs, coste, 0.05);
    if (dtReal > 0.024 && dtReal < 0.1) lento += dtReal; else lento = Math.max(0, lento - dtReal * 0.5);
    if (lento > 1.5) { B.Escena.cambiarResolucion(B.Escena.rs * 0.85); lento = 0; }
    if (dtReal < 0.0185) rapido += dtReal; else rapido = 0;
    if (rapido > 8 && B.Escena.rs < B.Escena.rsMax) { B.Escena.cambiarResolucion(B.Escena.rs * 1.1); rapido = 0; }
  }

  J.iniciar = function () {
    const cv = document.getElementById('juego');
    B.In.instalar(cv);
    B.Escena.init(cv);
    B.Gallo.init();
    B.Maniqui.init();
    // el gallo empieza ya en guardia, a la distancia justa de un golpe certero
    B.Gallo.reset(Math.round(B.Gallo.xIdeal(0)));
    B.Escena.actualizarCamara(0, true);
    const q = new URLSearchParams(location.search);
    if (q.has('lento')) J.escalaTiempo = U.clamp(parseFloat(q.get('lento')) || 0.25, 0.02, 1);
    J.prueba = q.has('prueba');
    document.documentElement.classList.add('listo');
    if (J.prueba) { B.Escena.dibujar(); return; }
    requestAnimationFrame(frame);
  };

  // API para auditoría automática (sin depender de requestAnimationFrame)
  window.BRASA_TEST = {
    paso: function (dt, n) { for (let i = 0; i < (n || 1); i++) J.avanzar(dt); },
    dibujar: function () { B.Escena.dibujar(); },
    gallo: function () { return B.Gallo.info(); },
    maniqui: function () { return B.Maniqui.info(); },
    log: function () { return B.log.slice(); },
    limpiarLog: function () { B.log.length = 0; },
    pulsar: function (k) { B.In.teclas[k] = true; B.In.punteros.size; recomputarTeclas(); },
    soltar: function (k) { B.In.teclas[k] = false; recomputarTeclas(); },
    reset: function (x) { B.Maniqui.reset(); B.Gallo.reset(x == null ? Math.round(B.Gallo.xIdeal(0)) : x); B.Efectos.reset(); J.puntos = 0; J.hitstop = 0; },
    juego: function () { return { puntos: J.puntos, combo: J.combo, hitstop: J.hitstop, fps: J.fps, ms: J.frameMs, rs: B.Escena.rs, particulas: B.Efectos.stats }; },
  };
  function recomputarTeclas() {
    // reutiliza la lógica de entrada: un evento sintético de teclado
    const In = B.In;
    const prev = { izq: In.izq, der: In.der, garra: In.garra };
    ['izq', 'der', 'garra'].forEach(function (k) {
      let on = In.teclas[k];
      In.punteros.forEach(function (p) { if (p.k === k) on = true; });
      if (on && !prev[k]) In.pulsar(k); else if (!on && prev[k]) In.soltar(k);
    });
  }
})();
