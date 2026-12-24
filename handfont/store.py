"""작업물을 data/ 폴더에 보관한다."""
import json
import os
import threading

from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

from . import charset, fontbuild, lines, penkit, scan, segment, strokes
from .kit import DEFAULT_STYLE, Kit, measure_style

CHARS = dict(charset.cells())
LINES = {ln["id"]: ln for ln in lines.all_lines()}
DOUBT = .11                # 글자당 나누기 비용이 이보다 크면 확인을 권한다


class Store:
    def __init__(self, root):
        self.root = Path(root)
        (self.root / "cells").mkdir(parents=True, exist_ok=True)
        (self.root / "lines").mkdir(exist_ok=True)
        self.lock = threading.RLock()
        self.meta_path = self.root / "meta.json"
        self.meta = {"cells": {}, "style": None}
        if self.meta_path.exists():
            self.meta = json.loads(self.meta_path.read_text("utf8"))
        self.meta.setdefault("opts", dict(width=46, paper=True))
        self.lines = {}
        for p in sorted((self.root / "lines").glob("*.json")):
            if p.stem in LINES:
                self.lines[p.stem] = json.loads(p.read_text("utf8"))
        self._kit = None
        self.rev = 0

    def _save(self):
        tmp = self.meta_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.meta, ensure_ascii=False), "utf8")
        tmp.replace(self.meta_path)
        self._kit = None
        self.rev += 1

    def _path(self, cid):
        return self.root / "cells" / f"{cid}.npz"

    def get(self, cid):
        with np.load(self._path(cid)) as z:
            return z["ink"].astype(np.float32) / 255, z["lab"]

    def put(self, cid, ink, lab):
        np.savez_compressed(self._path(cid), ink=np.round(ink * 255).astype(np.uint8), lab=lab)

    def add_scan(self, data, name=""):
        """파일 하나를 처리하고 쪽별 결과를 돌려준다. 이미 있던 칸은 새로 쓴 것으로 바뀐다."""
        out = []
        for n, img in enumerate(scan.load(data, name)):
            try:
                pn, found, free = scan.process(img)
            except scan.ScanError as e:
                out.append(dict(ok=False, message=f"{name} {n + 1}번째 장: {e}"))
                continue
            with ProcessPoolExecutor(min(4, os.cpu_count() or 1)) as ex:
                segs = list(ex.map(segment.segment, found.values(), [CHARS[c] for c in found], chunksize=6))
            with self.lock:
                for (cid, ink), (lab, doubt) in zip(found.items(), segs):
                    ink8 = ink > .5
                    edge = int(ink8[0].sum() + ink8[-1].sum() + ink8[:, 0].sum() + ink8[:, -1].sum())
                    self.put(cid, ink, lab)
                    self.meta["cells"][cid] = dict(doubt=round(doubt, 3), clipped=edge > 6, off=False, ok=False)
                if free and any((f > .5).sum() > 300 for f in free):
                    np.savez_compressed(self.root / "free.npz", *[np.round(f * 255).astype(np.uint8) for f in free])
                    self.meta["style"] = dict(measured=True)
                self._save()
            total = len(charset.pages()[pn])
            out.append(dict(ok=True, page=pn + 1, found=len(found), total=total,
                            message=f"{pn + 1}쪽에서 {total}칸 중 {len(found)}칸을 읽었습니다."))
        return out

    def set_labels(self, cid, lab):
        with self.lock:
            ink, old = self.get(cid)
            if lab.shape != old.shape or lab.max(initial=0) > 3:
                raise ValueError("이름표 크기가 맞지 않습니다.")
            self.put(cid, ink, lab)
            self.meta["cells"][cid].update(doubt=0, ok=True, off=False)
            self._save()

    def resegment(self, cid):
        with self.lock:
            ink, _ = self.get(cid)
            lab, doubt = segment.segment(ink, CHARS[cid])
            self.put(cid, ink, lab)
            self.meta["cells"][cid].update(doubt=round(doubt, 3), ok=False)
            self._save()

    def flag(self, cid, **kw):
        with self.lock:
            self.meta["cells"][cid].update(kw)
            self._save()

    # ---- 화면에 쓴 줄 ----
    def _put_line(self, ln):
        p = self.root / "lines" / f"{ln['id']}.json"
        tmp = p.with_suffix(".tmp")
        tmp.write_text(json.dumps(ln, ensure_ascii=False), "utf8")
        tmp.replace(p)
        self.lines[ln["id"]] = ln
        self._kit = None
        self.rev += 1

    def write_line(self, lid, pen, w, h, cells=None):
        """새로 쓴 줄을 나눠서 저장한다. 문장은 사람이 확인하기 전까지 폰트에 쓰지 않는다."""
        t = LINES[lid]
        ln = dict(id=lid, text=t["text"], kind=t["kind"], w=w, h=h)
        if t["kind"] == "line":
            r = strokes.split_line(pen, t["text"])
            ln.update(r, ok=False)
            ln["flag"] = [c > DOUBT for c in ln.pop("cost")]
        else:
            if not cells or len(cells) != len(t["text"]):
                raise ValueError("칸 정보가 맞지 않습니다.")
            box = np.array(cells, float)
            st = strokes.tidy(pen, float(np.median(box[:, 3])) * .5)
            lab = []
            for q in st:
                c = np.median(q[:, :2], 0)
                d = np.maximum(np.abs(c - box[:, :2] - box[:, 2:] / 2) - box[:, 2:] / 2, 0).sum(1)
                lab.append([int(d.argmin()), 1])
            if not st:
                raise ValueError("쓴 글씨가 없습니다.")
            ln.update(atoms=[np.round(q, 2).tolist() for q in st], src=list(range(len(st))), lab=lab, cells=cells, ok=True)
        with self.lock:
            self._put_line(ln)
        return ln

    def edit_line(self, lid, atoms, src, lab, ok):
        with self.lock:
            ln = self.lines[lid]
            n = len(ln["text"].replace(" ", ""))
            if not len(atoms) == len(src) == len(lab) or any(l and not (0 <= l[0] < n and l[1] in (1, 2, 3)) for l in lab):
                raise ValueError("고친 내용이 문장과 맞지 않습니다.")
            if ok:
                have = {tuple(l) for l in lab if l}
                bad = [c for k, c in enumerate(ln["text"].replace(" ", ""))
                       if any(j and (k, r) not in have for r, j in zip((1, 2, 3), charset.split(c)))]
                if bad:
                    raise ValueError(f"자모가 빠진 글자가 있습니다: {' '.join(bad)}")
            self._put_line({**ln, "atoms": atoms, "src": src, "lab": lab, "ok": bool(ok),
                            "flag": [False] * n if ok else ln["flag"]})
            return self.lines[lid]

    def rewrite(self, lid, k, pen):
        """문장 속 글자 하나를 다시 쓴 것으로 바꾼다. 원래 글자의 자리와 키에 맞춘다."""
        with self.lock:
            ln = self.lines[lid]
            chars = ln["text"].replace(" ", "")
            if not 0 <= k < len(chars):
                raise ValueError("없는 글자입니다.")
            r = strokes.split_line(pen, chars[k])
            new = [np.array(q) for q in r["atoms"]]
            p = np.concatenate(new)
            old = [np.array(q) for q, l in zip(ln["atoms"], ln["lab"]) if l and l[0] == k]
            at = next((n for n, l in enumerate(ln["lab"]) if l and l[0] >= k), len(ln["lab"]))
            if old:
                o = np.concatenate(old)
                size, c = np.ptp(o[:, 1]), (o[:, :2].min(0) + o[:, :2].max(0)) / 2
            else:
                size, c = ln["em"], np.array([ln["w"], ln["h"]]) / 2
            s = np.clip(size, .5 * ln["em"], 1.4 * ln["em"]) / max(np.ptp(p[:, 1]), .5 * np.ptp(p[:, 0]), 1)
            mid = (p[:, :2].min(0) + p[:, :2].max(0)) / 2
            for q in new:
                q[:, :2] = (q[:, :2] - mid) * s + c
            keep = [n for n, l in enumerate(ln["lab"]) if not (l and l[0] == k)]
            base = max(ln["src"], default=0) + 1
            a, b = [n for n in keep if n < at], [n for n in keep if n >= at]
            cat = lambda key, mid: [ln[key][n] for n in a] + mid + [ln[key][n] for n in b]
            flag = list(ln["flag"])
            flag[k] = r["cost"][0] > DOUBT * 1.4
            self._put_line({**ln, "ok": False, "flag": flag,
                            "atoms": cat("atoms", [np.round(q, 2).tolist() for q in new]),
                            "src": cat("src", [base + n for n in r["src"]]),
                            "lab": cat("lab", [[k, l[1]] for l in r["lab"]])})
            return self.lines[lid]

    def clear_line(self, lid):
        with self.lock:
            self.lines.pop(lid, None)
            (self.root / "lines" / f"{lid}.json").unlink(missing_ok=True)
            self._kit = None
            self.rev += 1

    def line_list(self):
        with self.lock:
            have, chars = set(), set()
            for ln in self.lines.values():
                if not ln["ok"]:
                    continue
                if ln["kind"] == "grid":
                    chars |= {ln["text"][l[0]] for l in ln["lab"] if l}
                    continue
                for c in ln["text"].replace(" ", ""):
                    have |= {(r, j) for r, j in zip((1, 2, 3), charset.split(c)) if j}
            miss = [n for n in lines.needs() if n not in have]
            out = []
            for t in lines.all_lines():
                ln = self.lines.get(t["id"])
                left = 0 if not ln or t["kind"] == "line" else len(t["text"]) - len({l[0] for l in ln["lab"] if l})
                out.append(dict(**t, state="none" if not ln else "done" if ln["ok"] else "check", left=left))
            paper = [c for c, m in self.meta["cells"].items() if not m["off"]]
            return dict(lines=out, opts=self.meta["opts"], info=self.meta.get("info") or fontbuild.INFO, rev=self.rev, paper=len(paper),
                        need=len(lines.needs()), miss=[["", "초성", "중성", "종성"][r] + " " + j for r, j in miss],
                        misschars="".join(c for c in charset.ASCII if c not in chars))

    def set_info(self, info):
        with self.lock:                      # 글씨는 그대로이므로 Kit을 다시 만들지 않는다
            kit, rev = self._kit, self.rev
            self.meta["info"] = info
            self._save()
            self._kit, self.rev = kit, rev

    def set_opts(self, width, paper):
        with self.lock:
            self.meta["opts"] = dict(width=float(np.clip(width, 20, 90)), paper=bool(paper))
            self._save()

    def kit(self):
        with self.lock:
            if self._kit is None:
                opts = self.meta["opts"]
                pen, words, style = penkit.collect([ln for ln in self.lines.values() if ln["ok"]], opts["width"])
                use = {c: m for c, m in self.meta["cells"].items() if not m["off"] and c in CHARS} if opts["paper"] or not pen else {}
                self._kit = Kit({c: self.get(c) for c in use}, DEFAULT_STYLE, {c: m["doubt"] for c, m in use.items()}, pen, words)
                p = self.root / "free.npz"
                if style:
                    self._kit.style = style
                elif use and p.exists():
                    with np.load(p) as z:
                        self._kit.style = measure_style([z[k].astype(np.float32) / 255 for k in z.files], self._kit)
            return self._kit

    def export(self):
        """사이트(docs/)에서 불러올 수 있는 파일 내용. 종이 글씨는 윤곽선으로 바꿔 담는다."""
        with self.lock:
            use = {c: m for c, m in self.meta["cells"].items() if not m["off"] and c in CHARS}
            paper = None
            if use:
                kit = Kit({c: self.get(c) for c in use}, DEFAULT_STYLE)
                p, style = self.root / "free.npz", None
                if p.exists():
                    with np.load(p) as z:
                        style = measure_style([z[k].astype(np.float32) / 255 for k in z.files], kit)
                    # 양식에서 잰 값이 지나치면 폰트에서 쓰는 범위로 맞춘다
                    style = {k: float(style[k]) for k in ("wobble", "gap", "gap_sd", "word_gap")} if style["measured"] else None
                letters = {}
                for q in kit.all:
                    if q.cid:
                        ln = letters.setdefault(q.cid, dict(ch=q.char, doubt=round(float(use[q.cid]["doubt"]), 3), parts={}))
                        ln["parts"][str(q.role or 1)] = [np.round(c + q.center, 1).tolist() for c in q.contours]
                paper = dict(style=style, letters=[letters[c] for c in sorted(letters)])
            return dict(app="hand-font", v=1, lines=list(self.lines.values()), paper=paper,
                        info=self.meta.get("info") or fontbuild.INFO, opts=self.meta["opts"])

    def state(self):
        with self.lock:
            cells = []
            for pn, items in enumerate(charset.pages()):
                for cid, ch in items:
                    m = self.meta["cells"].get(cid)
                    cells.append(dict(id=cid, ch=ch, page=pn + 1, hangul=bool(charset.split(ch)),
                                      final=bool(charset.split(ch) and charset.split(ch)[2]), **(m or {}), have=bool(m)))
            return dict(cells=cells, style=self.meta["style"], rev=self.rev)
