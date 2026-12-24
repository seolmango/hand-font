"""python -m unittest discover tests   (윈도우의 맑은 고딕으로 가짜 스캔을 만들어 시험)"""
import io
import sys
import unittest
from pathlib import Path

import numpy as np

sys.path[:0] = [str(Path(__file__).parent), str(Path(__file__).parent.parent)]
import fake
from handfont import charset, fontbuild, scan, segment, template
from handfont.kit import Kit, measure_style

CH = dict(charset.cells())


class Core(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.imgs = fake.pages("C:/Windows/Fonts/malgun.ttf", seed=1)
        cls.cells, cls.free = {}, []
        for im in cls.imgs:
            _, got, free = scan.process(im)
            cls.cells |= got
            cls.free = free or cls.free
        cls.seg = {c: segment.segment(a, CH[c]) for c, a in cls.cells.items()}
        cls.kit = Kit({c: (a, cls.seg[c][0]) for c, a in cls.cells.items()}, None, {c: s[1] for c, s in cls.seg.items()})
        cls.kit.style = measure_style(cls.free, cls.kit)

    def test_charset_covers_everything(self):
        core = charset.core_syllables()
        self.assertEqual(len(core), 114)
        for r, want in enumerate((charset.INITIALS, charset.MEDIALS, charset.FINALS)):
            self.assertEqual({charset.split(c)[r] for c in core}, set(want))

    def test_every_cell_read(self):
        self.assertEqual(set(self.cells), set(CH))

    def test_upside_down(self):
        pn, got, _ = scan.process(np.rot90(self.imgs[0], 2).copy())
        self.assertEqual((pn, len(got)), (0, 120))

    def test_blank_form_has_no_ink(self):
        for im in scan.load(template.build(), "a.pdf"):
            _, got, _ = scan.process(im)
            self.assertEqual(got, {})

    def test_bad_input(self):
        with self.assertRaises(scan.ScanError):
            scan.load(b"nope", "a.jpg")
        with self.assertRaises(scan.ScanError):
            scan.process(np.full((900, 600, 3), 255, np.uint8))

    def test_wrong_letter_is_doubted(self):
        ids = [c for c in CH if charset.split(CH[c])]
        rng = np.random.default_rng(0)
        pairs = [(a, b) for a, b in zip(ids, rng.permutation(ids)) if charset.layout(CH[a]) != charset.layout(CH[b])][:30]
        wrong = np.mean([segment.segment(self.cells[a], CH[b])[1] > .4 for a, b in pairs])
        right = np.mean([self.seg[c][1] > .4 for c in ids])
        print(f"\n의심 표시: 틀린 글자 {wrong:.0%}, 맞는 글자 {right:.0%}")
        self.assertGreater(wrong, .6)
        self.assertLess(right, .1)

    def test_slope_measured(self):
        self.assertAlmostEqual(self.kit.style["slope"], .035, delta=.012)

    def test_all_syllables(self):
        self.assertTrue(all(self.kit.covers(chr(c)) for c in range(0xAC00, 0xD7A4)))

    def test_font_alternates(self):
        import uharfbuzz as hb
        from fontTools.ttLib import TTFont
        old = fontbuild._targets
        fontbuild._targets = lambda k: [c for c in old(k) if charset.is_common(c) or not charset.split(c)][::8] + ["힣"]
        try:
            data, _ = fontbuild.build(self.kit)
        finally:
            fontbuild._targets = old
        cmap = TTFont(io.BytesIO(data)).getBestCmap()
        ch = next(chr(c) for c in cmap if charset.split(chr(c)))
        buf = hb.Buffer()
        buf.add_str(ch * 9)
        buf.guess_segment_properties()
        hb.shape(hb.Font(hb.Face(data)), buf)
        g = [i.codepoint for i in buf.glyph_infos]
        self.assertEqual(len(set(g)), 3)
        self.assertTrue(all(a != b for a, b in zip(g, g[1:])))


if __name__ == "__main__":
    unittest.main()
