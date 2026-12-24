// 칸에 쓴 글자 -> 수식용 TrueType 폰트. 일반 폰트와 다른 점은 배치 값, 크기별 모양(MATH 표), 수식용 알파벳 자리다.
// 늘릴 때는 윤곽선이 아니라 획을 늘리므로 펜 굵기가 그대로다. 좌표는 폰트 단위이고 획은 y가 아래로 간다.
import { gridCells, outline } from './kit.js';
import { bbox, median } from './split.js';
import { BLANK, BOX, Bytes, INFO, cleanInfo, coverage, pack, simple, table } from './ttf.js';

const CAP = 640, Z = CAP / 170, SIDE = 38;
const clip = (v, a, b) => Math.min(b, Math.max(a, v)), range = n => Array.from({ length: n }, (_, i) => i);
const warp = (ss, f) => ss.map(s => s.map(p => [...f(p[0], p[1]), p[2]]));
const move = (ss, dx, dy) => warp(ss, (x, y) => [x + dx, y + dy]);

// 자주 쓰이니 직접 쓰면 좋은 기호. 안 쓰면 다른 글자로 짜 맞춘다.
const WANT = '×÷±≠≈≤≥√∑∏∫→⇒∈⊂∪∩';
const OPERATORS = '+-=<>~*×÷±∓⊙⇐⊇∋≠≈≤≥∝∴∵⊥∈∉⊂⊃⊆∪∩→←↔⇒⇔∥≡≅≪≫∧∨¬⊕⊗∞·';
const HEIGHTS = [850, 1030, 1250, 1650, 2200, 2900, 3800, 5000, 6500];
// 쓴 글자를 그대로 쓰는 다른 자리
const SAME = { '∣': '|', '∕': '/', '⁄': '/', '∖': '\\', '∗': '*', '∼': '~', '⋅': '·', '∙': '·', '′': "'", '″': '"', 'ϵ': 'ε', 'ϕ': 'φ', 'ϑ': 'θ', '∆': 'Δ', '\u2126': 'Ω', 'µ': 'μ', 'ο': 'o',
  Α: 'A', Β: 'B', Ε: 'E', Ζ: 'Z', Η: 'H', Ι: 'I', Κ: 'K', Μ: 'M', Ν: 'N', Ο: 'O', Ρ: 'P', Τ: 'T', Υ: 'Y', Χ: 'X' };

/** 다 쓴 √에서 지붕을 뗀다. 지붕은 수식 편집기가 내용 길이만큼 직접 긋는다. */
export function radical(ss) {
  let q = ss.flat();
  if (q[0][0] > q.at(-1)[0]) q = q.slice().reverse();
  let low = 0;
  q.forEach((p, i) => { if (p[1] > q[low][1]) low = i; });
  const a = q[low], z = q.at(-1), l = Math.hypot(z[0] - a[0], z[1] - a[1]) || 1, H = a[1] - Math.min(...q.map(p => p[1]));
  let top = q.length - 1, far = .06 * H;
  for (let i = low + 1; i < q.length; i++) {                    // 바닥에서 끝까지 그은 선보다 가장 위로 불룩한 곳이 모서리다
    const d = ((z[1] - a[1]) * (q[i][0] - a[0]) - (z[0] - a[0]) * (q[i][1] - a[1])) / l;
    if (d > far) { far = d; top = i; }
  }
  const t = q[top];
  return [q.slice(0, top + 1).map((p, i) => [Math.min(p[0], t[0]), Math.max(p[1], t[1]), i === top ? .5 : p[2]])];
}
/** 상자 (cx, cy)에 가로 w, 세로 h로 맞춘 획. h가 없으면 비율대로 */
const fit = (ss, w, h, cx = 0, cy = 0) => {
  const b = bbox(...ss), kx = w / Math.max(b[2] - b[0], 1), ky = h ? h / Math.max(b[3] - b[1], 1) : kx;
  return warp(ss, (x, y) => [(x - (b[0] + b[2]) / 2) * kx + cx, (y - (b[1] + b[3]) / 2) * ky + cy]);
};
const circle = [range(33).map(k => [Math.cos(k * Math.PI / 16 - 1.6), Math.sin(k * Math.PI / 16 - 1.6), .5])];
/** 아직 안 쓴 연산자를 이미 쓴 글자(+ - = < ~ O C T ...)로 짜 맞춘다. Word는 연산자가 없으면 다른 폰트로 채우지 않고 네모를 그린다. */
function compose(ink, plus) {
  const made = [];
  const add = (ch, f) => { if (ink.has(ch)) return; const ss = f(); if (ss) { ink.set(ch, ss); made.push(ch); } };
  const ring = d => fit(ink.get('O') || ink.get('0') || circle, d, d);
  const g = (ch, ...a) => ink.has(ch) ? fit(ink.get(ch), ...a) : null, all = (...p) => p.every(Boolean) ? p.flat() : null;
  const pen = pts => [pts.slice(1).flatMap((b, i) => range(9).slice(i ? 1 : 0).map(k => [pts[i][0] + (b[0] - pts[i][0]) * k / 8, pts[i][1] + (b[1] - pts[i][1]) * k / 8, .5]))];
  const turn = (ss, a) => ss && warp(ss, (x, y) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]), flip = (ss, x, y) => ss && warp(ss, (u, v) => [u * x, v * y]);
  const W = plus, bar = (y, w = W) => { const m = ink.get('-'); if (!m) return pen([[-w / 2, y], [w / 2, y]]); const b = bbox(...m); return fit(m, w, Math.min(b[3] - b[1], 40) || 1, 0, y); };
  const mark = (x, y) => { const d = ink.get('.') || ink.get('·'); return d ? move(fit(d, Math.max(bbox(...d)[2] - bbox(...d)[0], 1)), x, y) : pen([[x, y], [x + 4, y + 4]]); };
  const head = (x, k = 1) => g('>', 150 * k, 230 * k, x);

  add('±', () => all(g('+', W, W, 0, -60), bar(W / 2 + 50)));
  add('∓', () => all(g('+', W, W, 0, 60), bar(-W / 2 - 50)));
  add('×', () => turn(g('+', W, W), Math.PI / 4));
  add('÷', () => all(bar(0), mark(0, -150), mark(0, 150)));
  add('≠', () => all(g('=', W, 130), pen([[90, -210], [-90, 210]])));
  add('≈', () => all(g('~', W, 80, 0, -75), g('~', W, 80, 0, 75)));
  add('≡', () => all(bar(-130), bar(0), bar(130)));
  add('≅', () => all(g('~', W, 80, 0, -150), g('=', W, 110, 0, 60)));
  add('≤', () => all(g('<', W, 330, 0, -60), bar(200)));
  add('≥', () => all(g('>', W, 330, 0, -60), bar(200)));
  add('≪', () => all(g('<', W * .7, 330, -110), g('<', W * .7, 330, 110)));
  add('≫', () => all(g('>', W * .7, 330, -110), g('>', W * .7, 330, 110)));
  add('∴', () => all(mark(0, -110), mark(-130, 110), mark(130, 110)));
  add('∵', () => all(mark(0, 110), mark(-130, -110), mark(130, -110)));
  add('⊥', () => flip(g('T', W * 1.1, 520), 1, -1));
  add('∠', () => pen([[200, -450], [-220, -10], [230, -20]]));
  add('∝', () => pen([[230, -120], [130, -90], [-20, 90], [-140, 120], [-220, 40], [-220, -50], [-140, -120], [-20, -80], [130, 100], [230, 120]]));
  add('∈', () => all(g('C', 420, 500), bar(0, 340)));
  add('∋', () => flip(ink.get('∈') && fit(ink.get('∈'), 420, 500), -1, 1));
  add('∉', () => all(fit(ink.get('∈') || pen([[0, 0], [1, 1]]), 420, 500), pen([[110, -330], [-110, 330]])));
  add('⊂', () => g('C', 460, 400));
  add('⊃', () => flip(g('⊂', 460, 400), -1, 1));
  add('⊆', () => all(g('⊂', 460, 340, 0, -60), bar(210, 440)));
  add('⊇', () => all(g('⊃', 460, 340, 0, -60), bar(210, 440)));
  add('∪', () => g('U', 440, 500));
  add('∩', () => flip(g('∪', 440, 500), 1, -1));
  add('∧', () => g('^', 420, 460));
  add('∨', () => flip(g('∧', 420, 460), 1, -1));
  add('¬', () => pen([[-220, -70], [220, -70], [215, 110]]));
  add('⊕', () => all(ring(540), g('+', 430, 430)));
  add('⊗', () => all(ring(540), turn(g('+', 430, 430), Math.PI / 4)));
  add('⊙', () => all(ring(540), mark(0, 0)));
  add('∥', () => all(g('|', 1, 700, -80), g('|', 1, 700, 80)));
  add('∅', () => all(move(ring(480), 0, -300), pen([[210, -630], [-210, 30]])));
  add('∀', () => flip(g('A', 480, 620, 0, 320), 1, -1));
  add('∃', () => flip(g('E', 400, 620, 0, -320), -1, 1));
  const line = (y, w = 700) => bar(y, w);
  add('→', () => all(line(0), head(280)));
  add('←', () => flip(g('→', 700), -1, 1));
  add('↔', () => all(line(0, 800), head(330), flip(head(330), -1, 1)));
  add('⇒', () => all(line(-60, 640), line(60, 640), head(310, 1.4)));
  add('⇐', () => flip(g('⇒', 720), -1, 1));
  add('⇔', () => all(line(-60, 660), line(60, 660), head(350, 1.4), flip(head(350, 1.4), -1, 1)));
  add('↑', () => turn(g('→', 700, 0, 0), -Math.PI / 2) && move(turn(g('→', 700), -Math.PI / 2), 0, -300));
  add('↓', () => g('→', 700) && move(turn(g('→', 700), Math.PI / 2), 0, -300));
  add('√', () => pen([[-230, 60], [-150, 10], [-40, 330], [190, -430]]));
  add('∑', () => pen([[260, -330], [250, -420], [-240, -410], [60, 0], [-260, 400], [260, 410], [280, 320]]));
  add('∏', () => all(pen([[-300, -410], [300, -420]]), pen([[-190, -410], [-200, 420]]), pen([[190, -415], [200, 410]])));
  add('∫', () => pen([[180, -430], [120, -500], [50, -470], [15, -350], [-15, 350], [-50, 470], [-120, 500], [-180, 430]]));
  add('∮', () => all(ink.get('∫') && move(fit(ink.get('∫'), 360, 1000), 0, 0), ring(240)));
  add('∇', () => pen([[-260, -580], [260, -590], [0, -10], [-255, -575]]));
  return made;
}
/** 획에서 조건에 맞는 점들만 남긴다. 끊긴 곳에서 획을 나눈다. */
function keep(ss, ok) {
  const out = [];
  for (const s of ss) { let run = null; for (const p of s) if (ok(p)) (run ??= (out.push([]), out.at(-1))).push(p); else run = null; }
  return out.filter(s => s.length > 1);
}

/** 배치 값. 순서는 OpenType 규격 그대로다. */
function constants({ pen, axis, xh, degree }) {
  const gap = pen + 25;
  const percent = [74, 60], plain = [1400, 1150], values = [
    150, axis, xh, CAP,                                         // 줄 간격, 수식 가운데, 악센트 밑변 둘
    200, .8 * xh, 160, 360, 290, 120, 230, 150, 370, 45,        // 아래첨자 셋, 위첨자 넷, 사이, 함께 쓸 때, 뒤
    90, 220, 90, 600,                                           // 위아래 극한
    440, 740, 370, 690, 180, 330, 780, 580, 80, 80,             // 선 없이 쌓기
    axis + 270, axis + 460, 690 - axis, 800 - axis, 70, 130, pen, 70, 130,       // 분수
    380, 70, 160, pen, pen, 160, pen, pen, gap, gap + 70, pen, pen, 60, -degree];
  const o = new Bytes().u16(...percent, ...plain);
  for (const v of values) o.u16(Math.round(v), 0);
  return o.u16(62);
}
function mathTable(shape, italics, vert, horiz) {
  const cons = m => [...m.keys()].sort((a, b) => a - b).map(g => new Bytes().u16(0, m.get(g).length, ...m.get(g).flat()));
  const it = [...italics.keys()].sort((a, b) => a - b);
  const info = table(it.length ? [table([coverage(it)], (o, f) => o.u16(f[0], it.length, ...it.flatMap(g => [italics.get(g), 0])))] : [], (o, f) => o.u16(f[0] || 0, 0, 0, 0));
  const V = cons(vert), H = cons(horiz), covers = [vert, horiz].filter(m => m.size).map(m => coverage([...m.keys()]));
  const variants = table([...covers, ...V, ...H], (o, f) => {
    const v = vert.size ? f[0] : 0, h = horiz.size ? f[covers.length - 1] : 0;
    return o.u16(40, v, h, V.length, H.length, ...f.slice(covers.length));
  });
  return table([constants(shape), info, variants], (o, f) => o.u16(1, 0, ...f));
}

/** 줄들 -> {bytes, count, missing}. width: 펜 굵기 */
export function buildMath(lines, rawInfo, width) {
  const base = cleanInfo({ ...INFO, ...rawInfo }), cut = s => s.slice(0, 25).trim() + ' Math', info = { ...base, name: cut(base.name), name_en: cut(base.name_en) };
  const { cells, cap } = gridCells(lines), ink = new Map();
  for (const [ln, k, ch, qs, b] of cells) {
    const [, y, , h] = ln.cells[k], u = CAP / Math.max(cap * h, 4), cx = (b[0] + b[2]) / 2;
    ink.set(ch, warp(qs, (px, py) => [(px - cx) * u, (py - y - .72 * h) * u]));
  }
  if (![...ink.keys()].some(c => /[A-Za-z0-9]/.test(c))) throw Error('영문과 숫자 칸을 먼저 써 주세요.');
  const mid = ss => { const b = bbox(...ss); return -(b[1] + b[3]) / 2; }, wide = ss => { const b = bbox(...ss); return b[2] - b[0]; }, high = ss => { const b = bbox(...ss); return b[3] - b[1]; };
  const seen = (s, f) => [...s].filter(c => ink.has(c)).map(c => f(ink.get(c)));
  const some = (s, f, or) => { const v = seen(s, f); return v.length ? median(v) : or; };
  const axis = Math.round(clip(some('+-=', mid, 280), 200, 380)), xh = Math.round(clip(some('acemnorsuvxz', ss => -bbox(...ss)[1], 420), 280, 560));
  const center = ss => { const b = bbox(...ss); return move(ss, -(b[0] + b[2]) / 2, -axis - (b[1] + b[3]) / 2); };

  const glyphs = [], adv = [], map = new Map(), vert = new Map(), horiz = new Map(), italics = new Map();
  const put = (g, w) => { glyphs.push(g); adv.push(Math.max(0, Math.round(w))); return glyphs.length - 1; };
  put(BOX, 600);
  put(BLANK, 260);
  /** 획 -> 글리프. end가 있으면 그 x에서 글자 폭이 끝난다. */
  const glyph = (ss, { pen = 1, side = SIDE, end } = {}) => {
    const cs = outline(ss, 1 / Z, width * pen / Z, 0, 0, Z);
    if (!cs.length) return 0;
    let x0 = 1e9, x1 = -1e9;
    for (const c of cs) for (const p of c) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); }
    return put(simple(cs.map(c => c.map(p => [p[0] - x0 + side, p[1]]))), end === undefined ? x1 - x0 + 2 * side : end - x0 + side);
  };
  const set = (ch, g) => { if (g) map.set(ch.codePointAt(0), g); return g; };
  const size = (g, i) => Math.ceil(glyphs[g].box[i + 2] - glyphs[g].box[i]);
  const vary = (m, i, gs) => { const v = [...new Set(gs)].filter(Boolean).filter((g, k, all) => !k || all.slice(0, k).every(q => size(q, i) !== size(g, i))).sort((a, b) => size(a, i) - size(b, i)); m.set(gs[0], v.map(g => [g, size(g, i)])); };
  /** 잉크 높이가 H가 되도록 늘려 수식 가운데에 놓는다. */
  const tall = (ss, H, lean) => { const k = Math.max(1, H - width) / Math.max(high(ss), 1), c = center(ss); return warp(c, (x, y) => [x * k ** lean, (y + axis) * k - axis]); };
  /** 양 끝 모양은 그대로 두고 가운데만 늘린다. */
  const long = (ss, W, rigid) => {
    const c = center(ss), w = wide(c), r = w * rigid, add = (W - w) / 2, core = Math.max(w / 2 - r, 1);
    return warp(c, (x, y) => [x + add * clip(x / core, -1, 1), y]);
  };

  const plus = clip(some('+', wide, 420), 300, 560), made = compose(ink, plus);
  // 글자와 기호
  for (const [ch, raw] of ink) {
    let ss = raw;
    if ('-='.includes(ch) && wide(ss) < plus) ss = long(ss, Math.min(plus, wide(ss) * 2), 0);
    if (OPERATORS.includes(ch)) ss = center(ss);
    ink.set(ch, ss);
    if (ch !== '√') set(ch, glyph(ss));
  }
  if (ink.has('-')) { map.set(0x2212, map.get(45)); map.set(0x2013, map.get(45)); }
  const same = (to, from) => { if (!map.has(to) && map.has(from)) map.set(to, map.get(from)); };
  for (const [a, b] of Object.entries(SAME)) same(a.codePointAt(0), b.codePointAt(0));
  for (const [a, b] of ['⟶→', '⟵←', '⟷↔', '⟹⇒', '⟸⇐', '⟺⇔']) same(a.codePointAt(0), b.codePointAt(0));
  // 점과 곁들이는 기호
  const dot = ink.get('·') || ink.get('.');
  if (dot) {
    const d = center(dot), at = v => v.flatMap(([x, y]) => move(d, x, y));
    set('⋯', glyph(at([-1, 0, 1].map(k => [k * 260, 0]))));
    set('⋮', glyph(at([-1, 0, 1].map(k => [0, k * 260]))));
    set('⋱', glyph(at([-1, 0, 1].map(k => [k * 240, k * 240]))));
    set('…', glyph(move(at([-1, 0, 1].map(k => [k * 260, 0])), 0, axis - width / 2)));
    same(0x22C5, 0x2E);
  }
  set('∘', glyph(center(ink.get('°') || fit(ink.get('O') || ink.get('0') || circle, 190, 190))));

  // 괄호: 내용의 높이에 맞춰 고를 모양들
  const fence = (ch, ss, lean) => {
    if (!ss?.length) return;
    const first = map.get(ch.codePointAt(0)) || set(ch, glyph(ss)), h = size(first, 1);
    if (first) vary(vert, 1, [first, ...HEIGHTS.filter(H => H > h * 1.12).map(H => glyph(tall(ss, H, lean)))]);
  };
  for (const [ch, lean] of [['(', .3], [')', .3], ['{', .3], ['}', .3], ['[', .15], [']', .15], ['|', 0], ['/', .8], ['\\', .8]]) fence(ch, ink.get(ch), lean);
  if (map.has(124)) map.set(0x2223, map.get(124));
  const bar = ink.get('|');
  if (bar) fence('‖', [...move(center(bar), -75, 0), ...move(center(bar), 75, 0)], 0);
  if (ink.has('∥')) fence('∥', ink.get('∥'), 0); else same(0x2225, 0x2016);
  const full = some('()[]{}', high, 850) + width;
  for (const [from, to] of [['<', '⟨'], ['>', '⟩']]) if (ink.has(from)) fence(to, tall(warp(ink.get(from), x => [x * .6, 0]).map((s, i) => s.map((p, j) => [p[0], ink.get(from)[i][j][1], p[2]])), full, 0), .2);
  for (const [from, floor, ceil, side] of [['[', '⌊', '⌈', 1], [']', '⌋', '⌉', -1]]) if (ink.has(from)) {
    const c = center(ink.get(from)), w = wide(c), h = high(c), out = p => p[0] * side > -.2 * w;           // 기둥에서 벗어난 쪽
    const part = ok => { const v = keep(c, ok); return v.length && high(v) > .7 * h ? v : c; };
    fence(floor, part(p => !(out(p) && p[1] + axis < -.25 * h)), .15);
    fence(ceil, part(p => !(out(p) && p[1] + axis > .25 * h)), .15);
  }

  // 큰 연산자
  const big = (ch, ss, hs, lean, slant) => {
    if (!ss) return;
    const first = set(ch, glyph(tall(ss, hs[0], lean))), gs = [first, ...hs.slice(1).map(H => glyph(tall(ss, H, lean)))];
    vary(vert, 1, gs);
    if (slant) for (const g of gs) italics.set(g, Math.round(clip(size(g, 0) * slant, 0, 400)));      // ∫의 아래 끝은 위 끝보다 왼쪽에 있다
  };
  for (const ch of '∑∏') big(ch, ink.get(ch), [900, 1400, 2100], .8);
  if (ink.has('∏')) big('∐', warp(ink.get('∏'), (x, y) => [x, -y]), [900, 1400, 2100], .8);
  for (const [a, b] of ['∪⋃', '∩⋂', '∧⋀', '∨⋁', '⊕⨁', '⊗⨂']) big(b, ink.get(a), [900, 1350, 2000], .9);
  const int = ink.get('∫'), hs = [1100, 1700, 2500, 3500];
  big('∫', int, hs, .4, .3);
  big('∮', ink.get('∮'), hs, .4, .3);
  if (int) for (const [ch, n] of [['∬', 2], ['∭', 3]]) big(ch, range(n).flatMap(i => move(int, i * Math.max(.55 * wide(int), 160), 0)), hs, .4, .2);

  // 근호: 오른쪽 위 끝에서 지붕이 이어진다
  let degree = 300;
  if (ink.has('√')) {
    const r = radical(ink.get('√')), at = H => { const t = tall(r, H, .35); return glyph(t, { side: 25, end: t[0].at(-1)[0] }); };
    const gs = HEIGHTS.map(at);
    set('√', gs[0]);
    vary(vert, 1, gs);
    degree = clip(.55 * adv[gs[0]], 100, 450);
  }

  // 가로로 늘어나는 것
  const stretch = (ch, ss, ws, rigid) => {
    if (!ss) return;
    const first = map.get(ch.codePointAt(0)) || set(ch, glyph(ss));
    vary(horiz, 0, [first, ...ws.filter(W => W > size(first, 0) * 1.12).map(W => glyph(long(ss, W - width, rigid)))]);
  };
  for (const ch of '→←↔⇒⇐⇔') stretch(ch, ink.get(ch), [1000, 1500, 2200, 3200, 4600], .4);
  for (const [from, to] of [['{', '⏞'], ['}', '⏟']]) if (ink.has(from)) {
    const t = warp(center(ink.get(from)), (x, y) => [-(y + axis), x * .8]);
    const at = W => warp(t, (x, y) => [x * W / wide(t), y - 750]);
    const gs = [600, 1000, 1500, 2200, 3200, 4600].map(W => glyph(at(W)));
    set(to, gs[0]);
    vary(horiz, 0, gs);
  }
  // 글자 위에 얹는 것. 밑변을 소문자 키 바로 위에 둔다.
  const accent = (code, ss, w, ws = [], rigid = 0) => {
    if (!ss) return;
    const lift = q => move(q, 0, -xh - 70 - width / 2 - bbox(...q)[3]), c = center(ss), k = Math.min(1.2, w / Math.max(wide(c), 1));
    const s = warp(c, (x, y) => [x * k, (y + axis) * k]), gs = [glyph(lift(s), { side: 0 }), ...ws.map(W => glyph(lift(rigid ? long(s, W, rigid) : warp(s, (x, y) => [x * W / wide(s), y * 1.15])), { side: 0 }))];
    map.set(code, gs[0]);
    if (ws.length) vary(horiz, 0, gs);
  };
  accent(0x302, ink.get('^'), 260, [450, 750, 1200]);
  accent(0x303, ink.get('~'), 300, [500, 800, 1300]);
  accent(0x20D7, ink.get('→'), 380, [650, 1000, 1600, 2400], .4);
  accent(0x305, ink.get('-'), 380, [650, 1000, 1600, 2400]);
  same(0x304, 0x305);
  accent(0x307, dot, 80);
  if (dot) accent(0x308, [...move(center(dot), -90, 0), ...move(center(dot), 90, 0)], 260);

  // 수식 편집기는 변수 x를 일반 x가 아니라 '수식용 기울임 x' 자리에서 찾는다
  const letters = (from, to, n) => range(n).forEach(i => same(to + i, from + i));
  letters(65, 0x1D434, 26);
  letters(97, 0x1D44E, 26);
  same(0x210E, 104);
  map.delete(0x1D455);                                         // 비워 두기로 정해진 자리(ℎ를 쓴다)
  letters(0x391, 0x1D6E2, 25);
  letters(0x3B1, 0x1D6FC, 25);
  for (const [i, c] of [...'∂ϵϑ', null, 'ϕ'].entries()) if (c) same(0x1D715 + i, c.codePointAt(0));
  same(0x1D6FB, 0x2207);
  for (const [from, n, ...to] of [[65, 26, 0x1D400, 0x1D468], [97, 26, 0x1D41A, 0x1D482], [48, 10, 0x1D7CE]]) for (const i of range(n)) {
    const ss = ink.get(String.fromCharCode(from + i));
    if (ss) { const g = glyph(ss, { pen: 1.6 }); if (g) for (const t of to) map.set(t + i, g); }
  }
  // 겹줄 글자(ℝ, ℕ)는 조금 옆에 한 번 더 써서 만든다
  for (const [c, to] of ['Cℂ', 'Hℍ', 'Nℕ', 'Pℙ', 'Qℚ', 'Rℝ', 'Zℤ']) if (ink.has(c)) set(to, glyph([...ink.get(c), ...move(ink.get(c), 85, 0)]));
  for (const c of [0x20, 0xA0]) map.set(c, 1);

  const bytes = pack({ glyphs, adv, map, info, korean: false, extra: { MATH: mathTable({ pen: width, axis, xh, degree }, italics, vert, horiz) } });
  return { bytes, count: map.size, name: info.name, made: made.filter(c => WANT.includes(c)).join('') };
}
