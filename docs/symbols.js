// 칸에 쓴 글자의 획을 모으고, 쓰지 않은 기호는 쓴 글자로 짜 맞춘다.
// 획 좌표는 폰트 단위(대문자 키 640, 글자의 밑줄이 y = 0, y는 아래로).
import { bbox, median } from './split.js';

export const CAP = 640;
const clip = (v, a, b) => Math.min(b, Math.max(a, v)), range = n => Array.from({ length: n }, (_, i) => i);
export const warp = (ss, f) => ss.map(s => s.map(p => [...f(p[0], p[1]), p[2]]));
export const move = (ss, dx, dy) => warp(ss, (x, y) => [x + dx, y + dy]);
export const wide = ss => { const b = bbox(...ss); return b[2] - b[0]; }, high = ss => { const b = bbox(...ss); return b[3] - b[1]; };
/** 상자 (cx, cy)에 가로 w, 세로 h로 맞춘 획. h가 없으면 비율대로 */
const fit = (ss, w, h, cx = 0, cy = 0) => {
  const b = bbox(...ss), kx = w / Math.max(b[2] - b[0], 1), ky = h ? h / Math.max(b[3] - b[1], 1) : kx;
  return warp(ss, (x, y) => [(x - (b[0] + b[2]) / 2) * kx + cx, (y - (b[1] + b[3]) / 2) * ky + cy]);
};
const ROUND = [range(33).map(k => [Math.cos(k * Math.PI / 16 - 1.6), Math.sin(k * Math.PI / 16 - 1.6), .5])];

/** 칸에 쓴 글자들 -> {cells: [[줄, 칸, 글자, 획들, 상자]], cap: 칸 높이에 대한 대문자 키} */
export function gridCells(lines) {
  const cells = [], caps = [];
  for (const ln of lines) if (ln.kind === 'grid') {
    const by = new Map(), text = [...ln.text];
    ln.atoms.forEach((q, n) => { const l = ln.lab[n]; if (!l) return; if (!by.has(l[0])) by.set(l[0], []); by.get(l[0]).push(q); });
    for (const [k, qs] of by) {
      const b = bbox(...qs), cap = /[A-Z0-9]/.test(text[k]), h = ln.cells[k][3];
      cells.push([ln, k, text[k], qs, b]);
      if (cap) caps.push((b[3] - b[1]) / h);
    }
  }
  // 칸 크기가 줄마다 다를 수 있으므로 대문자 키는 칸에 대한 비율로 잰다
  const cap = caps.length > 4 ? median(caps) : .5;
  return { cells, cap };
}
/** 글자 -> 폰트 단위로 맞춘 획 */
export function inkOf({ cells, cap }) {
  const ink = new Map();
  for (const [ln, k, ch, qs, b] of cells) {
    const [, y, , h] = ln.cells[k], u = CAP / Math.max(cap * h, 4), cx = (b[0] + b[2]) / 2;
    ink.set(ch, warp(qs, (px, py) => [(px - cx) * u, (py - y - .72 * h) * u]));
  }
  return ink;
}
/** 본인 글씨에서 잰 수식의 가운데 높이, 소문자 키, +의 폭 */
export function measure(ink) {
  const some = (s, f, or) => { const v = [...s].filter(c => ink.has(c)).map(c => f(ink.get(c))); return v.length ? median(v) : or; };
  const mid = ss => { const b = bbox(...ss); return -(b[1] + b[3]) / 2; };
  return { axis: Math.round(clip(some('+-=', mid, 280), 200, 380)), xh: Math.round(clip(some('acemnorsuvxz', ss => -bbox(...ss)[1], 420), 280, 560)),
    plus: clip(some('+', wide, 420), 300, 560), fence: some('()[]{}', high, 850) };
}

/** 안 쓴 기호를 ink에 채워 넣고, 채운 기호의 목록을 돌려준다. Word는 수식 폰트에 연산자가 없으면 네모를 그리므로 빠짐없이 채운다. */
export function compose(ink, { axis, xh, plus }) {
  const made = [], W = plus, PI = Math.PI;
  /** f()는 (0, 0)이 가운데인 획이나 null. mid: 놓을 높이. null이면 옮기지 않는다. */
  const add = (ch, f, mid = axis) => { if (ink.has(ch)) return; const ss = f(); if (ss?.length) { ink.set(ch, mid === null ? ss : move(ss, 0, -mid)); made.push(ch); } };
  const g = (ch, ...a) => ink.has(ch) ? fit(ink.get(ch), ...a) : null, all = (...p) => p.every(Boolean) ? p.flat() : null;
  const c = (ch, x = 0, y = 0) => { if (!ink.has(ch)) return null; const b = bbox(...ink.get(ch)); return move(ink.get(ch), x - (b[0] + b[2]) / 2, y - (b[1] + b[3]) / 2); };
  const pen = (...ls) => ls.map(pts => pts.slice(1).flatMap((b, i) => range(9).slice(i ? 1 : 0).map(k => [pts[i][0] + (b[0] - pts[i][0]) * k / 8, pts[i][1] + (b[1] - pts[i][1]) * k / 8, .5])));
  const arc = (rx, ry, a, b, x = 0, y = 0) => [range(25).map(k => { const t = a + (b - a) * k / 24; return [x + rx * Math.cos(t), y + ry * Math.sin(t), .5]; })];
  const turn = (ss, a) => ss && warp(ss, (x, y) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]), flip = (ss, x, y) => ss && warp(ss, (u, v) => [u * x, v * y]);
  const mirror = (to, from, x = -1, y = 1) => add(to, () => flip(c(from), x, y));
  const bar = (y, w = W, x = 0) => { const m = ink.get('-'); return m ? fit(m, w, Math.min(high(m), 40) || 1, x, y) : pen([[x - w / 2, y], [x + w / 2, y]]); };
  const post = (x, h = 620, y = 0) => g('|', Math.min(ink.has('|') ? wide(ink.get('|')) : 1, 25) || 1, h, x, y) || pen([[x, y - h / 2], [x, y + h / 2]]);
  const mark = (x, y) => { const d = ink.get('.') || ink.get('·'); return d ? fit(d, Math.max(wide(d), 1), 0, x, y) : pen([[x, y], [x + 4, y + 4]]); };
  const ring = (d, x = 0, y = 0) => fit(ink.get('O') || ink.get('0') || ROUND, d, d, x, y), box = d => pen([[-d / 2, -d / 2], [d / 2, -d / 2], [d / 2, d / 2], [-d / 2, d / 2], [-d / 2, -d / 2]]);
  const tilde = (y, w = W) => g('~', w, 80, 0, y) || pen([[-w / 2, y + 30], [-w / 5, y - 35], [w / 5, y + 35], [w / 2, y - 30]]);
  const P = (w = W) => g('+', w, w) || all(bar(0, w), post(0, w)), X = (w = W) => turn(P(w * 1.05), PI / 4);
  const LT = (h = 330, y = 0, w = W, x = 0) => g('<', w, h, x, y) || pen([[x + w / 2, y - h / 2], [x - w / 2, y], [x + w / 2, y + h / 2]]), GT = (h = 330, y = 0, w = W, x = 0) => g('>', w, h, x, y) || flip(LT(h, y, w, -x), -1, 1);
  const EQ = (y = 0, h = 120, w = W) => g('=', w, h, 0, y) || all(bar(y - h / 2, w), bar(y + h / 2, w));
  const no = ss => { if (!ss) return null; const b = bbox(...ss), h = Math.max(b[3] - b[1], 260) / 2 + 80, m = (b[1] + b[3]) / 2, x = (b[0] + b[2]) / 2; return all(ss, pen([[x + h * .38, m - h], [x - h * .38, m + h]])); };
  const solid = pts => {                                        // 안을 촘촘히 칠한다
    const out = pen([...pts, pts[0]]), ys = pts.map(p => p[1]);
    for (let y = Math.min(...ys) + 12; y < Math.max(...ys); y += 20) {
      const xs = pts.flatMap((p, i) => { const q = pts[(i + 1) % pts.length]; return p[1] <= y !== q[1] <= y ? [p[0] + (y - p[1]) / (q[1] - p[1]) * (q[0] - p[0])] : []; }).sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > 4) out.push(...pen([[xs[i], y], [xs[i + 1], y]]));
    }
    return out;
  };
  /** 글자를 나란히 놓는다. 밑줄은 그대로 y = 0 */
  const text = (s, k = 1, gap = 70) => {
    let x = 0;
    const out = [];
    for (const ch of s) { const q = ink.get(ch); if (!q) return null; const b = bbox(...q); out.push(...warp(q, (u, v) => [(u - b[0]) * k + x, v * k])); x += (b[2] - b[0]) * k + gap; }
    const b = bbox(...out);
    return move(out, -(b[0] + b[2]) / 2, 0);
  };

  // ---- 연산자 ----
  add('±', () => all(move(P(), 0, -60), bar(W / 2 + 50)));
  add('∓', () => all(move(P(), 0, 60), bar(-W / 2 - 50)));
  add('×', () => X(W * .95));
  add('÷', () => all(bar(0), mark(0, -150), mark(0, 150)));
  add('∔', () => all(P(), mark(0, -W / 2 - 70)));
  add('∸', () => all(bar(0), mark(0, -130)));
  add('∖', () => c('\\') || pen([[-130, -300], [130, 300]]));
  add('∗', () => g('*', 260) || all(P(240), X(240)));
  add('⋆', () => pen(range(6).map(k => [150 * Math.sin(k * .8 * PI), -150 * Math.cos(k * .8 * PI)])));
  add('⋄', () => pen([[0, -150], [130, 0], [0, 150], [-130, 0], [0, -150]]));
  add('∘', () => ring(190));
  add('⋅', () => mark(0, 0));
  add('∙', () => solid(range(12).map(k => [45 * Math.cos(k * PI / 6), 45 * Math.sin(k * PI / 6)])));
  add('≀', () => turn(tilde(0, 520), PI / 2));
  add('∪', () => g('U', 440, 500) || all(arc(220, 250, PI, 0, 0, 0), pen([[-220, -250], [-220, 0]], [[220, -250], [220, 0]])));
  mirror('∩', '∪', 1, -1);
  add('⊎', () => all(g('∪', 460, 520), move(P(220), 0, -20)));
  add('⊔', () => pen([[-210, -240], [-205, 235], [205, 240], [210, -240]]));
  mirror('⊓', '⊔', 1, -1);
  add('⋒', () => all(g('∩', 520, 540), g('∩', 270, 390, 0, 75)));
  mirror('⋓', '⋒', 1, -1);
  add('∧', () => g('^', 420, 460) || pen([[-210, 230], [0, -230], [210, 230]]));
  mirror('∨', '∧', 1, -1);
  add('⋏', () => pen([[-190, 230], [-60, 0], [0, -230], [60, 0], [190, 230]]));
  mirror('⋎', '⋏', 1, -1);
  add('¬', () => pen([[-220, -70], [220, -70], [215, 110]]));
  for (const [ch, f] of [['⊕', () => P(400)], ['⊖', () => bar(0, 360)], ['⊗', () => X(380)], ['⊘', () => pen([[150, -190], [-150, 190]])], ['⊙', () => mark(0, 0)],
    ['⊚', () => ring(230)], ['⊛', () => g('*', 230) || all(P(220), X(220))], ['⊝', () => bar(0, 220)]]) add(ch, () => all(ring(540), f()));
  for (const [ch, f] of [['⊞', () => P(470)], ['⊟', () => bar(0, 440)], ['⊠', () => pen([[-240, -240], [240, 240]], [[240, -240], [-240, 240]])], ['⊡', () => mark(0, 0)]]) add(ch, () => all(box(480), f()));
  add('⋇', () => all(X(300), bar(0, 480), mark(0, -190), mark(0, 190)));
  add('⋈', () => pen([[-260, -200], [260, 200], [260, -200], [-260, 200], [-260, -200]]));
  add('⋉', () => pen([[260, -200], [-260, 200], [-260, -200], [260, 200]]));
  mirror('⋊', '⋉');
  add('⋋', () => pen([[-230, -230], [230, 230]], [[0, 0], [-230, 230]]));
  mirror('⋌', '⋋');
  add('⊤', () => g('T', W * 1.1, 520) || pen([[-230, -260], [230, -260]], [[0, -260], [0, 260]]));
  mirror('⊥', '⊤', 1, -1);
  add('⊺', () => all(g('⊤', 380, 330, 0, -70), bar(180, 380)));
  add('⋔', () => pen([[0, -300], [0, 300]], [[-200, 290], [-190, 0], [-90, -140], [90, -140], [190, 0], [200, 290]]));
  add('∎', () => solid([[-130, -260], [130, -260], [130, 260], [-130, 260]]), 270);

  // ---- 관계 ----
  add('∼', () => tilde(0));
  add('∽', () => flip(tilde(0), -1, 1));
  add('≈', () => all(tilde(-75), tilde(75)));
  add('≃', () => all(tilde(-85), bar(75)));
  add('⋍', () => all(flip(tilde(-85), -1, 1), bar(75)));
  add('≅', () => all(tilde(-160), EQ(50)));
  add('≊', () => all(tilde(-140), tilde(0), bar(140)));
  add('≡', () => all(bar(-130), bar(0), bar(130)));
  add('≍', () => all(arc(W / 2, 90, PI, 0, 0, -160), arc(W / 2, 90, PI, 2 * PI, 0, 160)));
  add('≎', () => all(pen([[-W / 2, -70], [-90, -70]], [[90, -70], [W / 2, -70]], [[-W / 2, 70], [-90, 70]], [[90, 70], [W / 2, 70]]), arc(90, 90, PI, 2 * PI, 0, -70), arc(90, 90, PI, 0, 0, 70)));
  add('≏', () => all(pen([[-W / 2, -40], [-90, -40]], [[90, -40], [W / 2, -40]]), arc(90, 90, PI, 2 * PI, 0, -40), bar(90)));
  add('≐', () => all(EQ(), mark(0, -190)));
  add('≑', () => all(EQ(), mark(0, -190), mark(0, 190)));
  add('≒', () => all(EQ(), mark(-W / 2 + 20, -190), mark(W / 2 - 20, 190)));
  mirror('≓', '≒');
  add('≖', () => all(EQ(0, 170), ring(120)));
  add('≗', () => all(EQ(40), ring(120, 0, -160)));
  add('≜', () => all(EQ(80), pen([[-110, -70], [0, -260], [110, -70], [-110, -70]])));
  add('≝', () => all(EQ(80), text('def', .42, 25) && move(text('def', .42, 25), 0, -70)));
  add('≟', () => all(EQ(80), g('?', 110, 240, 0, -180)));
  add('≬', () => all(arc(150, 300, -.9, .9, -170), arc(150, 300, PI - .9, PI + .9, 170)));
  for (const [lt, L, l, k] of [['<', '≤', LT, 0], ['>', '≥', GT, 1]]) {
    const pick = s => [...s][k], m = k ? -1 : 1, R = k ? LT : GT;
    add(L, () => all(l(330, -60), bar(200)));
    add(pick('≦≧'), () => all(l(300, -110), EQ(170, 100)));
    add(pick('≲≳'), () => all(l(320, -80), tilde(190)));
    add(pick('≪≫'), () => all(l(330, 0, W * .7, -110), l(330, 0, W * .7, 110)));
    add(pick('⋘⋙'), () => all(l(330, 0, W * .6, -180), l(330, 0, W * .6, 0), l(330, 0, W * .6, 180)));
    add(pick('≶≷'), () => all(l(260, -150), R(260, 150)));
    add(pick('⋚⋛'), () => all(l(240, -250), bar(0), R(240, 250)));
    add(pick('⋖⋗'), () => all(l(400), mark(70 * m, 0)));
    add(pick('⋜⋝'), () => all(l(330, 60), bar(-200)));
    add(pick('≺≻'), () => flip([[[W / 2, -190], [W / 5, -170], [-W / 6, -80], [-W / 2, 0], [-W / 6, 80], [W / 5, 170], [W / 2, 190]].map(p => [...p, .5])], m, 1));
    const p = pick('≺≻');
    add(pick('≼≽'), () => all(g(p, W, 330, 0, -60), flip(pen([[W / 2, 250], [-W / 2, 130]]), m, 1)));
    add(pick('≾≿'), () => all(g(p, W, 320, 0, -80), tilde(190)));
    add(pick('⋞⋟'), () => all(g(p, W, 330, 0, 60), flip(pen([[W / 2, -250], [-W / 2, -130]]), m, 1)));
    const S = pick('⊂⊃');
    if (k) mirror('⊃', '⊂'); else add('⊂', () => g('C', 460, 400) || all(arc(200, 200, PI / 2, 1.5 * PI, -30), pen([[-30, -200], [230, -200]], [[-30, 200], [230, 200]])));
    add(pick('⊆⊇'), () => all(g(S, 460, 340, 0, -60), bar(210, 440)));
    add(pick('⋐⋑'), () => all(g(S, 500, 480), g(S, 330, 220, 70 * m)));
    add(pick('⊏⊐'), () => flip(pen([[220, -190], [-215, -195], [-220, 190], [220, 195]]), m, 1));
    const Q = pick('⊏⊐');
    add(pick('⊑⊒'), () => all(g(Q, 440, 330, 0, -60), bar(210, 440)));
    if (k) mirror('∋', '∈'); else add('∈', () => all(g('C', 420, 500) || arc(210, 250, .4 * PI, 1.6 * PI), bar(0, 340)));
    add(pick('⊲⊳'), () => flip(pen([[200, -210], [-220, 0], [200, 210], [200, -210]]), m, 1));
    add(pick('⊴⊵'), () => all(g(pick('⊲⊳'), 420, 340, 0, -60), bar(210, 420)));
    // 부정
    add(pick('≮≯'), () => no(l()));
    add(pick('≰≱'), () => no(c(L)));
    add(pick('≨≩'), () => all(l(300, -130), EQ(120, 90), pen([[50, 40], [-50, 260]])));
    add(pick('⋦⋧'), () => all(l(300, -110), tilde(150), pen([[60, 60], [-60, 270]])));
    add(pick('⊀⊁'), () => no(c(p)));
    add(pick('⋠⋡'), () => no(c(pick('≼≽'))));
    add(pick('⋨⋩'), () => all(g(p, W, 300, 0, -110), tilde(150), pen([[60, 60], [-60, 270]])));
    add(pick('∉∌'), () => no(g(pick('∈∋'), 420, 500)));
    add(pick('⊄⊅'), () => no(c(S)));
    add(pick('⊈⊉'), () => no(c(pick('⊆⊇'))));
    add(pick('⊊⊋'), () => all(c(pick('⊆⊇'), 0, -30), pen([[70, 110], [-70, 300]])));
    add(pick('⋢⋣'), () => no(c(pick('⊑⊒'))));
    add(pick('⋪⋫'), () => no(c(pick('⊲⊳'))));
    add(pick('⋬⋭'), () => no(c(pick('⊴⊵'))));
  }
  add('≠', () => no(EQ(0, 130)));
  for (const [a, b] of ['≢≡', '≁∼', '≄≃', '≇≅', '≉≈']) add(a, () => no(c(b)));
  add('∝', () => pen([[230, -120], [130, -90], [-20, 90], [-140, 120], [-220, 40], [-220, -50], [-140, -120], [-20, -80], [130, 100], [230, 120]]));
  add('∴', () => all(mark(0, -110), mark(-130, 110), mark(130, 110)));
  add('∵', () => all(mark(0, 110), mark(-130, -110), mark(130, -110)));
  add('∶', () => all(mark(0, -110), mark(0, 110)));
  add('∷', () => [-90, 90].flatMap(x => all(mark(x, -110), mark(x, 110))));
  add('∣', () => post(0));
  add('∥', () => all(post(-75, 700), post(75, 700)));
  add('⊢', () => all(post(-200, 560), bar(0, 400)));
  mirror('⊣', '⊢');
  add('⊨', () => all(post(-200, 560), bar(-60, 400), bar(60, 400)));
  add('⊩', () => all(post(-220, 560), post(-100, 560), move(bar(0, 330), 70, 0)));
  add('⊪', () => all(post(-240, 560), post(-140, 560), post(-40, 560), move(bar(0, 280), 105, 0)));
  add('⊫', () => all(post(-220, 560), post(-100, 560), move(bar(-60, 330), 70, 0), move(bar(60, 330), 70, 0)));
  for (const [a, b] of ['∤∣', '∦∥', '⊬⊢', '⊭⊨', '⊮⊩', '⊯⊫']) add(a, () => no(c(b)));

  // ---- 도형, 논리 ----
  add('∠', () => pen([[200, -230], [-220, 210], [230, 200]]), 220);
  add('∡', () => all(c('∠'), arc(230, 230, -.85, .12, -200, 190)), 220);
  add('∢', () => all(pen([[230, -210], [-220, 0], [230, 210]]), arc(280, 280, -.6, .6, -210)));
  add('∟', () => pen([[-200, -220], [-200, 210], [220, 210]]), 220);
  add('⊾', () => all(c('∟'), arc(230, 230, -PI / 2, 0, -200, 210)), 220);
  add('⊿', () => pen([[210, -230], [215, 220], [-230, 220], [210, -230]]), 260);
  add('⋕', () => g('#', 420, 560) || all(EQ(0, 200), post(-90, 560), post(90, 560)));
  add('∁', () => g('C', 330, 700) || arc(170, 350, .3 * PI, 1.7 * PI), 320);
  add('∅', () => all(ring(480), pen([[210, -330], [-210, 330]])), 300);
  add('∀', () => flip(g('A', 480, 620), 1, -1), 320);
  add('∃', () => flip(g('E', 400, 620), -1, 1), 320);
  add('∄', () => no(c('∃')), 320);
  add('∇', () => pen([[-260, -285], [260, -290], [0, 285], [-255, -280]]), 300);
  add('∂', () => pen([[-150, -270], [-20, -330], [110, -240], [170, -20], [130, 210], [0, 310], [-140, 250], [-170, 110], [-90, -10], [40, -20], [150, 60]]), 320);
  add('∞', () => pen([[0, 0], [100, -110], [200, -130], [280, -40], [270, 70], [180, 130], [90, 90], [0, 0], [-100, -110], [-200, -130], [-280, -40], [-270, 70], [-180, 130], [-90, 90], [0, 0]]));
  add('⋯', () => all(...[-1, 0, 1].map(k => mark(k * 260, 0))));
  add('⋮', () => all(...[-1, 0, 1].map(k => mark(0, k * 260))));
  add('⋱', () => all(...[-1, 0, 1].map(k => mark(k * 240, k * 240))));
  mirror('⋰', '⋱');
  add('′', () => pen([[45, -110], [-35, 110]]), 560);
  add('″', () => all(c('′', -60), c('′', 60)), 560);
  add('‴', () => all(c('′', -120), c('′'), c('′', 120)), 560);

  // ---- 화살표 ----
  const shaft = (w = 700, y = 0) => bar(y, w), head = (x, k = 1, y = 0) => GT(230 * k, y, 150 * k, x), back = (x, k = 1, y = 0) => flip(head(-x, k, y), -1, 1);
  const up = (to, from) => add(to, () => turn(c(from), -PI / 2), 300), down = (to, from) => add(to, () => turn(c(from), PI / 2), 300);
  add('→', () => all(shaft(), head(280)));
  mirror('←', '→');
  add('↔', () => all(shaft(800), head(330), back(-330)));
  add('⇒', () => all(shaft(640, -60), shaft(640, 60), head(310, 1.4)));
  mirror('⇐', '⇒');
  add('⇔', () => all(shaft(660, -60), shaft(660, 60), head(350, 1.4), back(-350, 1.4)));
  for (const [a, b, r] of ['↑↓→', '⇑⇓⇒']) { up(a, r); down(b, r); }
  up('↕', '↔');
  up('⇕', '⇔');
  for (const [ch, a] of [['↗', -.75], ['↖', -2.35], ['↘', .75], ['↙', 2.35]]) add(ch, () => turn(c('→'), a), 300);
  add('↦', () => all(c('→'), post(-350, 200)));
  mirror('↤', '↦');
  add('↪', () => all(c('→'), arc(80, 75, PI / 2, 1.5 * PI, -350, -75)));
  mirror('↩', '↪');
  add('⇀', () => all(shaft(), pen([[350, 0], [210, -120]])));
  mirror('⇁', '⇀', 1, -1);
  mirror('↼', '⇀');
  mirror('↽', '⇁');
  const two = (a, b) => all(c(a, 0, -90), c(b, 0, 90));
  for (const [ch, a, b] of ['⇌⇀↽', '⇋↼⇁', '⇄→←', '⇆←→', '⇇←←', '⇉→→']) add(ch, () => two(a, b));
  up('⇈', '⇉');
  down('⇊', '⇉');
  up('↿', '⇀');
  up('↾', '⇁');
  down('⇂', '⇀');
  down('⇃', '⇁');
  add('↠', () => all(c('→'), head(170)));
  mirror('↞', '↠');
  add('↣', () => all(c('→'), GT(230, 0, 120, -390)));
  mirror('↢', '↣');
  add('↬', () => all(c('→'), arc(65, 75, PI / 2, 2.5 * PI, -200, -75)));
  mirror('↫', '↬');
  add('⇛', () => all(shaft(600, -95), shaft(700), shaft(600, 95), head(310, 1.7)));
  mirror('⇚', '⇛');
  add('↱', () => pen([[-180, 280], [-180, -170], [190, -170]], [[90, -260], [190, -170], [90, -80]]), 300);
  mirror('↰', '↱');
  mirror('↳', '↱', 1, -1);
  mirror('↲', '↰', 1, -1);
  add('↷', () => all(arc(230, 230, PI, 2 * PI, 0, 60), pen([[140, -20], [230, 80], [310, -30]])));
  mirror('↶', '↷');
  add('↻', () => all(arc(240, 240, -.7, 1.55 * PI - .5), pen([[-10, -330], [70, -225], [-50, -150]])));
  mirror('↺', '↻');
  add('↝', () => all(pen([[-350, 0], [-270, -60], [-170, 60], [-70, -60], [30, 60], [130, 0], [340, 0]]), head(280)));
  mirror('↜', '↝');
  add('⇝', () => all(pen([[-350, 0], [-280, -70], [-210, 70], [-140, -70], [-70, 70], [0, 0], [340, 0]]), head(280)));
  mirror('⇜', '⇝');
  add('↭', () => all(pen([[-390, 0], [-200, 0], [-130, -70], [-50, 70], [50, -70], [130, 70], [200, 0], [390, 0]]), head(330), back(-330)));
  add('⇢', () => all(bar(0, 130, -290), bar(0, 130, -80), bar(0, 180, 160), head(280)));
  mirror('⇠', '⇢');
  add('⊸', () => all(ring(150, 280), bar(0, 540, -65)));
  for (const [a, b] of ['↛→', '↮↔', '⇏⇒', '⇎⇔']) add(a, () => no(c(b)));
  mirror('↚', '↛');
  mirror('⇍', '⇏');

  // ---- 큰 기호와 괄호 ----
  add('√', () => pen([[-230, 60], [-150, 10], [-40, 330], [190, -430]]), 330);
  add('∑', () => pen([[260, -330], [250, -420], [-240, -410], [60, 0], [-260, 400], [260, 410], [280, 320]]));
  add('∏', () => pen([[-300, -410], [300, -420]], [[-190, -410], [-200, 420]], [[190, -415], [200, 410]]));
  mirror('∐', '∏', 1, -1);
  add('∫', () => pen([[180, -430], [120, -500], [50, -470], [15, -350], [-15, 350], [-50, 470], [-120, 500], [-180, 430]]));
  const ints = n => { const d = Math.max(.5 * wide(ink.get('∫')), 170); return range(n).flatMap(i => c('∫', (i - (n - 1) / 2) * d)); };
  add('∬', () => ints(2));
  add('∭', () => ints(3));
  add('∮', () => all(c('∫'), ring(240)));
  add('∯', () => all(ints(2), fit(ROUND, 430, 260)));
  add('∰', () => all(ints(3), fit(ROUND, 600, 280)));
  for (const [ch, from] of ['⋀∧', '⋁∨', '⋂∩', '⋃∪', '⨀⊙', '⨁⊕', '⨂⊗', '⨄⊎', '⨅⊓', '⨆⊔']) add(ch, () => fit(ink.get(from), 620, 760));
  add('⨃', () => all(g('∪', 620, 760), mark(0, -40)));
  for (const [ch, l] of [['⟨', '<'], ['⟩', '>']]) add(ch, () => g(l, 190, 800) || flip(pen([[95, -400], [-95, 0], [95, 400]]), l === '<' ? 1 : -1, 1));
  for (const [open, a, b, e, m] of [['[', '⌊', '⌈', '⟦', 1], [']', '⌋', '⌉', '⟧', -1]]) {
    const stem = [[-70, -400], [-75, 400]];
    add(a, () => flip(pen([...stem, [90, 395]]), m, 1));
    add(b, () => flip(pen([[90, -400], ...stem]), m, 1));
    add(e, () => all(g(open, 210, 800) || flip(pen([[105, -400], [-105, -400], [-105, 400], [105, 400]]), m, 1), post(0, 780)));
  }
  add('‖', () => all(post(-75, 800), post(75, 800)));
  add('∛', () => all(c('√'), g('3', 120, 190, -220, -170)), 330);
  add('∜', () => all(c('√'), g('4', 120, 190, -220, -170)), 330);

  // ---- 일반 기호 ----
  add('°', () => ring(170), 560);
  add('℃', () => ink.has('C') && all(move(ring(150), -300, -560), c('C', 30, -320)), null);
  add('℉', () => ink.has('F') && all(move(ring(150), -270, -560), c('F', 30, -320)), null);
  const over = (ch, f) => () => { const q = c(ch); return q && all(q, f()); };
  add('₩', over('W', () => EQ(0, 130, 620)), 320);
  add('€', over('C', () => EQ(0, 120, 400).map(s => s.map(p => [p[0] - 70, p[1], p[2]]))), 320);
  add('¥', over('Y', () => EQ(110, 110, 330)), 320);
  add('£', () => pen([[190, -230], [90, -320], [-40, -290], [-90, -170], [-60, 100], [-90, 260], [-200, 310], [210, 310]], [[-200, 10], [90, 10]]), 320);
  add('¢', over('c', () => post(0, 560)), xh / 2);
  add('○', () => ring(620), 320);
  add('◯', () => ring(800), 320);
  add('◎', () => all(ring(620), ring(330)), 320);
  const disk = r => range(20).map(k => [r * Math.cos(k * PI / 10), r * Math.sin(k * PI / 10)]);
  add('●', () => solid(disk(300)), 320);
  add('•', () => solid(disk(95)), 320);
  const SQ = [[-280, -280], [280, -280], [280, 280], [-280, 280]], TR = [[0, -300], [320, 260], [-320, 260]], DI = [[0, -340], [270, 0], [0, 340], [-270, 0]];
  const ST = range(10).map(k => [(k % 2 ? 145 : 350) * Math.sin(k * PI / 5), -(k % 2 ? 145 : 350) * Math.cos(k * PI / 5)]);
  const HE = range(24).map(k => { const t = k * PI / 12; return [19 * 16 * Math.sin(t) ** 3, -19 * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))]; });
  const close = p => pen([...p, p[0]]), inv = p => p.map(([x, y]) => [x, -y]);
  for (const [a, b, p] of [['□', '■', SQ], ['△', '▲', TR], ['▽', '▼', inv(TR)], ['◇', '◆', DI], ['☆', '★', ST], ['♡', '♥', HE]]) { add(a, () => close(p), 320); add(b, () => solid(p), 320); }
  add('♦', () => solid(DI.map(([x, y]) => [x * .85, y])), 320);
  add('♠', () => all(solid(HE.map(([x, y]) => [x, -y - 60])), pen([[0, 120], [-70, 320], [70, 320], [0, 120]])), 320);
  add('♣', () => all(...[[0, -170], [-160, 60], [160, 60]].map(([x, y]) => solid(disk(140).map(p => [p[0] + x, p[1] + y]))), pen([[0, 0], [-70, 320], [70, 320], [0, 0]])), 320);
  add('※', () => all(X(560), mark(0, -240), mark(0, 240), mark(-240, 0), mark(240, 0)), 320);
  add('✓', () => pen([[-230, 0], [-90, 230], [260, -300]]), 320);
  add('✔', () => all(c('✓'), c('✓', 22, 0)), 320);
  add('✗', () => pen([[-220, -270], [230, 280]], [[240, -290], [-230, 270]]), 320);
  add('✕', () => X(520), 320);
  const note = (x, y) => solid(disk(1).map(p => [p[0] * 105 + x, p[1] * 75 + y]));
  add('♩', () => all(note(-60, 260), pen([[42, 250], [42, -330]])), 320);
  add('♪', () => all(note(-60, 260), pen([[42, 250], [42, -330], [150, -190], [140, -60]])), 320);
  add('♫', () => all(note(-230, 260), note(170, 230), pen([[-128, 250], [-128, -290], [272, -330], [272, 220]])), 320);
  add('♬', () => all(c('♫'), pen([[-128, -190], [272, -230]])), 320);
  add('©', () => all(ring(700), g('C', 260, 320)), 320);
  add('®', () => all(ring(700), g('R', 250, 320)), 320);
  add('™', () => { const t = text('TM', .5, 40); return t && move(t, 0, -330); }, null);
  add('№', () => { const q = text('N', 1), o = ink.get('o'); return q && o && all(q, fit(o, 170, 200, wide(q) / 2 + 160, -330), pen([[wide(q) / 2 + 70, -150], [wide(q) / 2 + 250, -150]])); }, null);
  add('§', () => { const s = g('S', 300, 420); return s && all(move(s, 0, -150), move(s, 0, 150)); }, 300);
  add('¶', () => pen([[190, -340], [-60, -340], [-190, -230], [-180, -90], [-60, 0], [20, 0]], [[20, -340], [20, 340]], [[140, -340], [140, 340]]), 300);
  add('†', () => all(post(0, 760), bar(-190, 340)), 300);
  add('‡', () => all(post(0, 760), bar(-190, 340), bar(190, 340)), 300);
  add('‰', () => { const q = c('%'); return q && all(q, ring(170, wide(q) / 2 + 130, high(q) / 2 - 90)); }, 320);
  for (const [ch, from] of ['ªa', 'ºo']) add(ch, () => { const q = g(from, 220, 260); return q && all(q, bar(210, 230)); }, 480);
  add('¿', () => turn(c('?'), PI), 200);
  add('¡', () => turn(c('!'), PI), 200);
  for (const [one, dbl, f] of [['‹', '«', LT], ['›', '»', GT]]) { add(one, () => f(300, 0, 170), 230); add(dbl, () => all(f(300, 0, 170, -95), f(300, 0, 170, 95)), 230); }
  for (const [a, b, f] of [['〈', '《', LT], ['〉', '》', GT]]) { add(a, () => f(800, 0, 210), 320); add(b, () => all(f(800, 0, 190, -85), f(800, 0, 190, 85)), 320); }
  add('「', () => pen([[130, -400], [-110, -400], [-115, 150]]), 400);
  mirror('」', '「', -1, -1);
  if (made.includes('」')) ink.set('」', move(ink.get('」'), 0, axis - 230));
  add('『', () => pen([[150, -400], [-140, -400], [-145, 150], [-45, 150], [-40, -300], [150, -300], [150, -400]]), 400);
  mirror('』', '『', -1, -1);
  if (made.includes('』')) ink.set('』', move(ink.get('』'), 0, axis - 230));
  add('【', () => solid([[120, -400], [-120, -400], [-120, 400], [120, 400], [0, 200], [-30, 0], [0, -200]]), 320);
  mirror('】', '【');
  if (made.includes('】')) ink.set('】', move(ink.get('】'), 0, axis - 320));
  add('〔', () => pen([[110, -400], [-80, -280], [-85, 280], [110, 400]]), 320);
  mirror('〕', '〔');
  if (made.includes('〕')) ink.set('〕', move(ink.get('〕'), 0, axis - 320));

  // ---- 라틴 문자 ----
  const less = ch => {                                          // 점을 뗀 i, j
    const q = ink.get(ch);
    if (!q || q.length < 2) return q || null;
    const d = q.reduce((a, b) => bbox(b)[3] < bbox(a)[3] ? b : a);
    return q.filter(s => s !== d);
  };
  add('ı', () => less('i'), null);
  add('ȷ', () => less('j'), null);
  const join = (a, b) => { const p = ink.get(a), q = ink.get(b); return p && q && (r => move(r, -(bbox(...r)[0] + bbox(...r)[2]) / 2, 0))([...move(p, -bbox(...p)[2] + 25, 0), ...move(q, -bbox(...q)[0], 0)]); };
  for (const [ch, a, b] of ['æae', 'Æ' + 'AE', 'œoe', 'ŒOE']) add(ch, () => join(a, b), null);
  const cross = (ch, f) => () => { const q = ink.get(ch); return q && all(q, f(bbox(...q))); }, tilt = b => pen([[b[2] + 30, b[1] - 40], [b[0] - 30, b[3] + 40]]);
  add('ø', cross('o', tilt), null);
  add('Ø', cross('O', tilt), null);
  add('ł', cross('l', b => pen([[b[2] + 80, (b[1] + b[3]) / 2 - 90], [b[0] - 80, (b[1] + b[3]) / 2 + 30]])), null);
  add('Ł', cross('L', b => pen([[b[0] + 170, (b[1] + b[3]) / 2 - 110], [b[0] - 90, (b[1] + b[3]) / 2 + 40]])), null);
  add('đ', cross('d', b => pen([[b[2] - 170, b[1] + 130], [b[2] + 70, b[1] + 130]])), null);
  add('Đ', cross('D', b => pen([[b[0] - 90, (b[1] + b[3]) / 2], [b[0] + 170, (b[1] + b[3]) / 2]])), null);
  add('ß', () => pen([[-150, 0], [-155, -500], [-80, -640], [60, -640], [120, -530], [20, -370], [150, -230], [150, -80], [40, 0], [-50, -30]]), null);
  const tick = (x = 0) => pen([[x + 55, -65], [x - 45, 65]]), MARKS = {
    '\u0300': () => flip(tick(), -1, 1), '\u0301': () => tick(), '\u0302': () => g('^', 230, 120) || pen([[-115, 60], [0, -60], [115, 60]]), '\u0303': () => tilde(0, 260),
    '\u0304': () => bar(0, 260), '\u0306': () => arc(115, 80, PI, 0, 0, -40), '\u0307': () => mark(0, 0), '\u0308': () => all(mark(-85, 0), mark(85, 0)),
    '\u030A': () => ring(140), '\u030B': () => all(tick(-65), tick(65)), '\u030C': () => flip(MARKS['\u0302'](), 1, -1), '\u0309': () => pen([[-50, -60], [30, -70], [50, -20], [0, 20], [0, 60]]),
    '\u0323': () => mark(0, 0), '\u0327': () => pen([[10, -70], [0, -10], [60, 30], [10, 75], [-60, 60]]), '\u0328': () => pen([[30, -70], [-40, 10], [0, 70], [70, 55]]) };
  for (const [from, to] of [[0xC0, 0x17F], [0x1CD, 0x1DC], [0x1E00, 0x1EF9]]) for (let i = from; i <= to; i++) {
    const ch = String.fromCharCode(i), [base, ...marks] = [...ch.normalize('NFD')];
    if (!marks.length || !marks.every(m => MARKS[m])) continue;
    add(ch, () => {
      const above = marks.some(m => !'\u0323\u0327\u0328'.includes(m)), q = 'ij'.includes(base) && above ? less(base) : ink.get(base);
      if (!q) return null;
      const b = bbox(...q), mid = (b[0] + b[2]) / 2, out = [...q];
      let top = b[1] - 60;
      for (const m of marks) {
        const s = MARKS[m](), t = bbox(...s);
        if ('\u0323\u0327\u0328'.includes(m)) out.push(...move(s, mid, Math.max(b[3], 0) - t[1] + (m === '\u0323' ? 90 : 0)));
        else { out.push(...move(s, mid, top - t[3])); top -= t[3] - t[1] + 60; }
      }
      return out;
    }, null);
  }

  // ---- 묶음 글자 ----
  const inside = (s, room) => { const t = text(s, .55, 35); return t && (b => { const k = Math.min(1, room / Math.max(b[2] - b[0], 1)); return fit(t, (b[2] - b[0]) * k, (b[3] - b[1]) * k); })(bbox(...t)); };
  const circled = (code, s) => add(String.fromCharCode(code), () => all(ring(760), inside(s, 440)), 320);
  range(20).forEach(i => circled(0x2460 + i, String(i + 1)));
  circled(0x24EA, '0');
  range(26).forEach(i => { circled(0x24B6 + i, String.fromCharCode(65 + i)); circled(0x24D0 + i, String.fromCharCode(97 + i)); });
  const word = (ch, s, gap = 60) => add(ch, () => text(s, 1, gap), null);
  range(20).forEach(i => add(String.fromCharCode(0x2474 + i), () => text(`(${i + 1})`, .85, 45), null));
  'I II III IV V VI VII VIII IX X XI XII'.split(' ').forEach((s, i) => { word(String.fromCharCode(0x2160 + i), s); word(String.fromCharCode(0x2170 + i), s.toLowerCase()); });
  for (const [ch, s] of Object.entries({ '㎜': 'mm', '㎝': 'cm', '㎞': 'km', '㎎': 'mg', '㎏': 'kg', '㏄': 'cc', '㎖': 'ml', '㎾': 'kW', '㎐': 'Hz', '㏈': 'dB', '㏊': 'ha', '℡': 'TEL' })) word(ch, s, 45);
  for (const [ch, s, n] of ['㎟|mm|2', '㎠|cm|2', '㎡|m|2', '㎢|km|2', '㎣|mm|3', '㎤|cm|3', '㎥|m|3'].map(v => v.split('|'))) add(ch, () => {
    const t = text(s, 1, 45), d = ink.get(n);
    return t && d && all(t, fit(d, wide(d) * .5, high(d) * .5, wide(t) / 2 + 60 + wide(d) * .25, -520));
  }, null);
  for (const [ch, a, b] of ['½12', '⅓13', '⅔23', '¼14', '¾34', '⅕15', '⅛18']) add(ch, () => {
    const p = ink.get(a), q = ink.get(b);
    return p && q && all(fit(p, wide(p) * .52, high(p) * .52, -190, -490), pen([[200, -650], [-200, 10]]), fit(q, wide(q) * .52, high(q) * .52, 200, -150));
  }, null);
  return made;
}
/** 겹줄 글자(ℝ, 𝔸, 𝟙)를 조금 옆에 한 번 더 써서 만든다. */
export function doubled(ink) {
  const odd = { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' };
  for (const [from, n, to] of [[65, 26, 0x1D538], [97, 26, 0x1D552], [48, 10, 0x1D7D8]]) for (const i of range(n)) {
    const c = String.fromCharCode(from + i), t = odd[c] || String.fromCodePoint(to + i);
    if (ink.has(c) && !ink.has(t)) ink.set(t, [...ink.get(c), ...move(ink.get(c), 85, 0)]);
  }
}
