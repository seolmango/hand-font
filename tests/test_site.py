"""사이트(docs/)의 계산을 가짜 획의 정답, 그리고 다른 폰트 도구로 검사한다. Node.js가 필요하다."""
import base64
import hashlib
import io
import json
import subprocess
import sys
import unittest
from pathlib import Path

import numpy as np

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))
from fontTools.ttLib import TTFont
from check_ttf import check
from fake import FINALS, INITIALS, MEDIALS, cells, fake, in_cells, split

ASCII = {chr(c) for c in range(33, 127)}


def js(**d):
    r = subprocess.run(["node", str(HERE / "site.mjs")], input=json.dumps(d), capture_output=True, text=True, encoding="utf8", timeout=100)
    if r.returncode:
        raise RuntimeError(r.stderr[-2000:])
    return json.loads(r.stdout)


def as_line(lid, text, r):
    return dict(id=lid, text=text, kind="line", w=900, h=200, ok=True, flag=[False] * len(text.replace(" ", "")),
                **{k: r[k] for k in ("atoms", "src", "lab", "em")})


def backup(ls, paper=None):
    return json.dumps(dict(app="hand-font", v=1, lines=ls, paper=paper))


class Site(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.c = js(op="const")

    def test_lines_cover_everything(self):
        """꼭 쓸 줄만 다 쓰면 모든 자모와 ASCII가 모인다. 이미 쓴 글씨가 있으니 줄의 id와 내용은 그대로여야 한다."""
        core = [ln for ln in self.c["lines"] if ln["core"]]
        have = {(r, j) for ln in core if ln["kind"] == "line" for c in ln["text"] if c != " " for r, j in zip((1, 2, 3), split(c)) if j}
        need = {(1, j) for j in INITIALS} | {(2, j) for j in MEDIALS} | {(3, j) for j in FINALS[1:]}
        self.assertEqual(have, need)
        self.assertEqual({tuple(n) for n in self.c["needs"]}, need)
        self.assertEqual(ASCII - {c for ln in core if ln["kind"] == "grid" for c in ln["text"]}, set())
        self.assertEqual(len(self.c["common"]), 2350)
        ids = json.dumps([[ln["id"], ln["text"]] for ln in self.c["lines"]], ensure_ascii=False)
        self.assertEqual(hashlib.sha256(ids.encode()).hexdigest()[:16], "869dcefc3e05e812")
        marks = [c for ln in self.c["lines"] if ln["kind"] == "grid" and not ln["core"] for c in ln["text"]]
        self.assertEqual(len(marks), len(set(marks)))
        f = TTFont(HERE.parent / "docs/guide.woff")
        guide = set(f.getBestCmap())                  # 견본 글꼴에 없는 것은 기기 글꼴에 흔한 기호뿐이다
        # 원본 STIX 글꼴은 ⋒와 ⋓가 뒤바뀌어 있다. ⋒는 ∩처럼 위가 둥글어서 점이 위쪽에 몰린다
        up = lambda c: (lambda ys: sum(ys) / len(ys) - (min(ys) + max(ys)) / 2)([y for _, y in f["glyf"][f.getBestCmap()[ord(c)]].getCoordinates(f["glyf"])[0]])
        self.assertTrue(up("∩") > 0 > up("∪") and up("⋒") > 0 > up("⋓"))
        self.assertEqual({c for c in marks if ord(c) not in guide}, set("₩℃℉☏☜☞♬✔✕✗〈〉《》「」『』【】〔〕"))

    def test_late_stroke(self):
        """빠뜨린 획을 맨 나중에 써도 제 글자를 찾아간다."""
        st, tag = fake("나는 글씨를 쓴다")
        st.append(st.pop(1))
        tag.append(tag.pop(1))
        r = js(op="split", items=[dict(strokes=[s.tolist() for s in st], text="나는 글씨를 쓴다")])[0]
        self.assertEqual(r["lab"][-1][0], tag[-1][0])

    def test_everything(self):
        """모든 줄을 쓰면 11,172자와 기호가 다 든 올바른 TTF가 나온다."""
        rng, todo, tags = np.random.default_rng(1), [], []
        texts = [ln for ln in self.c["lines"] if ln["kind"] == "line"]
        for ln in texts:
            st, tag = fake(ln["text"], rng=rng)
            if ln["id"] == "s01":                    # '그래도 괜찮아'의 끝 두 글자를 이어 쓴다
                k = max(n for n, t in enumerate(tag) if t == (4, 3))
                st[k:k + 2] = [np.concatenate(st[k:k + 2])]
                tag = None
            todo.append(dict(strokes=[s.tolist() for s in st], text=ln["text"]))
            tags.append(tag)
        res = js(op="split", items=todo)
        for ln, r, tag in zip(texts, res, tags):
            self.assertNotIn("error", r)
            if tag:
                self.assertGreater(np.mean([tuple(l) == tag[n] for l, n in zip(r["lab"], r["src"])]), .97, ln["text"])
        ls = [as_line(ln["id"], ln["text"], r) for ln, r in zip(texts, res)]
        for ln in self.c["lines"]:
            if ln["kind"] != "grid":
                continue
            g = ln["text"]
            st = [s.tolist() for s in in_cells(g)]
            ls.append(dict(id=ln["id"], text=g, kind="grid", w=1200, h=130, ok=True, cells=cells(g), atoms=st,
                           src=list(range(len(st))), lab=[[k, 1] for k in range(len(st))]))
        b = js(op="build", file=backup(ls), info=dict(name="시험", name_en="Test Pen", version="2.5", designer="홍길동"))
        self.assertEqual(b["words"], ["찮아"])
        f, _ = check(base64.b64decode(b["ttf"]), b["words"])
        have = set(f.getBestCmap())
        self.assertEqual({chr(c) for c in range(0xAC00, 0xD7A4)} - {chr(c) for c in have}, set())
        self.assertEqual((ASCII | set(" “”‘’…·ㅋㅠ−²³⁰⁻⁺₀₁₂ⁿ") | {c for ln in self.c["lines"] if ln["kind"] == "grid" for c in ln["text"]}) - {chr(c) for c in have}, set())
        name = lambda i, lang: f["name"].getName(i, 3, 1, lang).toUnicode()
        self.assertEqual((name(1, 0x412), name(1, 0x409), name(5, 0x409), name(9, 0x412)), ("시험", "Test Pen", "Version 2.500", "홍길동"))

    def grids(self, core):
        """칸에 쓰는 줄을 채운 자료. core면 꼭 쓸 줄만"""
        ls = []
        for ln in self.c["lines"]:
            if ln["kind"] == "grid" and (ln["core"] or not core):
                st = [s.tolist() for s in in_cells(ln["text"])]
                ls.append(dict(id=ln["id"], text=ln["text"], kind="grid", w=1200, h=130, ok=True, cells=cells(ln["text"]), atoms=st,
                               src=list(range(len(st))), lab=[[k, 1] for k in range(len(st))]))
        return ls

    def test_plain_symbols(self):
        """영문, 숫자, 기호만 써도 일반 글에 쓰는 기호와 악센트 붙은 글자가 함께 만들어진다."""
        b = js(op="build", file=backup(self.grids(True)))
        have = {chr(c) for c in TTFont(io.BytesIO(base64.b64decode(b["ttf"])), checkChecksums=2).getBestCmap()}
        want = set("①⑩⑳ⓐⒷ⑴ⅠⅣⅫⅳ㎜㎝㎞㎏㎡㎥㏄℃℉½¼¾éèêëñüößåçøžşłæœÀÉÑÜẹắệ「」『』《》〈〉【】〔〕©®™§¶†‡•№※○●□■△▲▽▼◇◆☆★♡♥♠♣♦♪♫✓✔£¥¢€₩«»¿¡ªº‰°×÷±≠≤≥→←↑↓∞√。、！？Ａｚ０")
        self.assertEqual(want - have, set())

    def test_math_written(self):
        """수식용 기호를 모두 쓰면 그리스 문자와 특수 글자까지 다 직접 쓴 글씨로 들어간다."""
        r = js(op="math", file=backup(self.grids(False)))
        marks = {c for ln in self.c["lines"] if ln["kind"] == "grid" for c in ln["text"] if ln["core"] or ln["group"] != self.c["plain"]}
        cm = TTFont(io.BytesIO(base64.b64decode(r["ttf"])), checkChecksums=2).getBestCmap()
        self.assertEqual({c for c in marks if ord(c) not in cm}, set())
        self.assertEqual((r["made"], r["wrote"]), ("", sum(ln["core"] is False and ln["kind"] == "grid" and ln["group"] != self.c["plain"] and len(ln["text"]) for ln in self.c["lines"])))
        # Word는 그리스 문자를 기울임꼴 자리의 글자로 바꿔서 찾는다
        self.assertEqual({hex(c) for c in [*range(0x1D6FC, 0x1D71C), *range(0x1D6E4, 0x1D6FA)] if c not in cm and c not in (0x1D6F3,)}
                         - {hex(0x1D6E2 + i) for i in range(25) if chr(0x391 + i) in "ΑΒΕΖΗΙΚΜΝΟΡΤΥΧ"}, set())

    def test_math(self):
        """영문, 숫자, 기호만 쓰면 수식용 폰트가 나온다. Word는 연산자가 빠지면 네모를 그리므로 모두 있어야 한다."""
        r = js(op="math", file=backup(self.grids(True)), info=dict(name="시험", name_en="Test Pen"))
        self.assertIn("√", r["made"])
        f = TTFont(io.BytesIO(base64.b64decode(r["ttf"])), checkChecksums=2)
        cm, glyf = f.getBestCmap(), f["glyf"]
        for t in f.keys():
            if t != "GlyphOrder":
                f[t]
        f.save(io.BytesIO())
        self.assertEqual(f["name"].getName(1, 3, 1, 0x412).toUnicode(), "시험 Math")
        need = ASCII | set("−±∓×÷≠≈≡≅≤≥≪≫∴∵⊥∠∝∈∉⊂⊃⊆⊇∪∩∧∨¬⊕⊗∥→←↔⇒⇐⇔↑↓√∑∏∫∮⋯⌊⌋⌈⌉⟨⟩ℝ")
        need |= {c for ln in self.c["lines"] if ln.get("group") in ("연산자", "관계 기호", "부정 기호", "화살표", "겹줄 글자") for c in ln["text"]}
        need |= set("∐∬∭∯∰⋀⋁⋂⋃⨀⨁⨂⨃⨄⨅⨆⟦⟧‖⋮⋱⋰′″‴∛∜∁")
        need |= {chr(0x1D434 + i) for i in range(26)} | {chr(0x1D44E + i) for i in range(26) if i != 7} | {"ℎ", "\u0302", "\u0305", "\u20d7"}
        self.assertEqual({c for c in need if ord(c) not in cm}, set())
        m = f["MATH"].table
        self.assertEqual(m.MathConstants.FractionRuleThickness.Value, 46)
        v = m.MathVariants
        for cov, con, i in ((v.VertGlyphCoverage, v.VertGlyphConstruction, 1), (v.HorizGlyphCoverage, v.HorizGlyphConstruction, 0)):
            self.assertEqual(len(cov.glyphs), len(con))
            for g, k in zip(cov.glyphs, con):
                rec = k.MathGlyphVariantRecord
                self.assertEqual(rec[0].VariantGlyph, g)
                a = [q.AdvanceMeasurement for q in rec]
                self.assertEqual(a, sorted(set(a)), g)
                for q in rec:
                    o = glyf[q.VariantGlyph]
                    self.assertAlmostEqual((o.yMax - o.yMin, o.xMax - o.xMin)[1 - i], q.AdvanceMeasurement, delta=2)
        tall = {chr(c) for c, g in cm.items() if g in v.VertGlyphCoverage.glyphs}
        self.assertLessEqual(set("()[]{}|√∑∫"), tall)

    def test_radical_roof(self):
        """√를 지붕까지 써도 지붕을 떼고, 오른쪽 위 모서리에서 끝난다."""
        line = lambda *p: np.concatenate([a + (b - a) * np.linspace(0, 1, 12)[:, None] for a, b in zip(np.array(p, float), np.array(p[1:], float))])
        roof = line((0, 40), (8, 34), (20, 70), (36, 4), (90, 0))
        one = [roof]
        two = [line((0, 40), (8, 34), (20, 70), (36, 4)), line((36, 4), (90, 6))]
        plain = [line((0, 40), (8, 34), (20, 70), (36, 4))]
        for st in (one, two, plain):
            q = js(op="radical", strokes=[[[*p, .5] for p in s.tolist()] for s in st])[0]
            self.assertLess(np.hypot(q[-1][0] - 36, q[-1][1] - 4), 6)
            self.assertEqual(q[-1][1], min(p[1] for p in q))

    def test_partial(self):
        """한 문장만 써도 만들 수 있는 글자로 올바른 파일이 나온다."""
        st, _ = fake("오늘 하루도 참 길었다")
        r = js(op="split", items=[dict(strokes=[s.tolist() for s in st], text="오늘 하루도 참 길었다")])[0]
        b = js(op="build", file=backup([as_line("s00", "오늘 하루도 참 길었다", r)]))
        check(base64.b64decode(b["ttf"]))
        self.assertLess(b["count"], 1000)

    def test_closed_loop_runs_into_vowel(self):
        """ㅇ을 닫고 떼지 않은 채 매끄럽게 모음으로 넘어가도 그 자리에서 나눈다."""
        t = np.linspace(0, 2 * np.pi, 40)
        ring = np.stack([40 - 14 * np.sin(t), 30 - 14 * np.cos(t)], 1)
        o = np.concatenate([ring, [[52, 16], [64, 16], [76, 16]], np.stack([np.full(12, 78.), np.linspace(20, 80, 12)], 1)])
        st = [np.concatenate([o, np.full((len(o), 1), .5)], 1).tolist()]
        r = js(op="split", items=[dict(strokes=st, text="어")])[0]
        by = {role: np.concatenate([a for a, l in zip(r["atoms"], r["lab"]) if l[1] == role]) for role in (1, 2)}
        self.assertLess(by[1][:, 0].max(), 60)
        self.assertGreater(np.ptp(by[2][:, 1]), 50)

    def test_learns_from_checked_lines(self):
        """확인한 줄에서 본인 자모 견본을 모은다."""
        st, _ = fake("오늘 하루도 참 길었다")
        r = js(op="split", items=[dict(strokes=[s.tolist() for s in st], text="오늘 하루도 참 길었다")])[0]
        ln = as_line("s00", "오늘 하루도 참 길었다", r)
        got = js(op="learn", lines=[ln, ln])
        self.assertEqual(got["2ㅗ"], 4)
        self.assertEqual(got["1ㄹ"], 4 + 2)                  # 초성 둘(루, 길의 받침 포함해 셋씩)

    def test_bad_input(self):
        r = js(op="split", items=[dict(strokes=[], text="가"), dict(strokes=[[[1, 1, .5], [2, 2, .5]]], text="오늘 하루도")])
        self.assertTrue(all("error" in x for x in r))
        good = dict(id="s00", w=9, h=9, ok=True, atoms=[[[1, 1, .5]]], src=[0], lab=[[0, 1]], em=5, flag=[False] * 9)
        bad = [{**good, **c} for c in (dict(id=5), dict(lab=[[99, 1]]), dict(atoms=[[["x", 1, 1]]]), dict(src=[]), dict(em=None), dict(w=-1))]
        r = js(op="read", files=[backup([good, {**good, "id": "zz"}]), "x", "{}", "null", backup("x"), *[backup([b]) for b in bad],
                                 backup([], dict(letters=[dict(ch="가", parts={"1": [[[0, 0], [1, None], [2, 2]]]})]))])
        self.assertEqual(r[0], "ok")
        self.assertTrue(all("error" in x for x in r[1:]), r)


if __name__ == "__main__":
    unittest.main()
