/* El gallo: rig de locomoción, planificador de pasos, máquina de estados y ataque.
 *
 * Dos formas de dibujarse:
 *  - RIG (andar, guardia, reposo): cuerpo de 'guardia' sin patas + cola con muelle +
 *    dos patas con IK de dos huesos. Los pies se planifican y quedan clavados al suelo
 *    mientras apoyan, así el desplazamiento sale de los pasos (sin patinar).
 *  - POSE (ataque): poses pintadas completas. En el suelo se alinean por el pie de
 *    apoyo; en el aire, por el centro del torso, que sigue una trayectoria física.
 *
 * Estados: libre (reposo/respiración/guardia/avance/aproximación/frenado/retroceso),
 *   prep, carga, despegue, vuelo (extensión / ataque fallido), golpe (contacto + hitstop),
 *   rebote, aterriza, flexion, recupera, salto (salto atrás).
 */
(function () {
  'use strict';
  const B = window.Brasa, U = B.U, CFG = B.CFG;
  const G = (B.Gallo = {});

  let M, P, RIG;            // manifiesto, poses, info del rig
  const legs = [];          // datos fijos de cada pata (0 = trasera, 1 = delantera)
  const TOE_OFF = [0, 0];   // dedo (contacto con el suelo) respecto al tobillo, en px de guardia
  const REST_MID = 299.5;   // x (px guardia) del punto medio entre tobillos en reposo
  const GROUND_PX = 466;    // y (px guardia) del suelo
  let BODY_PIV, TAIL_PIV;

  // ------------------------------------------------------------ matrices 2D
  function mk(ax, ay, wx, wy, rot, sx, sy) {
    const c = Math.cos(rot || 0), s = Math.sin(rot || 0);
    sx = sx == null ? 1 : sx; sy = sy == null ? 1 : sy;
    const a = c * sx, b = s * sx, cc = -s * sy, d = c * sy;
    return { a: a, b: b, c: cc, d: d, e: wx - (a * ax + cc * ay), f: wy - (b * ax + d * ay) };
  }
  function mul(m, n) { // m ∘ n
    return {
      a: m.a * n.a + m.c * n.b, b: m.b * n.a + m.d * n.b,
      c: m.a * n.c + m.c * n.d, d: m.b * n.c + m.d * n.d,
      e: m.a * n.e + m.c * n.f + m.e, f: m.b * n.e + m.d * n.f + m.f,
    };
  }
  function ap(m, x, y) { return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f]; }
  function rotAround(px, py, ang) { return mk(px, py, px, py, ang, 1, 1); }
  G.mk = mk; G.ap = ap;

  function ik(K, A, L1, L2, bend) {
    const dx = A[0] - K[0], dy = A[1] - K[1];
    let d = Math.hypot(dx, dy);
    const stretch = d / (L1 + L2);
    d = U.clamp(d, Math.abs(L1 - L2) + 1e-3, L1 + L2 - 1e-3);
    const base = Math.atan2(dy, dx);
    const k = Math.acos(U.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1));
    return { T: [K[0] + L1 * Math.cos(base + bend * k), K[1] + L1 * Math.sin(base + bend * k)], stretch: stretch };
  }

  // ------------------------------------------------------------ estado
  const S = (G.s = {
    estado: 'libre', t: 0,           // tiempo en el estado
    X: -520, v: 0, aRoot: 0,          // raíz (punto medio entre tobillos) y velocidad
    Xcam: -520,                       // referencia de encuadre (no sigue al salto)
    pasoObjetivo: null,               // paso de precisión en curso {x, dir}
    pulsoDir: 0, xPulso: 0,
    pies: [], ultimoPaso: 0, pieSig: 0,
    cuerpoY: new U.Spring(4.2, 0.55), cuerpoDX: 0, inclin: 0, inclinV: 0,
    cola: new U.Spring(2.6, 0.22), respira: 0, reposoT: 0, guardia: 0,
    agachar: 0,                       // descenso extra del cuerpo (0..1) al anticipar
    // ataque
    carga: 0, cargaT: 0, nivel: 0, plan: null, C: [0, 0], vel: [0, 0], pieX: 0,
    pose: null, poseM: null, rot: 0, esc: [1, 1], ancla: null,
    ghost: null, ghostT: 0, ghostDur: 0.06, ghostA: 0.35, mezclaRig: 0,
    combo: 0, tUltGolpe: -9, golpeado: false, anda: 0,
    temblor: 0,
    // fuego en las plumas: frente de ignición (0..1) e intensidad por pluma
    fuego: [{ e: 0, d: 0, i: 0 }, { e: 0, d: 0, i: 0 }, { e: 0, d: 0, i: 0 }],
    calor: 0,                         // calor de combo (brasas en reposo)
    destello: 0, reflejoT: 3,
  });

  G.init = function () {
    M = B.R.man; P = M.poses; RIG = M.rig.info;
    BODY_PIV = RIG.body_pivot; TAIL_PIV = RIG.tail_pivot;
    const gT = P.guardia.toes;
    for (let i = 0; i < 2; i++) {
      const L = RIG.legs[i];
      const T0 = L.T0, A0 = L.A0, Ls = Math.hypot(A0[0] - T0[0], A0[1] - T0[1]);
      // rodilla oculta bajo las plumas, por encima y algo por delante del corvejón
      const th = (i === 0 ? 34 : 30) * Math.PI / 180, Lt = 44;
      const K0 = [T0[0] + Lt * Math.sin(th), T0[1] - Lt * Math.cos(th)];
      let bend = 1;
      const t1 = ik(K0, A0, Lt, Ls, 1).T, t2 = ik(K0, A0, Lt, Ls, -1).T;
      if (Math.hypot(t2[0] - T0[0], t2[1] - T0[1]) < Math.hypot(t1[0] - T0[0], t1[1] - T0[1])) bend = -1;
      legs[i] = {
        T0: T0, A0: A0, K0: K0, Lt: Lt, Ls: Ls, bend: bend,
        ang0: Math.atan2(A0[1] - T0[1], A0[0] - T0[0]),
        restDX: A0[0] - REST_MID, restY: A0[1] - GROUND_PX,
        cana: i === 0 ? 'rig_cana_tras' : 'rig_cana_del', pata: i === 0 ? 'rig_pata_tras' : 'rig_pata_del',
      };
      TOE_OFF[i] = gT[i === 0 ? 0 : gT.length - 1][0] - A0[0];
    }
  };

  G.reset = function (x) {
    S.estado = 'libre'; S.t = 0; S.X = x; S.v = 0; S.aRoot = 0; S.pasoObjetivo = null;
    S.pies = legs.map(function (L) {
      return { x: x + L.restDX, y: L.restY, apoyado: true, t: 0, dur: 0, x0: 0, x1: 0, h: 0, giro: 0 };
    });
    S.cuerpoY.x = 0; S.cuerpoY.v = 0; S.cola.x = 0; S.cola.v = 0; S.inclin = 0; S.inclinV = 0;
    S.pose = null; S.ghost = null; S.mezclaRig = 1; S.carga = 0; S.nivel = 0; S.plan = null;
    S.fuego.forEach(function (f) { f.e = 0; f.d = 0; f.i = 0; });
    S.calor = 0; S.combo = 0; S.agachar = 0; S.Xcam = x; S.anda = 0;
    S.muro = null;
    S.cuerpoDX = 0; S.ultimoPaso = -9; S.pulsoDir = 0; S.reposoT = 0; S.golpeado = false;
  };

  // ------------------------------------------------------------ geometría de poses
  const toes = (n) => P[n].toes;
  const backToe = (n) => P[n].toes[0];
  const frontToe = (n) => P[n].toes[P[n].toes.length - 1];
  const midToe = (n) => (P[n].toes.length > 1 ? (backToe(n)[0] + frontToe(n)[0]) / 2 : backToe(n)[0]);
  const cen = (n) => P[n].centroid;
  // altura (y del mundo) del centro del torso cuando la pose apoya en el suelo
  const cenGroundY = (n) => P[n].centroid[1] - backToe(n)[1];

  // pone una pose anclada por un punto del arte (ax,ay) en un punto del mundo (wx,wy)
  function ponerPose(n, ax, ay, wx, wy) {
    S.pose = n;
    S.ancla = [ax, ay, wx, wy];
    S.poseM = mk(ax, ay, wx, wy, S.rot, S.esc[0], S.esc[1]);
  }
  function rehacerM() {
    if (!S.pose) return;
    const a = S.ancla;
    S.poseM = mk(a[0], a[1], a[2], a[3], S.rot, S.esc[0], S.esc[1]);
  }
  // pose por centro de torso en C
  function poseCentro(n) { ponerPose(n, cen(n)[0], cen(n)[1], S.C[0], S.C[1]); }
  // pose apoyada: punto medio de dedos en x
  function poseSuelo(n, x, modo) {
    let tx;
    if (modo === 'tras') tx = backToe(n)[0];
    else if (modo === 'del') tx = frontToe(n)[0];
    else tx = midToe(n);
    ponerPose(n, tx, backToe(n)[1], x, 0);
    const c = ap(S.poseM, cen(n)[0], cen(n)[1]);
    S.C[0] = c[0]; S.C[1] = c[1];
  }
  // posición mundial de los dedos de la pose actual
  function toesMundo() {
    return toes(S.pose).map(function (t) { return ap(S.poseM, t[0], t[1]); });
  }

  // fantasma de la pose anterior: arrastre breve en los cambios de pose (más visible
  // en el aire, donde hay velocidad; casi un corte limpio en el suelo)
  function guardarGhost(dur, alfa) {
    S.ghost = capturarVisual();
    S.ghostT = 0; S.ghostDur = dur; S.ghostA = alfa == null ? 0.35 : alfa;
  }

  // ------------------------------------------------------------ distancias de ataque
  // Punto objetivo en el pecho del maniquí y alcance ideal según la carga.
  G.alcanceIdeal = function (c) { return CFG.atq.alcanceBase + CFG.atq.alcanceCarga * (c || 0); };
  // x de los dedos traseros (en el suelo) desde donde un salto con carga c es perfecto
  G.pieIdeal = function (c, objetivo) {
    const t = objetivo || B.Maniqui.objetivo(0);
    const cc = P.contacto, imp = P.impulso;
    const cContX = t[0] - (cc.claw[0] - cc.centroid[0]);
    return cContX - G.alcanceIdeal(c) - (imp.centroid[0] - backToe('impulso')[0]);
  };
  // raíz del rig (en guardia, quieto) desde la que un toque de garra es perfecto
  G.xIdeal = function (c) {
    let m = 0;
    for (let i = 0; i < 2; i++) m += (legs[i].restDX + TOE_OFF[i]) / 2;
    return G.pieIdeal(c || 0) + (midToe('flexion') - backToe('flexion')[0]) - m;
  };
  // pie trasero actual (para el rig: dedo trasero apoyado)
  G.pieTraseroX = function () {
    if (S.pose && S.estado !== 'libre') return toesMundo()[0][0];
    const p = S.pies[0];
    return (p.apoyado ? p.x : p.x1) + TOE_OFF[0];
  };
  // flexión anclada por el punto medio: su dedo trasero queda donde cae el del rig
  function pieTraseroTrasPrep() {
    const mid = (S.pies[0].x + TOE_OFF[0] + S.pies[1].x + TOE_OFF[1]) / 2;
    return mid - (midToe('flexion') - backToe('flexion')[0]);
  }
  // distancia firmada al punto ideal (negativa = demasiado lejos). Con carga, todo el
  // tramo entre el alcance de un toque y el de esa carga es perfecto: cargar alarga el
  // salto, nunca castiga estar a la distancia de siempre.
  G.errorDistancia = function (c) {
    const pie = S.estado === 'libre' ? pieTraseroTrasPrep() : (S.estado === 'carga' || S.estado === 'prep' || S.estado === 'flexion') ? toesMundo()[0][0] : G.pieTraseroX();
    const cerca = G.pieIdeal(0), lejos = G.pieIdeal(c || 0);
    return pie > cerca ? pie - cerca : pie < lejos ? pie - lejos : 0;
  };

  // ------------------------------------------------------------ actualización
  G.update = function (dt) {
    S.t += dt;
    const In = B.In;
    S.reflejoT -= dt;
    S.temblor = Math.max(0, S.temblor - dt * 3);
    if (S.ghost) { S.ghostT += dt; if (S.ghostT >= S.ghostDur) S.ghost = null; }

    // salto atrás con doble toque
    if (In.saltoAtras > 0 && (S.estado === 'libre' || S.estado === 'recupera')) {
      In.saltoAtras = -9;
      iniciarSaltoAtras();
    }

    switch (S.estado) {
      case 'libre': actLibre(dt); break;
      case 'prep': actPrep(dt); break;
      case 'carga': actCarga(dt); break;
      case 'despegue': actDespegue(dt); break;
      case 'vuelo': actVuelo(dt); break;
      case 'rebote': actRebote(dt); break;
      case 'aterriza': actAterriza(dt); break;
      case 'flexion': actFlexion(dt); break;
      case 'recupera': actRecupera(dt); break;
      case 'salto': actSalto(dt); break;
    }
    actFuego(dt);
    if (S.estado === 'libre' || S.estado === 'salto') S.Xcam = S.estado === 'libre' ? S.X : S.C[0] - 25;
    if (S.mezclaRig < 1 && S.estado === 'libre') S.mezclaRig = Math.min(1, S.mezclaRig + dt / 0.12);
  };

  function cambiar(e) {
    S.estado = e; S.t = 0;
    B.evento('estado', e);
  }

  // ---------------------------------------------------------------- libre (rig)
  function muroX() {
    // la raíz no puede acercarse más: desde ahí aún cabe un salto hacia delante y las
    // poses de anticipación (cabeza adelantada) no invaden el maniquí
    if (S.muro == null) S.muro = G.xIdeal(0) + CFG.mov.cercaMax;
    return Math.min(S.muro, B.Maniqui.frenteX() - 112 - CFG.mov.margenMuro);
  }
  G.muroX = muroX;

  function actLibre(dt) {
    const In = B.In, C = CFG.mov;
    const dir = In.dir();
    // ataque: anticipación inmediata
    if (In.tomarGarra()) { iniciarPrep(); return; }

    // pasos de precisión: un toque corto recorre siempre la misma distancia
    if (dir !== 0 && dir !== S.pulsoDir) { S.pulsoDir = dir; S.xPulso = S.X; S.pasoObjetivo = null; }
    if (dir === 0 && S.pulsoDir !== 0) {
      const k = S.pulsoDir > 0 ? 'der' : 'izq';
      const dur = In.tSuelta[k] - In.tPulsa[k];
      if (dur >= 0 && dur < C.toqueMax && Math.abs(S.X - S.xPulso) < C.pasoCorto) {
        S.pasoObjetivo = { x: S.xPulso + S.pulsoDir * C.pasoCorto, dir: S.pulsoDir };
      }
      S.pulsoDir = 0;
    }

    const wall = muroX();
    let vObj = 0, acel = C.frena;
    if (dir !== 0) {
      S.pasoObjetivo = null;
      vObj = dir > 0 ? C.velMax : -C.velMaxAtras;
      // aproximación: cerca del muro afina el paso
      if (dir > 0) {
        const libre = wall - S.X;
        vObj *= U.clamp(libre / C.aproxZona, 0.18, 1);
        if (libre <= 0.5) vObj = 0;
      }
      if (S.X <= CFG.mundo.limiteIzq + 2 && dir < 0) vObj = 0;
      acel = (S.v !== 0 && Math.sign(S.v) !== dir) ? C.giro : C.acel;
      S.reposoT = 0;
    } else if (S.pasoObjetivo) {
      // perfil de frenado que llega justo al objetivo
      const resto = S.pasoObjetivo.x - S.X;
      if (Math.abs(resto) < 0.4 || Math.sign(resto) !== S.pasoObjetivo.dir) { S.pasoObjetivo = null; vObj = 0; }
      else vObj = Math.sign(resto) * Math.min(Math.sqrt(2 * C.frena * 0.55 * Math.abs(resto)), 230);
      acel = C.acel;
    } else {
      // imán suave: si se suelta muy cerca del punto ideal, se asienta en él
      const err = G.errorDistancia(0);
      if (Math.abs(S.v) < 60 && Math.abs(err) < 9 && Math.abs(err) > 0.5) {
        vObj = U.clamp(-err * 6, -40, 40);
        acel = 600;
      }
      S.reposoT += dt;
    }
    const v0 = S.v;
    S.v = U.approach(S.v, vObj, acel * dt);
    let nx = S.X + S.v * dt;
    if (nx > wall) { nx = Math.max(S.X, wall); if (S.v > 0) S.v = 0; }
    if (nx < CFG.mundo.limiteIzq) { nx = CFG.mundo.limiteIzq; if (S.v < 0) S.v = 0; }
    S.aRoot = (S.v - v0) / dt;
    S.X = nx;

    actRig(dt);
  }

  // ---------------------------------------------------------------- rig: pasos y cuerpo
  // Al andar, los pies se recogen bajo el cuerpo (como un ave al caminar); en guardia
  // vuelven a la base ancha del arte. Así cada pata trabaja dentro de su alcance.
  const ANDA_DX = [26, -10];
  const ALC = { apoyo: 0.975, aterriza: 0.95, bajadaMax: 26 };

  function casa(i, xRaiz) {
    return (xRaiz == null ? S.X : xRaiz) + legs[i].restDX + ANDA_DX[i] * S.anda;
  }
  // rango horizontal (respecto a la raíz) donde el tobillo apoyado queda al alcance
  // de la pata con el cuerpo bajado 'bajada' px y una extensión máxima 'ext'
  function rangoAlcance(i, bajada, ext) {
    const L = legs[i];
    const dy = (L.A0[1] - L.K0[1]) - bajada;
    const r = ext * (L.Lt + L.Ls);
    const hr = Math.sqrt(Math.max(0, r * r - dy * dy));
    const kx = L.K0[0] - REST_MID;
    return [kx - hr, kx + hr];
  }

  function actRig(dt) {
    const C = CFG.mov;
    const sp = Math.abs(S.v) / C.velMax;
    const dirV = Math.sign(S.v);
    // guardia (cerca del alcance) frente a reposo (lejos o quieto mucho rato)
    const err = Math.abs(G.errorDistancia(0));
    const guardObj = err < 130 ? 1 : S.reposoT > 3 ? 0 : 0.5;
    S.guardia = U.expDecay(S.guardia, guardObj, 3, dt);
    // factor de marcha (los pies se recogen al andar; los pasos de precisión no)
    const andaObj = S.pasoObjetivo ? 0 : U.smooth(Math.abs(S.v) / 230);
    S.anda = U.expDecay(S.anda, andaObj, andaObj > S.anda ? 7 : 5, dt);

    // pies en el aire
    let enAire = -1;
    for (let i = 0; i < 2; i++) {
      const p = S.pies[i];
      if (p.apoyado) continue;
      enAire = i;
      // si la otra pata está a punto de salirse de su alcance, este paso se acorta
      const o = S.pies[1 - i];
      if (o.apoyado && Math.abs(S.v) > 8) {
        const rg = rangoAlcance(1 - i, ALC.bajadaMax, ALC.apoyo);
        const u = o.x - S.X;
        const margen = S.v > 0 ? u - rg[0] : rg[1] - u;
        const tLim = margen / Math.abs(S.v);
        const durCorta = p.t + Math.max(0.03, tLim - 0.012);
        if (durCorta < p.dur) p.dur = durCorta;
      }
      const pr0 = U.clamp(p.t / p.dur, 0, 1);
      p.t += dt;
      const pr = U.clamp(p.t / p.dur, 0, 1);
      const L = legs[i];
      // reobjetivo suave si cambia la velocidad durante el paso; el pie nunca retrocede
      const objetivo = destinoPaso(i, p.dur - p.t);
      p.x1 = U.lerp(p.x1, objetivo, U.clamp(dt * 10, 0, 1) * (1 - pr));
      if ((p.x1 - p.x) * p.sent < 0) p.x1 = p.x;
      // avance monótono: recorre la fracción de camino que la curva asigna a este instante
      const e0 = U.smoother(pr0), e1 = U.smoother(pr);
      p.x = e0 >= 1 ? p.x1 : p.x + (p.x1 - p.x) * U.clamp((e1 - e0) / (1 - e0), 0, 1);
      p.y = L.restY - p.h * Math.pow(Math.sin(Math.PI * pr), 0.85);
      // el pie en el aire nunca se queda más lejos de lo que alcanza la pata
      const K = ap(matrizCuerpo(), L.K0[0], L.K0[1]), rMax = 0.985 * (L.Lt + L.Ls);
      const dyK = p.y - K[1];
      if (Math.hypot(p.x - K[0], dyK) > rMax) {
        const hx = Math.sqrt(Math.max(0, rMax * rMax - dyK * dyK));
        p.x = K[0] + Math.sign(p.x - K[0]) * hx;
      }
      p.giro = pr < 0.25 ? -0.22 * (pr / 0.25) * p.sent : pr > 0.8 ? -0.22 * (1 - (pr - 0.8) / 0.2) * p.sent * 0.4 : -0.22 * p.sent;
      if (pr >= 1) {
        p.apoyado = true; p.x1 = p.x; p.y = L.restY; p.giro = 0;
        S.ultimoPaso = B.tiempo;
        S.cuerpoY.v += 26 + 70 * sp;     // peso que cae sobre la pata
        S.cola.v += (1.2 + 2.2 * sp) * 0.25;
        B.evento('paso', { pie: i, x: p.x + TOE_OFF[i], vel: S.v });
        if (B.Efectos) B.Efectos.polvoPaso(p.x + TOE_OFF[i], legs[i].restY + 28, S.v, sp);
        if (B.Audio) B.Audio.paso(sp, i);
      }
    }
    // ¿hace falta dar un paso?
    if (enAire < 0 && B.tiempo - S.ultimoPaso > 0.015) {
      const thr = 10 + 34 * sp * sp;
      // al arrancar, el paso se anticipa (el pie sale casi a la vez que el cuerpo)
      const anticipo = Math.abs(S.v) * 0.1 * (1 - sp);
      let best = -1, bestErr = 0;
      for (let i = 0; i < 2; i++) {
        const home = casa(i);
        const e = (S.pies[i].x - home) * (dirV || 1);
        const ae = Math.abs(S.pies[i].x - home);
        // detrás de su sitio en la dirección del movimiento, o descolocado en reposo
        let quiere = (Math.abs(S.v) > 8 ? -e + anticipo > thr : ae > 7.5) || ae > 62;
        // o a punto de quedar fuera del alcance de la pata
        if (Math.abs(S.v) > 8) {
          const rg = rangoAlcance(i, ALC.bajadaMax, ALC.apoyo), u = S.pies[i].x - S.X;
          if ((S.v > 0 ? u - rg[0] : rg[1] - u) < Math.abs(S.v) * 0.05) { quiere = true; }
        }
        if (quiere && ae > bestErr) { best = i; bestErr = ae; }
      }
      if (best >= 0) {
        const p = S.pies[best];
        p.apoyado = false; p.t = 0;
        p.dur = Math.abs(S.v) > 8 ? U.lerp(0.23, 0.165, sp) : 0.2;
        p.x0 = p.x;
        p.x1 = destinoPaso(best, p.dur);
        p.sent = Math.sign(p.x1 - p.x0) || 1;
        const dist = Math.abs(p.x1 - p.x0);
        p.h = U.clamp(8 + dist * 0.3, 9, 36);
      }
    }
    // cuerpo: descenso con la velocidad, subida a media zancada, inclinación y respiración
    let subida = 0;
    if (enAire >= 0) {
      const p = S.pies[enAire];
      subida = Math.sin(Math.PI * U.clamp(p.t / p.dur, 0, 1)) * (2 + 5 * sp);
    }
    const baja = 3 + 9 * sp + 5 * S.guardia + 14 * S.agachar;
    // las caderas bajan lo necesario para que ninguna pata apoyada se estire de más
    const nec = bajadaNecesaria();
    S.cuerpoY.step(dt, Math.max(baja - subida, nec + 1.5));
    S.cuerpoY.x = U.clamp(S.cuerpoY.x, -8, 30);
    if (S.cuerpoY.x < nec) { S.cuerpoY.x = Math.min(nec, 30); if (S.cuerpoY.v < 0) S.cuerpoY.v = 0; }
    // inclinación: hacia delante al acelerar, atrás al frenar; algo adelante en guardia
    const inclObj = U.clamp(S.aRoot * 0.000022 + S.v * 0.00009 + 0.03 * S.guardia + 0.06 * S.agachar, -0.11, 0.12);
    S.inclinV += ((inclObj - S.inclin) * 140 - S.inclinV * 18) * dt;
    S.inclin += S.inclinV * dt;
    // cola: muelle empujado por la aceleración vertical del cuerpo y la horizontal
    S.cola.step(dt, 0.012 * S.guardia - 0.008 * sp, -S.cuerpoY.v * 0.02 + S.aRoot * 0.00012);
    S.cola.x = U.clamp(S.cola.x, -0.12, 0.12);
    S.respira += dt * (0.32 + 0.25 * sp) * Math.PI * 2;
    // desplazamiento del peso hacia la pata de apoyo
    let dxObj = 0;
    if (enAire >= 0) dxObj = (S.pies[1 - enAire].x - casa(1 - enAire)) * 0.18;
    S.cuerpoDX = U.expDecay(S.cuerpoDX, dxObj, 10, dt);
    S.agachar = U.expDecay(S.agachar, 0, 14, dt);
  }

  // cuánto debe bajar el cuerpo (px) para que las patas apoyadas no superen su alcance
  function bajadaNecesaria() {
    const Mb0 = matrizCuerpo(0);
    let nec = -99;
    for (let i = 0; i < 2; i++) {
      const p = S.pies[i];
      if (!p.apoyado) continue;
      const L = legs[i];
      const K = ap(Mb0, L.K0[0], L.K0[1]);
      const r = ALC.apoyo * (L.Lt + L.Ls);
      const dx = p.x - K[0];
      const dyMax = Math.sqrt(Math.max(0, r * r - dx * dx));
      nec = Math.max(nec, (L.restY - K[1]) - dyMax);
    }
    return nec;
  }

  // dónde debe caer el pie i si el paso dura 'resto' segundos más
  function destinoPaso(i, resto) {
    const C = CFG.mov;
    const sp = Math.abs(S.v) / C.velMax;
    const xr = S.X + S.v * Math.max(0, resto);           // raíz prevista al apoyar
    const home = casa(i, xr);
    if (Math.abs(S.v) < 8) {
      if (S.pasoObjetivo) return S.pasoObjetivo.x + legs[i].restDX;
      return home;
    }
    const lead = (10 + 34 * sp * sp) * 0.9;
    let x = home + Math.sign(S.v) * lead;
    // dentro del alcance de la pata (con margen para seguir apoyada mientras avanza)
    const rg = rangoAlcance(i, 8, ALC.aterriza);
    x = U.clamp(x, xr + rg[0], xr + rg[1]);
    if (Math.sign(S.v) > 0) x = Math.min(x, muroX() + legs[i].restDX + 30);
    return x;
  }

  // transforma del rig (cuerpo) a mundo
  function matrizCuerpo(alturaY) {
    const br = 1 + 0.0065 * Math.sin(S.respira) * (1 - 0.5 * Math.min(1, Math.abs(S.v) / 200));
    const wx = S.X + (BODY_PIV[0] - REST_MID) + S.cuerpoDX;
    const wy = (BODY_PIV[1] - GROUND_PX) + (alturaY == null ? S.cuerpoY.x : alturaY);
    return mk(BODY_PIV[0], BODY_PIV[1], wx, wy, S.inclin, 1, br);
  }

  // calcula todo lo necesario para dibujar el rig (y guardar fantasmas)
  function visualRig() {
    const Mb = matrizCuerpo();
    const Mt = mul(Mb, rotAround(TAIL_PIV[0], TAIL_PIV[1], S.cola.x));
    const piernas = [];
    for (let i = 0; i < 2; i++) {
      const L = legs[i], p = S.pies[i];
      const K = ap(Mb, L.K0[0], L.K0[1]);
      const A = [p.x, p.y];
      // seguridad: si el pie quedara fuera de alcance, la rodilla (bajo las plumas) cede
      const dK = Math.hypot(A[0] - K[0], A[1] - K[1]), Lmax = (L.Lt + L.Ls) * 0.998;
      if (dK > Lmax) { const f = (dK - Lmax) / dK; K[0] += (A[0] - K[0]) * f; K[1] += (A[1] - K[1]) * f; }
      const r = ik(K, A, L.Lt, L.Ls, L.bend);
      const T = r.T;
      const ang = Math.atan2(A[1] - T[1], A[0] - T[0]) - L.ang0;
      const mc = mk(L.T0[0], L.T0[1], T[0], T[1], ang, 1, 1);
      let mp, curl = false;
      if (!p.apoyado) {
        const pr = U.clamp(p.t / p.dur, 0, 1);
        curl = pr > 0.16 && pr < 0.84;
      }
      if (curl) {
        // pata recogida: su tobillo sigue al nuestro, girada con la caña
        const ci = RIG.curl;
        mp = mk(ci.ankle[0], ci.ankle[1], A[0], A[1], ang * 0.55 + p.giro * 0.5, 1, 1);
      } else {
        mp = mk(L.A0[0], L.A0[1], A[0], A[1], p.giro || 0, 1, 1);
      }
      piernas.push({ mc: mc, mp: mp, curl: curl, i: i, stretch: dK / (L.Lt + L.Ls) });
    }
    return { tipo: 'rig', Mb: Mb, Mt: Mt, piernas: piernas };
  }

  function capturarVisual() {
    if (S.estado === 'libre' && S.mezclaRig >= 1 || !S.pose) return visualRig();
    return { tipo: 'pose', pose: S.pose, m: S.poseM };
  }

  // ---------------------------------------------------------------- ataque
  function iniciarPrep(desdeFlexion) {
    const pieX = desdeFlexion ? toesMundo()[0][0] : pieTraseroTrasPrep();
    if (!desdeFlexion) guardarGhost(0.05, 0.3);
    S.v = 0;
    S.rot = 0; S.esc = [1.035, 0.955];
    poseSuelo('flexion', pieX, 'tras');
    S.carga = 0; S.cargaT = 0; S.nivel = 0;
    cambiar('prep');
    B.evento('ataque_inicio', { pie: pieX, err: pieX - G.pieIdeal(0) });
    if (B.Audio) B.Audio.anticipa();
  }

  function actPrep(dt) {
    const d = CFG.atq.prep;
    const k = U.clamp(S.t / d, 0, 1);
    S.esc = [U.lerp(1.035, 1.0, U.easeOut(k)), U.lerp(0.955, 1.0, U.easeOut(k))];
    rehacerM();
    if (S.t >= d) {
      if (B.In.garra) { cambiar('carga'); if (B.Audio) B.Audio.cargaInicio(); }
      else iniciarDespegue(0);
    }
  }

  function actCarga(dt) {
    const th = CFG.atq.cargaTiempo;
    S.cargaT += dt;
    S.carga = U.clamp(S.cargaT / th[2], 0, 1);
    let nivel = 0;
    for (let i = 0; i < 3; i++) if (S.cargaT >= th[i]) nivel = i + 1;
    if (nivel > S.nivel) {
      S.nivel = nivel;
      S.fuego[nivel - 1].e = 0.001; S.fuego[nivel - 1].d = 0; S.fuego[nivel - 1].i = 1;
      S.destello = 1;
      B.evento('carga_nivel', nivel);
      if (B.Audio) B.Audio.cargaNivel(nivel);
      if (B.Efectos) B.Efectos.chispaCarga(nivel);
      if (nivel === 3) S.reflejoT = 0;
    }
    // temblor contenido que crece con la carga; se hunde un poco más
    const tr = 0.4 + 1.6 * S.carga;
    S.esc = [1.0 + 0.012 * S.carga, 1.0 - 0.02 * S.carga];
    S.rot = 0.006 * U.noise1(S.t * 38) * tr;
    S.ancla[2] = S.ancla[2]; // el pie no se mueve
    rehacerM();
    S.jitter = [U.noise1(S.t * 41 + 3) * tr, U.noise1(S.t * 37 + 9) * tr * 0.6];
    if (B.Audio) B.Audio.cargaSostener(S.carga);
    if (!B.In.garra) { S.jitter = null; iniciarDespegue(S.carga); }
  }

  // planifica el salto completo: trayectoria, resultado y momento de contacto
  function planificar(c, pieX) {
    const A = CFG.atq, g = CFG.mundo.gravedad;
    const imp = P.impulso, cc = P.contacto;
    const C0 = [pieX + (imp.centroid[0] - backToe('impulso')[0]), -(backToe('impulso')[1] - imp.centroid[1])];
    const tC = A.subidaContacto + A.despegue;
    const obj = B.Maniqui.objetivo(tC);           // punto del pecho previsto al contacto
    const off = [cc.claw[0] - cc.centroid[0], cc.claw[1] - cc.centroid[1]];
    const Cc = [obj[0] - off[0], obj[1] - off[1]];
    const ideal = G.alcanceIdeal(c), idealMin = G.alcanceIdeal(0);
    const necesita = Cc[0] - C0[0];
    const err = necesita > ideal ? necesita - ideal : necesita < idealMin ? necesita - idealMin : 0;
    const tc = A.subidaContacto;
    const vy = (Cc[1] - C0[1] - g * tc * tc / 2) / tc;
    let res, vx, golpe = true;
    if (err > A.margenRozado) {
      res = 'corto'; golpe = false;
      // salto que se queda corto: cae antes del maniquí
      const tVuelo = (-vy + Math.sqrt(vy * vy + 2 * g * 2)) / g;
      const aterrizaC = Cc[0] - 70;
      vx = U.clamp((aterrizaC - C0[0]) / (tVuelo + 0.08), 300, (ideal + A.margenRozado) / tc);
    } else {
      if (Math.abs(err) <= A.tolCertero) res = 'certero';
      else if (Math.abs(err) <= A.tolBueno) res = 'bueno';
      else if (err > 0) res = 'rozado';
      else res = 'ahogado';
      vx = Math.max(necesita, 0) / tc;
    }
    // contragolpe: el maniquí vuelve hacia el gallo en el momento del impacto
    const contra = golpe && B.Maniqui.velocidadHacia(tC) > 0.35;
    return { c: c, C0: C0, vx: vx, vy: vy, tc: tc, Cc: Cc, obj: obj, res: res, golpe: golpe, err: err, contra: contra, tl: 0 };
  }

  function iniciarDespegue(c) {
    const pieX = toesMundo()[0][0];
    S.plan = planificar(c, pieX);
    guardarGhost(0.045, 0.38);
    S.rot = 0; S.esc = [0.97, 1.04];
    poseSuelo('impulso', pieX, 'tras');
    cambiar('despegue');
    B.evento('despegue', { carga: c, res: S.plan.res, err: Math.round(S.plan.err) });
    if (B.Audio) B.Audio.despegue(c);
    if (B.Efectos) B.Efectos.despegue(pieX, c);
    // las plumas se encienden del todo al soltar con carga; sin carga, chispa leve
    if (c > 0.05) S.fuego.forEach(function (f, i) { if (i < S.nivel) { f.e = 1; f.i = 1; } });
  }

  function actDespegue(dt) {
    const d = CFG.atq.despegue;
    const k = U.clamp(S.t / d, 0, 1);
    S.esc = [U.lerp(0.97, 1.0, k), U.lerp(1.04, 1.0, k)];
    rehacerM();
    if (S.t >= d) {
      const pl = S.plan;
      S.C = pl.C0.slice();
      S.vel = [pl.vx, pl.vy];
      S.rot = 0; S.esc = [1, 1];
      poseCentro('impulso');
      cambiar('vuelo');
    }
  }

  function actVuelo(dt) {
    const pl = S.plan, g = CFG.mundo.gravedad;
    pl.tl += dt;
    // pose: impulso un instante, luego extensión hasta el contacto (o el fallo)
    const n = pl.tl < 0.035 ? 'impulso' : 'extension_fallo';
    if (pl.golpe && pl.tl >= pl.tc - 1e-6) {
      // contacto exacto en el instante planificado
      S.C = pl.Cc.slice();
      S.rot = 0; S.esc = [1, 1];
      guardarGhost(0.05, 0.5);
      poseCentro('contacto');
      contacto();
      return;
    }
    S.vel[1] += g * dt;
    if (!pl.golpe && pl.tl > pl.tc) S.vel[0] *= Math.exp(-3.2 * dt);
    S.C[0] += S.vel[0] * dt;
    S.C[1] += S.vel[1] * dt;
    // sin atravesar el maniquí
    const lim = B.Maniqui.frenteX() - 205;
    if (S.C[0] > lim) { S.C[0] = lim; S.vel[0] = Math.min(S.vel[0], 0); }
    // inclinación con la trayectoria, suave
    S.rot = U.clamp(S.vel[1] * 0.00005, -0.05, 0.08);
    if (n !== S.pose) guardarGhost(0.04, 0.45);
    poseCentro(n);
    if (!pl.golpe && pl.tl > pl.tc) {
      if (!pl.fallado) { pl.fallado = true; B.evento('fallo', { err: Math.round(pl.err) }); if (B.Audio) B.Audio.fallo(); if (B.Juego) B.Juego.fallo(); }
      // cae: cambia a la pose de primer apoyo cuando baja
      if (S.vel[1] > 0) { if (S.pose !== 'primer_apoyo') guardarGhost(0.05, 0.4); poseCentro('primer_apoyo'); }
      comprobarAterrizaje();
    }
  }

  function contacto() {
    const pl = S.plan;
    S.combo = (B.tiempo - S.tUltGolpe < CFG.atq.ventanaCombo + 0.9) ? S.combo + 1 : 1;
    S.tUltGolpe = B.tiempo;
    const tier = pl.res;
    const fuerza = { certero: 1, bueno: 0.78, rozado: 0.5, ahogado: 0.55 }[tier] * (1 + 0.85 * pl.c);
    const garra = ap(S.poseM, P.contacto.claw[0], P.contacto.claw[1]);
    cambiar('golpe');
    S.golpeado = true;
    const hs = CFG.atq.hitstop[tier === 'certero' ? (pl.c > 0.95 ? 3 : 2) : pl.c > 0.5 ? 1 : 0];
    B.evento('contacto', { res: tier, carga: pl.c, contra: pl.contra, combo: S.combo, x: garra[0], y: garra[1] });
    if (B.Juego) B.Juego.impacto({ res: tier, carga: pl.c, fuerza: fuerza, x: garra[0], y: garra[1], contra: pl.contra, combo: S.combo, hitstop: hs });
    S.calor = Math.min(1, S.calor + 0.16 + 0.1 * pl.c);
    // el fuego de las plumas se descarga en el golpe
    S.fuego.forEach(function (f) { if (f.i > 0.05) f.d = Math.max(f.d, 0.001); });
  }

  // llamado por el juego cuando termina la congelación del impacto
  G.finGolpe = function () {
    if (S.estado !== 'golpe') return;
    const pl = S.plan, g = CFG.mundo.gravedad;
    // rebote calculado para caer a la distancia ideal de un toque (variación por fuerza)
    const pa = P.primer_apoyo;
    const yL = -(backToe('primer_apoyo')[1] - pa.centroid[1]);
    const vy = CFG.atq.rebote.vy - 120 * pl.c;
    const dy = yL - S.C[1];
    const tL = (-vy + Math.sqrt(vy * vy + 2 * g * dy)) / g;
    // donde quedaría el pie trasero de la flexión tras aterrizar
    const pieObj = G.pieIdeal(0, B.Maniqui.objetivo(0)) - 18 * pl.c + (pl.res === 'certero' ? 0 : 10);
    const cFlex = pieObj + (cen('flexion')[0] - backToe('flexion')[0]);
    const cLand = cFlex - 16;
    S.vel = [(cLand - S.C[0]) / tL, vy];
    S.rebote = { tL: tL, t: 0 };
    cambiar('rebote');
  };

  function actRebote(dt) {
    const g = CFG.mundo.gravedad;
    S.vel[1] += g * dt;
    S.C[0] += S.vel[0] * dt;
    S.C[1] += S.vel[1] * dt;
    S.rot = U.clamp(-0.06 + S.t * 0.25, -0.06, 0.02);
    const n = S.t < 0.05 ? 'contacto' : 'primer_apoyo';
    if (n !== S.pose) guardarGhost(0.05, 0.4);
    poseCentro(n);
    comprobarAterrizaje();
  }

  function comprobarAterrizaje() {
    const pa = P.primer_apoyo;
    const yL = -(backToe('primer_apoyo')[1] - pa.centroid[1]);
    if (S.C[1] >= yL && S.vel[1] > 0) {
      S.C[1] = yL;
      const vImpacto = S.vel[1];
      S.vel = [S.vel[0] * 0.25, 0];
      S.rot = 0; S.esc = [1.06, 0.93];
      if (S.pose !== 'primer_apoyo') guardarGhost(0.05, 0.35);
      poseCentro('primer_apoyo');
      cambiar('aterriza');
      const pie = toesMundo()[0];
      B.evento('aterriza', { x: pie[0], v: vImpacto });
      if (B.Efectos) B.Efectos.aterrizaje(pie[0], S.plan && S.plan.c);
      if (B.Audio) B.Audio.aterriza(Math.min(1, vImpacto / 1400));
    }
  }

  function actAterriza(dt) {
    const k = U.clamp(S.t / 0.065, 0, 1);
    // el pie apoyado no se mueve: el cuerpo se asienta
    S.esc = [U.lerp(1.06, 1, k), U.lerp(0.93, 1, k)];
    const pie = S.ancla;
    S.poseM = mk(pie[0], pie[1], pie[2], pie[3], 0, S.esc[0], S.esc[1]);
    if (S.t >= 0.065) {
      // flexión: continúa el centro del cuerpo (el cuerpo baja, las patas absorben)
      const c = ap(S.poseM, cen('primer_apoyo')[0], cen('primer_apoyo')[1]);
      const xBack = c[0] + 10 - (cen('flexion')[0] - backToe('flexion')[0]);
      guardarGhost(0.05, 0.3);
      S.esc = [1.03, 0.96];
      poseSuelo('flexion', xBack, 'tras');
      cambiar('flexion');
    }
  }

  function actFlexion(dt) {
    const k = U.clamp(S.t / 0.09, 0, 1);
    S.esc = [U.lerp(1.03, 1, k), U.lerp(0.96, 1, k)];
    rehacerM();
    // ventana de combo: la flexión del aterrizaje sirve de anticipación
    if (S.t > 0.02 && B.In.tomarGarra(CFG.atq.buffer + 0.12)) {
      S.carga = 0; S.cargaT = 0; S.nivel = 0;
      if (B.In.garra) { S.t = 0; cambiar('carga'); if (B.Audio) B.Audio.cargaInicio(); }
      else iniciarDespegue(0);
      return;
    }
    if (S.t >= 0.1) {
      const tw = toesMundo();
      const mid = (tw[0][0] + tw[tw.length - 1][0]) / 2;
      guardarGhost(0.05, 0.3);
      poseSuelo('recuperacion', mid, 'mid');
      cambiar('recupera');
    }
  }

  function actRecupera(dt) {
    if (B.In.tomarGarra()) {
      // atacar cancela la recuperación
      const tw = toesMundo();
      const mid = (tw[0][0] + tw[tw.length - 1][0]) / 2;
      guardarGhost(0.05, 0.3);
      poseSuelo('flexion', mid, 'mid');
      S.carga = 0; S.cargaT = 0; S.nivel = 0;
      cambiar('prep');
      if (B.Audio) B.Audio.anticipa();
      return;
    }
    if (S.t >= 0.1 || (B.In.dir() !== 0 && S.t >= 0.05)) volverAlRig(0.07);
  }

  function volverAlRig(mezcla) {
    // los pies del rig nacen donde están los de la pose (sin saltos)
    const tw = toesMundo();
    const tb = tw[0], tf = tw[tw.length - 1];
    S.pies[0].x = tb[0] - TOE_OFF[0]; S.pies[1].x = tf[0] - TOE_OFF[1];
    S.pies.forEach(function (p, i) { p.apoyado = true; p.y = legs[i].restY; p.giro = 0; });
    S.X = (S.pies[0].x + S.pies[1].x) / 2;
    // cada pie dentro del alcance de su pata (los pasos de asiento hacen el resto)
    S.anda = 0;
    for (let i = 0; i < 2; i++) {
      const rg = rangoAlcance(i, 6, 0.97);
      S.pies[i].x = U.clamp(S.pies[i].x, S.X + rg[0], S.X + rg[1]);
    }
    S.v = 0; S.aRoot = 0; S.pasoObjetivo = null; S.pulsoDir = 0;
    S.cuerpoY.x = 6; S.cuerpoY.v = -20; S.inclin = 0.02; S.inclinV = 0;
    S.ultimoPaso = B.tiempo - 0.01;
    guardarGhost(mezcla, 0.3);
    S.mezclaRig = 1;
    S.pose = null;
    cambiar('libre');
    S.reposoT = 0;
  }

  // ---------------------------------------------------------------- salto atrás
  function iniciarSaltoAtras() {
    guardarGhost(0.06, 0.35);
    const mid = (S.pies[0].x + TOE_OFF[0] + S.pies[1].x + TOE_OFF[1]) / 2;
    S.rot = 0; S.esc = [1, 1];
    poseSuelo('retroceso', mid, 'mid');
    S.vel = [-520, -900];
    S.C = ap(S.poseM, cen('retroceso')[0], cen('retroceso')[1]);
    S.salto = { y0: S.C[1] };
    cambiar('salto');
    B.evento('salto_atras', {});
    if (B.Audio) B.Audio.despegue(0.2);
  }
  function actSalto(dt) {
    const g = CFG.mundo.gravedad;
    S.vel[1] += g * dt;
    S.C[0] += S.vel[0] * dt;
    S.C[1] += S.vel[1] * dt;
    if (S.C[0] < CFG.mundo.limiteIzq + 60) { S.C[0] = CFG.mundo.limiteIzq + 60; S.vel[0] = 0; }
    // impulso hacia atrás con la zancada abierta; al caer, recoge las patas bajo el cuerpo
    const n = S.vel[1] > 120 ? 'recuperacion' : 'retroceso';
    if (n !== S.pose) guardarGhost(0.05, 0.4);
    poseCentro(n);
    const yL = -(backToe(n)[1] - cen(n)[1]);
    if (S.C[1] >= yL && S.vel[1] > 0) {
      S.C[1] = yL;
      poseCentro(n);
      if (B.Efectos) B.Efectos.aterrizaje(toesMundo()[0][0], 0);
      if (B.Audio) B.Audio.aterriza(0.4);
      volverAlRig(0.06);
      S.cuerpoY.x = 10; S.cuerpoY.v = 40;
    }
  }

  // ---------------------------------------------------------------- fuego de plumas
  function actFuego(dt) {
    S.calor = Math.max(0, S.calor - dt * (B.tiempo - S.tUltGolpe > CFG.atq.ventanaCombo + 0.9 ? 0.25 : 0.04));
    if (B.tiempo - S.tUltGolpe > CFG.atq.ventanaCombo + 0.9) S.combo = 0;
    S.destello = Math.max(0, S.destello - dt * 4);
    for (let i = 0; i < 3; i++) {
      const f = S.fuego[i];
      // ignición progresiva raíz -> punta
      if (f.e > 0 && f.e < 1) f.e = Math.min(1, f.e + dt / 0.16);
      // disipación: se apaga desde la raíz hacia la punta
      if (f.d > 0) {
        f.d = Math.min(1, f.d + dt / 0.55);
        f.i = Math.max(0, f.i - dt * 0.9);
        if (f.d >= 1 || f.i <= 0) { f.e = 0; f.d = 0; f.i = 0; }
      }
    }
    // al despegar sin carga ni nivel, las plumas sueltan un pulso breve según el calor
  }

  // ---------------------------------------------------------------- consultas
  G.enSuelo = function () { return ['libre', 'prep', 'carga', 'despegue', 'aterriza', 'flexion', 'recupera'].indexOf(S.estado) >= 0; };
  G.alturaCentro = function () {
    if (S.estado === 'libre') return 0;
    const n = S.pose;
    const gy = cenGroundY(n);
    return Math.max(0, gy - S.C[1]);
  };
  G.centroMundo = function () {
    if (S.pose && S.estado !== 'libre') return ap(S.poseM, cen(S.pose)[0], cen(S.pose)[1]);
    const Mb = matrizCuerpo();
    return ap(Mb, P.guardia.centroid[0], P.guardia.centroid[1]);
  };
  G.picoMundo = function () {
    if (S.pose && S.estado !== 'libre') return ap(S.poseM, P[S.pose].beak[0], P[S.pose].beak[1]);
    return ap(matrizCuerpo(), P.guardia.beak[0], P.guardia.beak[1]);
  };
  G.garraMundo = function () {
    if (!S.pose || S.estado === 'libre') return null;
    return ap(S.poseM, P[S.pose].claw[0], P[S.pose].claw[1]);
  };
  // pies en el mundo para sombras: [x, y] de cada contacto
  G.piesMundo = function () {
    if (S.estado === 'libre' || !S.pose) return S.pies.map(function (p, i) { return [p.x + TOE_OFF[i], p.y - legs[i].restY]; });
    return toesMundo().map(function (t) { return [t[0], t[1]]; });
  };

  // ---------------------------------------------------------------- dibujo
  function dibujarVisual(ctx, vis, alpha) {
    if (alpha <= 0.003) return;
    const R = B.R;
    ctx.save();
    ctx.globalAlpha *= alpha;
    if (vis.tipo === 'rig') {
      const m0 = ctx.getTransform();
      // cola detrás, pata lejana (delantera), pata cercana (trasera), cuerpo
      ctx.setTransform(m0); ctx.transform(vis.Mt.a, vis.Mt.b, vis.Mt.c, vis.Mt.d, vis.Mt.e, vis.Mt.f);
      R.dibujar(ctx, 'rig_cola');
      for (let j = 1; j >= 0; j--) {
        const pg = vis.piernas[j], L = legs[pg.i];
        ctx.setTransform(m0); ctx.transform(pg.mp.a, pg.mp.b, pg.mp.c, pg.mp.d, pg.mp.e, pg.mp.f);
        R.dibujar(ctx, pg.curl ? 'rig_pata_recogida' : L.pata);
        ctx.setTransform(m0); ctx.transform(pg.mc.a, pg.mc.b, pg.mc.c, pg.mc.d, pg.mc.e, pg.mc.f);
        R.dibujar(ctx, L.cana);
      }
      ctx.setTransform(m0); ctx.transform(vis.Mb.a, vis.Mb.b, vis.Mb.c, vis.Mb.d, vis.Mb.e, vis.Mb.f);
      R.dibujar(ctx, 'rig_cuerpo');
      ctx.setTransform(m0);
    } else {
      const m = vis.m;
      ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
      R.dibujar(ctx, 'pose_' + vis.pose);
    }
    ctx.restore();
  }

  G.visualActual = function () {
    if (S.estado === 'libre' || !S.pose) return visualRig();
    let m = S.poseM;
    if (S.jitter && S.estado === 'carga') m = mul(mk(0, 0, S.jitter[0], S.jitter[1], 0, 1, 1), m);
    return { tipo: 'pose', pose: S.pose, m: m };
  };

  G.dibujar = function (ctx) {
    const vis = G.visualActual();
    if (S.ghost) {
      const k = U.clamp(S.ghostT / S.ghostDur, 0, 1);
      // el anterior se desvanece detrás; el nuevo entra rápido (sensación de arrastre)
      dibujarVisual(ctx, S.ghost, (1 - k) * (1 - k) * S.ghostA);
      dibujarVisual(ctx, vis, 1);
    } else {
      dibujarVisual(ctx, vis, 1);
    }
    G.ultimaVisual = vis;
  };

  // plumas en coordenadas del mundo para el visual actual
  G.plumasMundo = function (vis) {
    vis = vis || G.visualActual();
    let pts, m;
    if (vis.tipo === 'rig') { pts = P.guardia.feathers; m = vis.Mt; }
    else { pts = P[vis.pose].feathers; m = vis.m; }
    return pts.map(function (f) {
      return f.map(function (q) { const w = ap(m, q[0], q[1]); return [w[0], w[1], q[2]]; });
    });
  };

  G.info = function () {
    return {
      estado: S.estado, X: S.X, v: S.v, pose: S.pose, C: S.C.slice(), carga: S.carga, nivel: S.nivel,
      pies: S.pies.map(function (p) { return { x: p.x, y: p.y, apoyado: p.apoyado }; }),
      plan: S.plan ? { res: S.plan.res, err: S.plan.err, golpe: S.plan.golpe, contra: S.plan.contra } : null,
      combo: S.combo, calor: S.calor, err: G.errorDistancia(0), muro: muroX(),
    };
  };
})();
