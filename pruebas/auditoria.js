// Auditoría automática: escenarios de juego con comprobaciones por fotograma.
// uso: node pruebas/auditoria.js [hz]   (hz = refresco simulado, por defecto 60)
// Comprueba en cada fotograma: valores finitos, pies apoyados sin patinar, patas sin
// estirarse más allá de su alcance, el gallo nunca atraviesa al maniquí, ningún estado
// se queda atascado y cada despegue termina en exactamente un contacto o un fallo.
const { chromium } = require('playwright');
const hz = parseFloat(process.argv[2] || '60');
const ESC = {
  toque_ideal: { acc: [[0.05, 'pulsar', 'garra'], [0.1, 'soltar', 'garra']], dur: 1.2 },
  carga_n1: { acc: [[0.05, 'pulsar', 'garra'], [0.4, 'soltar', 'garra']], dur: 1.6 },
  carga_n2: { acc: [[0.05, 'pulsar', 'garra'], [0.7, 'soltar', 'garra']], dur: 1.8 },
  carga_n3: { acc: [[0.05, 'pulsar', 'garra'], [1.1, 'soltar', 'garra']], dur: 2.2 },
  lejos_fallo: { x: -760, acc: [[0.05, 'pulsar', 'garra'], [0.1, 'soltar', 'garra']], dur: 1.4 },
  lejos_carga: { x: -760, acc: [[0.05, 'pulsar', 'garra'], [1.0, 'soltar', 'garra']], dur: 2.2 },
  muy_cerca: { acc: [[0.05, 'pulsar', 'der'], [1.5, 'soltar', 'der'], [1.6, 'pulsar', 'garra'], [1.65, 'soltar', 'garra']], dur: 2.8 },
  combo_toques: { acc: Array.from({ length: 12 }, (_, i) => [[0.05 + i * 0.33, 'pulsar', 'garra'], [0.1 + i * 0.33, 'soltar', 'garra']]).flat(), dur: 4.6 },
  machacar: { acc: Array.from({ length: 40 }, (_, i) => [[0.05 + i * 0.07, 'pulsar', 'garra'], [0.083 + i * 0.07, 'soltar', 'garra']]).flat(), dur: 3.6 },
  buffer_en_vuelo: { acc: [[0.05, 'pulsar', 'garra'], [0.1, 'soltar', 'garra'], [0.42, 'pulsar', 'garra'], [0.46, 'soltar', 'garra']], dur: 1.8 },
  salto_atras: { acc: [[0.1, 'pulsar', 'izq'], [0.15, 'soltar', 'izq'], [0.25, 'pulsar', 'izq'], [0.3, 'soltar', 'izq']], dur: 1.4 },
  ataque_andando: { x: -720, acc: [[0.05, 'pulsar', 'der'], [0.45, 'pulsar', 'garra'], [0.5, 'soltar', 'garra'], [0.9, 'soltar', 'der']], dur: 2.0 },
  cambios_dir: { x: -700, acc: Array.from({ length: 20 }, (_, i) => [[0.05 + i * 0.1, 'pulsar', i % 2 ? 'izq' : 'der'], [0.14 + i * 0.1, 'soltar', i % 2 ? 'izq' : 'der']]).flat(), dur: 2.6 },
  parada_brusca: { x: -900, acc: [[0.05, 'pulsar', 'der'], [0.7, 'soltar', 'der']], dur: 1.6 },
  mover_tras_aterrizar: { acc: [[0.05, 'pulsar', 'garra'], [0.1, 'soltar', 'garra'], [0.45, 'pulsar', 'izq'], [1.2, 'soltar', 'izq']], dur: 1.8 },
  simultaneo: { x: -650, acc: [[0.05, 'pulsar', 'der'], [0.05, 'pulsar', 'garra'], [0.1, 'soltar', 'garra'], [0.6, 'soltar', 'der']], dur: 1.6 },
  toques_precision: { x: -700, acc: Array.from({ length: 5 }, (_, i) => [[0.1 + i * 0.35, 'pulsar', 'der'], [0.17 + i * 0.35, 'soltar', 'der']]).flat(), dur: 2.2 },
  retroceso_largo: { acc: [[0.05, 'pulsar', 'izq'], [2.4, 'soltar', 'izq']], dur: 2.8 },
  carga_y_mover: { acc: [[0.05, 'pulsar', 'garra'], [0.3, 'pulsar', 'izq'], [0.6, 'soltar', 'garra'], [0.9, 'soltar', 'izq']], dur: 2.0 },
};
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 900, height: 420 } });
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.goto((process.env.BRASA_URL || 'http://127.0.0.1:8765/index.html') + '?prueba');
  await p.waitForFunction(() => document.documentElement.classList.contains('listo'));
  const res = await p.evaluate(([ESC, hz]) => {
    const T = BRASA_TEST, B = Brasa, out = {};
    const MAXT = { prep: 0.2, despegue: 0.1, vuelo: 0.6, golpe: 0.2, rebote: 0.6, aterriza: 0.1, flexion: 0.5, recupera: 0.2, salto: 0.6 };
    for (const nombre in ESC) {
      const e = ESC[nombre];
      B.In.soltarTodo(); for (const k of ['izq', 'der', 'garra']) B.In.teclas[k] = false;
      T.reset(e.x == null ? null : e.x); T.limpiarLog();
      B.Juego.combo = 0;
      const dt = 1 / hz, n = Math.round(e.dur / dt);
      const fallos = [];
      let dondeS = '', dondeP = '', prev = null, tEstado = 0, estPrev = 'libre', maxStretch = 0, maxPaseX = -1e9, despegues = 0, resueltos = 0;
      let tPulsa = null; const latencias = [];
      for (let f = 0; f <= n; f++) {
        const t = f * dt;
        for (const a of e.acc) if (a[0] >= t - dt / 2 && a[0] < t + dt / 2) { T[a[1]](a[2]); if (a[1] === 'pulsar' && a[2] === 'garra') tPulsa = B.tiempo; }
        T.paso(dt, 1);
        const g = B.Gallo.s;
        // NaN
        const nums = [g.X, g.v, g.C[0], g.C[1], g.cuerpoY.x, g.inclin].concat(g.pies.map(q => q.x), g.pies.map(q => q.y));
        if (nums.some(v => !isFinite(v))) { fallos.push('NaN f' + f); break; }
        // pies clavados en libre
        if (prev && g.estado === 'libre' && prev.estado === 'libre') {
          for (let i = 0; i < 2; i++) if (prev.pies[i].a && g.pies[i].apoyado && Math.abs(prev.pies[i].x - g.pies[i].x) > 1e-6) fallos.push('patina pie' + i + ' f' + f);
        }
        // estiramiento de piernas
        const vis = B.Gallo.visualActual();
        if (vis.tipo === 'rig') for (const q of vis.piernas) { if (q.stretch > maxStretch) { maxStretch = q.stretch; dondeS = f + ':' + g.estado + ':p' + q.i + ':v' + g.v.toFixed(0) + ':ap' + g.pies.map(z => z.apoyado ? 1 : 0).join(''); } }
        // nunca atraviesa el maniquí: el pico queda delante de su frente salvo en contacto
        const pico = B.Gallo.picoMundo();
        if (pico[0] - B.Maniqui.frenteX() > maxPaseX) { maxPaseX = pico[0] - B.Maniqui.frenteX(); dondeP = f + ':' + g.estado + ':' + g.pose; }
        // estados atascados
        if (g.estado !== estPrev) { estPrev = g.estado; tEstado = 0; } else tEstado += dt;
        if (MAXT[g.estado] && tEstado > MAXT[g.estado] + 0.05) { fallos.push('atascado ' + g.estado + ' f' + f); tEstado = -99; }
        prev = { estado: g.estado, pies: g.pies.map(q => ({ x: q.x, a: q.apoyado })) };
      }
      const log = T.log();
      const ev = log.filter(x => ['ataque_inicio', 'despegue', 'contacto', 'fallo', 'aterriza', 'salto_atras', 'carga_nivel'].includes(x.tipo));
      // cada despegue se resuelve en contacto o fallo exactamente una vez
      let abierto = 0;
      for (const x of log) {
        if (x.tipo === 'despegue') { if (abierto) fallos.push('despegue doble t' + x.t.toFixed(3)); abierto = 1; despegues++; }
        if (x.tipo === 'contacto' || x.tipo === 'fallo') { if (!abierto) fallos.push('resolución sin despegue'); abierto = 0; resueltos++; }
      }
      const g = B.Gallo.s;
      const cont = log.filter(x => x.tipo === 'contacto');
      const ini = log.filter(x => x.tipo === 'ataque_inicio');
      out[nombre] = {
        fallos: fallos.slice(0, 6), nFallos: fallos.length,
        final: g.estado, X: +g.X.toFixed(1), err: +B.Gallo.errorDistancia(0).toFixed(1),
        maxStretch: +maxStretch.toFixed(3) + '@' + dondeS, maxPase: +maxPaseX.toFixed(1) + '@' + dondeP,
        despegues: despegues, resueltos: resueltos,
        golpes: cont.map(x => x.d.res + (x.d.carga > 0.01 ? '(c' + x.d.carga.toFixed(2) + ')' : '') + (x.d.contra ? '!' : '') + 'x' + x.d.combo).join(' '),
        niveles: log.filter(x => x.tipo === 'carga_nivel').map(x => x.d).join(','),
        lat: ini.length && cont.length ? +(cont[0].t - ini[0].t).toFixed(3) : null,
        saltos: log.filter(x => x.tipo === 'salto_atras').length,
        fallosAtq: log.filter(x => x.tipo === 'fallo').length,
        puntos: B.Juego.puntos,
      };
    }
    return out;
  }, [ESC, hz]);
  console.log('hz', hz, 'errores de página:', errs.length ? errs : 'ninguno');
  let malos = errs.length;
  for (const k in res) {
    const r = res[k];
    // tolerancias: la pata nunca pasa del 100 % de su largo; el pico no entra en el maniquí
    const est = parseFloat(r.maxStretch), pase = parseFloat(r.maxPase);
    if (est > 1.0) { r.nFallos++; r.fallos.push('pata estirada ' + r.maxStretch); }
    if (pase > 0) { r.nFallos++; r.fallos.push('atraviesa el maniquí ' + r.maxPase); }
    if (r.nFallos) malos++;
    console.log((r.nFallos ? '✗ ' : '✓ ') + k.padEnd(22) + JSON.stringify(r));
  }
  await b.close();
  console.log(malos ? malos + ' escenario(s) con fallos' : 'todos los escenarios correctos');
  process.exit(malos ? 1 : 0);
})();
