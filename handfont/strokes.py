"""펜으로 쓴 문장 -> 글자와 자모.

펜 자료에는 쓴 순서가 있고, 한글은 왼쪽 글자부터 초성, 중성, 종성 순으로 쓴다.
그래서 획 토막을 시간순으로 늘어놓고 '어디서 끊을지'만 정하면 된다. 끊는 자리는
각 묶음이 그 자모답게 생겼는지와 서로의 위치를 보고 동적 계획법으로 한꺼번에 고른다.
"""
import cv2
import numpy as np

from .charset import GROUP_OF, split
from .segment import _shapes

LMAX = 14                # 자모 하나가 가질 수 있는 토막 수
NP = 28                  # 비교에 쓰는 점 수
BIG = 1e6


def _resample(p, step):
    d = np.hypot(*np.diff(p[:, :2], axis=0).T) if len(p) > 1 else np.zeros(0)
    s = np.concatenate([[0], np.cumsum(d)])
    if s[-1] < step:
        return p[[0, -1]].copy()
    t = np.linspace(0, s[-1], max(2, int(round(s[-1] / step)) + 1))
    return np.stack([np.interp(t, s, p[:, k]) for k in range(p.shape[1])], 1)


def tidy(strokes, h):
    """점 간격을 고르게 하고 손떨림 수준의 잡음만 덜어 낸다."""
    out = []
    for s in strokes:
        s = np.asarray(s, float).reshape(-1, 3)
        if not len(s) or not np.isfinite(s).all():
            continue
        q = _resample(s if len(s) > 1 else np.repeat(s, 2, 0), .025 * h)
        if len(q) > 4:
            q[1:-1] = q[:-2] * .25 + q[1:-1] * .5 + q[2:] * .25
        out.append(q)
    return out


def height(strokes, one=False):
    """글자 하나의 키. 줄이 기울었을 수 있어 기울기를 빼고 잰다."""
    p = np.concatenate([np.asarray(s, float)[:, :2] for s in strokes])
    if one or np.ptp(p[:, 0]) < 2.5 * np.ptp(p[:, 1]):
        return max(np.ptp(p, 0).max() if one else np.ptp(p[:, 1]), 4.)
    k = np.polyfit(p[:, 0], p[:, 1], 1)
    r = p[:, 1] - np.polyval(k, p[:, 0])
    # 가로로 한 글자 폭씩 훑어 각 자리의 키를 구하고 가운데 값을 쓴다.
    w = max(np.percentile(r, 98) - np.percentile(r, 2), 4.)
    b = ((p[:, 0] - p[:, 0].min()) / w).astype(int)
    hs = [np.ptp(r[b == i]) for i in np.unique(b) if (b == i).sum() > 5]
    return max(float(np.percentile(hs, 65)), 4.) if hs else w


def atoms(strokes, h):
    """획을 뚜렷이 꺾인 곳에서 토막 낸다. -> [(점들, 획 번호)]"""
    out = []
    for n, q in enumerate(strokes):
        cuts = [0]
        if len(q) > 8:
            c = q[:, :2]
            v = cv2.approxPolyDP((c / h * 1000).astype(np.int32)[:, None], 50, False)[:, 0] / 1000 * h
            at, k = [], 0
            for w in v:
                k = k + int(np.hypot(*(c[k:] - w).T).argmin())
                at.append(k)
            for a, b, e in zip(at, at[1:], at[2:]):
                u, w = c[b] - c[a], c[e] - c[b]
                if u @ w < .86 * (np.hypot(*u) * np.hypot(*w) + 1e-6) and b - cuts[-1] >= 4 and len(q) - b >= 4:
                    cuts.append(b)
        cuts.append(len(q) - 1)
        for a, b in zip(cuts, cuts[1:]):
            out.append((q[a:b + 1], n))
    return out


def _shape_cost(P, box, ink, role, j):
    """모든 토막 묶음에 대해 자모 j답지 않은 정도를 한꺼번에 잰다. 길이 단위는 글자 키."""
    lo, wh = box[:, :2], box[:, 2:] - box[:, :2]
    best = np.full(len(P), BIG, np.float32)
    for q in _shapes(role, j):
        u, w = q.min(0), np.ptp(q, 0)
        flat = w < .05
        T = np.where(flat, .5, (q - u) / np.where(flat, 1, w)).astype(np.float32)
        T = lo[:, None] + T[None] * wh[:, None]
        D = np.sqrt((P[:, :, None, 0] - T[:, None, :, 0]) ** 2 + (P[:, :, None, 1] - T[:, None, :, 1]) ** 2)
        a, b = D.min(2), D.min(1)
        best = np.minimum(best, np.clip(ink / 1.4, .35, 1.6) * a.mean(1) + .6 * b.mean(1) + .12 * (a.max(1) + b.max(1)))
    w, h = wh.T
    big, small = np.maximum(w, h), np.minimum(w, h)
    r = lambda x: np.maximum(0, x)
    if role == 2:
        g = GROUP_OF[j]
        if g == "V":
            pen = .5 * r(.32 - h) + .3 * r(w - .6) + (.4 * r(w - .3 * h) if j == "ㅣ" else 0)
        elif g == "H":
            pen = .5 * r(.3 - w) + .3 * r(h - .6) + (.5 * r(h - .35 * w) if j == "ㅡ" else 0)
        else:
            pen = .5 * r(.4 - w) + .5 * r(.35 - h)
    else:
        pen = .5 * r(.2 - big) + .4 * r(big - .85) + .35 * r(.35 - small / np.maximum(big, 1e-3))
    return best + pen


def _pair(prev, cur, kind, g, space):
    """앞 자모 상자와 다음 자모 상자의 자리 관계가 어색한 정도."""
    r = lambda x: np.maximum(0, x)
    px, py = (prev[..., 0] + prev[..., 2]) / 2, (prev[..., 1] + prev[..., 3]) / 2
    cx, cy = (cur[..., 0] + cur[..., 2]) / 2, (cur[..., 1] + cur[..., 3]) / 2
    dx, dy = cx - px, cy - py
    if kind == "IM":
        if g == "V":
            return .5 * r(.2 - dx) + .3 * r(abs(dy) - .3) + .4 * r(cur[..., 0] - prev[..., 2] - .3)
        if g == "H":
            return .5 * r(.2 - dy) + .3 * r(abs(dx) - .25) + .4 * r(cur[..., 1] - prev[..., 3] - .3)
        return .5 * r(.12 - (cur[..., 2] - prev[..., 2])) + .4 * r(.05 - (cur[..., 3] - prev[..., 3])) + .3 * r(dx - .6)
    if kind == "MF":
        return .6 * r(.25 - dy) + .4 * r(cur[..., 1] - prev[..., 3] - .3) + .3 * r(abs(dx) - .4) + .4 * r(prev[..., 1] + .1 - cur[..., 1])
    # 앞 글자의 끝 자모 -> 다음 글자의 초성
    gap = cur[..., 0] - prev[..., 2]
    c = .5 * r(.3 - dx) + .4 * r(cur[..., 1] - prev[..., 3] + .1)
    if kind == "FI":
        c = c + .5 * r(.15 + dy)              # 받침 다음 초성은 다시 위로 올라간다
    elif g == "H":
        c = c + .4 * r(dy + .05)
    return c + (.5 * r(.3 - gap) if space else .35 * r(gap - .4) + .2 * r(-.35 - gap))


def split_line(strokes, text, h=None):
    """-> dict(atoms, src, lab, cost). lab[k] = [글자 번호(띄어쓰기 제외), 역할] 또는 None."""
    raw = [s for s in strokes if len(s)]
    if not raw:
        raise ValueError("쓴 글씨가 없습니다.")
    syls = [c for c in text if c != " "]
    h = h or height(raw, len(syls) == 1)
    st = tidy(raw, h)
    if not st:
        raise ValueError("쓴 글씨가 없습니다.")
    # 한참 쓰고 돌아와 덧댄 획은 순서에서 빼 두었다가 가까운 자모에 붙인다.
    late, reach = set(), -1e9
    for n, s in enumerate(st):
        if s[:, 0].max() < reach - 1.35 * h:
            late.add(n)
        else:
            reach = max(reach, s[:, 0].max())
    A = atoms(st, h)
    main = [k for k, (_, n) in enumerate(A) if n not in late]
    units = []                                 # (글자, 역할, 자모, 앞과의 관계, 모음 무리, 띄어쓰기)
    k, space = -1, False
    last = None
    for ch in text:
        if ch == " ":
            space = True
            continue
        k += 1
        i, m, f = split(ch)
        g = GROUP_OF[m]
        units.append((k, 1, i, None if last is None else last[0], last and last[1], space))
        units.append((k, 2, m, "IM", g, False))
        if f:
            units.append((k, 3, f, "MF", g, False))
        last, space = ("FI" if f else "MI", g), False
    n, U = len(main), len(units)
    # 토막이 자모보다 적으면 긴 토막을 더 나눈다.
    while n < U:
        big = max(main, key=lambda q: len(A[q][0]))
        q, src = A[big]
        if len(q) < 6:
            raise ValueError("획이 너무 적습니다. 문장을 끝까지 썼는지 확인해 주세요.")
        c = len(q) // 2
        A[big:big + 1] = [(q[:c + 1], src), (q[c:], src)]
        main = [k for k, (_, s) in enumerate(A) if s not in late]
        n = len(main)
    if n > U * LMAX * .8:
        raise ValueError("획이 너무 많습니다. 다른 글을 썼는지 확인해 주세요.")

    M = [A[q][0][:, :2] / h for q in main]
    org = np.concatenate(M).min(0)
    M = [m - org for m in M]
    srcs = [A[q][1] for q in main]
    ab = np.array([np.concatenate([m.min(0), m.max(0)]) for m in M])
    al = np.array([np.hypot(*np.diff(m, axis=0).T).sum() for m in M])
    # 묶음 [s, s+L]의 상자, 길이, 대표점
    box = np.full((n, LMAX, 4), np.nan, np.float32)
    ink = np.zeros((n, LMAX), np.float32)
    P = np.zeros((n, LMAX, NP, 2), np.float32)
    ok = np.zeros((n, LMAX), bool)
    for s in range(n):
        for L in range(min(LMAX, n - s)):
            e = s + L + 1
            box[s, L] = np.concatenate([ab[s:e, :2].min(0), ab[s:e, 2:].max(0)])
            if (box[s, L, 2:] - box[s, L, :2]).max() > 1.5:
                break
            q = np.concatenate(M[s:e])
            P[s, L] = q[np.linspace(0, len(q) - 1, NP).astype(int)]
            ink[s, L] = al[s:e].sum()
            ok[s, L] = True
    si, li = np.nonzero(ok)
    fp, fb, fi = P[si, li], box[si, li], ink[si, li]
    memo = {}

    def shape(role, j):
        if (role, j) not in memo:
            c = np.full((n, LMAX), BIG, np.float32)
            c[si, li] = np.concatenate([_shape_cost(*t, role, j) for t in
                                        zip(np.array_split(fp, len(fp) // 400 + 1), np.array_split(fb, len(fb) // 400 + 1),
                                            np.array_split(fi, len(fi) // 400 + 1))])
            memo[role, j] = c
        return memo[role, j]

    cut = np.array([0.] + [.035 if srcs[t] == srcs[t - 1] else 0. for t in range(1, n)])
    zs = np.arange(n)[:, None] - np.arange(1, LMAX + 1)[None]        # s에서 끝나는 앞 묶음의 시작
    zl = np.broadcast_to(np.arange(LMAX), (n, LMAX))
    zok = zs >= 0
    zc = np.maximum(zs, 0)
    zbox = box[zc, zl]
    cost, back = [], []
    c0 = np.full((n, LMAX), BIG)
    c0[0] = shape(1, units[0][2])[0]
    cost.append(c0)
    back.append(None)
    for u in range(1, U):
        _, role, j, kind, g, sp = units[u]
        prev = np.where(zok, cost[-1][zc, zl], BIG)                   # [s, 앞 길이]
        pc = _pair(zbox[:, :, None], box[:, None], kind, g, sp)       # [s, 앞 길이, 길이]
        t = prev[:, :, None] + np.where(np.isfinite(pc), pc, BIG)
        back.append(t.argmin(1))
        cost.append(np.minimum(t.min(1) + shape(role, j) + cut[:, None], BIG * 10))
    ends = n - 1 - np.arange(LMAX)
    good = ends >= 0
    fin = np.where(good, cost[-1][np.maximum(ends, 0), np.arange(LMAX)], BIG)
    L = int(fin.argmin())
    if fin[L] >= BIG:
        raise ValueError("글씨를 문장에 맞춰 나누지 못했습니다. 빠진 글자가 없는지 보고 다시 써 주세요.")
    s = n - 1 - L
    lab = [None] * len(A)
    sc = np.zeros(len(syls))
    for u in range(U - 1, -1, -1):
        k, role, j = units[u][:3]
        for t in range(s, s + L + 1):
            lab[main[t]] = [k, role]
        sc[k] += cost[u][s, L]
        if u:
            z = int(back[u][s, L])
            sc[k] -= cost[u - 1][s - z - 1, z]
            s, L = s - z - 1, z
    for k, (q, m) in enumerate(A):
        if lab[k] is None:
            d = [(np.hypot(*(q[:, None, :2] - A[t][0][None, :, :2]).transpose(2, 0, 1)).min(), t) for t in main]
            lab[k] = list(lab[min(d)[1]])
    per = [float(c / (3 if split(ch)[2] else 2)) for c, ch in zip(sc, syls)]
    return dict(atoms=[np.round(q, 2).tolist() for q, _ in A], src=[int(m) for _, m in A], lab=lab, cost=[round(c, 4) for c in per], em=round(float(h), 2))
