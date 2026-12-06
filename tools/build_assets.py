#!/usr/bin/env python3
"""Gallo de la Brasa - pipeline de recursos.

Lee el arte original (recursos/originales, intacto y a máxima calidad) y genera
versiones optimizadas para el juego en assets/:

  gallo.webp     atlas del gallo: 12 poses recortadas + piezas del rig
                 (cuerpo, cola, cañas, patas, pata recogida)
  escena.webp    atlas del maniquí por capas (base, poste+torso x3, casco x3),
                 efectos de fuego, runas, partículas y sombras
  manifest.js    rectángulos del atlas, anclajes (dedos, centroide, garra, pico),
                 líneas centrales de las tres plumas por pose y pivotes del rig

Uso:  python3 tools/build_assets.py   (requiere numpy, pillow, opencv-python-headless)
Todo se deriva de forma determinista de los originales: no hay retoques a mano.
"""
import heapq
import json
import math
import os
import sys

import cv2
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ORIG = os.path.join(ROOT, 'recursos', 'originales')
POSES = os.path.join(ORIG, '02_Movimiento', 'Poses')
SOMBRAS = os.path.join(ORIG, '02_Movimiento', 'Sombras')
FUEGO = os.path.join(ORIG, '01_Arte_y_efectos', '02_fuego')
MANIQUI = os.path.join(ORIG, '01_Arte_y_efectos', '03_maniqui')
OUT = os.path.join(ROOT, 'assets')
DEBUG = os.environ.get('BRASA_DEBUG')  # carpeta opcional para hojas de control

POSE_NAMES = ['guardia', 'flexion', 'preparacion_alta', 'impulso', 'contacto',
              'extension_fallo', 'primer_apoyo', 'recuperacion', 'frenado',
              'retroceso', 'paso_medio', 'paso_largo']

# Escala del maniquí respecto a su lienzo original (1254 px). En el mundo,
# 1 unidad = 1 px de pose del gallo; el maniquí original mide 0.369 u/px.
DUMMY_ART_SCALE = 0.5
DUMMY_WORLD_PER_ORIG_PX = 0.369


def load(path):
    return np.array(Image.open(path).convert('RGBA'))


def hsv_parts(rgb):
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV_FULL).astype(np.float32)
    return hsv[:, :, 0] * 360 / 256, hsv[:, :, 1] / 255, hsv[:, :, 2] / 255


def r1(v):
    return round(float(v), 1)


# --------------------------------------------------------------------------
# Líneas centrales de las tres plumas de obsidiana
# --------------------------------------------------------------------------
N8 = [(-1, -1, 1.4142), (-1, 0, 1), (-1, 1, 1.4142), (0, -1, 1), (0, 1, 1),
      (1, -1, 1.4142), (1, 0, 1), (1, 1, 1.4142)]


def dijkstra(mask, seeds, weight):
    h, w = mask.shape
    dist = np.full((h, w), np.inf)
    prev = -np.ones((h, w), np.int64)
    pq = []
    for (y, x) in seeds:
        dist[y, x] = 0
        heapq.heappush(pq, (0.0, y, x))
    while pq:
        d, y, x = heapq.heappop(pq)
        if d > dist[y, x]:
            continue
        for dy, dx, l in N8:
            yy, xx = y + dy, x + dx
            if 0 <= yy < h and 0 <= xx < w and mask[yy, xx]:
                nd = d + l * (weight[yy, xx] if weight is not None else 1.0)
                if nd < dist[yy, xx]:
                    dist[yy, xx] = nd
                    prev[yy, xx] = y * w + x
                    heapq.heappush(pq, (nd, yy, xx))
    return dist, prev


def resample(poly, n):
    d = np.r_[0, np.cumsum(np.hypot(*np.diff(poly[:, :2], axis=0).T))]
    t = np.linspace(0, d[-1], n)
    return np.stack([np.interp(t, d, poly[:, i]) for i in range(poly.shape[1])], 1), d[-1]


def smooth_poly(p, k=9):
    if len(p) <= k:
        return p
    ker = np.ones(k) / k
    q = p.copy()
    for c in range(p.shape[1]):
        q[:, c] = np.convolve(np.pad(p[:, c], (k // 2, k // 2), mode='edge'), ker, 'valid')
    return q


def feather_paths(img, n=16):
    """Devuelve 3 polilíneas (raíz -> punta) con semiancho, ordenadas arriba->abajo."""
    rgb, a = img[:, :, :3], img[:, :, 3]
    h, s, v = hsv_parts(rgb)
    r, b = rgb[:, :, 0].astype(np.float32), rgb[:, :, 2].astype(np.float32)
    op = a > 140
    red = (s > 0.35) & ((h < 28) | (h > 330)) & (r > b + 25)
    warm = r > b + 20
    obs = op & ~red & ~warm & (v < 0.95)
    H, W = a.shape
    ys, xs = np.where(op)
    x0, x1 = xs.min(), xs.max()
    lim = int(x0 + 0.52 * (x1 - x0))
    m = obs.copy()
    m[:, lim:] = False
    m = m.astype(np.uint8)
    el5 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, el5)
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, el5)
    nl, lab, st, _ = cv2.connectedComponentsWithStats(m, 8)
    dt = cv2.distanceTransform(m, cv2.DIST_L2, 5)
    wt = 1.0 / (dt + 0.7) ** 2
    cands = []
    for i in range(1, nl):
        if st[i][4] < 1500:
            continue
        M = lab == i
        cx_max = st[i][0] + st[i][2] - 1
        seeds = [(y, x) for y, x in zip(*np.where(M)) if x >= cx_max - 3]
        dg, _ = dijkstra(M, seeds, None)
        _, prev = dijkstra(M, seeds, wt)
        dg2 = np.where(np.isfinite(dg), dg, 0).astype(np.float32)
        mx = cv2.dilate(dg2, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (31, 31)))
        for y, x in zip(*np.where((dg2 >= mx - 1e-3) & (dg2 > 70))):
            p = []
            cur = y * W + x
            while cur >= 0:
                yy, xx = divmod(cur, W)
                p.append((xx, yy, float(dt[yy, xx])))
                cur = prev[yy, xx]
            cands.append((x, y, p))
    cands.sort(key=lambda c: c[0])
    tips = []
    for c in cands:
        if all(math.hypot(c[0] - t[0], c[1] - t[1]) > 35 for t in tips):
            tips.append(c)
    tips = tips[:3]
    if len(tips) < 3:
        raise RuntimeError('no se encontraron 3 plumas')
    tips.sort(key=lambda c: c[1])
    paths = [np.array(t[2], np.float32) for t in tips]
    out = []
    for k, p in enumerate(paths):
        cut = len(p)
        others = [q for j, q in enumerate(paths) if j != k]
        for idx in range(30, len(p)):
            if any(np.min(np.hypot(q[:, 0] - p[idx, 0], q[:, 1] - p[idx, 1])) < 7 for q in others):
                cut = idx
                break
        pp = smooth_poly(p[:cut])
        rs, _ = resample(pp[::-1], n)
        out.append([[r1(q[0]), r1(q[1]), r1(q[2])] for q in rs])
    return out


# --------------------------------------------------------------------------
# Anclajes de pose
# --------------------------------------------------------------------------
def toe_contacts(img):
    """Pies apoyados: [(x_centro_de_apoyo, y_inferior)] ordenados por x.

    Agrupa cada pie (dedos delanteros + espolón) con un cierre morfológico en la
    franja inferior y toma el centro de los píxeles que tocan el suelo.
    """
    a = img[:, :, 3]
    op = (a > 100).astype(np.uint8)
    ys, xs = np.where(op)
    gy = int(ys.max())
    band = op.copy()
    band[:gy - 32] = 0
    band = cv2.morphologyEx(band, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11)))
    nl, lab, st, _ = cv2.connectedComponentsWithStats(band, 8)
    res = []
    for i in range(1, nl):
        if st[i][4] < 150:
            continue
        mask = (lab == i) & (op > 0)
        rows = np.where(mask.any(1))[0]
        yb = int(rows.max())
        if yb < gy - 9:
            continue
        sub = mask.copy()
        sub[:yb - 12] = False
        sx = np.where(sub)[1]
        res.append([r1(sx.mean()), yb, int(np.where(mask)[1].min()), int(np.where(mask)[1].max())])
    res.sort()
    return res, gy


def torso_centroid(img, feathers):
    a = img[:, :, 3]
    rgb = img[:, :, :3]
    h, s, v = hsv_parts(rgb)
    op = a > 140
    leg = (h > 8) & (h < 48) & (s > 0.25) & (v > 0.24) & op
    leg = cv2.morphologyEx(leg.astype(np.uint8), cv2.MORPH_OPEN,
                           cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))) > 0
    tail = np.zeros_like(op)
    for f in feathers:
        for p in f:
            cv2.circle(tail.view(np.uint8), (int(p[0]), int(p[1])), int(p[2] + 7), 1, -1)
    ys, xs = np.where(op)
    y_cut = ys.max() - 0.30 * (ys.max() - ys.min())
    torso = op & ~tail & ~(leg & (np.arange(a.shape[0])[:, None] > y_cut))
    # sin la cola: elimina además lo que queda a la izquierda de la raíz de plumas
    root_x = max(f[0][0] for f in feathers)
    torso[:, :int(root_x) - 10] = False
    ty, tx = np.where(torso)
    return [r1(tx.mean()), r1(ty.mean())]


def rightmost(img):
    a = img[:, :, 3] > 100
    ys, xs = np.where(a)
    i = np.argmax(xs)
    return [int(xs[i]), int(ys[i])]


def beak_tip(img):
    """Punta del pico: píxel amarillo/ámbar más a la derecha en la mitad superior."""
    rgb, a = img[:, :, :3], img[:, :, 3]
    h, s, v = hsv_parts(rgb)
    op = a > 120
    ys, xs = np.where(op)
    ymid = ys.min() + 0.62 * (ys.max() - ys.min())
    beak = op & (h > 30) & (h < 60) & (s > 0.45) & (v > 0.55)
    beak[int(ymid):] = False
    by, bx = np.where(beak)
    if len(bx) == 0:
        return None
    i = np.argmax(bx)
    return [int(bx[i]), int(by[i])]


def claw_tip(img):
    """Garra delantera: píxel opaco más a la derecha en la mitad inferior."""
    a = img[:, :, 3] > 100
    ys, xs = np.where(a)
    ymid = ys.min() + 0.45 * (ys.max() - ys.min())
    sel = ys > ymid
    i = np.argmax(np.where(sel, xs, -1))
    return [int(xs[i]), int(ys[i])]


# --------------------------------------------------------------------------
# Rig del gallo (a partir de 'guardia')
# --------------------------------------------------------------------------
def leg_masks(img, y0=350, ytoe=428):
    a = img[:, :, 3]
    h, s, v = hsv_parts(img[:, :, :3])
    op = a > 10
    legc = op & (h > 8) & (h < 48) & (s > 0.25) & (v > 60 / 255)
    yy = np.arange(img.shape[0])[:, None]
    cand = ((legc | ((yy >= ytoe) & op)) & (yy >= y0)).astype(np.uint8)
    cl = cv2.morphologyEx(cand, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
    nl, lab, st, _ = cv2.connectedComponentsWithStats(cl, 8)
    comps = sorted([(st[i, cv2.CC_STAT_AREA], i) for i in range(1, nl)], reverse=True)[:2]
    masks = []
    for _, i in comps:
        m = (lab == i).astype(np.uint8)
        cnts, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        filled = np.zeros_like(m)
        cv2.drawContours(filled, cnts, -1, 1, -1)
        filled = filled & op.astype(np.uint8)
        xs = np.where(filled)[1]
        masks.append((float(xs.mean()), filled))
    masks.sort(key=lambda t: t[0])
    return [m for _, m in masks]  # [trasera, delantera]


def cut_piece(src, mask, y0, y1, ext=0):
    m = mask.copy()
    m[:y0] = 0
    m[y1:] = 0
    img = src.copy()
    img[:, :, 3] = np.where(m > 0, src[:, :, 3], 0)
    if ext > 0:
        ys = np.where(m.any(1))[0]
        ref = ys.min() + 8
        for x in np.where(m[ref])[0]:
            col = img[ref:ref + 6, x, :3].astype(np.float32).mean(0)
            for k in range(0, ext + 8):
                y = ref - k
                if y < 0:
                    break
                f = 0.85 - 0.35 * min(1, k / ext)
                img[y, x, :3] = (col * f).astype(np.uint8)
                img[y, x, 3] = 255
    return img


def build_rig(guardia, paso_medio):
    src = guardia
    H, W = src.shape[:2]
    legs = leg_masks(src)
    pieces = {}
    info = {'legs': []}
    for i, mk in enumerate(legs):
        ys = np.where(mk.any(1))[0]
        top = ys.min()
        ank = 438 if i == 0 else 437
        shank = cut_piece(src, mk, 0, ank + 6, ext=18)
        foot = cut_piece(src, mk, ank - 3, H)
        rowT = np.where(mk[top + 6])[0]
        T0 = [r1(rowT.mean()), float(top + 6)]
        rowA = np.where(mk[ank])[0]
        A0 = [r1(np.median(rowA)), float(ank)]
        nm = 'tras' if i == 0 else 'del'
        pieces['rig_cana_' + nm] = shank
        pieces['rig_pata_' + nm] = foot
        fy, fx = np.where(foot[:, :, 3] > 100)
        info['legs'].append({'T0': T0, 'A0': A0, 'Ls': r1(math.dist(T0, A0)),
                             'toe': [r1(fx[fy >= fy.max() - 6].mean()), int(fy.max())]})
    # cuerpo sin patas; limpia restos de borde (islas pequeñas bajo el vientre)
    body = src.copy()
    legany = (legs[0] | legs[1]) > 0
    body[legany, 3] = 0
    al = (body[:, :, 3] > 0).astype(np.uint8)
    nl, lab, st, _ = cv2.connectedComponentsWithStats(al, 8)
    for i in range(1, nl):
        if st[i][4] < 80:
            body[lab == i, 3] = 0
    # restos semitransparentes pegados a las patas por debajo del vientre
    dil = cv2.dilate(legany.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))) > 0
    low = np.zeros_like(dil)
    low[392:] = True
    body[dil & low & (body[:, :, 3] < 200), 3] = 0
    # cola separada con máscara suave (se dibuja detrás del cuerpo)
    xx = np.arange(W)[None, :].astype(np.float32)
    yyf = np.arange(H)[:, None].astype(np.float32)
    t = np.clip((275 - xx) / (275 - 238), 0, 1)
    wgt = t * t * (3 - 2 * t)
    vband = np.clip((345 - yyf) / 25, 0, 1) * np.clip((yyf - 110) / 10, 0, 1)
    wgt = wgt * vband
    tail = body.copy()
    tail[:, :, 3] = np.where(wgt > 0.001, body[:, :, 3], 0)
    body2 = body.copy()
    body2[:, :, 3] = (body[:, :, 3].astype(np.float32) * (1 - wgt)).astype(np.uint8)
    pieces['rig_cuerpo'] = body2
    pieces['rig_cola'] = tail
    info['tail_pivot'] = [285, 265]
    info['body_pivot'] = [300, 370]
    # pata recogida (fase de vuelo del paso) desde paso_medio
    pm = paso_medio
    poly = np.array([(315, 372), (350, 368), (366, 372), (366, 395), (352, 412), (310, 412), (312, 385)], np.int32)
    mk = np.zeros(pm.shape[:2], np.uint8)
    cv2.fillPoly(mk, [poly], 1)
    mk = cv2.dilate(mk, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))
    curl = pm.copy()
    curl[:, :, 3] = np.where(mk > 0, pm[:, :, 3], 0)
    pieces['rig_pata_recogida'] = curl
    info['curl'] = {'ankle': [357, 375], 'angle_deg': 17}
    return pieces, info


# --------------------------------------------------------------------------
# Cintas de fuego: endereza los tres arcos de 'plumas_expansion'
# --------------------------------------------------------------------------
def arc_paths(img):
    a = img[:, :, 3].astype(np.float32)
    lum = img[:, :, :3].astype(np.float32).mean(2) * a / 255
    core = (lum > 60).astype(np.uint8)
    core = cv2.morphologyEx(core, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))
    H, W = core.shape
    nl, lab, st, _ = cv2.connectedComponentsWithStats(core, 8)
    big = max(range(1, nl), key=lambda i: st[i][4])
    M = lab == big
    ys, xs = np.where(M)
    # raíz: punto más bajo-derecho
    k = np.argmax(xs + ys)
    seeds = [(ys[k], xs[k])]
    dt = cv2.distanceTransform(M.astype(np.uint8), cv2.DIST_L2, 3)
    dg, _ = dijkstra(M, seeds, None)
    _, prev = dijkstra(M, seeds, 1.0 / (dt + 0.5) ** 2 + 0.05 / np.maximum(lum, 1) * 50)
    dg2 = np.where(np.isfinite(dg), dg, 0).astype(np.float32)
    mx = cv2.dilate(dg2, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (41, 41)))
    tips = [(float(dg2[y, x]), y, x) for y, x in zip(*np.where((dg2 >= mx - 1e-3) & (dg2 > 150)))]
    tips.sort(reverse=True)
    sel = []
    for t in tips:
        if all(math.hypot(t[1] - u[1], t[2] - u[2]) > 40 for u in sel):
            sel.append(t)
    sel = sel[:3]
    sel.sort(key=lambda t: t[1])
    paths = []
    for _, y, x in sel:
        p = []
        cur = y * W + x
        while cur >= 0:
            yy, xx = divmod(cur, W)
            p.append((xx, yy))
            cur = prev[yy, xx]
        p = smooth_poly(np.array(p[::-1], np.float32), 15)
        paths.append(p)
    return paths


def unwarp_ribbon(img, path, others, half_w=14, out_len=200):
    """Muestrea la imagen a lo largo de la curva (raíz->punta) y la endereza."""
    rs, L = resample(path, max(8, int(L_of(path))))
    tang = np.gradient(rs, axis=0)
    tang /= np.maximum(np.linalg.norm(tang, axis=1, keepdims=True), 1e-6)
    nrm = np.stack([-tang[:, 1], tang[:, 0]], 1)
    Hs = 2 * half_w + 1
    offs = np.arange(-half_w, half_w + 1, dtype=np.float32)
    mapx = (rs[:, 0][None, :] + offs[:, None] * nrm[:, 0][None, :]).astype(np.float32)
    mapy = (rs[:, 1][None, :] + offs[:, None] * nrm[:, 1][None, :]).astype(np.float32)
    strip = cv2.remap(img, mapx, mapy, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
    # quita lo que pertenece a otros arcos (más cerca de otra curva)
    own = np.hypot(mapx - np.repeat(rs[:, 0][None, :], Hs, 0), mapy - np.repeat(rs[:, 1][None, :], Hs, 0))
    for o in others:
        os_, _ = resample(o, max(8, int(L_of(o))))
        d = np.full(mapx.shape, np.inf, np.float32)
        for q in os_[::2]:
            d = np.minimum(d, np.hypot(mapx - q[0], mapy - q[1]))
        kill = np.clip((own - d + 3) / 6, 0, 1)
        strip[:, :, 3] = (strip[:, :, 3] * (1 - kill)).astype(np.uint8)
    strip = cv2.resize(strip, (out_len, Hs), interpolation=cv2.INTER_AREA)
    return strip


def L_of(p):
    return float(np.sum(np.hypot(*np.diff(p[:, :2], axis=0).T)))


# --------------------------------------------------------------------------
# Maniquí por capas
# --------------------------------------------------------------------------
def build_dummy():
    names = ['maniqui_reposo', 'maniqui_reaccion', 'maniqui_recuperacion']
    frames = [load(os.path.join(MANIQUI, n + '.png')) for n in names]
    rep = frames[0]
    H, W = rep.shape[:2]
    a = rep[:, :, 3] > 100
    ys, xs = np.where(a)
    ground = int(ys.max())
    # poste: columnas centrales opacas entre el torso y la base
    post_rows = range(800, 960)
    pxs = [np.where(a[y])[0] for y in post_rows]
    px0 = int(np.median([p.min() for p in pxs]))
    px1 = int(np.median([p.max() for p in pxs]))
    post_cx = (px0 + px1) / 2
    # base: filas desde donde el ancho opaco crece (soporte)
    base_top = None
    for y in range(960, ground):
        row = np.where(a[y])[0]
        if len(row) and row.max() - row.min() > (px1 - px0) * 1.6:
            base_top = y
            break
    pieces = {}
    yb = base_top
    # base (estática): todo lo que está por debajo de yb
    base = rep.copy()
    base[:yb] = 0
    pieces['maniqui_base'] = base
    # cuello / collar para separar el casco
    collar_y = 300
    helmets, uppers = [], []
    for k, fr in enumerate(frames):
        up = fr.copy()
        # el poste inferior es idéntico en las tres; usa el de reposo por debajo de 757
        up[757:] = rep[757:]
        up[yb:] = 0
        # prolonga el poste por detrás del soporte (queda tapado por la base)
        ext = rep[yb:yb + 70].copy()
        colmask = np.zeros(ext.shape[:2], bool)
        colmask[:, px0:px1 + 1] = True
        ext[~colmask] = 0
        up[yb:yb + 70] = ext
        # casco: todo por encima del collar (se dibuja detrás del torso)
        helm = up.copy()
        helm[collar_y + 8:] = 0
        torso = up.copy()
        torso[:collar_y - 8] = 0
        pieces['maniqui_torso_%d' % k] = torso
        pieces['maniqui_casco_%d' % k] = helm
    # máscara de torso para las venas (solo madera del pecho, sin brazos)
    info = {
        'ground_y': ground, 'post_cx': r1(post_cx), 'post_x': [px0, px1], 'base_top': yb,
        'collar': [r1(post_cx - 20), collar_y], 'diamond': [479.7, 460.4],
        'world_per_px': DUMMY_WORLD_PER_ORIG_PX, 'art_scale': DUMMY_ART_SCALE,
    }
    # silueta frontal (lado izquierdo, mira al gallo) por altura, en px originales
    prof = []
    for y in range(0, ground, 20):
        row = np.where(a[y])[0]
        prof.append([y, int(row.min()) if len(row) else None])
    info['front_profile'] = prof
    # pecho: borde izquierdo del torso (sin brazo) a la altura del diamante
    return pieces, info


# --------------------------------------------------------------------------
# Efectos
# --------------------------------------------------------------------------
def crop_alpha(img, pad=2, thr=4):
    a = img[:, :, 3] > thr
    ys, xs = np.where(a)
    x0, y0 = max(0, xs.min() - pad), max(0, ys.min() - pad)
    x1, y1 = min(img.shape[1], xs.max() + 1 + pad), min(img.shape[0], ys.max() + 1 + pad)
    return img[y0:y1, x0:x1], (int(x0), int(y0))


def build_fx():
    pieces, info = {}, {}
    for n in ['brasa_reposo', 'chispa_contacto', 'eco_madera', 'estela_tres_curvas',
              'garra_rescoldo', 'reflejo_obsidiana']:
        img = load(os.path.join(FUEGO, n + '.png'))
        c, off = crop_alpha(img)
        pieces['fx_' + n] = c
        info[n] = {'off': off, 'size': [img.shape[1], img.shape[0]]}
    # runa de proximidad: separa los dos chevrones
    run = load(os.path.join(FUEGO, 'runa_proximidad.png'))
    Wr = run.shape[1]
    left = run[:, :Wr // 2]
    right = run[:, Wr // 2:]
    pieces['fx_runa_izq'], oi = crop_alpha(left)
    pieces['fx_runa_der'], od = crop_alpha(right)
    info['runa'] = {'izq_off': oi, 'der_off': [od[0] + Wr // 2, od[1]], 'size': [Wr, run.shape[0]]}
    # ceniza: cada copo como partícula
    cz = load(os.path.join(FUEGO, 'ceniza_final.png'))
    m = (cz[:, :, 3] > 12).astype(np.uint8)
    m = cv2.dilate(m, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))
    nl, lab, st, _ = cv2.connectedComponentsWithStats(m, 8)
    flakes = sorted([st[i] for i in range(1, nl) if st[i][4] > 30], key=lambda s: -s[4])
    info['ceniza'] = []
    for k, s_ in enumerate(flakes[:8]):
        x, y, w, h = [int(v) for v in s_[:4]]
        pieces['fx_ceniza_%d' % k] = cz[y:y + h, x:x + w]
        info['ceniza'].append(k)
    # chispa: núcleo y esquirlas por separado
    ch = load(os.path.join(FUEGO, 'chispa_contacto.png'))
    m = (ch[:, :, 3] > 10).astype(np.uint8)
    nl, lab, st, cen = cv2.connectedComponentsWithStats(m, 8)
    big = max(range(1, nl), key=lambda i: st[i][4])
    x, y, w, h = [int(v) for v in st[big][:4]]
    core = ch.copy()
    core[lab != big] = 0
    pieces['fx_chispa_nucleo'] = core[y:y + h, x:x + w]
    info['chispa_nucleo'] = {'center': [r1(cen[big][0] - x), r1(cen[big][1] - y)]}
    shards = [i for i in range(1, nl) if i != big and st[i][4] > 40]
    shards.sort(key=lambda i: -st[i][4])
    info['esquirlas'] = []
    for k, i in enumerate(shards[:6]):
        x, y, w, h = [int(v) for v in st[i][:4]]
        sh = ch[y:y + h, x:x + w].copy()
        sh[lab[y:y + h, x:x + w] != i] = 0
        # orientación de la esquirla (eje mayor) para alinear con la velocidad
        yy, xx = np.where(lab[y:y + h, x:x + w] == i)
        ang = 0.5 * math.atan2(2 * np.mean((xx - xx.mean()) * (yy - yy.mean())),
                               np.mean((xx - xx.mean()) ** 2) - np.mean((yy - yy.mean()) ** 2))
        pieces['fx_esquirla_%d' % k] = sh
        info['esquirlas'].append({'k': k, 'ang': r1(math.degrees(ang))})
    # cintas de fuego de las plumas
    pe = load(os.path.join(FUEGO, 'plumas_expansion.png'))
    paths = arc_paths(pe)
    for k, p in enumerate(paths):
        others = [q for j, q in enumerate(paths) if j != k]
        pieces['fx_cinta_%d' % k] = unwarp_ribbon(pe, p, others)
    info['cintas'] = {'n': len(paths), 'paths': [[[r1(x), r1(y)] for x, y in p[::12]] for p in paths]}
    # sombras
    for n in ['apoyo', 'aterrizaje', 'vuelo']:
        img = load(os.path.join(SOMBRAS, n + '.png'))
        c, off = crop_alpha(img, thr=1)
        pieces['sombra_' + n] = c
    return pieces, info, paths


# --------------------------------------------------------------------------
# Empaquetado
# --------------------------------------------------------------------------
def pack(items, max_w=2048, pad=2):
    """Empaquetador por estantes. items: {nombre: img}. Devuelve atlas y rects."""
    order = sorted(items.keys(), key=lambda k: (-items[k].shape[0], -items[k].shape[1]))
    best = None
    for width in (1024, 1536, 2048):
        if width > max_w:
            continue
        x = y = shelf_h = 0
        rects = {}
        ok = True
        for k in order:
            h, w = items[k].shape[:2]
            if w + 2 * pad > width:
                ok = False
                break
            if x + w + 2 * pad > width:
                y += shelf_h
                x = 0
                shelf_h = 0
            rects[k] = (x + pad, y + pad, w, h)
            x += w + 2 * pad
            shelf_h = max(shelf_h, h + 2 * pad)
        total_h = y + shelf_h
        if not ok or total_h > 2048:
            continue
        area = width * total_h
        if best is None or area < best[0]:
            best = (area, width, total_h, rects)
    if best is None:
        raise RuntimeError('el atlas no cabe en 2048x2048')
    _, width, total_h, rects = best
    total_h = int(math.ceil(total_h / 4) * 4)
    atlas = np.zeros((total_h, width, 4), np.uint8)
    for k, (x, y, w, h) in rects.items():
        atlas[y:y + h, x:x + w] = items[k]
    return atlas, {k: list(map(int, v)) for k, v in rects.items()}


def premult_clean(img):
    """Pone RGB=0 donde alpha=0 (evita halos al filtrar)."""
    out = img.copy()
    z = out[:, :, 3] == 0
    out[z, :3] = 0
    return out


def save_webp(atlas, path, quality=92):
    im = Image.fromarray(premult_clean(atlas))
    im.save(path, 'WEBP', quality=quality, alpha_quality=100, method=6)


def main():
    os.makedirs(OUT, exist_ok=True)
    man = {'version': 3, 'poses': {}, 'rig': {}, 'dummy': {}, 'fx': {}, 'atlas': {}}
    gallo_items = {}
    pose_imgs = {n: load(os.path.join(POSES, n + '.png')) for n in POSE_NAMES}
    for n in POSE_NAMES:
        img = pose_imgs[n]
        crop, off = crop_alpha(img, pad=1, thr=2)
        gallo_items['pose_' + n] = crop
        feathers = feather_paths(img)
        toes, gy = toe_contacts(img)
        man['poses'][n] = {
            'off': list(off), 'size': [img.shape[1], img.shape[0]],
            'toes': toes, 'ground': gy, 'centroid': torso_centroid(img, feathers),
            'right': rightmost(img), 'claw': claw_tip(img), 'beak': beak_tip(img),
            'feathers': feathers,
        }
        print('pose', n, 'toes', toes, 'c', man['poses'][n]['centroid'], 'beak', man['poses'][n]['beak'])
    rig_pieces, rig_info = build_rig(pose_imgs['guardia'], pose_imgs['paso_medio'])
    for k, img in rig_pieces.items():
        crop, off = crop_alpha(img, pad=1, thr=1)
        gallo_items[k] = crop
        man['rig'][k] = {'off': list(off)}
    man['rig']['info'] = rig_info
    atlas, rects = pack(gallo_items)
    save_webp(atlas, os.path.join(OUT, 'gallo.webp'))
    man['atlas']['gallo'] = {'file': 'assets/gallo.webp', 'size': [atlas.shape[1], atlas.shape[0]], 'rects': rects}
    print('gallo atlas', atlas.shape)

    escena_items = {}
    dpieces, dinfo = build_dummy()
    sc = DUMMY_ART_SCALE
    for k, img in dpieces.items():
        crop, off = crop_alpha(img, pad=2, thr=1)
        h, w = crop.shape[:2]
        small = cv2.resize(premult_clean(crop), (max(1, round(w * sc)), max(1, round(h * sc))),
                           interpolation=cv2.INTER_AREA)
        escena_items[k] = small
        man['dummy'][k] = {'off': [off[0], off[1]], 'scale': sc}
    man['dummy']['info'] = dinfo
    fpieces, finfo, _ = build_fx()
    for k, img in fpieces.items():
        escena_items[k] = img
    man['fx'] = finfo
    atlas2, rects2 = pack(escena_items)
    save_webp(atlas2, os.path.join(OUT, 'escena.webp'))
    man['atlas']['escena'] = {'file': 'assets/escena.webp', 'size': [atlas2.shape[1], atlas2.shape[0]], 'rects': rects2}
    print('escena atlas', atlas2.shape)
    with open(os.path.join(OUT, 'manifest.js'), 'w') as f:
        f.write('/* Generado por tools/build_assets.py - no editar a mano */\n')
        f.write('window.BRASA_MANIFEST=')
        json.dump(man, f, separators=(',', ':'))
        f.write(';\n')
    for fn in ('gallo.webp', 'escena.webp', 'manifest.js'):
        print(fn, os.path.getsize(os.path.join(OUT, fn)) // 1024, 'KB')
    if DEBUG:
        os.makedirs(DEBUG, exist_ok=True)
        Image.fromarray(atlas).save(os.path.join(DEBUG, 'atlas_gallo.png'))
        Image.fromarray(atlas2).save(os.path.join(DEBUG, 'atlas_escena.png'))


if __name__ == '__main__':
    sys.exit(main())
