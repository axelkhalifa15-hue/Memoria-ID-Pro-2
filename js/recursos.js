/* Carga de atlas y dibujo de piezas.
 * Cada pieza del atlas guarda su desplazamiento dentro de su lienzo original, así que
 * se dibuja "en coordenadas del arte original" y el transform del contexto la coloca.
 */
(function () {
  'use strict';
  const B = window.Brasa;

  const R = (B.R = { listo: false, img: {}, man: null, piezas: {} });

  R.cargar = function (alListo, alProgreso) {
    const man = (R.man = window.BRASA_MANIFEST);
    const nombres = Object.keys(man.atlas);
    let pendientes = nombres.length;
    nombres.forEach(function (n) {
      const im = new Image();
      im.decoding = 'async';
      im.onload = function () {
        pendientes--;
        if (alProgreso) alProgreso(1 - pendientes / nombres.length);
        if (pendientes === 0) { indexar(); R.listo = true; alListo(); }
      };
      im.onerror = function () { console.error('No se pudo cargar', man.atlas[n].file); };
      im.src = man.atlas[n].file;
      R.img[n] = im;
    });
  };

  function indexar() {
    const man = R.man;
    for (const an in man.atlas) {
      const rects = man.atlas[an].rects;
      for (const k in rects) {
        const r = rects[k];
        let ox = 0, oy = 0, s = 1;
        if (k.indexOf('pose_') === 0) { const p = man.poses[k.slice(5)]; ox = p.off[0]; oy = p.off[1]; }
        else if (k.indexOf('rig_') === 0) { ox = man.rig[k].off[0]; oy = man.rig[k].off[1]; }
        else if (k.indexOf('maniqui_') === 0) { const d = man.dummy[k]; ox = d.off[0]; oy = d.off[1]; s = d.scale; }
        R.piezas[k] = { img: R.img[an], x: r[0], y: r[1], w: r[2], h: r[3], ox: ox, oy: oy, s: s };
      }
    }
    // halos generados (degradados radiales) para brillos aditivos
    R.piezas.halo_ambar = halo([255, 170, 60]);
    R.piezas.halo_fuego = halo([255, 110, 25]);
    R.piezas.halo_turquesa = halo([60, 255, 225]);
    R.piezas.halo_blanco = halo([255, 245, 225]);
    R.piezas.sombra_suave = sombra();
  }

  function halo(rgb) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(' + rgb + ',1)');
    gr.addColorStop(0.25, 'rgba(' + rgb + ',0.55)');
    gr.addColorStop(0.6, 'rgba(' + rgb + ',0.14)');
    gr.addColorStop(1, 'rgba(' + rgb + ',0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
    return { img: c, x: 0, y: 0, w: 64, h: 64, ox: -32, oy: -32, s: 1 };
  }

  function sombra() {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 32;
    const g = c.getContext('2d');
    g.setTransform(1, 0, 0, 0.25, 0, 0);
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(18,8,4,0.62)');
    gr.addColorStop(0.55, 'rgba(18,8,4,0.32)');
    gr.addColorStop(1, 'rgba(18,8,4,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
    return { img: c, x: 0, y: 0, w: 128, h: 32, ox: -64, oy: -16, s: 1 };
  }

  // dibuja una pieza en sus coordenadas originales (el transform del ctx decide dónde)
  R.dibujar = function (ctx, nombre) {
    const p = R.piezas[nombre];
    if (!p) return;
    ctx.drawImage(p.img, p.x, p.y, p.w, p.h, p.ox, p.oy, p.w / p.s, p.h / p.s);
  };

  // dibuja una pieza centrada en (x,y) con escala, giro y opacidad
  R.centrado = function (ctx, nombre, x, y, esc, rot, alpha, ax, ay) {
    const p = R.piezas[nombre];
    if (!p || alpha <= 0.002) return;
    const w = p.w / p.s, h = p.h / p.s;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(x, y);
    if (rot) ctx.rotate(rot);
    ctx.scale(esc, esc);
    ctx.drawImage(p.img, p.x, p.y, p.w, p.h, -w * (ax == null ? 0.5 : ax), -h * (ay == null ? 0.5 : ay), w, h);
    ctx.restore();
  };

  // tramo de una pieza (u0..u1 en fracción del ancho) estirado sobre un segmento
  R.tramo = function (ctx, nombre, u0, u1, x0, y0, x1, y1, ancho, alpha) {
    const p = R.piezas[nombre];
    if (!p || alpha <= 0.002 || u1 <= u0) return;
    const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy);
    if (L < 0.01) return;
    const sx = p.x + u0 * p.w, sw = Math.max(0.5, (u1 - u0) * p.w);
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(x0, y0);
    ctx.rotate(Math.atan2(dy, dx));
    // un pelín más largo para que los tramos se solapen y no dejen costuras
    ctx.drawImage(p.img, sx, p.y, sw, p.h, -0.6, -ancho / 2, L + 1.2, ancho);
    ctx.restore();
  };
})();
