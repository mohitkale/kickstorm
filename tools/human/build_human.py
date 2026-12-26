#!/usr/bin/env python3
"""Build Kickstorm's footballer body from the CC0 MakeHuman base mesh.

Input: a checkout of https://github.com/makehumancommunity/makehuman (assets are CC0).
Output: public/models/footballer-<lod>.bin, a compact skinned mesh the game loads.

What it does:
  1. loads the base mesh (body only), applies CC0 MakeHuman shape targets for an athletic
     young male (race mix, muscle, weight, height and proportions are parameters),
  2. computes joint positions from the MakeHuman skeleton and folds its 163 bones into the
     17 bones the game animates, merging skin weights,
  3. paints kit regions (jersey, shorts, socks, boots, hair, eyes, skin) and inflates the
     clothed areas a little so kits read as fabric over the body,
  4. adds eyeballs fitted with the CC0 low-poly eye proxy,
  5. decimates to the requested triangle budget and writes positions, indices, skin data,
     and regions.

Usage: python3 build_human.py <makehuman_repo> <out_dir>
"""
import json
import struct
import sys
from pathlib import Path

import numpy as np
import fast_simplification

MH = Path(sys.argv[1]) / 'makehuman' / 'data'
OUT = Path(sys.argv[2])
OUT.mkdir(parents=True, exist_ok=True)

REGION = {'skin': 0, 'jersey': 1, 'shorts': 2, 'socks': 3, 'boots': 4, 'hair': 5, 'eyewhite': 6, 'iris': 7, 'trim': 8, 'brow': 9}

GAME_BONES = [
    # name, parent, MakeHuman joint for the bone head
    ('hips', None, 'root____head'),
    ('spine', 'hips', 'spine04____head'),
    ('chest', 'spine', 'spine02____head'),
    ('neck', 'chest', 'neck01____head'),
    ('head', 'neck', 'head____head'),
    ('upperarm_L', 'chest', 'upperarm01.L____head'),
    ('forearm_L', 'upperarm_L', 'lowerarm01.L____head'),
    ('hand_L', 'forearm_L', 'wrist.L____head'),
    ('upperarm_R', 'chest', 'upperarm01.R____head'),
    ('forearm_R', 'upperarm_R', 'lowerarm01.R____head'),
    ('hand_R', 'forearm_R', 'wrist.R____head'),
    ('thigh_L', 'hips', 'upperleg01.L____head'),
    ('shin_L', 'thigh_L', 'lowerleg01.L____head'),
    ('foot_L', 'shin_L', 'foot.L____head'),
    ('thigh_R', 'hips', 'upperleg01.R____head'),
    ('shin_R', 'thigh_R', 'lowerleg01.R____head'),
    ('foot_R', 'shin_R', 'foot.R____head'),
]
BONE_INDEX = {b[0]: i for i, b in enumerate(GAME_BONES)}

# MakeHuman bone -> game bone. Bones not listed inherit the mapping of their nearest listed ancestor.
MH_MAP = {
    'root': 'hips', 'spine05': 'hips', 'pelvis.L': 'hips', 'pelvis.R': 'hips',
    'spine04': 'spine', 'spine03': 'spine',
    'spine02': 'chest', 'spine01': 'chest', 'clavicle.L': 'chest', 'clavicle.R': 'chest',
    'breast.L': 'chest', 'breast.R': 'chest',
    'neck01': 'neck', 'neck02': 'neck', 'neck03': 'neck',
    'head': 'head',
}
for s in ('L', 'R'):
    MH_MAP.update({
        f'shoulder01.{s}': f'upperarm_{s}', f'upperarm01.{s}': f'upperarm_{s}', f'upperarm02.{s}': f'upperarm_{s}',
        f'lowerarm01.{s}': f'forearm_{s}', f'lowerarm02.{s}': f'forearm_{s}', f'wrist.{s}': f'hand_{s}',
        f'upperleg01.{s}': f'thigh_{s}', f'upperleg02.{s}': f'thigh_{s}',
        f'lowerleg01.{s}': f'shin_{s}', f'lowerleg02.{s}': f'shin_{s}', f'foot.{s}': f'foot_{s}',
    })


def load_obj(path):
    verts = []
    faces = []
    group = None
    for line in open(path):
        if line.startswith('v '):
            verts.append([float(x) for x in line.split()[1:4]])
        elif line.startswith('g '):
            group = line.split()[1]
        elif line.startswith('f ') and group == 'body':
            faces.append([int(t.split('/')[0]) - 1 for t in line.split()[1:]])
    return np.array(verts, dtype=np.float64), faces


def load_target(name):
    d = []
    for line in open(MH / 'targets' / name):
        if line.startswith('#') or not line.strip():
            continue
        p = line.split()
        d.append((int(p[0]), float(p[1]), float(p[2]), float(p[3])))
    if not d:
        return np.zeros(0, dtype=int), np.zeros((0, 3))
    a = np.array(d)
    return a[:, 0].astype(int), a[:, 1:]


def apply(verts, name, w):
    if w <= 1e-4:
        return
    idx, dv = load_target(name)
    verts[idx] += dv * w


def blend3(v):
    """Weights for min/average/max given a 0..1 slider (0.5 = average)."""
    if v < 0.5:
        return {'min': 1 - v * 2, 'average': v * 2, 'max': 0.0}
    return {'min': 0.0, 'average': 2 - v * 2, 'max': v * 2 - 1}


def build_shape(verts, races, muscle, weight, height, proportions):
    for race, w in races.items():
        apply(verts, f'macrodetails/{race}-male-young.target', w)
    mw = blend3(muscle)
    ww = blend3(weight)
    for m, a in mw.items():
        for k, b in ww.items():
            apply(verts, f'macrodetails/universal-male-young-{m}muscle-{k}weight.target', a * b)
            hn = 'max' if height >= 0 else 'min'
            apply(verts, f'macrodetails/height/male-young-{m}muscle-{k}weight-{hn}height.target', a * b * abs(height))
            apply(verts, f'macrodetails/proportions/male-young-{m}muscle-{k}weight-idealproportions.target', a * b * proportions)


def vertex_normals(v, tris):
    n = np.zeros_like(v)
    fn = np.cross(v[tris[:, 1]] - v[tris[:, 0]], v[tris[:, 2]] - v[tris[:, 0]])
    for i in range(3):
        np.add.at(n, tris[:, i], fn)
    l = np.linalg.norm(n, axis=1, keepdims=True)
    return n / np.maximum(l, 1e-9)


def fit_proxy(verts_full, mhclo_path):
    """Place a MakeHuman proxy (eyes) on the morphed body using its reference vertices."""
    lines = open(mhclo_path).read().splitlines()
    i = lines.index('verts 0') + 1
    refs = []
    while i < len(lines) and lines[i].strip() and not lines[i].startswith('delete_verts'):
        p = lines[i].split()
        if len(p) == 1:
            refs.append(('one', int(p[0])))
        elif len(p) >= 9:
            refs.append(('tri', [int(p[0]), int(p[1]), int(p[2])], [float(x) for x in p[3:6]], [float(x) for x in p[6:9]]))
        i += 1
    # scales
    scale = np.ones(3)
    for ln in lines:
        p = ln.split()
        if p and p[0] in ('x_scale', 'y_scale', 'z_scale'):
            ax = 'xyz'.index(p[0][0])
            a, b, ref = int(p[1]), int(p[2]), float(p[3])
            scale[ax] = abs(verts_full[a][ax] - verts_full[b][ax]) / ref
    out = []
    for r in refs:
        if r[0] == 'one':
            out.append(verts_full[r[1]])
        else:
            _, ids, ws, off = r
            p = sum(verts_full[ids[k]] * ws[k] for k in range(3)) + np.array(off) * scale
            out.append(p)
    pv = []
    pf = []
    obj = mhclo_path.parent / [ln.split()[1] for ln in lines if ln.startswith('obj_file')][0]
    for ln in open(obj):
        if ln.startswith('f '):
            pf.append([int(t.split('/')[0]) - 1 for t in ln.split()[1:]])
    return np.array(out), pf


def triangulate(faces):
    tris = []
    for f in faces:
        for k in range(1, len(f) - 1):
            tris.append([f[0], f[k], f[k + 1]])
    return np.array(tris, dtype=np.int64)


def build(lod_name, target_tris, races, muscle=0.72, weight=0.42, height=0.0, proportions=0.8):
    verts_full, faces = load_obj(MH / '3dobjs' / 'base.obj')
    build_shape(verts_full, races, muscle, weight, height, proportions)
    sk = json.load(open(MH / 'rigs' / 'default.mhskel'))
    joints = {k: verts_full[v].mean(axis=0) for k, v in sk['joints'].items()}

    # body vertices only, re-indexed
    used = sorted({i for f in faces for i in f})
    remap = {o: n for n, o in enumerate(used)}
    V = verts_full[used].copy()
    T = np.array([[remap[i] for i in t] for t in triangulate(faces)])

    # MakeHuman units are decimetres; scale to metres and stand the feet on y = 0
    S = 0.1
    V *= S
    for k in joints:
        joints[k] = joints[k] * S
    floor = V[:, 1].min()
    V[:, 1] -= floor
    for k in joints:
        joints[k][1] -= floor

    # skin weights folded into the game skeleton
    mhw = json.load(open(MH / 'rigs' / 'default_weights.mhw'))['weights']
    bones = sk['bones']

    def game_bone(name):
        n = name
        while n is not None:
            if n in MH_MAP:
                return MH_MAP[n]
            n = bones[n]['parent']
        return 'hips'

    W = np.zeros((len(V), len(GAME_BONES)))
    for bname, lst in mhw.items():
        gi = BONE_INDEX[game_bone(bname)]
        for vi, w in lst:
            if vi in remap:
                W[remap[vi], gi] += w
    s = W.sum(axis=1, keepdims=True)
    W = np.where(s > 0, W / np.maximum(s, 1e-9), 0)
    W[s[:, 0] == 0, BONE_INDEX['hips']] = 1

    head_pos = {b[0]: joints[b[2]] for b in GAME_BONES}

    # ---- kit regions ----
    N = vertex_normals(V, T)
    dom = W.argmax(axis=1)
    names = [b[0] for b in GAME_BONES]
    reg = np.zeros(len(V), dtype=np.int64)
    inflate = np.zeros(len(V))
    eyeL = joints['eye.L____head'] if 'eye.L____head' in joints else head_pos['head']
    eyeR = joints['eye.R____head'] if 'eye.R____head' in joints else head_pos['head']
    eyeY = (eyeL[1] + eyeR[1]) / 2
    eyeZ = (eyeL[2] + eyeR[2]) / 2
    neckBase = head_pos['neck'][1]
    waistY = head_pos['hips'][1] + (head_pos['spine'][1] - head_pos['hips'][1]) * 0.55
    hipY = head_pos['hips'][1]
    for i, p in enumerate(V):
        b = names[dom[i]]
        side = b[-1]
        if b in ('spine', 'chest') or (b == 'hips' and p[1] > waistY):
            reg[i] = REGION['jersey']
            inflate[i] = 0.011
        elif b == 'neck':
            if p[1] < neckBase + 0.012:
                reg[i] = REGION['jersey']
                inflate[i] = 0.006
        elif b.startswith('upperarm'):
            sh = head_pos[f'upperarm_{side}']
            el = head_pos[f'forearm_{side}']
            t = np.dot(p - sh, el - sh) / np.dot(el - sh, el - sh)
            if t < 0.5:
                reg[i] = REGION['jersey']
                inflate[i] = 0.012 + 0.006 * max(0, t)
            elif t < 0.56:
                reg[i] = REGION['trim']
                inflate[i] = 0.014
        elif b == 'hips' or b.startswith('thigh'):
            if b == 'hips':
                t = 0
            else:
                th = head_pos[f'thigh_{side}']
                kn = head_pos[f'shin_{side}']
                t = np.dot(p - th, kn - th) / np.dot(kn - th, kn - th)
            if t < 0.42:
                reg[i] = REGION['shorts']
                inflate[i] = 0.014 + 0.012 * max(0, t)
        elif b.startswith('shin'):
            kn = head_pos[f'shin_{side}']
            an = head_pos[f'foot_{side}']
            t = np.dot(p - kn, an - kn) / np.dot(an - kn, an - kn)
            if t > 0.16:
                reg[i] = REGION['socks']
                inflate[i] = 0.007 if t < 0.85 else 0.009
            if t > 0.93:
                reg[i] = REGION['boots']
                inflate[i] = 0.01
        elif b.startswith('foot'):
            reg[i] = REGION['boots']
            inflate[i] = 0.011
        elif b == 'head':
            # scalp above the forehead line and the back of the head: short hair
            front = p[2] > eyeZ - 0.035
            if (p[1] > eyeY + 0.05) or (not front and p[1] > eyeY - 0.045):
                reg[i] = REGION['hair']
                inflate[i] = 0.004 + max(0.0, p[1] - (eyeY + 0.07)) * 0.08
            elif front and eyeY + 0.014 < p[1] < eyeY + 0.03:
                for e in (eyeL, eyeR):
                    if abs(p[0] - e[0]) < 0.028 and p[2] > eyeZ - 0.004:
                        reg[i] = REGION['brow']
                        inflate[i] = 0.0015
    V = V + N * inflate[:, None]

    # ---- eyes ----
    ev, ef = fit_proxy(verts_full, MH / 'eyes' / 'low-poly' / 'low-poly.mhclo')
    ev = ev * S
    ev[:, 1] -= floor
    et = triangulate(ef)
    centers = [eyeL, eyeR]
    ereg = np.zeros(len(ev), dtype=np.int64)
    eW = np.zeros((len(ev), len(GAME_BONES)))
    eW[:, BONE_INDEX['head']] = 1
    for i, p in enumerate(ev):
        c = centers[0] if abs(p[0] - centers[0][0]) < abs(p[0] - centers[1][0]) else centers[1]
        d = p - c
        d = d / max(np.linalg.norm(d), 1e-9)
        ereg[i] = REGION['iris'] if d[2] > 0.86 else REGION['eyewhite']
    base = len(V)
    V = np.vstack([V, ev])
    T = np.vstack([T, et + base])
    W = np.vstack([W, eW])
    reg = np.concatenate([reg, ereg])

    # ---- decimate ----
    if target_tris and len(T) > target_tris:
        red = 1 - target_tris / len(T)
        v2, t2 = fast_simplification.simplify(V.astype(np.float32), T.astype(np.int32), target_reduction=red, agg=5)
        # carry attributes from the nearest original vertex
        near = np.zeros(len(v2), dtype=np.int64)
        for a in range(0, len(v2), 512):
            d = ((v2[a:a + 512, None, :] - V[None, :, :]) ** 2).sum(-1)
            near[a:a + 512] = d.argmin(axis=1)
        V, T, W, reg = v2.astype(np.float64), t2.astype(np.int64), W[near], reg[near]

    # top-4 weights
    order = np.argsort(-W, axis=1)[:, :4]
    wt = np.take_along_axis(W, order, axis=1)
    wt = wt / np.maximum(wt.sum(axis=1, keepdims=True), 1e-9)
    wq = np.round(wt * 255).astype(np.int64)
    wq[:, 0] += 255 - wq.sum(axis=1)

    meta = {
        'source': 'MakeHuman base mesh, targets, skeleton, weights and eyes (CC0 1.0)',
        'lod': lod_name,
        'vertices': int(len(V)),
        'triangles': int(len(T)),
        'height': float(V[:, 1].max()),
        'regions': REGION,
        'bones': [{'name': b[0], 'parent': b[1], 'head': [float(x) for x in head_pos[b[0]]]} for b in GAME_BONES],
        'eyes': [[float(x) for x in eyeL], [float(x) for x in eyeR]],
    }
    # one-hot kit masks: smooth blending across triangles avoids jagged or garbage borders
    chans = ['jersey', 'shorts', 'socks', 'boots', 'hair', 'trim', 'eyewhite', 'iris']
    masks = np.zeros((len(V), 8), dtype=np.uint8)
    for ci, cname in enumerate(chans):
        masks[reg == REGION[cname], ci] = 255
    masks[reg == REGION['brow'], 4] = 255
    meta['maskChannels'] = chans
    mj = json.dumps(meta).encode()
    mj += b' ' * ((4 - len(mj) % 4) % 4)
    idx_type = 'H' if len(V) < 65535 else 'I'
    with open(OUT / f'footballer-{lod_name}.bin', 'wb') as f:
        f.write(b'KSH2')
        f.write(struct.pack('<I', len(mj)))
        f.write(mj)
        f.write(V.astype('<f4').tobytes())
        f.write(order.astype('u1').tobytes())
        f.write(wq.astype('u1').tobytes())
        f.write(masks.tobytes())
        pad = (4 - (len(V) * 16) % 4) % 4
        f.write(b'\0' * pad)
        f.write(T.astype('<u2' if idx_type == 'H' else '<u4').tobytes())
    print(lod_name, meta['vertices'], 'verts', meta['triangles'], 'tris', 'height %.2f m' % meta['height'])


if __name__ == '__main__':
    races = {'caucasian': 0.34, 'african': 0.33, 'asian': 0.33}
    build('full', 0, races)
    build('high', 16000, races)
    build('low', 7000, races)
