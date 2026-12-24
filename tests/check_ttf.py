"""사이트가 만든 TTF를 다른 도구(fontTools, HarfBuzz)로 뜯어 검사한다: python tests/check_ttf.py 폰트.ttf"""
import io
import struct
import sys

import uharfbuzz as hb
from fontTools.ttLib import TTFont


def check(data, words=()):
    f = TTFont(io.BytesIO(data), checkChecksums=2)
    for t in f.keys():
        if t != "GlyphOrder":
            f[t]
    glyf, hmtx, bad = f["glyf"], f["hmtx"], []
    comp = 0
    for g in f.getGlyphOrder():
        o = glyf[g]
        o.expand(glyf)
        if not o.numberOfContours:
            continue
        comp += o.isComposite()
        c, _, _ = o.getCoordinates(glyf)
        xs, ys = [p[0] for p in c], [p[1] for p in c]
        # 적힌 상자는 실제 점들을 2 안쪽 오차로 감싸야 한다
        if max(abs(min(xs) - o.xMin), abs(max(xs) - o.xMax), abs(min(ys) - o.yMin), abs(max(ys) - o.yMax)) > 6 or hmtx[g][1] != o.xMin:
            bad.append((g, (min(xs), min(ys), max(xs), max(ys)), (o.xMin, o.yMin, o.xMax, o.yMax)))
    assert not bad, bad[:5]
    buf = io.BytesIO()
    f.save(buf)                                          # 모든 표를 다시 쓸 수 있는가
    total = sum(struct.unpack(f">{len(data) // 4}I", data)) & 0xFFFFFFFF
    assert total == 0xB1B0AFBA, "전체 검사합"
    font = hb.Font(hb.Face(data))

    def shape(text, **feat):
        b = hb.Buffer()
        b.add_str(text)
        b.guess_segment_properties()
        hb.shape(font, b, feat)
        return [i.codepoint for i in b.glyph_infos]
    cm = f.getBestCmap()
    for ch in "가안aA1.":
        if ord(ch) in cm:
            for t in (ch * 9, " ".join(ch * 9)):
                g = [x for x in shape(t) if x != 1]
                assert all(a != b for a, b in zip(g, g[1:])) and len(set(g)) == 3, (t, g)
            assert len(set(shape(ch * 5, calt=False))) == 1
    for w in words:
        assert len(shape(w)) == 1, w
        assert len(shape(w, liga=False)) == len(w), w
    return f, comp


if __name__ == "__main__":
    f, comp = check(open(sys.argv[1], "rb").read(), sys.argv[2:])
    n = lambda i, l: str(f["name"].getName(i, 3, 1, l))
    print("통과", f["maxp"].numGlyphs, "글리프, 조합", comp, "|", n(1, 0x412), n(1, 0x409), n(5, 0x409), n(9, 0x412), "|", [r.FeatureTag for r in f["GSUB"].table.FeatureList.FeatureRecord])
