"""실제 손글씨 표본의 뼈대를 따라 '펜으로 쓴' 획을 흉내 낸다. 정답 이름표가 함께 나온다."""
import numpy as np

from handfont import charset, segment


def bank(samples):
    """{cid: (ink, lab)} -> {역할: {자모: [(글자, [획])]}}. 좌표는 글자 키가 1."""
    import cv2
    ch = dict(charset.cells())
    out = {1: {}, 2: {}, 3: {}}
    hs = [np.ptp(np.nonzero(l)[0]) for c, (_, l) in samples.items() if charset.split(ch[c])]
    H = np.median(hs)
    for c, (ink, lab) in samples.items():
        sp = charset.split(ch[c])
        if not sp:
            continue
        ys, xs = np.nonzero(lab)
        o = np.array([(xs.min() + xs.max()) / 2, (ys.min() + ys.max()) / 2])
        for r, j in zip((1, 2, 3), sp):
            m = np.pad(lab == r, 3)
            if not j or m.sum() < 20:
                continue
            k = 120 / H
            m = cv2.resize(m.astype(np.float32), None, fx=k, fy=k, interpolation=cv2.INTER_AREA) > .4
            segs, pair = segment._strokes(segment._thin(m), 6.)
            st = _join([(s / k - 3 - o) / H for s in segs], {p for p, v in pair.items() if v > .01})
            if st:
                out[r].setdefault(j, []).append((ch[c], st))
    return out


def _join(segs, pair):
    """매끄럽게 이어지는 토막을 한 획으로 잇고, 위에서 아래, 왼쪽에서 오른쪽 순으로 놓는다."""
    segs = [s if (s[0] @ (1, 1)) <= (s[-1] @ (1, 1)) else s[::-1] for s in segs]
    done, out = set(), []
    for i in range(len(segs)):
        if i in done:
            continue
        cur = segs[i]
        done.add(i)
        grow = True
        while grow:
            grow = False
            for j in range(len(segs)):
                if j not in done and np.hypot(*(cur[-1] - segs[j][0])) < .07:
                    cur = np.concatenate([cur, segs[j]])
                    done.add(j)
                    grow = True
        out.append(cur)
    return sorted(out, key=lambda s: s[0] @ (.6, 1))


def write(bank, text, rng, join=.3, scale=70.):
    """-> (획 목록 [x, y, 필압], 획의 점마다 (글자, 역할))"""
    x, k = .5, -1
    st, tag = [], []
    for c in text:
        if c == " ":
            x += rng.uniform(.4, .8)
            continue
        k += 1
        lay = charset.layout(c)
        parts = []
        for r, j in zip((1, 2, 3), charset.split(c)):
            if j:
                cs = bank[r][j]
                same = [q for q in cs if charset.layout(q[0]) == lay] or [q for q in cs if charset.layout(q[0])[0] == lay[0]] or cs
                parts.append((r, same[rng.integers(len(same))][1]))
        # 자모끼리 겹치지 않게만 민다
        placed = []
        for r, ss in parts:
            a = np.concatenate(ss)
            d = np.zeros(2)
            if placed:
                b = np.concatenate([np.concatenate(q) for _, q in placed])
                if r == 3:
                    d[1] = max(0, b[:, 1].max() + .04 - a[:, 1].min())
                elif lay[0] == "V":
                    d[0] = max(0, b[:, 0].max() + .04 - a[:, 0].min())
                elif lay[0] == "H":
                    d[1] = max(0, b[:, 1].max() + .03 - a[:, 1].min())
            placed.append((r, [s + d for s in ss]))
        a = np.concatenate([np.concatenate(q) for _, q in placed])
        off = np.array([x - a[:, 0].min(), 1 + rng.normal(0, .04) + .01 * x])
        x += np.ptp(a[:, 0]) + max(-.05, rng.normal(.08, .06))
        for r, ss in placed:
            for s in ss:
                s = s + off + rng.normal(0, .004, s.shape)
                t = [(k, r)] * len(s)
                # 앞 획 끝과 가까우면 가끔 떼지 않고 이어 쓴다
                if st and rng.random() < join and np.hypot(*(st[-1][-1] - s[0])) < .3:
                    n = 4
                    br = st[-1][-1] + (s[0] - st[-1][-1]) * (np.arange(1, n + 1) / (n + 1))[:, None]
                    st[-1] = np.concatenate([st[-1], br, s])
                    tag[-1] = tag[-1] + [tag[-1][-1]] * (n // 2) + [(k, r)] * (n - n // 2) + t
                else:
                    st.append(s)
                    tag.append(t)
    return [np.concatenate([s * scale, np.full((len(s), 1), .5)], 1) for s in st], tag


def score(res, strokes, tag):
    """점 길이 기준으로 (글자가 맞은 비율, 자모까지 맞은 비율, 통째로 맞은 글자 비율)."""
    P = np.concatenate([s[:, :2] for s in strokes])
    T = np.array([t for q in tag for t in q])
    src = np.concatenate([np.full(len(s), n) for n, s in enumerate(strokes)])
    a = np.concatenate([np.array(q)[:, :2] for q in res["atoms"]])
    l = np.concatenate([np.repeat([v], len(q), 0) for q, v in zip(res["atoms"], res["lab"])])
    m = np.concatenate([np.full(len(q), s) for q, s in zip(res["atoms"], res["src"])])
    got = np.zeros_like(T)
    for n in range(len(strokes)):
        i, j = np.nonzero(src == n)[0], np.nonzero(m == n)[0]
        got[i] = l[j][((P[i][:, None] - a[j][None]) ** 2).sum(2).argmin(1)]
    syl = got[:, 0] == T[:, 0]
    both = syl & (got[:, 1] == T[:, 1])
    whole = [both[T[:, 0] == k].mean() > .9 for k in range(T[:, 0].max() + 1)]
    return syl.mean(), both.mean(), whole
