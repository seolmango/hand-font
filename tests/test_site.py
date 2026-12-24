"""정적 사이트(docs/)의 계산을 Python 쪽 정답과 견준다. Node.js가 있을 때만 돈다."""
import base64
import json
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

import numpy as np

HERE = Path(__file__).parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from check_ttf import check
from handfont import charset, lines
from test_pen import cells, fake, in_cells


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


@unittest.skipUnless(shutil.which("node"), "Node.js가 없습니다")
class Site(unittest.TestCase):
    def test_same_texts(self):
        c = js(op="const")
        self.assertEqual(c["lines"], lines.all_lines())
        self.assertEqual([tuple(n) for n in c["needs"]], lines.needs())
        self.assertEqual(c["ascii"], charset.ASCII)
        self.assertEqual(set(c["common"]), {chr(k) for k in range(0xAC00, 0xD7A4) if charset.is_common(chr(k))})

    def test_everything(self):
        """모든 줄을 쓰면 11,172자와 기호가 다 든 올바른 TTF가 나온다."""
        rng, todo, tags = np.random.default_rng(1), [], []
        texts = [ln for ln in lines.all_lines() if ln["kind"] == "line"]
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
        for n, g in enumerate(lines.GRID + lines.MATH):
            st = [s.tolist() for s in in_cells(g)]
            ls.append(dict(id=f"g{n:02d}", text=g, kind="grid", w=1200, h=130, ok=True, cells=cells(g), atoms=st,
                           src=list(range(len(st))), lab=[[k, 1] for k in range(len(st))]))
        b = js(op="build", file=backup(ls), info=dict(name="시험", name_en="Test Pen", version="2.5", designer="홍길동"))
        self.assertEqual(b["words"], ["찮아"])
        f, _ = check(base64.b64decode(b["ttf"]), b["words"])
        have = set(f.getBestCmap())
        self.assertEqual({chr(c) for c in range(0xAC00, 0xD7A4)} - {chr(c) for c in have}, set())
        self.assertEqual(set(charset.ASCII + " “”‘’…·ㅋㅠ−²³⁰⁻⁺₀₁₂ⁿ" + "".join(lines.MATH)) - {chr(c) for c in have}, set())
        name = lambda i, lang: f["name"].getName(i, 3, 1, lang).toUnicode()
        self.assertEqual((name(1, 0x412), name(1, 0x409), name(5, 0x409), name(9, 0x412)), ("시험", "Test Pen", "Version 2.500", "홍길동"))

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
