"""스캔/사진/PDF -> 칸별 잉크 이미지."""
import cv2
import pymupdf as fitz
import numpy as np

from . import charset, template as T

PX = 20                    # mm 당 픽셀
INSET = .55                # 인쇄된 테두리를 피하는 여백(mm)
W = round((T.CELL_W - 2 * INSET) * PX)
H = round((T.CELL_H - 2 * INSET) * PX)


class ScanError(ValueError):
    pass


def load(data, name=""):
    """파일 바이트 -> BGR 이미지 목록."""
    if data[:5] == b"%PDF-" or name.lower().endswith(".pdf"):
        try:
            doc = fitz.open(stream=data, filetype="pdf")
        except Exception as e:
            raise ScanError("PDF를 열 수 없습니다.") from e
        out = []
        for page in doc:
            zoom = min(500 / 72, 6200 / max(page.rect.width, page.rect.height))
            pm = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
            a = np.frombuffer(pm.samples, np.uint8).reshape(pm.height, pm.stride)[:, :pm.width * 3]
            out.append(cv2.cvtColor(a.reshape(pm.height, pm.width, 3), cv2.COLOR_RGB2BGR))
        return out
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise ScanError("이미지를 읽을 수 없습니다. PDF, JPG, PNG로 올려 주세요.")
    return [img]


def rectify(img):
    """마커를 찾아 (페이지 번호, 똑바로 편 이미지)."""
    det = cv2.aruco.ArucoDetector(T.DICT, cv2.aruco.DetectorParameters())
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    corners, ids, _ = det.detectMarkers(gray)
    n_pages = len(charset.pages())
    found = {}
    for c, i in zip(corners, [] if ids is None else ids.ravel()):
        pn, k = divmod(int(i), 4)
        if pn < n_pages:
            found.setdefault(pn, []).append((k, c.reshape(4, 2)))
    if not found:
        raise ScanError("양식의 귀퉁이 무늬를 찾지 못했습니다.")
    pn, marks = max(found.items(), key=lambda kv: len(kv[1]))
    if len(marks) < 3:
        raise ScanError(f"{pn + 1}쪽의 귀퉁이 무늬가 {len(marks)}개만 보입니다. 3개 이상 보이게 다시 찍어 주세요.")
    src, dst = [], []
    for k, c in marks:
        x, y = T.MARK_POS[k]
        m = T.MARK
        src += list(c)
        dst += [(x, y), (x + m, y), (x + m, y + m), (x, y + m)]
    M, _ = cv2.findHomography(np.float32(src), np.float32(dst) * PX)
    if M is None:
        raise ScanError("종이의 기울기를 계산하지 못했습니다.")
    size = (T.PAGE_W * PX, T.PAGE_H * PX)
    return pn, cv2.warpPerspective(img, M, size, flags=cv2.INTER_AREA, borderValue=(255, 255, 255))


def ink_map(page):
    """잉크 농도 0..1. 종이 밝기 얼룩과 그림자는 나눠서 없앤다."""
    g = page.min(axis=2)
    small = cv2.resize(g, None, fx=1.5 / PX, fy=1.5 / PX, interpolation=cv2.INTER_AREA)
    bg = cv2.medianBlur(cv2.dilate(small, np.ones((9, 9), np.uint8)), 15)
    bg = cv2.resize(bg, (g.shape[1], g.shape[0]), interpolation=cv2.INTER_LINEAR).astype(np.float32)
    r = 1 - np.clip(g / np.maximum(bg, 40), 0, 1)
    dark = r[r > .3]
    full = np.percentile(dark, 60) if dark.size > 500 else .8
    # full의 절반 농도가 0.5(윤곽선)가 되도록 맞춘다. 연필처럼 옅어도 동작한다.
    return np.clip(r / max(full, .3), 0, 1)


def crop(ink, rect):
    x, y, w, h = rect
    x0, y0 = round((x + INSET) * PX), round((y + INSET) * PX)
    return ink[y0:y0 + round((h - 2 * INSET) * PX), x0:x0 + round((w - 2 * INSET) * PX)].copy()


def clean(a, min_area=.1 * PX * PX):
    """먼지와, 칸 가장자리에 남은 인쇄선을 지운다."""
    m = (a > .5).astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(m, connectivity=8)
    h, w = a.shape
    for i in range(1, n):
        x, y, cw, ch, area = st[i]
        edge_line = ((x == 0 or x + cw == w) and cw <= .4 * PX) or ((y == 0 or y + ch == h) and ch <= .4 * PX)
        if area < min_area or edge_line:
            a[lab == i] = 0
    keep = cv2.dilate((a > .5).astype(np.uint8), np.ones((5, 5), np.uint8))
    return a * keep


def process(img):
    """-> 페이지 번호, {칸 id: 잉크}, [자유 문장 잉크]"""
    pn, page = rectify(img)
    ink = ink_map(page)
    items = charset.pages()[pn]
    out = {}
    for n, (cid, _) in enumerate(items):
        a = clean(crop(ink, T.cell_rect(n)))
        if (a > .5).sum() >= 20:
            out[cid] = a
    free = []
    if pn == len(charset.pages()) - 1:
        free = [clean(crop(ink, T.free_rect(len(items), i))) for i in range(len(charset.FREE_LINES))]
    return pn, out, free
