"""분해한 자모를 모아 두고, 어떤 글자든 조합해 내는 '글씨 상자'.

좌표는 폰트 단위(UPM 1000, y는 위로). 종이 양식과 화면에 쓴 글씨를 함께 받는다.
"""
from dataclasses import dataclass, field

import cv2
import numpy as np

from . import charset, scan, segment, template
from .charset import GROUP_OF, split

HANGUL_H = 860
HANGUL_MID = 340
GRID, GMIN = 10, np.array([-900, -600])
GN = 180
ALIAS = {"–": "-", "—": "-", "−": "-", "～": "~", "“": '"', "”": '"', "‘": "'", "’": "'", "‚": ",", "′": "'", "″": '"'}


def trace(ink, mask, scale, ox, oy):
    """잉크 -> 윤곽선. 점들은 모두 2차 곡선의 조절점이라 손으로 쓴 듯 부드럽게 이어진다."""
    ys, xs = np.nonzero(mask)
    if not len(ys):
        return []
    p = 3
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    a = np.where(mask, np.maximum(ink, .55), 0)[y0:y1, x0:x1].astype(np.float32)
    near = cv2.dilate(mask.astype(np.uint8), np.ones((3, 3), np.uint8))[y0:y1, x0:x1] > 0
    a = np.where(near & (a == 0), np.minimum(ink[y0:y1, x0:x1], .45), a).astype(np.float32)
    a = cv2.copyMakeBorder(a, p, p, p, p, cv2.BORDER_CONSTANT, value=0)
    k = 4
    a = cv2.resize(a, None, fx=k, fy=k, interpolation=cv2.INTER_LINEAR)
    a = cv2.GaussianBlur(a, (0, 0), 3)
    cs, hier = cv2.findContours((a > .5).astype(np.uint8), cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    out = []
    for c, h in zip(cs, hier[0] if hier is not None else []):
        hole = h[3] >= 0
        if cv2.contourArea(c) < (60 if hole else 90):
            continue
        q = cv2.approxPolyDP(c, 1.1, True)[:, 0].astype(float)
        if len(q) < 3:
            continue
        q = (q + .5) / k - p + (x0, y0)
        q = np.stack([(q[:, 0] - ox) * scale, (oy - q[:, 1]) * scale], 1)
        x, y = q.T
        area = (x * np.roll(y, -1) - np.roll(x, -1) * y).sum()
        if (area > 0) != hole:             # 바깥은 시계 방향, 구멍은 반대
            q = q[::-1]
        out.append(q)
    return out


def _dense(contours, step=24):
    pts = []
    for c in contours:
        d = np.roll(c, -1, 0) - c
        n = np.maximum(1, (np.hypot(*d.T) / step).astype(int) + 1)
        t = np.concatenate([np.arange(k) / k for k in n])
        i = np.repeat(np.arange(len(c)), n)
        pts.append(c[i] + d[i] * t[:, None])
    return np.concatenate(pts)


@dataclass(eq=False)
class Piece:
    contours: list                    # 조각 중심이 원점
    center: np.ndarray                # 글자 안에서의 원래 위치
    size: np.ndarray
    char: str = ""
    role: int = 0
    jamo: str = ""
    lay: str = ""
    cid: str = ""
    name: str = ""
    odd: float = 0.                   # 자모답지 않은 정도(가장 또렷한 표본과의 차이)
    extra: float = 0.                 # 다른 글자에 빌려 쓸 때의 벌점
    _pts: np.ndarray = None
    _sdf: np.ndarray = field(default=None, repr=False)

    @property
    def pts(self):
        if self._pts is None:
            self._pts = _dense(self.contours)
        return self._pts

    @property
    def sdf(self):
        """조각까지의 거리(안쪽은 음수). 서로 겹치지 않게 놓을 때 쓴다."""
        if self._sdf is None:
            im = np.zeros((GN, GN), np.uint8)
            cv2.fillPoly(im, [np.int32(np.round((c - GMIN) / GRID)) for c in self.contours], 1)
            self._sdf = (cv2.distanceTransform(1 - im, cv2.DIST_L2, 3)
                         - cv2.distanceTransform(im, cv2.DIST_L2, 3)) * GRID
        return self._sdf


@dataclass
class Placed:
    piece: Piece
    pos: np.ndarray
    scale: np.ndarray

    def dist(self, pts):
        q = (pts - self.pos) / self.scale
        i = np.clip(((q - GMIN) / GRID).astype(int), 0, GN - 1)
        return self.piece.sdf[i[..., 1], i[..., 0]]

    @property
    def pts(self):
        return self.piece.pts * self.scale + self.pos


def _grid(r, step):
    a = np.arange(-r, r + 1, step)
    return np.stack(np.meshgrid(a, a), -1).reshape(-1, 2).astype(float)


_COARSE, _FINE = _grid(200, 50), _grid(30, 15)


def _settle(mover, others, lo, hi):
    """가장 조금 움직여서 틈이 [lo, hi]에 들어오는 자리를 찾는다."""
    P = mover.pts
    d0 = min(o.dist(P).min() for o in others)
    if lo <= d0 <= hi:
        return np.zeros(2)
    P = P[::3]
    best = np.zeros(2)
    for grid in (_COARSE, _FINE):
        S = best + grid
        d = np.min([o.dist(P[None] + S[:, None]).min(1) for o in others], 0)
        cost = np.hypot(*S.T) / 100 + .08 * np.maximum(0, lo - d) + .04 * np.maximum(0, d - hi)
        best = S[cost.argmin()]
    return best


class Kit:
    def __init__(self, samples, style=None, doubts=None, pen=(), words=None):
        """samples: 종이 양식 {cid: (ink, labels)}, doubts: {cid: 분해 의심도}
        pen: 화면에 쓴 글씨 [penkit.Written] (있으면 종이보다 먼저 쓴다)
        words: 이어 쓴 말 {텍스트: Written}"""
        self.doubts = doubts or {}
        self.style = {**DEFAULT_STYLE, **(style or {})}
        self.pieces = {1: {}, 2: {}, 3: {}}      # role -> jamo -> [Piece]
        self.whole = {}                          # 한글 외 글자 -> [Piece]
        self.exact = {}                          # 직접 쓴 한글 -> {role: Piece}
        self.all = []
        self._cache, self._moves = {}, {}
        chars = dict(charset.cells())
        boxes = {}
        for cid, (ink, lab) in samples.items():
            ys, xs = np.nonzero(lab)
            if len(ys):
                boxes[cid] = xs.min(), ys.min(), xs.max() + 1, ys.max() + 1
        hs = [b[3] - b[1] for c, b in boxes.items() if split(chars[c])]
        ys = [(b[3] + b[1]) / 2 for c, b in boxes.items() if split(chars[c])]
        self.scale = HANGUL_H / np.median(hs) if hs else HANGUL_H / (12.5 * scan.PX)
        mid = np.median(ys) if ys else scan.H / 2
        caps = [boxes[c][3] - boxes[c][1] for c in boxes if chars[c].isascii() and chars[c].isupper() or chars[c].isdigit()]
        lat = self.scale
        if caps:
            h = np.median(caps)
            lat = np.clip(h * lat, 500, 760) / h
        base = (template.CELL_H * template.BASELINE - scan.INSET) * scan.PX

        for w in pen:
            self._add(w.sid, w.ch, {r: (i, i > .5) for r, i in w.layers.items()}, w.scale, w.ox, w.oy, 0.)
        for cid, (x0, y0, x1, y1) in sorted(boxes.items()):
            ink, lab = samples[cid]
            ch = chars[cid]
            hangul = split(ch)
            s = self.scale if hangul or ch in charset.LOOSE_JAMO else lat
            # 높낮이 버릇은 절반쯤만 남긴다(칸 안에서 어긋나게 쓴 것까지 닮지 않게).
            oy = mid + .5 * ((y0 + y1) / 2 - mid) + HANGUL_MID / s if hangul else base
            if ch in charset.LOOSE_JAMO:
                oy = (y0 + y1) / 2 + HANGUL_MID / s
            self._add(cid, ch, {r: (ink, lab == r) for r in ((1, 2, 3) if hangul else (1,))}, s, (x0 + x1) / 2, oy,
                      .6 if pen else 0.)
        self.words = {}
        for text, w in (words or {}).items():
            pc = self._piece(w.layers[0], w.layers[0] > .5, w.scale, w.ox, w.oy)
            if pc:
                self.words[text] = pc
        for role, by in self.pieces.items():
            for jamo, ps in by.items():
                e = [segment.oddness(role, jamo, p.pts * (1, -1)) for p in ps]
                for p, x in zip(ps, e):
                    p.odd = x - min(e)
        for n, pc in enumerate(self.all):
            pc.name = f"p{n:04d}"
        self._stats()
        self._derive()

    @staticmethod
    def _piece(ink, mask, s, ox, oy, **kw):
        cs = trace(ink, mask, s, ox, oy)
        if not cs:
            return None
        pts = np.concatenate(cs)
        a, b = pts.min(0), pts.max(0)
        c = (a + b) / 2
        return Piece([q - c for q in cs], c, b - a, **kw)

    def _add(self, sid, ch, layers, s, ox, oy, extra):
        hangul = split(ch)
        got = {}
        for r, (ink, mask) in layers.items():
            pc = self._piece(ink, mask, s, ox, oy, char=ch, role=r if hangul else 0, cid=sid, extra=extra)
            if pc:
                got[r] = pc
        if not hangul:
            if got:
                pc = next(iter(got.values()))
                self.whole.setdefault(ch, []).append(pc)
                self.all.append(pc)
            return
        for r, pc in got.items():
            pc.jamo, pc.lay = hangul[r - 1], charset.layout(ch)
            self.pieces[r].setdefault(pc.jamo, []).append(pc)
            self.all.append(pc)
        if len(got) == (3 if hangul[2] else 2):
            self.exact.setdefault(ch, []).append(got)

    def _stats(self):
        acc, gaps = {}, {}
        for r in (1, 2, 3):
            for ps in self.pieces[r].values():
                for p in ps:
                    acc.setdefault((r, p.lay), []).append((*p.center, *p.size))
        self.box = {k: np.mean(v, 0) for k, v in acc.items()}
        for ch, gots in self.exact.items():
            lay = charset.layout(ch)
            for got in gots:
                pl = {r: Placed(p, p.center, np.ones(2)) for r, p in got.items()}
                gaps.setdefault((2, lay), []).append(pl[2].dist(pl[1].pts).min())
                if 3 in pl:
                    gaps.setdefault((3, lay), []).append(min(pl[1].dist(pl[3].pts).min(), pl[2].dist(pl[3].pts).min()))
        # 자모 사이 틈도 본인 버릇의 가운데 60%에 맞춘다.
        self.gap = {k: (max(8, np.percentile(v, 20)), max(50, np.percentile(v, 80))) for k, v in gaps.items()}

    def _derive(self):
        """낱자모(ㅋㅋ, ㅠㅠ)와 안 쓴 기호를 가진 재료로 메운다."""
        for cp in range(0x3131, 0x3164):
            j = chr(cp)
            if j in self.whole:
                continue
            ps = self.pieces[1].get(j) or self.pieces[2].get(j) or self.pieces[3].get(j)
            if not ps:
                continue
            p = max(ps, key=lambda q: q.size[1])
            k = min(1.5, 620 / max(p.size))
            q = Piece([c * k for c in p.contours], np.array([0, HANGUL_MID - 20.]), p.size * k, j, name=f"j{cp:04X}")
            self.whole[j] = [q]
            self.all.append(q)
        for a, b in ALIAS.items():
            if a not in self.whole and b in self.whole:
                self.whole[a] = self.whole[b]
        if "…" not in self.whole and "." in self.whole:
            p = self.whole["."][0]
            step = p.size[0] + 130
            q = Piece([c + (k * step, 0) for k in (-1, 0, 1) for c in p.contours], p.center.copy(),
                      p.size + (2 * step, 0), "…", name="ellipsis3")
            self.whole["…"] = [q]
            self.all.append(q)

    def candidates(self, ch, role):
        """이 자리에 쓸 만한 자모를 (비용, 조각, 배율)로, 좋은 순서대로."""
        key = ch, role
        if key in self._cache:
            return self._cache[key]
        sp, lay = split(ch), charset.layout(ch)
        target = self.box.get((role, lay))
        out = []
        for p in self.pieces[role].get(sp[role - 1], ()):
            s, cost = np.ones(2), 0.
            if p.lay != lay:
                own = self.box[role, p.lay]
                cost = .5
                if target is not None:
                    s = target[2:] / np.maximum(own[2:], 1)
                    if role == 2:               # 모음 길이는 받침 유무만 따른다
                        s = np.array([1., s[1]]) if GROUP_OF[sp[1]] != "H" else np.ones(2)
                    cost += 2.5 * np.abs(np.log(s)).sum()
            # 흘려 쓴 모양은 원래 글자 안에서만 자연스럽다. 다른 글자에는 또렷한 조각을 먼저 쓴다.
            cost += 2.5 * self.doubts.get(p.cid, 0) + 5 * p.odd + p.extra
            if role != 2:                                # 유난히 작거나 큰 자음도 미룬다
                k = np.abs(np.log(np.maximum(p.size, 1) / self.box[role, p.lay][2:]))
                cost += 2 * np.maximum(0, k - .35).sum()
            other = split(p.char)
            if role != 2 and other[1] != sp[1]:
                cost += .15
            if role == 2 and other[0] != sp[0]:
                cost += .1
            out.append((cost, p, s))
        out.sort(key=lambda t: t[0])
        self._cache[key] = out
        return out

    def covers(self, ch):
        sp = split(ch)
        if not sp:
            return ch in self.whole
        return all(sp[r - 1] in self.pieces[r] for r in ((1, 2, 3) if sp[2] else (1, 2)))

    def compose(self, ch, pick, use_exact):
        """pick(후보 목록) -> 후보 하나. -> [Placed]"""
        if not split(ch):
            p = pick([(0, q, np.ones(2)) for q in self.whole[ch]])[1]
            return [Placed(p, p.center.copy(), np.ones(2))]
        if use_exact and ch in self.exact:
            got = pick([(0, g, 1) for g in self.exact[ch]])[1]
            return [Placed(p, p.center.copy(), np.ones(2)) for p in got.values()]
        lay = charset.layout(ch)
        out = []
        for r in (1, 2, 3) if split(ch)[2] else (1, 2):
            _, p, s = pick(self.candidates(ch, r))
            pos = p.center.copy()
            if p.lay != lay and (r, lay) in self.box:
                pos = self.box[r, lay][:2].copy()
            out.append(Placed(p, pos, s))
        lo, hi = self.gap.get((2, lay), (20, 90))
        key = id(out[0].piece), id(out[1].piece), lay      # 배율과 위치는 조각과 배치로 정해진다
        mv = self._moves.get(key)
        if mv is None:
            mv = self._moves[key] = _settle(out[0], [out[1]], lo, hi)
        k = np.array([.5, .7])
        out[0].pos = out[0].pos + mv * k
        out[1].pos = out[1].pos - mv * (1 - k)
        if len(out) == 3:
            lo, hi = self.gap.get((3, lay), (20, 90))
            out[2].pos = out[2].pos + _settle(out[2], out[:2], lo, hi)
        return out


# 단위: 글자 크기(em) 비율. 자유 문장을 쓰면 실측값으로 바뀐다.
DEFAULT_STYLE = dict(slope=.012, slope_sd=.012, wobble=.03, size_sd=.05, gap=.09, gap_sd=.03,
                     word_gap=.38, word_gap_sd=.07, left_sd=.12, measured=False)


def _word_box(kit, w):
    """칸에 쓴 글자들로 이 낱말을 쓰면 나올 (글자 폭의 합, 높이). 단위 1/1000 em."""
    if not all(kit.covers(c) for c in w):
        return None
    total, lo, hi = 0., [], []
    for c in w:
        p = np.concatenate([q.pts for q in kit.compose(c, lambda cands: cands[0], True)])
        total += np.ptp(p[:, 0])
        lo.append(p[:, 1].min())
        hi.append(p[:, 1].max())
    return total, max(hi) - min(lo)


def measure_style(frees, kit):
    """자유 문장에서 줄 처짐, 들쭉날쭉함, 자간, 띄어쓰기를 잰다.

    이어 쓴 글자 사이에는 틈이 없으므로, 자간은 '낱말의 실제 폭 - 칸에 쓴 글자 폭의 합'으로 구한다.
    """
    slopes, wob, hs, gaps, words, lefts, ems = [], [], [], [], [], [], []
    for ink, text in zip(frees, charset.FREE_LINES):
        m = ink > .5
        col = np.nonzero(m.any(0))[0]
        n = len(text.replace(" ", ""))
        if len(col) < 60:
            continue
        brk = np.nonzero(np.diff(col) > 1)[0]
        spaces = sorted(((col[b + 1] - col[b], col[b], col[b + 1]) for b in brk), reverse=True)
        k = text.count(" ")
        if len(spaces) < k:
            continue
        cut = sorted(spaces[:k], key=lambda t: t[1])
        lo = [col[0], *[c[2] for c in cut]]
        hi = [*[c[1] + 1 for c in cut], col[-1] + 1]
        cx, cy, ch, ink_w = [], [], [], 0
        for a, b, w in zip(lo, hi, text.split()):
            e = np.linspace(a, b, len(w) + 1).astype(int)
            for x0, x1 in zip(e[:-1], e[1:]):
                ys = np.nonzero(m[:, x0:x1].any(1))[0]
                if len(ys):
                    cx.append((x0 + x1) / 2)
                    cy.append((ys[0] + ys[-1]) / 2)
                    ch.append(ys[-1] - ys[0] + 1)
        em = np.median(ch) / (HANGUL_H / 1000)
        est = [_word_box(kit, w) for w in text.split()]
        tall = [np.ptp(np.nonzero(m[:, a:b].any(1))[0]) + 1 for a, b in zip(lo, hi)]
        ratio = [h * 1000 / e[1] for h, e in zip(tall, est) if e]
        if ratio:
            em = np.median(ratio)
        s, c = np.polyfit(cx, cy, 1)
        res = np.array(cy) - np.polyval((s, c), cx)
        slopes.append(s)
        wob.append(1.4826 * np.median(np.abs(res)) / em)
        hs.append(1.4826 * np.median(np.abs(ch - np.median(ch))) / np.median(ch))
        gaps += [((b - a) / em - e[0] / 1000) / (len(w) - 1)
                 for a, b, w, e in zip(lo, hi, text.split(), est) if e and len(w) > 1]
        words += [g[0] / em for g in spaces[:k]]
        lefts.append(col[0] / em)
        ems.append(em)
    if len(slopes) < 2:
        return dict(DEFAULT_STYLE)
    c = lambda v, a, b: float(np.clip(v, a, b))
    return dict(
        slope=c(np.mean(slopes), -.12, .12), slope_sd=c(np.std(slopes, ddof=1), .002, .05),
        wobble=c(np.mean(wob) * .8, .005, .15), size_sd=c(np.mean(hs) * .3, .01, .15),
        gap=c(np.median(gaps) if gaps else .05, -.12, .3), gap_sd=c(np.std(gaps) * .5 if gaps else .03, .01, .09),
        word_gap=c(np.median(words), .15, 1.4), word_gap_sd=c(np.std(words), .02, .3),
        left_sd=c(np.std(lefts, ddof=1), .02, .8), measured=True)
