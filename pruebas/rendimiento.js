// Rendimiento con el bucle real (requestAnimationFrame) y teclado real: 20 s de juego
// intenso por resolución. uso: node pruebas/rendimiento.js
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--enable-precise-memory-info'] });
  for (const [w, h, dsf] of [[915, 412, 2.625], [1600, 900, 1]]) {
    const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: dsf });
    const errs = [];
    p.on('pageerror', e => errs.push(e.message));
    await p.goto((process.env.BRASA_URL || 'http://127.0.0.1:8765/index.html') + '');
    await p.waitForFunction(() => document.documentElement.classList.contains('listo'));
    await p.evaluate(() => {
      window.__m = { ms: [], dts: [], part: 0, heap0: performance.memory ? performance.memory.usedJSHeapSize : 0 };
      let last = performance.now();
      const f = () => { const t = performance.now(); window.__m.dts.push(t - last); last = t; window.__m.ms.push(Brasa.Juego.frameMs); window.__m.part = Math.max(window.__m.part, Brasa.Efectos.stats ? Brasa.Efectos.stats.activas || 0 : 0); requestAnimationFrame(f); };
      requestAnimationFrame(f);
    });
    const t0 = Date.now();
    // 20 s de juego intenso: combos, cargas, movimientos
    while (Date.now() - t0 < 20000) {
      const r = Math.random();
      if (r < 0.5) { await p.keyboard.down('Space'); await p.waitForTimeout(40 + Math.random() * 60); await p.keyboard.up('Space'); await p.waitForTimeout(260); }
      else if (r < 0.7) { await p.keyboard.down('Space'); await p.waitForTimeout(600 + Math.random() * 400); await p.keyboard.up('Space'); await p.waitForTimeout(600); }
      else if (r < 0.85) { await p.keyboard.down('ArrowLeft'); await p.waitForTimeout(150 + Math.random() * 300); await p.keyboard.up('ArrowLeft'); }
      else { await p.keyboard.down('ArrowRight'); await p.waitForTimeout(150 + Math.random() * 300); await p.keyboard.up('ArrowRight'); }
    }
    const m = await p.evaluate(() => {
      const M = window.__m, d = M.dts.slice(30).sort((a, b) => a - b), ms = M.ms.slice(30).sort((a, b) => a - b);
      const q = (a, f) => a[Math.floor(a.length * f)];
      return { frames: d.length, dtMed: q(d, 0.5), dtP95: q(d, 0.95), dtP99: q(d, 0.99), drawMed: q(ms, 0.5), drawP95: q(ms, 0.95), fps: Brasa.Juego.fps, rs: Brasa.Escena.rs, heapMB: performance.memory ? ((performance.memory.usedJSHeapSize - M.heap0) / 1048576).toFixed(2) : null, part: Brasa.Efectos.stats, puntos: Brasa.Juego.puntos, combo: Brasa.Juego.mejorCombo, log: Brasa.log.filter(e => e.tipo === 'contacto').length };
    });
    console.log(w + 'x' + h + '@' + dsf, JSON.stringify(m), errs.length ? errs : 'sin errores');
    await p.close();
  }
  await b.close();
})();
