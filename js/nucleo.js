/* Gallo de la Brasa - núcleo: espacio de nombres, utilidades y ajustes de juego.
 *
 * Unidades del mundo: 1 u = 1 px de las poses originales del gallo (576x512).
 * Ejes: x hacia la derecha, y hacia abajo, suelo en y = 0 (lo que vuela tiene y < 0).
 * El maniquí está en x = 0 y mira hacia la izquierda; el gallo siempre a su izquierda.
 */
(function () {
  'use strict';
  const B = (window.Brasa = window.Brasa || {});

  // ---------------------------------------------------------------- ajustes
  B.CFG = {
    sim: { hz: 120, maxFrame: 0.05 },
    mundo: { gravedad: 6500, limiteIzq: -1150 },
    // locomoción
    mov: {
      velMax: 400,         // u/s avanzando
      velMaxAtras: 290,    // u/s retrocediendo (sin girarse)
      acel: 1900,          // u/s² al arrancar
      frena: 2900,         // u/s² al soltar
      giro: 4200,          // u/s² al invertir dirección (transferencia de peso)
      toqueMax: 0.16,      // s: pulsación corta = paso de precisión
      pasoCorto: 32,       // u que recorre un toque
      dobleToque: 0.27,    // s para el salto atrás (doble toque en ◀)
      aproxZona: 70,       // u antes del muro en que el gallo afina el paso
      margenMuro: 26,
      cercaMax: 140,       // u que puede acercarse más allá de la distancia ideal
    },
    // ataque (garra en salto)
    atq: {
      prep: 0.058,          // anticipación (flexión) en un toque
      despegue: 0.046,      // impulso con la pata de apoyo en el suelo
      subidaContacto: 0.118,// s desde el despegue hasta el contacto
      alcanceBase: 150,     // u de vuelo horizontal ideal sin carga
      alcanceCarga: 115,    // u extra con carga completa
      tolCertero: 20,
      tolBueno: 56,
      margenRozado: 82,     // más allá del ideal aún roza
      cargaTiempo: [0.22, 0.52, 0.88], // umbrales de las 3 plumas
      hitstop: [0.065, 0.085, 0.1, 0.12],
      rebote: { vy: -260 },
      buffer: 0.26,         // s que se guarda una pulsación de ataque
      ventanaCombo: 1.25,   // s tras aterrizar para encadenar
    },
    maniqui: { frec: 2.15, amort: 0.16, cascoFrec: 3.4, cascoAmort: 0.22 },
    camara: { anchoMin: 1180, anchoMax: 1560, sueloFrac: 0.80, sueloFracVert: 0.66 },
  };

  // ---------------------------------------------------------------- utilidades
  const U = (B.U = {});
  U.clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  U.lerp = (a, b, t) => a + (b - a) * t;
  U.inv = (a, b, v) => (b === a ? 0 : (v - a) / (b - a));
  U.smooth = (t) => { t = U.clamp(t, 0, 1); return t * t * (3 - 2 * t); };
  U.smoother = (t) => { t = U.clamp(t, 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); };
  U.easeOut = (t) => { t = U.clamp(t, 0, 1); return 1 - (1 - t) * (1 - t); };
  U.easeOut3 = (t) => { t = U.clamp(t, 0, 1); return 1 - Math.pow(1 - t, 3); };
  U.easeIn = (t) => { t = U.clamp(t, 0, 1); return t * t; };
  U.backOut = (t, s) => { s = s || 1.7; t = U.clamp(t, 0, 1) - 1; return t * t * ((s + 1) * t + s) + 1; };
  U.dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
  U.approach = (v, target, step) => (v < target ? Math.min(v + step, target) : Math.max(v - step, target));
  U.expDecay = (v, target, rate, dt) => target + (v - target) * Math.exp(-rate * dt);
  U.angDiff = (a, b) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
  // ruido 1D suave (valores en [-1,1]) para temblores y brasas
  U.noise1 = (x) => {
    const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
    const h = (n) => { n = (n << 13) ^ n; return 1 - ((n * (n * n * 15731 + 789221) + 1376312589) & 0x7fffffff) / 1073741824; };
    return h(i) * (1 - u) + h(i + 1) * u;
  };
  // generador pseudoaleatorio determinista (para pruebas reproducibles)
  let seed = 1234567;
  U.rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  U.seed = (s) => { seed = s >>> 0; };
  U.rr = (a, b) => a + (b - a) * U.rnd();

  // muelle amortiguado (oscilador armónico) integrado de forma semi-implícita
  U.Spring = function (freq, damp) {
    this.x = 0; this.v = 0; this.setParams(freq, damp);
  };
  U.Spring.prototype.setParams = function (freq, damp) {
    this.w = 2 * Math.PI * freq; this.z = damp;
  };
  U.Spring.prototype.step = function (dt, target, extAcc) {
    const a = -this.w * this.w * (this.x - (target || 0)) - 2 * this.z * this.w * this.v + (extAcc || 0);
    this.v += a * dt; this.x += this.v * dt;
    return this.x;
  };

  // registro de eventos (útil para auditoría automática)
  B.log = [];
  B.evento = function (tipo, datos) {
    const e = { t: B.tiempo || 0, tipo: tipo, d: datos || null };
    B.log.push(e);
    if (B.log.length > 400) B.log.splice(0, B.log.length - 400);
    if (B.alEvento) B.alEvento(e);
  };
})();
