/* Audio procedural (Web Audio): efectos sincronizados con la acción y música ligera.
 * Se desbloquea con el primer toque real del jugador (sin pantallas previas).
 * Modos: todo (música + efectos), efectos, nada. Se guarda en localStorage.
 */
(function () {
  'use strict';
  const B = window.Brasa, U = B.U;
  const A = (B.Audio = {});
  const MODOS = ['todo', 'efectos', 'nada'];
  let modo = 0;
  try { modo = Math.max(0, MODOS.indexOf(localStorage.getItem('brasa.audio') || 'todo')); } catch (_) { modo = 0; }
  let ac = null, master, sfx, mus, comp, ruido;
  let cargaOsc = null, cargaUlt = -1;
  A.modo = function () { return MODOS[modo]; };

  A.desbloquear = function () {
    if (!ac) {
      try {
        ac = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
        master = ac.createGain(); master.gain.value = 0.9; master.connect(ac.destination);
        comp = ac.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.15;
        comp.connect(master);
        sfx = ac.createGain(); sfx.connect(comp);
        mus = ac.createGain(); mus.connect(comp);
        ruido = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
        const d = ruido.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        aplicar();
      } catch (e) { ac = null; return; }
    }
    if (ac.state === 'suspended' && !document.hidden) ac.resume().catch(function () {});
  };
  function aplicar() {
    if (!ac) return;
    const t = ac.currentTime;
    sfx.gain.setTargetAtTime(modo < 2 ? 1 : 0, t, 0.02);
    mus.gain.setTargetAtTime(modo === 0 ? 0.26 : 0, t, 0.2);
  }
  A.alternar = function () {
    modo = (modo + 1) % 3;
    try { localStorage.setItem('brasa.audio', MODOS[modo]); } catch (_) { /* sin almacenamiento */ }
    A.desbloquear(); aplicar();
    return MODOS[modo];
  };
  document.addEventListener('visibilitychange', function () {
    if (!ac) return;
    if (document.hidden) ac.suspend().catch(function () {}); else ac.resume().catch(function () {});
  });

  A.haptica = function (ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (_) { /* sin vibración */ } };

  // ------------------------------------------------------------ primitivas
  function tono(f, d, tipo, vol, t0, bus, f2, att) {
    if (!ac) return;
    const t = t0 || ac.currentTime;
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = tipo; o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(Math.max(20, f2), t + d);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + (att || 0.004));
    g.gain.exponentialRampToValueAtTime(0.0008, t + d);
    o.connect(g).connect(bus || sfx);
    o.start(t); o.stop(t + d + 0.03);
  }
  function soplo(d, vol, fq, q, tipo, t0, bus, fq2, att) {
    if (!ac) return;
    const t = t0 || ac.currentTime;
    const s = ac.createBufferSource(), fl = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = ruido; fl.type = tipo || 'bandpass';
    fl.frequency.setValueAtTime(fq, t);
    if (fq2) fl.frequency.exponentialRampToValueAtTime(fq2, t + d);
    fl.Q.value = q || 1;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + (att || 0.003));
    g.gain.exponentialRampToValueAtTime(0.0008, t + d);
    s.connect(fl).connect(g).connect(bus || sfx);
    s.start(t, Math.random() * 0.6); s.stop(t + d + 0.03);
  }

  // ------------------------------------------------------------ efectos de juego
  A.paso = function (sp, pie) {
    if (!ac) return;
    const v = 0.05 + 0.08 * sp;
    soplo(0.05, v, 900 + U.rnd() * 500 + pie * 200, 1.6, 'bandpass');
    tono(150 + U.rnd() * 30, 0.05, 'sine', v * 1.2, 0, 0, 90);
  };
  A.anticipa = function () {
    if (!ac) return;
    soplo(0.09, 0.08, 500, 1.2, 'bandpass', 0, 0, 1200);
  };
  A.cargaInicio = function () {
    if (!ac) return;
    detenerCarga();
    const t = ac.currentTime;
    const o = ac.createOscillator(), o2 = ac.createOscillator(), fl = ac.createBiquadFilter(), g = ac.createGain();
    o.type = 'sawtooth'; o.frequency.value = 70;
    o2.type = 'sawtooth'; o2.frequency.value = 70.7;
    fl.type = 'lowpass'; fl.frequency.value = 260; fl.Q.value = 6;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.08, t + 0.08);
    o.connect(fl); o2.connect(fl); fl.connect(g).connect(sfx);
    o.start(t); o2.start(t);
    cargaOsc = { o: o, o2: o2, fl: fl, g: g };
    cargaUlt = t;
  };
  A.cargaSostener = function (c) {
    if (!ac || !cargaOsc) return;
    const t = ac.currentTime;
    cargaOsc.o.frequency.setTargetAtTime(70 + 70 * c, t, 0.05);
    cargaOsc.o2.frequency.setTargetAtTime(70.7 + 71 * c, t, 0.05);
    cargaOsc.fl.frequency.setTargetAtTime(260 + 1500 * c * c, t, 0.05);
    cargaOsc.g.gain.setTargetAtTime(0.07 + 0.07 * c, t, 0.05);
    cargaUlt = t;
    if (c > 0.05 && U.rnd() < 0.18 * c) soplo(0.025, 0.05 * c, 3000 + U.rnd() * 3000, 2, 'bandpass');
  };
  function detenerCarga() {
    if (!cargaOsc) return;
    const t = ac.currentTime, c = cargaOsc;
    c.g.gain.cancelScheduledValues(t);
    c.g.gain.setTargetAtTime(0.0001, t, 0.03);
    c.o.stop(t + 0.2); c.o2.stop(t + 0.2);
    cargaOsc = null;
  }
  A.cargaNivel = function (n) {
    if (!ac) return;
    // "fwoom": ráfaga de aire caliente + golpe grave, más agudo en cada pluma
    soplo(0.22, 0.16 + 0.04 * n, 400 + 250 * n, 0.8, 'bandpass', 0, 0, 2400 + 600 * n, 0.01);
    tono(110 + 40 * n, 0.2, 'triangle', 0.12, 0, 0, 55 + 20 * n);
    if (n === 3) { tono(660, 0.35, 'sine', 0.05, ac.currentTime + 0.03, 0, 990); tono(990, 0.4, 'sine', 0.035, ac.currentTime + 0.08, 0, 1320); }
  };
  A.despegue = function (c) {
    if (!ac) return;
    detenerCarga();
    soplo(0.16 + 0.12 * c, 0.16 + 0.1 * c, 600, 1.2, 'bandpass', 0, 0, 3200 + 1500 * c);
    tono(200, 0.07, 'sine', 0.1, 0, 0, 120);
    if (c > 0.5) soplo(0.35, 0.12 * c, 300, 0.7, 'lowpass', 0, 0, 1800, 0.02);
  };
  A.impacto = function (o) {
    if (!ac) return;
    const f = o.fuerza, t = ac.currentTime;
    // madera: golpe grave + chasquido + resonancia hueca
    tono(170 + 30 * U.rnd(), 0.18 + 0.1 * f, 'sine', 0.42 + 0.2 * f, t, 0, 70);
    tono(420, 0.09, 'triangle', 0.16, t, 0, 260);
    soplo(0.05, 0.3 + 0.15 * f, 2600, 1.5, 'bandpass', t);
    soplo(0.12 + 0.12 * f, 0.18 + 0.12 * f, 900, 0.9, 'lowpass', t, 0, 300);
    // brasa: soplo de fuego
    soplo(0.3 + 0.25 * f, 0.08 + 0.08 * f, 1800, 0.6, 'highpass', t + 0.01, 0, 6000, 0.02);
    if (o.res === 'certero') {
      tono(1318.5, 0.4, 'sine', 0.06, t + 0.02, 0, 1318);
      tono(1975.5, 0.5, 'sine', 0.04, t + 0.05, 0, 1975);
    }
    if (o.contra) tono(880, 0.25, 'square', 0.03, t + 0.03, 0, 1760);
  };
  A.fallo = function () {
    if (!ac) return;
    soplo(0.22, 0.1, 1200, 1, 'bandpass', 0, 0, 400);
  };
  A.aterriza = function (f) {
    if (!ac) return;
    tono(110, 0.12, 'sine', 0.18 + 0.2 * f, 0, 0, 55);
    soplo(0.08, 0.1 + 0.1 * f, 700, 1, 'lowpass');
  };
  A.crujido = function (f) {
    if (!ac) return;
    const t = ac.currentTime;
    const o = ac.createOscillator(), fl = ac.createBiquadFilter(), g = ac.createGain(), lfo = ac.createOscillator(), lg = ac.createGain();
    o.type = 'square'; o.frequency.value = 58;
    lfo.frequency.value = 23; lg.gain.value = 18; lfo.connect(lg).connect(o.frequency);
    fl.type = 'bandpass'; fl.frequency.value = 700; fl.Q.value = 3;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.035 * f, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0008, t + 0.3);
    o.connect(fl).connect(g).connect(sfx);
    o.start(t); lfo.start(t); o.stop(t + 0.32); lfo.stop(t + 0.32);
  };
  A.runa = function () {
    if (!ac) return;
    const t = ac.currentTime;
    tono(1760, 0.22, 'sine', 0.035, t, 0, 1760);
    tono(2637, 0.28, 'sine', 0.022, t + 0.04, 0, 2637);
  };
  A.sobrecarga = function () {
    if (!ac) return;
    const t = ac.currentTime;
    soplo(0.8, 0.22, 200, 0.7, 'lowpass', t, 0, 4000, 0.02);
    [523.25, 659.25, 783.99, 1046.5].forEach(function (f, i) { tono(f, 0.7, 'sine', 0.05, t + i * 0.06, 0, f); });
    tono(80, 0.6, 'sine', 0.4, t, 0, 40);
  };

  // ------------------------------------------------------------ música
  // tambor de marco y bajo en Re menor; más capas cuando arde el combo
  const MUS = { bpm: 104, paso: 0, sig: 0 };
  const BOMBO = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0];
  const MARCO = [0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 1];
  const BAJO = [0, -1, -1, -1, -1, -1, 0, -1, 3, -1, -1, -1, 5, -1, 3, -1];
  const PENTA = [0, 3, 5, 7, 10, 12, 15];
  A.musica = function (intensidad) {
    if (!ac || modo !== 0 || document.hidden || (B.Juego && B.Juego.pausado)) return;
    const sd = 60 / MUS.bpm / 4;
    if (MUS.sig < ac.currentTime) MUS.sig = ac.currentTime + 0.05;
    while (MUS.sig < ac.currentTime + 0.14) {
      const s = MUS.paso % 16, t = MUS.sig, raiz = 73.42;
      if (BOMBO[s]) tono(95, 0.22, 'sine', 0.5, t, mus, 42);
      if (MARCO[s]) soplo(0.07, 0.16, 1500, 1.1, 'bandpass', t, mus);
      if (s % 2 === 1 && intensidad > 0.25) soplo(0.03, 0.05 + 0.05 * intensidad, 7000, 0.7, 'highpass', t, mus);
      if (BAJO[s] >= 0) tono(raiz * Math.pow(2, BAJO[s] / 12), sd * 3.2, 'triangle', 0.3, t, mus, raiz * Math.pow(2, BAJO[s] / 12) * 0.99);
      if (intensidad > 0.45 && (s === 3 || s === 7 || s === 11 || (s === 14 && intensidad > 0.75))) {
        const n = PENTA[(MUS.paso * 7 + (MUS.paso >> 4)) % PENTA.length];
        tono(raiz * 4 * Math.pow(2, n / 12), sd * 2.2, 'triangle', 0.06, t, mus, raiz * 4 * Math.pow(2, n / 12) * 0.995);
      }
      MUS.paso++; MUS.sig += sd;
    }
  };

  A.update = function () {
    if (ac && cargaOsc && ac.currentTime - cargaUlt > 0.15) detenerCarga();
  };
})();
