"""Kit -> TTF. 글자마다 모양 3벌(calt)과 이어 쓴 말(liga)을 넣는다."""
import io
import re
import time

import numpy as np
from fontTools.fontBuilder import FontBuilder
from fontTools.otlLib import builder as otl
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import newTable
from fontTools.ttLib.tables import otTables as ot

from .charset import FINALS, INITIALS, MEDIALS, is_common, join, split

VARIANTS = 3


def _common(ch):
    """모양을 여러 벌 넣을 글자. 거의 안 쓰는 한글 8천여 자는 한 벌이면 충분하다."""
    return not split(ch) or is_common(ch)


def _targets(kit):
    out = [c for c in kit.whole if len(c) == 1]
    out.sort()
    for i in INITIALS:
        for m in MEDIALS:
            for f in FINALS:
                c = join(i, m, f)
                if kit.covers(c):
                    out.append(c)
    return out


def _variant(kit, ch, v, rng):
    """v번째 모양. 후보가 적으면 기울기와 크기만 살짝 달라진다."""
    h = ord(ch) * 7

    def pick(cands):
        ok = [c for c in cands if c[0] <= cands[0][0] + .75]
        return ok[0] if v == 0 else ok[(v + h) % len(ok)] if len(ok) > 2 else ok[v % len(ok)]
    own = kit.exact.get(ch) if split(ch) else kit.whole[ch]
    if own and v < len(own):                 # 직접 여러 번 쓴 글자는 쓴 그대로 돌려 쓴다
        placed = kit.compose(ch, lambda cands: cands[v], use_exact=True)
        return placed, 0., 1., 0.
    placed = kit.compose(ch, pick, use_exact=v == 0)
    if v == 0:
        a, k, dy = 0., 1., 0.
    else:
        st = kit.style
        a = rng.normal(0, .022)
        k = 1 + np.clip(rng.normal(0, .035), -.07, .07)
        dy = np.clip(rng.normal(0, st["wobble"] * 1000 * .8), -60, 60)
    return placed, a, k, dy


def make_gsub(font, names, base, alts, ligs):
    """상태(직전 글자의 모양 번호) + 글자 종류로 다음 모양을 정한다.

    글자를 두 무리로 나눠 한쪽은 +1, 한쪽은 +2씩 넘기므로 규칙적인 반복이 덜 보이고,
    같은 글자가 이어질 때는 항상 다른 모양이 나온다.
    """
    gmap = font.getReverseGlyphMap()
    step = [[g for k, g in enumerate(base) if k % 5 in (0, 2, 3)], [g for k, g in enumerate(base) if k % 5 in (1, 4)]]
    state = [names + list(ligs.values()), *alts]

    def subst(v):
        st = otl.buildSingleSubstSubtable(dict(zip(base, alts[v - 1])))
        return otl.buildLookup([st])

    rules = []
    for s in range(VARIANTS):
        for grp, inc in ((0, 1), (1, 2)):
            t = (s + inc) % VARIANTS
            for back in ([state[s]], [["space"], state[s]]):
                r = ot.ChainContextSubst()
                r.Format = 3
                cov = [otl.buildCoverage(set(g), gmap) for g in back]
                r.BacktrackGlyphCount, r.BacktrackCoverage = len(cov), cov
                r.InputGlyphCount, r.InputCoverage = 1, [otl.buildCoverage(set(step[grp]), gmap)]
                r.LookAheadGlyphCount, r.LookAheadCoverage = 0, []
                r.SubstLookupRecord = []
                if t:
                    rec = ot.SubstLookupRecord()
                    rec.SequenceIndex, rec.LookupListIndex = 0, t
                    r.SubstLookupRecord.append(rec)
                r.SubstCount = len(r.SubstLookupRecord)
                rules.append(r)
    chain = otl.buildLookup(rules)
    chain.LookupType = 6
    lookups = [chain, subst(1), subst(2)]
    feats = [("calt", [0])]
    if ligs:                                 # 합자를 먼저 묶고 나서 나머지 글자의 모양을 돌린다
        for r in rules:
            for rec in r.SubstLookupRecord:
                rec.LookupListIndex += 1
        lookups.insert(0, otl.buildLookup([otl.buildLigatureSubstSubtable(ligs)]))
        feats = [("calt", [1]), ("liga", [0])]

    gsub = ot.GSUB()
    gsub.Version = 0x00010000
    gsub.LookupList = ot.LookupList()
    gsub.LookupList.Lookup = lookups
    gsub.LookupList.LookupCount = len(lookups)
    recs = []
    for tag, idx in feats:
        feat = ot.FeatureRecord()
        feat.FeatureTag = tag
        feat.Feature = ot.Feature()
        feat.Feature.FeatureParams = None
        feat.Feature.LookupListIndex, feat.Feature.LookupCount = idx, len(idx)
        recs.append(feat)
    gsub.FeatureList = ot.FeatureList()
    gsub.FeatureList.FeatureRecord, gsub.FeatureList.FeatureCount = recs, len(recs)
    gsub.ScriptList = ot.ScriptList()
    gsub.ScriptList.ScriptRecord = []
    for tag in ("DFLT", "hang", "latn"):
        lang = ot.LangSys()
        lang.LookupOrder, lang.ReqFeatureIndex = None, 0xFFFF
        lang.FeatureIndex, lang.FeatureCount = list(range(len(recs))), len(recs)
        rec = ot.ScriptRecord()
        rec.ScriptTag = tag
        rec.Script = ot.Script()
        rec.Script.DefaultLangSys, rec.Script.LangSysRecord, rec.Script.LangSysCount = lang, [], 0
        gsub.ScriptList.ScriptRecord.append(rec)
    gsub.ScriptList.ScriptCount = 3
    t = newTable("GSUB")
    t.table = gsub
    font["GSUB"] = t


INFO = dict(name="내 손글씨", name_en="My Handwriting", version="1.0", designer="", copyright="", license="", description="")


def clean_info(d):
    """사용자가 적은 폰트 정보를 파일에 넣을 수 있게 다듬는다. 잘못된 값은 이유를 알려 준다."""
    out = {k: " ".join(str(d.get(k) or "").split())[:(30 if k in ("name", "name_en") else 1000)] for k in INFO}
    out["name"] = re.sub(r"[^\w\s\-]", "", out["name"]).strip() or INFO["name"]
    if not out["name_en"]:
        out["name_en"] = out["name"] if out["name"].isascii() else INFO["name_en"]
    if not re.fullmatch(r"[A-Za-z0-9 \-]+", out["name_en"]) or not re.search("[A-Za-z]", out["name_en"]):
        raise ValueError("영문 이름은 영문자, 숫자, 띄어쓰기, 붙임표(-)로 적어 주세요.")
    out["version"] = out["version"] or INFO["version"]
    if not re.fullmatch(r"\d{1,3}(\.\d{1,3})?", out["version"]):
        raise ValueError("버전은 1.0처럼 숫자로 적어 주세요.")
    return out


def build(kit, info=None, progress=lambda f: None):
    info = clean_info({**INFO, **(info or {})})
    rng = np.random.default_rng(7)
    chars = _targets(kit)
    if not chars:
        raise ValueError("폰트로 만들 글자가 없습니다.")
    gap = float(np.clip(kit.style["gap"], -.05, .22)) * 1000
    glyphs, adv = {}, {}
    bounds = {".notdef": (60, -60, 540, 740)}

    def draw(contours):
        pen = TTGlyphPen(None)
        for c in contours:
            pen.qCurveTo(*[tuple(int(v) for v in np.round(p)) for p in c], None)
            pen.closePath()
        return pen.glyph()

    nd = TTGlyphPen(None)
    for box, rev in (((60, -60, 540, 740), 0), ((110, -10, 490, 690), 1)):
        x0, y0, x1, y1 = box
        q = [(x0, y0), (x0, y1), (x1, y1), (x1, y0)]
        q = q[::-1] if rev else q
        nd.moveTo(q[0])
        for p in q[1:]:
            nd.lineTo(p)
        nd.closePath()
    glyphs[".notdef"], adv[".notdef"] = nd.glyph(), 600
    glyphs["space"], adv["space"] = TTGlyphPen(None).glyph(), int(np.clip(kit.style["word_gap"] * 1000 - gap, 180, 900))
    for p in kit.all:
        glyphs[p.name], adv[p.name] = draw(p.contours), 0
        q = np.concatenate(p.contours)
        bounds[p.name] = (*q.min(0), *q.max(0))

    names = [f"u{ord(c):04X}" for c in chars]
    often = [c for c in chars if _common(c)]
    base = [f"u{ord(c):04X}" for c in often]
    alts = [[f"{n}.{v}" for n in base] for v in range(1, VARIANTS)]
    total = len(chars) + len(often) * (VARIANTS - 1)
    done = 0
    for v, (cs, layer) in enumerate(zip([chars, often, often], [names, *alts])):
        for ch, gn in zip(cs, layer):
            placed, a, s, dy = _variant(kit, ch, v, rng)
            R = np.array([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]]) * s
            mid = np.array([0, HM]) if split(ch) else np.array([0, 250])
            comps, lo, hi, bot, top = [], 1e9, -1e9, 1e9, -1e9
            for q in placed:
                M = np.clip(R * q.scale[None], -1.99, 1.99)      # TrueType 부품은 2배까지만 늘릴 수 있다
                pos = R @ (q.pos - mid) + mid + (0, dy)
                x = q.piece.pts @ M[0] + pos[0]
                lo, hi = min(lo, x.min()), max(hi, x.max())
                y = q.piece.pts @ M[1] + pos[1]
                bot, top = min(bot, y.min()), max(top, y.max())
                comps.append((q.piece.name, M, pos))
            pen = TTGlyphPen(glyphs)
            for pn, M, pos in comps:
                pen.addComponent(pn, (M[0, 0], M[1, 0], M[0, 1], M[1, 1],
                                      int(round(pos[0] - lo + gap / 2)), int(round(pos[1]))))
            jit = float(np.clip(rng.normal(0, kit.style["gap_sd"] * 500), -35, 35)) if v else 0.
            glyphs[gn], adv[gn] = pen.glyph(), int(round(hi - lo + gap + jit))
            bounds[gn] = (gap / 2, bot, hi - lo + gap / 2, top)
            done += 1
            if done % 500 == 0:
                progress(done / total * .85)

    # 이어 쓴 말은 통째로 한 글리프
    known, ligs = set(chars), {}
    for n, (text, p) in enumerate(kit.words.items()):
        if set(text) <= known:
            gn, w = f"w{n:03d}", p.size[0]
            cs = [c + (w / 2 + gap / 2, p.center[1]) for c in p.contours]
            glyphs[gn], adv[gn] = draw(cs), int(round(w + gap))
            q = np.concatenate(cs)
            bounds[gn] = (*q.min(0), *q.max(0))
            ligs[tuple(f"u{ord(c):04X}" for c in text)] = gn

    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder(list(glyphs))
    cmap = {ord(c): n for c, n in zip(chars, names)}
    cmap |= {0x20: "space", 0xA0: "space", 0x3000: "space"}
    fb.setupCharacterMap(cmap)
    # 경계 상자는 위에서 이미 구했다. fontTools가 글리프마다 다시 계산하면 몇 배 느리다.
    fb.font.recalcBBoxes = False
    for g, (x0, y0, x1, y1) in bounds.items():
        o = glyphs[g]
        o.xMin, o.yMin, o.xMax, o.yMax = int(np.floor(x0)), int(np.floor(y0)), int(np.ceil(x1)), int(np.ceil(y1))
    fb.setupGlyf(glyphs, calcGlyphBounds=False)
    fb.setupHorizontalMetrics({g: (adv[g], getattr(glyphs[g], "xMin", 0)) for g in glyphs})
    B = np.array([[glyphs[g].xMin, glyphs[g].yMin, glyphs[g].xMax, glyphs[g].yMax] for g in bounds])
    A = np.array([adv[g] for g in bounds])
    head = fb.font["head"]
    head.xMin, head.yMin, head.xMax, head.yMax = (int(v) for v in (*B[:, :2].min(0), *B[:, 2:].max(0)))
    fb.setupHorizontalHeader(ascent=950, descent=-250, advanceWidthMax=int(A.max()),
                             minLeftSideBearing=int(B[:, 0].min()), minRightSideBearing=int((A - B[:, 2]).min()),
                             xMaxExtent=int(B[:, 2].max()))
    np_, nc = (max(f(p) for p in [*kit.all, *kit.words.values()]) for f in (lambda p: sum(map(len, p.contours)), lambda p: len(p.contours)))
    maxp = fb.font["maxp"]
    maxp.maxPoints, maxp.maxContours = max(np_, 8), max(nc, 2)
    maxp.maxCompositePoints, maxp.maxCompositeContours = 3 * np_, 3 * nc
    maxp.maxComponentElements, maxp.maxComponentDepth = 3, 1
    major, _, minor = info["version"].partition(".")
    ver = f"{int(major)}.{(minor or '0').ljust(3, '0')}"
    en, ko = info["name_en"], info["name"]
    ps = re.sub(r"[^A-Za-z0-9\-]", "", en)
    names_ = dict(familyName={"en": en, "ko": ko}, styleName={"en": "Regular", "ko": "Regular"},
                  uniqueFontIdentifier=f"{ps}-{ver}-{time.strftime('%Y%m%d%H%M%S')}", fullName={"en": en, "ko": ko},
                  psName=ps, version=f"Version {ver}")
    for key, field in (("designer", "designer"), ("copyright", "copyright"), ("licenseDescription", "license"), ("description", "description")):
        if info[field]:
            names_[key] = {"en": info[field], "ko": info[field]}
    fb.setupNameTable(names_)
    fb.font["head"].fontRevision = float(ver)
    fb.setupOS2(sTypoAscender=950, sTypoDescender=-250, sTypoLineGap=100, usWinAscent=1050, usWinDescent=350,
                sxHeight=480, sCapHeight=680, achVendID="HAND", fsType=0,
                ulCodePageRange1=(1 << 0) | (1 << 19), ulCodePageRange2=0)
    fb.font["OS/2"].recalcUnicodeRanges(fb.font)
    fb.setupPost(keepGlyphNames=False)
    make_gsub(fb.font, names, base, alts, ligs)
    progress(.92)
    buf = io.BytesIO()
    fb.font.save(buf)
    progress(1.)
    return buf.getvalue(), len(chars)


HM = 340
