"""출력용 양식 PDF. 모든 치수는 mm."""
import cv2
import pymupdf as fitz

from . import charset

MM = 72 / 25.4
PAGE_W, PAGE_H = 210, 297
MARK = 9
MARK_POS = [(8, 8), (193, 8), (193, 280), (8, 280)]
GRID_X, GRID_Y = 15, 26
PITCH_X, PITCH_Y = 18, 20.8
CELL_W, CELL_H = 17, 16.4
LABEL_H = 3.9
BASELINE = 0.72            # 영문/기호 칸의 기준선 (칸 높이 비율)
FREE_H, FREE_PITCH = 27, 35
DICT = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50)


def cell_rect(n):
    r, c = divmod(n, charset.COLS)
    return GRID_X + c * PITCH_X, GRID_Y + r * PITCH_Y + LABEL_H, CELL_W, CELL_H


def free_rect(page_cells, n):
    rows = -(-page_cells // charset.COLS)
    return GRID_X, GRID_Y + rows * PITCH_Y + 9 + n * FREE_PITCH + 5, 179, FREE_H


def build():
    doc = fitz.open()
    font = fitz.Font("korea")
    pages = charset.pages()
    for pn, items in enumerate(pages):
        page = doc.new_page(width=PAGE_W * MM, height=PAGE_H * MM)
        for k, (x, y) in enumerate(MARK_POS):
            img = cv2.aruco.generateImageMarker(DICT, pn * 4 + k, 240)
            page.insert_image(fitz.Rect(x * MM, y * MM, (x + MARK) * MM, (y + MARK) * MM),
                              stream=cv2.imencode(".png", img)[1].tobytes())
        dark = fitz.TextWriter(page.rect)
        light = fitz.TextWriter(page.rect)
        dark.append((21 * MM, 13 * MM), f"내 손글씨 양식  {pn + 1}/{len(pages)}", font=font, fontsize=12)
        dark.append((21 * MM, 18.5 * MM),
                    "검은 펜으로, 평소 쓰던 대로 칸 안에 쓰세요. 예쁘게 쓰지 않아도 됩니다. 네 귀퉁이의 무늬는 가리지 마세요.",
                    font=font, fontsize=7.6)
        dark.append((21 * MM, 22.8 * MM),
                    "틀리면 그 칸은 비워 두고 나중에 다시 올려도 됩니다. 칸 옆의 작은 눈금은 영문과 기호의 밑줄 위치입니다.",
                    font=font, fontsize=7.6)
        shape = page.new_shape()
        for n, (_, ch) in enumerate(items):
            x, y, w, h = cell_rect(n)
            shape.draw_rect(fitz.Rect(x * MM, y * MM, (x + w) * MM, (y + h) * MM))
            if not charset.split(ch) and ch not in charset.LOOSE_JAMO:
                by = y + h * BASELINE
                shape.draw_line((x * MM, by * MM), ((x + .7) * MM, by * MM))
                shape.draw_line(((x + w - .7) * MM, by * MM), ((x + w) * MM, by * MM))
            light.append(((x + .3) * MM, (y - .8) * MM), ch, font=font, fontsize=9.5)
        if pn == len(pages) - 1:
            for n, line in enumerate(charset.FREE_LINES):
                x, y, w, h = free_rect(len(items), n)
                if n == 0:
                    dark.append((x * MM, (y - 6.5) * MM),
                                "아래 칸에는 문장을 한 줄로, 평소 크기와 속도로 쓰세요. 줄이 삐뚤어지는 버릇을 여기서 배웁니다.",
                                font=font, fontsize=8)
                light.append(((x + .3) * MM, (y - 1) * MM), line, font=font, fontsize=9)
                shape.draw_rect(fitz.Rect(x * MM, y * MM, (x + w) * MM, (y + h) * MM))
        shape.finish(color=(.78, .84, .9), width=.5)
        shape.commit()
        dark.write_text(page, color=(.15, .15, .15))
        light.write_text(page, color=(.35, .42, .5))
    try:
        doc.subset_fonts()
    except Exception:      # 줄이지 못해도 양식 자체는 정상
        pass
    return doc.tobytes(garbage=3, deflate=True)
