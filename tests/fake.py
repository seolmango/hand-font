"""실제 필기 대신, 설치된 글꼴을 찌그러뜨려 채운 가짜 스캔본을 만든다."""
import cv2
import numpy as np
import pymupdf

from handfont import charset, template as T

DPI = 300
K = DPI / 25.4


def _glyphs(chars, fontfile, px):
    out = {}
    font = pymupdf.Font(fontfile=fontfile)
    for ch in set(chars):
        doc = pymupdf.open()
        page = doc.new_page(width=200, height=200)
        tw = pymupdf.TextWriter(page.rect)
        tw.append((50, 130), ch, font=font, fontsize=100)
        tw.write_text(page)
        z = px / 100
        pm = page.get_pixmap(matrix=pymupdf.Matrix(z, z), colorspace=pymupdf.csGRAY)
        a = np.frombuffer(pm.samples, np.uint8).reshape(pm.height, pm.stride)[:, :pm.width]
        a = 255 - a
        if charset.split(ch) or ch in charset.LOOSE_JAMO:     # 잉크를 가운데로
            ys, xs = np.nonzero(a > 60)
            if len(ys):
                a = np.roll(a, (int(a.shape[0] / 2 - (ys.min() + ys.max()) / 2),
                                int(a.shape[1] / 2 - (xs.min() + xs.max()) / 2)), (0, 1))
        else:
            xs = np.nonzero(a.max(0) > 60)[0]
            if len(xs):
                a = np.roll(a, int(a.shape[1] / 2 - (xs.min() + xs.max()) / 2), 1)
                a = np.roll(a, int(a.shape[0] / 2 + .24 * T.CELL_H * K - 1.3 * px), 0)
        out[ch] = a
    return out


def _warp(a, rng, amount, ang=4):
    h, w = a.shape
    f = [cv2.resize(rng.normal(0, amount, (4, 4)).astype(np.float32), (w, h), interpolation=cv2.INTER_CUBIC)
         for _ in range(2)]
    t = np.radians(rng.normal(0, ang))
    s = rng.normal(1, .05)
    x, y = np.meshgrid(np.arange(w) - w / 2, np.arange(h) - h / 2)
    mx = (x * np.cos(t) + y * np.sin(t)) * s + w / 2 + f[0]
    my = (-x * np.sin(t) + y * np.cos(t)) * s + h / 2 + f[1]
    return cv2.remap(a, mx.astype(np.float32), my.astype(np.float32), cv2.INTER_LINEAR)


def pages(fontfile, seed=0, photo=True, ink=(70, 35, 30), size_mm=13):
    rng = np.random.default_rng(seed)
    doc = pymupdf.open(stream=T.build())
    g = _glyphs("".join(c for _, c in charset.cells()), fontfile, size_mm * K)
    small = _glyphs("".join(charset.FREE_LINES).replace(" ", ""), fontfile, 8.5 * K)
    out = []
    for pn, items in enumerate(charset.pages()):
        pm = doc[pn].get_pixmap(dpi=DPI)
        im = np.frombuffer(pm.samples, np.uint8).reshape(pm.height, pm.width, 3)[:, :, ::-1].astype(np.float32)

        def stamp(a, cx, cy):
            h, w = a.shape
            x, y = int(cx - w / 2), int(cy - h / 2)
            y0, x0 = max(0, -y), max(0, -x)
            reg = im[y + y0:y + h, x + x0:x + w]
            m = (a[y0:y0 + reg.shape[0], x0:x0 + reg.shape[1], None] / 255.)
            reg[:] = reg * (1 - m) + np.array(ink, np.float32) * m

        for n, (_, ch) in enumerate(items):
            x, y, w, h = T.cell_rect(n)
            a = _warp(g[ch], rng, 3.2)
            stamp(a, (x + w / 2 + rng.normal(0, .5)) * K, (y + h * .47 + rng.normal(0, .4)) * K)
        if pn == len(charset.pages()) - 1:
            for i, line in enumerate(charset.FREE_LINES):
                x, y, w, h = T.free_rect(len(items), i)
                cx, cy = x + 7 + rng.normal(0, 1.5), y + 8
                slope = .035 + rng.normal(0, .01)
                for ch in line:
                    if ch == " ":
                        cx += 3.2 + rng.normal(0, .5)
                        continue
                    stamp(_warp(small[ch], rng, 2), (cx + 3) * K, (cy + slope * (cx - x) + rng.normal(0, .35)) * K)
                    cx += 7 + rng.normal(0, .3)
        im = im.clip(0, 255).astype(np.uint8)
        if photo:
            H, W = im.shape[:2]
            j = lambda: rng.uniform(-50, 50)
            src = np.float32([(0, 0), (W, 0), (W, H), (0, H)])
            dst = np.float32([(120 + j(), 120 + j()), (W + 60 + j(), 110 + j()),
                              (W + 80 + j(), H + 90 + j()), (90 + j(), H + 100 + j())])
            im = cv2.warpPerspective(im, cv2.getPerspectiveTransform(src, dst), (W + 200, H + 200),
                                     borderValue=(90, 110, 120))
            shade = np.linspace(1, .72, im.shape[1])[None, :, None] * np.linspace(.95, 1, im.shape[0])[:, None, None]
            im = (im * shade + rng.normal(0, 4, im.shape)).clip(0, 255).astype(np.uint8)
        out.append(im)
    return out
