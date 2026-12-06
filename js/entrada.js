/* Entrada: multitáctil (Pointer Events) y teclado, con búfer de ataque.
 *
 * Zonas (las calcula la escena en cada cambio de tamaño):
 *   - mover: mitad izquierda inferior. La línea central separa ◀ de ▶; deslizar el
 *     pulgar cambia de dirección sin levantarlo. Manda la última pulsación.
 *   - garra: zona derecha. Mantener = cargar, soltar = lanzar.
 *   - botones del HUD (sonido, pausa).
 * Cada dedo se sigue por su pointerId, así mover y atacar a la vez funciona siempre.
 */
(function () {
  'use strict';
  const B = window.Brasa;
  // reloj de la simulación (avanza también durante el hitstop y se detiene en pausa):
  // ventanas de búfer, toques y doble toque se miden igual a cualquier refresco
  const ahora = () => B.tiempoReal || 0;
  B.ahora = ahora;

  const In = (B.In = {
    izq: false, der: false, garra: false,
    tPulsa: { izq: -9, der: -9, garra: -9 },
    tSuelta: { izq: -9, der: -9, garra: -9 },
    ultimaDir: 0,
    bufGarra: -9,       // momento de la última pulsación de garra sin consumir
    saltoAtras: -9,     // doble toque en ◀
    dobleT: -9,         // inicio de un toque corto en ◀ que puede abrir el doble toque
    zonas: { mover: null, garra: null, botones: [] },
    punteros: new Map(),
    teclas: { izq: false, der: false, garra: false },
    activo: false,      // ¿se ha tocado algo ya? (para desbloquear audio)
    visual: { izq: 0, der: 0, garra: 0 },
  });

  In.dir = function () {
    if (In.izq && In.der) return In.ultimaDir;
    return In.der ? 1 : In.izq ? -1 : 0;
  };

  In.tomarGarra = function (ventana) {
    if (In.bufGarra > 0 && ahora() - In.bufGarra <= (ventana || B.CFG.atq.buffer)) {
      In.bufGarra = -9;
      return true;
    }
    return false;
  };

  function pulsar(k) {
    const t = ahora();
    if (k === 'izq' || k === 'der') {
      // doble toque en ◀ = salto atrás (dos toques cortos seguidos, sin ▶ entre ellos)
      if (k === 'izq' && t - In.dobleT < B.CFG.mov.dobleToque) { In.saltoAtras = t; In.dobleT = -9; }
      if (k === 'der') In.dobleT = -9;
      In.ultimaDir = k === 'der' ? 1 : -1;
    }
    if (k === 'garra') In.bufGarra = t;
    In.tPulsa[k] = t;
    In[k] = true;
    B.evento('pulsa', k);
  }
  function soltar(k) {
    if (!In[k]) return;
    In[k] = false;
    In.tSuelta[k] = ahora();
    if (k === 'izq' && In.tSuelta.izq - In.tPulsa.izq < B.CFG.mov.toqueMax && In.saltoAtras < In.tPulsa.izq) In.dobleT = In.tPulsa.izq;
    if (k === 'izq' && In.der) In.ultimaDir = 1;
    if (k === 'der' && In.izq) In.ultimaDir = -1;
    B.evento('suelta', k);
  }
  In.pulsar = pulsar;
  In.soltar = soltar;

  // recalcula el estado "mantenido" combinando dedos y teclas
  function recomputar() {
    const prev = { izq: In.izq, der: In.der, garra: In.garra };
    const nuevo = { izq: In.teclas.izq, der: In.teclas.der, garra: In.teclas.garra };
    In.punteros.forEach(function (p) { if (p.k) nuevo[p.k] = true; });
    ['izq', 'der', 'garra'].forEach(function (k) {
      if (nuevo[k] && !prev[k]) pulsar(k);
      else if (!nuevo[k] && prev[k]) soltar(k);
    });
  }

  In.soltarTodo = function () {
    In.punteros.clear();
    In.teclas.izq = In.teclas.der = In.teclas.garra = false;
    recomputar();
  };

  function zonaDe(x, y) {
    const z = In.zonas;
    for (let i = 0; i < z.botones.length; i++) {
      const b = z.botones[i];
      if (Math.hypot(x - b.x, y - b.y) <= b.r) return { boton: b };
    }
    if (z.garra && x >= z.garra.x0 && y >= z.garra.y0) return { k: 'garra' };
    if (z.mover && x <= z.mover.x1 && y >= z.mover.y0) return { k: x < z.mover.medio ? 'izq' : 'der', mover: true };
    return null;
  }

  function coords(e, el) {
    const r = el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  In.instalar = function (el) {
    el.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      In.activo = true;
      if (B.Audio) B.Audio.desbloquear();
      const c = coords(e, el);
      const z = zonaDe(c.x, c.y);
      if (z && z.boton) { z.boton.accion(); return; }
      // en pausa, cualquier toque fuera de los botones reanuda
      if (B.Juego && B.Juego.pausado) { B.Juego.alternarPausa(false); return; }
      if (!z) return;
      try { el.setPointerCapture(e.pointerId); } catch (_) { /* sin captura */ }
      In.punteros.set(e.pointerId, { k: z.k, mover: !!z.mover, x: c.x, y: c.y });
      if (z.k === 'garra' && B.Audio) B.Audio.haptica(8);
      recomputar();
    }, { passive: false });
    el.addEventListener('pointermove', function (e) {
      const p = In.punteros.get(e.pointerId);
      if (!p) return;
      const c = coords(e, el);
      p.x = c.x; p.y = c.y;
      if (p.mover) {
        const m = In.zonas.mover;
        // histéresis de 10 px alrededor de la línea central
        if (p.k === 'izq' && c.x > m.medio + 10) { p.k = 'der'; recomputar(); }
        else if (p.k === 'der' && c.x < m.medio - 10) { p.k = 'izq'; recomputar(); }
      }
    });
    const fin = function (e) {
      // en pantallas táctiles el navegador solo concede permiso de audio al levantar el dedo
      if (e.type === 'pointerup' && B.Audio) B.Audio.desbloquear();
      if (!In.punteros.has(e.pointerId)) return;
      In.punteros.delete(e.pointerId);
      recomputar();
    };
    el.addEventListener('pointerup', fin);
    el.addEventListener('pointercancel', fin);
    el.addEventListener('lostpointercapture', fin);
    el.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    addEventListener('touchend', function () { if (B.Audio) B.Audio.desbloquear(); }, { passive: true });

    const MAPA = { arrowleft: 'izq', a: 'izq', arrowright: 'der', d: 'der', ' ': 'garra', j: 'garra', k: 'garra', z: 'garra', x: 'garra', enter: 'garra' };
    addEventListener('keydown', function (e) {
      const key = e.key.toLowerCase();
      if (B.Audio) B.Audio.desbloquear();
      In.activo = true;
      if (key === 'p' || key === 'escape') { if (!e.repeat && B.Juego) B.Juego.alternarPausa(); e.preventDefault(); return; }
      if (key === 'm') { if (!e.repeat && B.Audio) B.Audio.alternar(); return; }
      const k = MAPA[key];
      if (!k) return;
      e.preventDefault();
      if (e.repeat) return;
      In.teclas[k] = true;
      recomputar();
    });
    addEventListener('keyup', function (e) {
      const k = MAPA[e.key.toLowerCase()];
      if (!k) return;
      In.teclas[k] = false;
      recomputar();
    });
    addEventListener('blur', In.soltarTodo);
    document.addEventListener('visibilitychange', function () { if (document.hidden) In.soltarTodo(); });
  };

  // brillo visual de los controles (suaviza encendido/apagado)
  In.actualizarVisual = function (dt) {
    ['izq', 'der', 'garra'].forEach(function (k) {
      In.visual[k] = B.U.expDecay(In.visual[k], In[k] ? 1 : 0, In[k] ? 40 : 12, dt);
    });
  };
})();
