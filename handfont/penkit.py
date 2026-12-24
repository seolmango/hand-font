"""화면에 쓴 줄(획) -> Kit에 넣을 글자 그림. 획이라서 펜 굵기를 나중에 고를 수 있다."""
from dataclasses import dataclass

import cv2
import numpy as np

from .charset import LOOSE_JAMO
from .kit import HANGUL_H, HANGUL_MID

HPX = 170                   # 글자 키를 몇 픽셀로 그릴지


@dataclass
class Written:
    sid: str
    ch: str
    layers: dict            # 역할 -> 잉크(0..1)
    scale: float
    ox: float
    oy: float


def _draw(atoms, f, lo, size, w):
    """획을 둥근 펜으로 그린다. 필압이 있으면 굵기에 조금 반영한다."""
    im = np.zeros((size[1], size[0]), np.uint8)
    for q in atoms:
        q = np.asarray(q, float)
        p = (q[:, :2] - lo) * f * 16
        k = np.clip(.72 + .56 * q[:, 2], .7, 1.3)
        for a, b, t in zip(p, p[1:], (k[1:] + k[:-1]) / 2):
            cv2.line(im, tuple(map(int, a.round())), tuple(map(int, b.round())), 255, max(1, int(round(w * t))), cv2.LINE_AA, 4)
    return im.astype(np.float32) / 255


def _written(sid, ch, by, f, pen, mid=None, base=None, s=None):
    pts = np.concatenate([np.asarray(q)[:, :2] for g in by.values() for q in g])
    pad = pen / f + 3 / f
    lo, hi = pts.min(0) - pad, pts.max(0) + pad
    size = tuple(int(v) for v in np.ceil((hi - lo) * f))
    s = s or HANGUL_H / HPX
    c = (pts.min(0) + pts.max(0)) / 2
    if base is not None:
        oy = (base - lo[1]) * f
    else:
        y = c[1] if mid is None else mid + .5 * (c[1] - mid)
        oy = (y - lo[1]) * f + HANGUL_MID / s
    return Written(sid, ch, {r: _draw(g, f, lo, size, pen) for r, g in by.items()}, s, (c[0] - lo[0]) * f, oy)


def _box(qs):
    p = np.concatenate([np.asarray(q)[:, :2] for q in qs])
    return np.concatenate([p.min(0), p.max(0)])


def collect(lines, width=46.):
    """확인을 마친 줄들 -> (글자 목록, 이어 쓴 말, 측정한 버릇 또는 None). width: 펜 굵기(1/1000 em)."""
    rows, hs = [], []
    for ln in lines:
        if ln["kind"] != "line":
            continue
        syl = {}
        for q, l in zip(ln["atoms"], ln["lab"]):
            if l:
                syl.setdefault(l[0], {}).setdefault(l[1], []).append(q)
        box = {k: _box([q for g in v.values() for q in g]) for k, v in syl.items()}
        rows.append((ln, syl, box))
        hs += [b[3] - b[1] for b in box.values()]
    out, words, gaps, spaces, wob, sizes = [], {}, [], [], [], []
    H = float(np.median(hs)) if hs else 60.
    f = HPX / H
    pen = width * HPX / HANGUL_H
    em = H / (HANGUL_H / 1000)
    for ln, syl, box in rows:
        text = ln["text"]
        chars = text.replace(" ", "")
        ks = sorted(k for k in box if k < len(chars))
        cx = np.array([(box[k][0] + box[k][2]) / 2 for k in ks])
        cy = np.array([(box[k][1] + box[k][3]) / 2 for k in ks])
        fit = np.polyfit(cx, cy, 1) if len(ks) > 3 else np.array([0., np.median(cy)])
        mids = dict(zip(ks, np.polyval(fit, cx)))
        for k in ks:
            out.append(_written(f"{ln['id']}:{k}", chars[k], syl[k], f, pen, mids[k]))
        if len(ks) > 3:
            wob.append(1.4826 * np.median(np.abs(cy - np.polyval(fit, cx))) / em)
        # 띄어쓰기 앞 글자들
        ends, k = set(), -1
        for c in text:
            if c == " ":
                ends.add(k)
            else:
                k += 1
        for k in ks:
            if k + 1 in box:
                (spaces if k in ends else gaps).append((box[k + 1][0] - box[k][2]) / em)
        # 한 획이 두 글자에 걸치면 이어 쓴 것
        touch = {}
        for l, n in zip(ln["lab"], ln["src"]):
            if l:
                touch.setdefault(n, set()).add(l[0])
        joined = {k for t in touch.values() for k in t if k + 1 in t and k not in ends}
        k = 0
        while k < len(chars):
            e = k
            while e in joined:
                e += 1
            if e > k and e - k < 4 and all(t in syl for t in range(k, e + 1)):
                w = chars[k:e + 1]
                qs = [q for t in range(k, e + 1) for g in syl[t].values() for q in g]
                c = np.mean([(box[t][1] + box[t][3]) / 2 for t in range(k, e + 1)])
                bb = _box(qs)
                y = (bb[1] + bb[3]) / 2 + .5 * (np.mean([mids[t] for t in range(k, e + 1)]) - c)
                words.setdefault(w, _written(f"{ln['id']}:{w}", w, {0: qs}, f, pen, y))
                words[w].oy += (y - (bb[1] + bb[3]) / 2) * f * .5
            k = e + 1

    grid = [ln for ln in lines if ln["kind"] == "grid"]
    caps, cells = [], []
    for ln in grid:
        by = {}
        for q, l in zip(ln["atoms"], ln["lab"]):
            if l:
                by.setdefault(l[0], []).append(q)
        for k, qs in sorted(by.items()):
            ch, b = ln["text"][k], _box(qs)
            cells.append((ln, k, ch, qs))
            if ch.isascii() and ch.isupper() or ch.isdigit():
                caps.append(b[3] - b[1])
    if cells:
        ch0 = grid[0]["cells"][0][3]
        cap = max(float(np.median(caps)) if len(caps) > 4 else .5 * ch0, 4.)
        gf = HPX / cap
        gs = 640 / HPX                       # 대문자 키를 640으로
        gp = width / gs
        for ln, k, ch, qs in cells:
            x, y, w, h = ln["cells"][k]
            if ch in LOOSE_JAMO:
                b = _box(qs)
                t = max(np.ptp([b[1], b[3]]), .6 * (b[2] - b[0]), 4.)
                out.append(_written(f"{ln['id']}:{k}", ch, {1: qs}, HPX / t, width / (600 / HPX), s=600 / HPX))
            else:
                out.append(_written(f"{ln['id']}:{k}", ch, {1: qs}, gf, gp, base=y + .72 * h, s=gs))
    style = None
    if len(rows) >= 3 and gaps and spaces:
        c = lambda v, a, b: float(np.clip(v, a, b))
        style = dict(slope=0., slope_sd=0., left_sd=0., size_sd=.05, measured=True, wobble=c(np.mean(wob) if wob else .03, .005, .1),
                     gap=c(np.median(gaps), -.05, .22), gap_sd=c(np.std(gaps) * .6, .01, .09),
                     word_gap=c(np.median(spaces), .25, .9), word_gap_sd=.1)
    return out, words, style
