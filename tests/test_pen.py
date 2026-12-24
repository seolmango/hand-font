"""화면에 쓴 글씨를 나누고 폰트로 만드는 과정, 그리고 웹 접속 시험."""
import io
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
import uharfbuzz as hb

sys.path[:0] = [str(Path(__file__).parent), str(Path(__file__).parent.parent)]
from fontTools.ttLib import TTFont
from handfont import charset, fontbuild, lines, penkit, strokes
from handfont.app import create_app
from handfont.kit import DEFAULT_STYLE, Kit
from handfont.segment import _parts


def fake(text, scale=60., rng=None):
    """자모 뼈대를 그대로 따라 쓴 획. 정답은 (획마다 (글자, 역할))."""
    rng = rng or np.random.default_rng(0)
    x, k, st, tag = 20., -1, [], []
    for c in text:
        if c == " ":
            x += .6 * scale
            continue
        k += 1
        for role, poly, (x0, y0, x1, y1) in _parts(c, .66, .55, .62):
            for s in poly:
                p = np.array(s, float) * (x1 - x0, y1 - y0) + (x0, y0)
                p = np.concatenate([a + (b - a) * np.linspace(0, 1, 9)[:, None] for a, b in zip(p, p[1:])])
                p = p * (.8 * scale, scale) + (x, 40) + rng.normal(0, .3, p.shape)
                st.append(np.concatenate([p, np.full((len(p), 1), .5)], 1))
                tag.append((k, role))
        x += .95 * scale
    return st, tag


def cells(text):
    return [[10 + n * 90, 20, 84, 90] for n in range(len(text))]


def in_cells(text):
    return [np.array([[x + 20, y + 15, .5], [x + 20, y + 60, .5], [x + 50, y + 60, .5]]) for x, y, _, _ in cells(text)]


class Pen(unittest.TestCase):
    def test_lines_cover_everything(self):
        have = {(r, j) for t in lines.CORE for c in t if c != " " for r, j in zip((1, 2, 3), charset.split(c)) if j}
        self.assertEqual(have, set(lines.needs()))
        self.assertEqual(set(charset.ASCII) - set("".join(lines.GRID)), set())

    def test_split(self):
        for text in lines.CORE[:6]:
            st, tag = fake(text)
            r = strokes.split_line(st, text)
            right = np.mean([tuple(l) == tag[n] for l, n in zip(r["lab"], r["src"])])
            self.assertGreater(right, .97, text)

    def test_late_stroke(self):
        st, tag = fake("나는 글씨를 쓴다")
        st.append(st.pop(1))                          # 첫 글자의 한 획을 맨 나중에
        tag.append(tag.pop(1))
        r = strokes.split_line(st, "나는 글씨를 쓴다")
        self.assertEqual(r["lab"][-1][0], tag[-1][0])

    def test_joined_word_becomes_ligature(self):
        st, _ = fake("아이")
        st[-2] = np.concatenate([st.pop(-3), st[-2]])  # ㅏ의 곁줄기에서 떼지 않고 ㅇ으로
        ln = dict(id="s00", kind="line", text="아이", **strokes.split_line(st, "아이"))
        _, words, _ = penkit.collect([ln])
        self.assertEqual(list(words), ["아이"])

        out, words, _ = penkit.collect([ln])
        kit = Kit({}, dict(DEFAULT_STYLE), pen=out, words=words)
        data, _ = fontbuild.build(kit)
        # 실제 조판 엔진으로 확인
        font = hb.Font(hb.Face(data))
        for text, want in (("아이", 1), ("아아이", 2), ("이아", 2)):
            buf = hb.Buffer()
            buf.add_str(text)
            buf.guess_segment_properties()
            hb.shape(font, buf)
            self.assertEqual(len(buf.glyph_infos), want, text)

    def test_bad_strokes(self):
        with self.assertRaises(ValueError):
            strokes.split_line([], "가")
        with self.assertRaises(ValueError):
            strokes.split_line([np.array([[1, 1, .5], [2, 2, .5]])], "오늘 하루도")

    def test_info(self):
        i = fontbuild.clean_info(dict(name=" 새 글씨 ", name_en="My-Pen 2", version="2.1", designer="홍길동"))
        self.assertEqual((i["name"], i["version"]), ("새 글씨", "2.1"))
        for bad in (dict(name_en="한글"), dict(version="v1"), dict(name_en="123")):
            with self.assertRaises(ValueError):
                fontbuild.clean_info(bad)


class Web(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.app = create_app(self.dir.name, ["192.168.0.5"])
        self.c = self.app.test_client()

    def tearDown(self):
        self.dir.cleanup()

    def test_flow(self):
        for n, t in enumerate(lines.CORE[:3]):
            st, _ = fake(t)
            r = self.c.post(f"/api/line/s{n:02d}", json=dict(action="write", strokes=[s.tolist() for s in st], w=900, h=200))
            self.assertEqual(r.status_code, 200, r.json)
            ln = r.json
            self.assertFalse(ln["ok"])
            r = self.c.post(f"/api/line/s{n:02d}", json=dict(action="edit", atoms=ln["atoms"], src=ln["src"], lab=ln["lab"], ok=True))
            self.assertTrue(r.json["ok"])
        # 자모가 빠진 채로는 확인을 마칠 수 없다
        lab = [None if l and l[0] == 0 else l for l in ln["lab"]]
        r = self.c.post("/api/line/s02", json=dict(action="edit", atoms=ln["atoms"], src=ln["src"], lab=lab, ok=True))
        self.assertEqual(r.status_code, 400)
        st, _ = fake("나")
        r = self.c.post("/api/line/s02", json=dict(action="rewrite", k=0, strokes=[s.tolist() for s in st]))
        self.assertEqual({l[1] for l in r.json["lab"] if l[0] == 0}, {1, 2})
        g = lines.GRID[0]
        r = self.c.post("/api/line/g00", json=dict(action="write", strokes=[s.tolist() for s in in_cells(g)], w=1200, h=130, cells=cells(g)))
        self.assertEqual(r.status_code, 200, r.json)
        self.assertNotIn("A", self.c.get("/api/lines").json["misschars"])

        # 일부만 써도 만들 수 있는 글자로 폰트가 나온다
        info = dict(name="시험 글씨", name_en="Test Pen", version="1.2", designer="홍길동", copyright="(c) 홍길동", license="개인용", description="시험")
        self.assertEqual(self.c.post("/api/build", json=dict(info, version="x")).status_code, 400)
        self.assertEqual(self.c.post("/api/build", json=info).status_code, 200)
        import time
        for _ in range(120):
            j = self.c.get("/api/lines").json["font"]
            if j["state"] != "running":
                break
            time.sleep(.25)
        self.assertEqual(j["state"], "done", j)
        with self.c.get("/font.ttf") as r:
            f = TTFont(io.BytesIO(r.data))
        name = lambda i, lang: f["name"].getName(i, 3, 1, lang).toUnicode()
        self.assertEqual((name(1, 0x412), name(1, 0x409), name(5, 0x409)), ("시험 글씨", "Test Pen", "Version 1.200"))
        self.assertEqual([name(i, 0x412) for i in (0, 9, 10, 13)], ["(c) 홍길동", "홍길동", "시험", "개인용"])
        self.assertIn(ord("오"), f.getBestCmap())
        self.assertIn(ord("A"), f.getBestCmap())

    def test_other_devices_need_the_key(self):
        far = dict(environ_base={"REMOTE_ADDR": "192.168.0.9"}, base_url="http://192.168.0.5:5177")
        self.assertEqual(self.c.get("/", **far).status_code, 403)
        self.assertEqual(self.c.get("/?k=wrong", **far).status_code, 403)
        self.assertEqual(self.c.get("/api/where", **far).status_code, 403)
        key = (Path(self.dir.name) / "key.txt").read_text()
        self.assertEqual(self.c.get(f"/?k={key}", **far).status_code, 302)
        with self.c.get("/", **far) as r:
            self.assertEqual(r.status_code, 200)
        self.assertEqual(self.c.get("/api/where", **far).json["urls"], [])       # 열쇠를 다시 퍼뜨리지 않는다
        self.assertEqual(self.c.get("/", base_url="http://evil.example").status_code, 403)
        self.assertEqual(self.c.post("/api/opts", json={}, headers={"Origin": "http://evil.example"}).status_code, 403)

    def test_rejects_garbage(self):
        for body in (dict(action="write", strokes=[[[1, 2]]], w=1, h=1), dict(action="write", strokes=[], w=1, h=1), dict(action="nope")):
            self.assertEqual(self.c.post("/api/line/s00", json=body).status_code, 400)
        self.assertEqual(self.c.post("/api/line/../x", json={}).status_code, 404)


if __name__ == "__main__":
    unittest.main()
