// Multitáctil real: eventos táctiles de Chrome (CDP) que el navegador convierte en
// Pointer Events, igual que en un teléfono. uso: node pruebas/tactil.js
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 915, height: 412 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.goto((process.env.BRASA_URL || 'http://127.0.0.1:8765/index.html') + '?prueba');
  await p.waitForFunction(() => document.documentElement.classList.contains('listo'));
  const cdp = await ctx.newCDPSession(p);
  const z = await p.evaluate(() => { const Z = Brasa.In.zonas; return { mover: Z.mover, garra: Z.garra, botones: Z.botones.map(b => ({ x: b.x, y: b.y, r: b.r, id: b.id || '' })), ctl: Brasa.Escena.controles || null }; });
  console.log('zonas', JSON.stringify(z));
  const yC = Math.max(z.mover.y0 + 40, 330), der = { x: z.mover.medio + 50, y: yC }, izq = { x: z.mover.medio - 50, y: yC }, garra = { x: z.garra.x0 + 60, y: Math.max(z.garra.y0 + 40, 320) };
  const toque = async (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((q, i) => ({ x: q.x, y: q.y, id: q.id })) });
  const paso = async (s) => p.evaluate((s) => BRASA_TEST.paso(1 / 60, Math.round(s * 60)), s);
  const est = async () => p.evaluate(() => { const g = Brasa.Gallo.s, I = Brasa.In; return { e: g.estado, X: +g.X.toFixed(1), v: +g.v.toFixed(0), izq: I.izq, der: I.der, garra: I.garra, ptr: I.punteros.size, pausa: Brasa.Juego.pausado }; });
  const res = [];
  await p.evaluate(() => BRASA_TEST.reset(-800));
  // 1) dedo 1 en ▶
  await toque('touchStart', [{ ...der, id: 1 }]); await paso(0.3);
  res.push(['▶ mantenido 0.3 s', await est()]);
  // 2) dedo 2 en garra mientras el 1 sigue: ataque inmediato
  await toque('touchStart', [{ ...der, id: 1 }, { ...garra, id: 2 }]); await paso(0.02);
  res.push(['+ garra (2 dedos)', await est()]);
  await paso(0.3);
  res.push(['garra mantenida 0.3 s (carga)', await est()]);
  await toque('touchEnd', [{ ...garra, id: 2 }]);  // el dedo 2 se levanta; el 1 sigue en ▶
  await paso(0.02);
  res.push(['suelta garra, ▶ sigue', await est()]);
  await paso(0.9);
  res.push(['tras el ataque, ▶ sigue pulsado', await est()]);
  // 3) deslizar el dedo 1 de ▶ a ◀ sin levantarlo
  await toque('touchMove', [{ ...izq, id: 1 }]); await paso(0.3);
  res.push(['desliza a ◀', await est()]);
  // 4) cancelación del sistema (llamada entrante, gesto): todo se suelta
  await toque('touchCancel', []); await paso(0.3);
  res.push(['touchcancel', await est()]);
  // 5) pausa con el botón y reanudar tocando
  const bp = z.botones.find(q => q.id === 'pausa') || z.botones[z.botones.length - 1];
  await toque('touchStart', [{ x: bp.x, y: bp.y, id: 3 }]); await toque('touchEnd', []);
  res.push(['botón pausa', await est()]);
  await toque('touchStart', [{ x: 450, y: 150, id: 4 }]); await toque('touchEnd', []);
  res.push(['toque para seguir', await est()]);
  // 6) pulsación de garra muy corta (un solo fotograma) y larga
  await p.evaluate(() => { BRASA_TEST.reset(); BRASA_TEST.limpiarLog(); });
  await toque('touchStart', [{ ...garra, id: 5 }]); await paso(1 / 60); await toque('touchEnd', []); await paso(0.6);
  res.push(['toque de 1 fotograma', await p.evaluate(() => Brasa.log.filter(e => e.tipo === 'contacto' || e.tipo === 'despegue').map(e => e.tipo + ':' + JSON.stringify(e.d)).join(' | '))]);
  for (const r of res) console.log(r[0].padEnd(34), JSON.stringify(r[1]));
  console.log('errores', errs.length ? errs : 'ninguno');
  await b.close();
})();
