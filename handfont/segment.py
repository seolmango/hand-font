"""글자 -> 초성/중성/종성 분해.

어느 칸에 무슨 글자가 있는지 알고 있으므로 인식이 아니라 '나누기' 문제다.
1. 자모 뼈대를 손글씨에 대충 맞춰 첫 답을 만든다.
2. 글씨를 갈림길과 꺾인 곳에서 획 토막으로 쪼갠다.
3. 토막의 이름을 바꿔 가며, 세 묶음이 각각 그 자모답게 생기고 제자리에 있는 답을 찾는다.
"""
import cv2
import numpy as np

from .charset import split, GROUP_OF


def _circle(cx=.5, cy=.5, rx=.5, ry=.5):
    t = np.linspace(0, 2 * np.pi, 17)
    return [(cx + rx * np.cos(a), cy + ry * np.sin(a)) for a in t]


_C = {
    "ㄱ": [[(0, 0), (1, 0), (.85, 1)]],
    "ㄴ": [[(0, 0), (0, 1), (1, 1)]],
    "ㄷ": [[(1, 0), (0, 0), (0, 1), (1, 1)]],
    "ㄹ": [[(0, 0), (1, 0), (1, .5), (0, .5), (0, 1), (1, 1)]],
    "ㅁ": [[(0, 0), (1, 0), (1, 1), (0, 1), (0, 0)]],
    "ㅂ": [[(0, 0), (0, 1), (1, 1), (1, 0)], [(0, .5), (1, .5)]],
    "ㅅ": [[(.5, 0), (0, 1)], [(.45, .35), (1, 1)]],
    "ㅇ": [_circle()],
    "ㅈ": [[(0, 0), (1, 0)], [(.55, 0), (0, 1)], [(.45, .45), (1, 1)]],
    "ㅊ": [[(.35, 0), (.65, 0)], [(0, .25), (1, .25)], [(.55, .25), (0, 1)], [(.45, .6), (1, 1)]],
    "ㅋ": [[(0, 0), (1, 0), (.85, 1)], [(0, .5), (.95, .5)]],
    "ㅌ": [[(1, 0), (0, 0), (0, 1), (1, 1)], [(0, .5), (1, .5)]],
    "ㅍ": [[(0, 0), (1, 0)], [(.3, 0), (.3, 1)], [(.7, 0), (.7, 1)], [(0, 1), (1, 1)]],
    "ㅎ": [[(.35, 0), (.65, 0)], [(0, .25), (1, .25)], _circle(.5, .7, .35, .3)],
}
PAIRS = {"ㄲ": "ㄱㄱ", "ㄸ": "ㄷㄷ", "ㅃ": "ㅂㅂ", "ㅆ": "ㅅㅅ", "ㅉ": "ㅈㅈ", "ㄳ": "ㄱㅅ", "ㄵ": "ㄴㅈ",
         "ㄶ": "ㄴㅎ", "ㄺ": "ㄹㄱ", "ㄻ": "ㄹㅁ", "ㄼ": "ㄹㅂ", "ㄽ": "ㄹㅅ", "ㄾ": "ㄹㅌ", "ㄿ": "ㄹㅍ",
         "ㅀ": "ㄹㅎ", "ㅄ": "ㅂㅅ"}
_V = {
    "ㅏ": [[(0, 0), (0, 1)], [(0, .5), (1, .5)]],
    "ㅑ": [[(0, 0), (0, 1)], [(0, .35), (1, .35)], [(0, .65), (1, .65)]],
    "ㅓ": [[(1, 0), (1, 1)], [(0, .5), (1, .5)]],
    "ㅕ": [[(1, 0), (1, 1)], [(0, .35), (1, .35)], [(0, .65), (1, .65)]],
    "ㅣ": [[(.8, 0), (.8, 1)]],
    "ㅐ": [[(0, 0), (0, 1)], [(1, 0), (1, 1)], [(0, .5), (1, .5)]],
    "ㅒ": [[(0, 0), (0, 1)], [(1, 0), (1, 1)], [(0, .35), (1, .35)], [(0, .65), (1, .65)]],
    "ㅔ": [[(.5, 0), (.5, 1)], [(1, 0), (1, 1)], [(0, .5), (.5, .5)]],
    "ㅖ": [[(.5, 0), (.5, 1)], [(1, 0), (1, 1)], [(0, .35), (.5, .35)], [(0, .65), (.5, .65)]],
    "ㅗ": [[(.5, 0), (.5, 1)], [(0, 1), (1, 1)]],
    "ㅛ": [[(.3, 0), (.3, 1)], [(.7, 0), (.7, 1)], [(0, 1), (1, 1)]],
    "ㅜ": [[(0, 0), (1, 0)], [(.5, 0), (.5, 1)]],
    "ㅠ": [[(0, 0), (1, 0)], [(.3, 0), (.3, 1)], [(.7, 0), (.7, 1)]],
    "ㅡ": [[(0, .3), (1, .3)]],
}
MIXED = {"ㅘ": "ㅗㅏ", "ㅙ": "ㅗㅐ", "ㅚ": "ㅗㅣ", "ㅝ": "ㅜㅓ", "ㅞ": "ㅜㅔ", "ㅟ": "ㅜㅣ", "ㅢ": "ㅡㅣ"}


def _parts(ch, vx, hy, fy):
    """(역할, 획, 상자) 목록. vx: 세로모음 시작, hy: 가로모음 시작, fy: 받침 시작."""
    i, m, f = split(ch)
    g = GROUP_OF[m]
    bot = fy - .07 if f else 1.
    out = []

    def cons(role, j, box):
        x0, y0, x1, y1 = box
        if j in PAIRS:
            mid = (x0 + x1) / 2
            gap = (x1 - x0) * .06
            out.append((role, _C[PAIRS[j][0]], (x0, y0, mid - gap, y1)))
            out.append((role, _C[PAIRS[j][1]], (mid + gap, y0, x1, y1)))
        else:
            out.append((role, _C[j], box))

    hb = hy * bot
    if g == "V":
        cons(1, i, (0, .08 * bot, vx - .1, bot * .9))
        out.append((2, _V[m], (vx, 0, 1, bot)))
    elif g == "H":
        cons(1, i, (.15, 0, .85, hb - .06))
        out.append((2, _V[m], (0, hb, 1, bot)))
    else:
        a, b = MIXED[m]
        cons(1, i, (.08, 0, vx - .15, hb - .06))
        out.append((2, _V[a], (0, hb, vx - .05, bot * .95)))
        out.append((2, _V[b], (vx, 0, 1, bot)))
    if f:
        cons(3, f, (.2, fy, .9, 1))
    return out


def _sample(strokes, box, step=.045):
    x0, y0, x1, y1 = box
    pts = []
    for s in strokes:
        s = np.array(s, float) * (x1 - x0, y1 - y0) + (x0, y0)
        for a, b in zip(s[:-1], s[1:]):
            n = max(2, int(np.hypot(*(b - a)) / step) + 1)
            pts.append(a + (b - a) * np.linspace(0, 1, n)[:, None])
    return np.concatenate(pts)


def _fit(P, parts, iters=14):
    Q0 = [_sample(s, b) for _, s, b in parts]
    own = np.concatenate([np.full(len(q), k) for k, q in enumerate(Q0)])
    Q0 = np.concatenate(Q0)
    Q = Q0.copy()
    for it in range(iters):
        D = ((P[:, None] - Q[None]) ** 2).sum(2)
        a = D.argmin(1)
        b = D.argmin(0)
        reg = 14 * (1 - it / iters) + 3
        newQ = Q.copy()
        for k in range(len(parts)):
            q = own == k
            s1 = q[a]
            src = np.concatenate([Q0[a[s1]], Q0[q]])
            dst = np.concatenate([P[s1], P[b[q]]])
            w = np.concatenate([np.ones(s1.sum()), np.full(q.sum(), .8)])
            for ax in (0, 1):
                x, y = src[:, ax], dst[:, ax]
                mx, my = np.average(x, weights=w), np.average(y, weights=w)
                vx = (w * (x - mx) ** 2).sum()
                r = reg * .05
                s = ((w * (x - mx) * (y - my)).sum() + r) / (vx + r)
                s = np.clip(s, .45, 1.9)
                newQ[q, ax] = my + s * (Q0[q, ax] - mx)
        if np.abs(newQ - Q).max() < .003:
            Q = newQ
            break
        Q = newQ
    D = np.sqrt(((P[:, None] - Q[None]) ** 2).sum(2))
    score = np.minimum(D.min(1), .25).mean() + np.minimum(D.min(0), .25).mean()
    return score, Q, own


# 흘려 쓸 때 흔한 다른 모양
_ALT = {
    "ㅈ": [[[(0, 0), (1, 0), (0, 1)], [(.5, .5), (1, 1)]], [[(0, 0), (.9, 0), (.2, .55), (.9, .55), (1, 1)]]],
    "ㅊ": [[[(.2, 0), (.8, 0)], [(0, .3), (1, .3), (0, 1)], [(.5, .65), (1, 1)]],
          [[(0, 0), (.8, 0)], [(.2, .35), (1, .35), (.2, .7), (.9, .7), (1, 1)]]],
    "ㄹ": [[[(0, 0), (1, .05), (.9, .4), (0, 1), (1, 1)]]],
    "ㅌ": [[[(1, 0), (0, .1), (0, .9), (1, 1)], [(0, .5), (1, .45)]]],
    "ㅋ": [[[(0, 0), (1, 0), (.4, 1)], [(0, .5), (.8, .45)]]],
    "ㄱ": [[[(0, 0), (1, 0), (.3, 1)]]],
    "ㅂ": [[[(0, 0), (0, 1), (1, 1), (1, 0)], [(0, .6), (1, .6)]]],
    "ㅎ": [[[(.5, 0), (.5, .2)], [(0, .28), (1, .28)], _circle(.5, .7, .35, .3)]],
}
SIDE = 150


def _shapes(role, j):
    """자모가 가질 수 있는 모양들. 각각 1x1 상자 안의 점."""
    if role == 2:
        if j in MIXED:
            a, b = MIXED[j]
            out = []
            for x, y in ((.55, .5), (.7, .6), (.7, .35), (.62, .75)):
                for low in (.85, 1.):
                    out.append(np.concatenate([_sample(_V[a], (0, y, x, low)), _sample(_V[b], (x + .08, 0, 1, 1))]))
            return out
        return [_sample(_V[j], (0, 0, 1, 1))]
    if j in PAIRS:
        a, b = PAIRS[j]
        return [np.concatenate([_sample(p, (0, 0, x, 1)), _sample(q, (x + .06, 0, 1, 1))])
                for x in (.42, .52) for p in [_C[a], *_ALT.get(a, [])] for q in [_C[b], *_ALT.get(b, [])]]
    return [_sample(p, (0, 0, 1, 1)) for p in [_C[j], *_ALT.get(j, [])]]


def oddness(role, jamo, pts):
    """이 점들이 그 자모의 뼈대와 얼마나 다르게 생겼나. 크기와 무관하며 0에 가까울수록 또렷하다."""
    a, b = pts.min(0), pts.max(0)
    P = pts[::max(1, len(pts) // 90)]
    best = np.inf
    for q in _shapes(role, jamo):
        u, w = q.min(0), np.ptp(q, 0)
        flat = w < .05
        T = np.where(flat, (a + b) / 2, a + (q - u) / np.where(flat, 1, w) * (b - a))
        D = np.sqrt(((P[:, None] - T[None]) ** 2).sum(2))
        best = min(best, D.min(1).mean() + D.min(0).mean() + .5 * D.min(0).max())
    # 자음이 한 줄로 납작하면 잘못 잘린 조각이다.
    squash = max(0., .4 - (b - a).min() / max((b - a).max(), 1)) if role != 2 else 0.
    return best / max((b - a).max(), 1) + 2 * squash


def _thin(m):
    """Zhang-Suen 세선화."""
    m = np.pad(m.astype(np.uint8), 1)
    while True:
        gone = 0
        for step in (0, 1):
            p = [np.roll(m, s, (0, 1)) for s in ((1, 0), (1, -1), (0, -1), (-1, -1), (-1, 0), (-1, 1), (0, 1), (1, 1))]
            total = sum(p)
            turns = sum((p[k] == 0) & (p[(k + 1) % 8] == 1) for k in range(8))
            if step == 0:
                c = (p[0] * p[2] * p[4] == 0) & (p[2] * p[4] * p[6] == 0)
            else:
                c = (p[0] * p[2] * p[6] == 0) & (p[0] * p[4] * p[6] == 0)
            kill = (m == 1) & (total >= 2) & (total <= 6) & (turns == 1) & c
            m[kill] = 0
            gone += kill.sum()
        if not gone:
            return m[1:-1, 1:-1].astype(bool)


def _order(pts):
    """한 토막의 픽셀을 끝에서 끝으로 줄 세운다."""
    left = {tuple(p) for p in pts}
    near = lambda p: [(p[0] + a, p[1] + b) for a, b in ((0, 1), (1, 0), (0, -1), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1))]
    ends = [p for p in left if sum(q in left for q in near(p)) <= 1]
    cur = min(ends or left)
    out = []
    while cur:
        out.append(cur)
        left.discard(cur)
        cur = next((q for q in near(cur) if q in left), None)
    return np.array(out)


CORNER, JOINT, STRAIGHT = .025, .006, .035


def _smooth(a, b, reach):
    """갈림길 건너로 곧게 이어지는 한 획이면 자르기 비싸게, 아니면 싸게."""
    for p in (a, a[::-1]):
        for q in (b, b[::-1]):
            if np.hypot(*(p[-1] - q[0])) <= reach:
                u, v = p[-1] - p[max(0, len(p) - 12)], q[min(len(q) - 1, 11)] - q[0]
                if (u @ v) > .88 * (np.hypot(*u) * np.hypot(*v) + 1e-6):
                    return STRAIGHT
    return JOINT


def _strokes(sk, width):
    """뼈대 -> 토막 목록과, 이어져 있던 토막 쌍 {(a, b): 자르는 값}."""
    # 둘레를 한 바퀴 돌 때 세 번 이상 만나면 갈림길. 계단처럼 꺾인 픽셀은 세지 않는다.
    m = sk.astype(np.uint8)
    p = [np.roll(m, q, (0, 1)) for q in ((1, 0), (1, -1), (0, -1), (-1, -1), (-1, 0), (-1, 1), (0, 1), (1, 1))]
    joint = sk & (sum((p[k] == 0) & (p[(k + 1) % 8] == 1) for k in range(8)) >= 3)
    joint = sk & (cv2.dilate(joint.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0)
    n, lab = cv2.connectedComponents((sk & ~joint).astype(np.uint8), connectivity=8)
    segs, pair = [], {}
    for i in range(1, n):
        c = _order(np.argwhere(lab == i))[:, ::-1]
        if len(c) < max(4, .5 * width):
            continue
        cuts = [0]
        if len(c) > 12:
            q = cv2.approxPolyDP(c.astype(np.int32)[:, None], max(3., .035 * SIDE), False)[:, 0]
            at = [int(np.hypot(*(c - v).T).argmin()) for v in q]
            for a, b, e in zip(at, at[1:], at[2:]):
                u, v = c[b] - c[a], c[e] - c[b]
                cos = (u @ v) / (np.hypot(*u) * np.hypot(*v) + 1e-6)
                if cos < .82 and b - cuts[-1] >= 5 and len(c) - b >= 5:
                    cuts.append(b)
        cuts.append(len(c))
        for a, b in zip(cuts, cuts[1:]):
            if a:
                pair[len(segs) - 1, len(segs)] = CORNER
            segs.append(c[a:b].astype(float))
    # 갈림길을 사이에 두고 만난 토막들
    reach = max(4., 1.3 * width)
    for i in range(len(segs)):
        for j in range(i + 1, len(segs)):
            if (i, j) in pair:
                continue
            e, f = segs[i][[0, -1]], segs[j]
            g, h = segs[j][[0, -1]], segs[i]
            d = min(np.hypot(*(e[:, None] - f[None]).transpose(2, 0, 1)).min(), np.hypot(*(g[:, None] - h[None]).transpose(2, 0, 1)).min())
            if d <= reach:
                pair[i, j] = _smooth(segs[i], segs[j], reach)
    return segs, pair


def _first_guesses(P, ch):
    """뼈대를 통째로 맞춰 본 첫 답들: 점마다의 자모 이름."""
    i, m, f = split(ch)
    g = GROUP_OF[m]
    out = []
    for vx in (.62, .78) if g != "H" else (.7,):
        for hy in (.38, .52, .66) if g != "V" else (.6,):
            for fy in (.5, .66) if f else (1.,):
                parts = _parts(ch, vx, hy, fy)
                s, Q, own = _fit(P, parts, 6)
                role = np.array([p[0] for p in parts])[own]
                out.append((s, len(out), role[((P[:, None] - Q[None]) ** 2).sum(2).argmin(1)]))
    return [o[2] for o in sorted(out)]


def _priors(ch):
    """배치마다 자모가 놓일 만한 상자들."""
    i, m, f = split(ch)
    g = GROUP_OF[m]
    out = []
    for vx in (.52, .65, .78) if g != "H" else (.7,):
        for hy in (.38, .52, .66) if g != "V" else (.6,):
            for fy in (.5, .6, .7) if f else (1.,):
                b = {}
                for r, st, box in _parts(ch, vx, hy, fy):
                    q = _sample(st, box)
                    a = b.get(r)
                    lo, hi = q.min(0), q.max(0)
                    b[r] = (lo, hi) if a is None else (np.minimum(a[0], lo), np.maximum(a[1], hi))
                out.append(np.array([np.concatenate(b[r]) for r in sorted(b)]))
    return np.array(out)


def segment(ink, ch):
    """-> (이름표 배열 0/1/2/3, 의심도 0..1). 한글이 아니면 전부 1."""
    mask = ink > .5
    lab = np.zeros(ink.shape, np.uint8)
    if not split(ch):
        lab[mask] = 1
        return lab, 0.
    ys, xs = np.nonzero(mask)
    y0, x0 = ys.min(), xs.min()
    box = mask[y0:ys.max() + 1, x0:xs.max() + 1].astype(np.uint8)
    k = SIDE / max(box.shape)
    small = cv2.resize(box.astype(np.float32), None, fx=k, fy=k, interpolation=cv2.INTER_AREA if k < 1 else cv2.INTER_LINEAR) > .5
    small = np.pad(small, 2)
    dt = cv2.distanceTransform(small.astype(np.uint8), cv2.DIST_L2, 3)
    width = 2 * np.percentile(dt[small], 90)
    segs, pair = _strokes(_thin(small), width)
    roles = [1, 2, 3] if split(ch)[2] else [1, 2]
    if len(segs) < len(roles):
        lab[mask] = 1
        return lab, 1.
    allp = np.concatenate(segs)
    lo, span = allp.min(0), np.maximum(np.ptp(allp, 0), 1)
    pts = [c[::max(1, len(c) // 14)] for c in segs]
    length = np.array([len(c) for c in segs], float)
    shapes = {r: _shapes(r, j) for r, j in zip(roles, split(ch))}
    prior = _priors(ch)
    prior_size = np.maximum(prior[:, :, 2:] - prior[:, :, :2], .05)
    memo = {}

    def fit(r, mine):
        """이 토막들이 자모 r답게 생겼나. -> (모양 오차, 상자)"""
        key = r, mine
        if key in memo:
            return memo[key]
        P = np.concatenate([pts[t] for t in mine])
        a, b = np.concatenate([segs[t] for t in mine]).min(0), np.concatenate([segs[t] for t in mine]).max(0)
        share = length[list(mine)].sum() / length.sum() * 1.5
        best = 9e9
        for q in shapes[r]:
            u, w = q.min(0), np.ptp(q, 0)
            flat = w < .05
            T = np.where(flat, (a + b) / 2, a + (q - u) / np.where(flat, 1, w) * (b - a))
            D = np.sqrt(((P[:, None] - T[None]) ** 2).sum(2))
            n1, n2 = D.min(1), D.min(0)
            best = min(best, share * n1.mean() + .6 * n2.mean() + .12 * (n1.max() + n2.max()))
        memo[key] = best / SIDE, np.concatenate([(a - lo) / span, (b - lo) / span])
        return memo[key]

    def energy(L):
        tot, boxes = 0., []
        for r in roles:
            mine = tuple(np.nonzero(L == r)[0])
            if not mine:
                return 9.
            e, b = fit(r, mine)
            tot += e
            boxes.append(b)
        B = np.array(boxes)
        # 납작하게 눌린 자모는 무엇에든 맞아 버리므로, 있어야 할 크기에 못 미치면 벌을 준다.
        thin = np.maximum(0, .6 - (B[:, 2:] - B[:, :2])[None] / prior_size) * (prior_size > .12)
        place = (np.abs(prior - B[None]).mean(2).sum(1) + .7 * thin.sum((1, 2))).min()
        return tot + .3 * place + sum(c for (i, j), c in pair.items() if L[i] != L[j])

    pick = np.random.default_rng(0).permutation(len(allp))[:220]
    where = np.repeat(np.arange(len(segs)), length.astype(int))[pick]
    starts = []
    for g in _first_guesses((allp[pick] - lo) / span, ch):
        L = np.array([np.bincount(g[where == t], minlength=4).argmax() if (where == t).any() else 1 for t in range(len(segs))])
        if not any((L == o).all() for o in starts):
            starts.append(L)
    best = 9., starts[0]
    # 떨어진 덩어리는 통째로 옮겨 보기도 한다
    group = list(range(len(segs)))
    for i, j in pair:
        group = [group[i] if q == group[j] else q for q in group]
    blobs = [tuple(t for t in range(len(segs)) if group[t] == q) for q in set(group)]
    links = [set() for _ in segs]
    for i, j in pair:
        links[i].add(j)
        links[j].add(i)
    for L in sorted(starts, key=energy)[:7]:
        L = L.copy()
        e = energy(L)
        while True:
            step = None
            moves = [((t,), r) for t in range(len(segs)) for r in roles if L[t] != r]
            moves += [((t, u), r) for t in range(len(segs)) for u in links[t] if u > t for r in roles if L[t] != r or L[u] != r]
            moves += [(b, r) for b in blobs if len(b) > 2 for r in roles]
            for ts, r in moves:
                N = L.copy()
                N[list(ts)] = r
                x = energy(N)
                if x < e - 1e-6:
                    e, step = x, N
            if step is None:
                break
            L = step
        if e < best[0]:
            best = e, L
    e, L = best

    seed = np.full(small.shape, 255, np.uint8)
    for t, c in enumerate(segs):
        seed[c[:, 1].astype(int), c[:, 0].astype(int)] = 0
    who = np.zeros(small.shape, np.uint8)
    for t, c in enumerate(segs):
        who[c[:, 1].astype(int), c[:, 0].astype(int)] = L[t]
    _, idx = cv2.distanceTransformWithLabels(seed, cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
    table = np.zeros(idx.max() + 1, np.uint8)
    table[idx[seed == 0]] = who[seed == 0]
    near = table[idx]
    v = np.clip(((ys - y0 + .5) * k).astype(int) + 2, 0, small.shape[0] - 1)
    h = np.clip(((xs - x0 + .5) * k).astype(int) + 2, 0, small.shape[1] - 1)
    lab[ys, xs] = near[v, h]
    # 떨어진 덩어리에 이름이 섞인 부스러기가 있으면 다수에 맞춘다.
    _tidy(lab, roles, width / k / 2)
    touch = any(L[i] != L[j] for i, j in pair)
    doubt = min(1., max(0., (e - DOUBT[0]) / (DOUBT[1] - DOUBT[0])) + (.15 if touch else 0))
    return lab, float(doubt)


DOUBT = .24, .36        # 실제 손글씨 150자의 점수: 중앙값 .21, 상위 10% .30


def _tidy(lab, roles, stroke):
    """픽셀 단위로 가른 뒤 생긴 부스러기를 이웃 자모에 돌려준다."""
    for r in roles:
        n, c, st, _ = cv2.connectedComponentsWithStats((lab == r).astype(np.uint8), connectivity=8)
        if n <= 2:
            continue
        for k in range(1, n):
            if st[k, 4] > (2.6 * stroke) ** 2:
                continue
            m = c == k
            ring = cv2.dilate(m.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool) & ~m
            near = lab[ring]
            near = near[(near > 0) & (near != r)]
            if len(near):
                lab[m] = np.bincount(near).argmax()
