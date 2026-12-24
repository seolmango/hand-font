// 확인을 마친 줄 -> 자모 조각 -> 어떤 글자든 조합. 좌표는 폰트 단위(UPM 1000, y는 위로).
import { GROUP_OF, LOOSE, layout, shapes, split } from './hangul.js';
import { bbox, fitLine, median, pct, simplify } from './split.js';
import { compose, gridCells, inkOf, measure } from './symbols.js';

const HANGUL_H = 860, HANGUL_MID = 340, HPX = 170;
const clip = (v, a, b) => Math.min(b, Math.max(a, v));
const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
const sd = a => { const m = mean(a); return Math.sqrt(mean(a.map(v => (v - m) ** 2))); };
const SMALL = '0123456789+-=()ni', SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱ', SUB = '₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₙᵢ';
export const DEFAULT_STYLE = { wobble: .03, gap: .09, gap_sd: .03, word_gap: .38 };

// ---- 획 -> 윤곽선 ----
/** 둥근 펜으로 그린 그림. 화소 값은 펜이 덮은 정도(0..1). */
function draw(strokes, f, x0, y0, W, H, w) {
  const im = new Float32Array(W * H), rad = p => Math.max(.5, w * clip(.72 + .56 * p, .7, 1.3) / 2);
  for (const q of strokes) for (let i = q.length > 1 ? 1 : 0; i < q.length; i++) {
    const a = q[Math.max(0, i - 1)], b = q[i], ax = (a[0] - x0) * f, ay = (a[1] - y0) * f, dx = (b[0] - a[0]) * f, dy = (b[1] - a[1]) * f;
    const r = (rad(a[2]) + rad(b[2])) / 2, l2 = dx * dx + dy * dy, R = r + 1;
    const u0 = Math.max(0, Math.floor(Math.min(ax, ax + dx) - R)), u1 = Math.min(W - 1, Math.ceil(Math.max(ax, ax + dx) + R));
    const v0 = Math.max(0, Math.floor(Math.min(ay, ay + dy) - R)), v1 = Math.min(H - 1, Math.ceil(Math.max(ay, ay + dy) + R));
    for (let v = v0; v <= v1; v++) for (let u = u0; u <= u1; u++) {
      const px = u - ax, py = v - ay, t = l2 ? clip((px * dx + py * dy) / l2, 0, 1) : 0;
      const c = clip(r + .5 - Math.hypot(px - t * dx, py - t * dy), 0, 1), k = v * W + u;
      if (c > im[k]) im[k] = c;
    }
  }
  return im;
}
/** 꼭짓점이 살짝 둥글도록 번지게 한다. */
function blur(im, W, H) {
  const t = new Float32Array(W * H), out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 1; x < W - 1; x++) { const k = y * W + x; t[k] = (im[k - 1] + 2 * im[k] + im[k + 1]) / 4; }
  for (let y = 1; y < H - 1; y++) for (let x = 0; x < W; x++) { const k = y * W + x; out[k] = (t[k - W] + 2 * t[k] + t[k + W]) / 4; }
  return out;
}
/** 값이 .5인 등고선. 잉크가 늘 같은 쪽에 있어 바깥 선과 구멍의 방향이 저절로 반대가 된다. */
function contours(im, W, H) {
  const next = new Map(), at = new Map();
  // 변의 번호: 가로변 2k, 세로변 2k+1 (k는 왼쪽 위 화소)
  const point = e => {
    let p = at.get(e);
    if (!p) {
      const k = e >> 1, x = k % W, y = (k - x) / W, a = im[k], b = im[e & 1 ? k + W : k + 1], t = (.5 - a) / (b - a);
      at.set(e, p = e & 1 ? [x, y + t] : [x + t, y]);
    }
    return p;
  };
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
    const k = y * W + x, a = im[k] > .5, b = im[k + 1] > .5, c = im[k + W + 1] > .5, d = im[k + W] > .5;
    const n = a + 2 * b + 4 * c + 8 * d;
    if (!n || n === 15) continue;
    const T = 2 * k, R = 2 * (k + 1) + 1, B = 2 * (k + W), L = 2 * k + 1, go = (p, q) => next.set(p, q);
    // 나아가는 방향의 오른쪽(화면 기준)이 잉크
    if (n === 1) go(T, L); else if (n === 2) go(R, T); else if (n === 4) go(B, R); else if (n === 8) go(L, B);
    else if (n === 3) go(R, L); else if (n === 6) go(B, T); else if (n === 12) go(L, R); else if (n === 9) go(T, B);
    else if (n === 14) go(L, T); else if (n === 13) go(T, R); else if (n === 11) go(R, B); else if (n === 7) go(B, L);
    else if (n === 5) { go(T, L); go(B, R); } else { go(R, T); go(L, B); }
  }
  const out = [];
  while (next.size) {
    const [s] = next.keys(), c = [];
    let e = s;
    while (next.has(e)) { c.push(point(e)); const t = next.get(e); next.delete(e); e = t; }
    out.push(c);
  }
  return out;
}
const area = c => { let s = 0; for (let i = 0; i < c.length; i++) { const p = c[i], q = c[(i + 1) % c.length]; s += p[0] * q[1] - q[0] * p[1]; } return s / 2; };
/** 닫힌 선을 단순하게. 남은 점은 모두 2차 곡선의 조절점이라 부드럽게 이어진다. */
function reduce(c, eps) {
  let far = 0, m = -1;
  c.forEach((p, i) => { const d = Math.hypot(p[0] - c[0][0], p[1] - c[0][1]); if (d > m) { m = d; far = i; } });
  const a = c.slice(0, far + 1), b = [...c.slice(far), c[0]];
  return [...simplify(a, eps).map(i => a[i]).slice(0, -1), ...simplify(b, eps).map(i => b[i]).slice(0, -1)];
}
/** 획 묶음 -> 폰트 단위 윤곽선. (cx, base)가 원점, s는 화소당 폰트 단위. */
export function outline(strokes, f, pen, cx, oy, s) {
  const b = bbox(...strokes), pad = (pen * .7 + 4) / f, x0 = b[0] - pad, y0 = b[1] - pad;
  const W = Math.ceil((b[2] + pad - x0) * f) + 1, H = Math.ceil((b[3] + pad - y0) * f) + 1;
  const im = blur(draw(strokes, f, x0, y0, W, H, pen), W, H), out = [];
  for (const c of contours(im, W, H)) {
    const a = area(c);
    if (Math.abs(a) < 5) continue;
    const q = reduce(c, .28);
    if (q.length > 2) out.push(q.map(([x, y]) => [((x / f + x0) - cx) * f * s, (oy - (y / f + y0)) * f * s]));
  }
  // TrueType은 바깥 선이 시계 방향이다. 가장 큰 선이 바깥이므로 그 방향으로 전체를 맞춘다.
  if (out.length && area(out.reduce((p, q) => Math.abs(area(q)) > Math.abs(area(p)) ? q : p)) > 0) for (const q of out) q.reverse();
  return out;
}

/** 확인을 마친 줄들 -> {letters: [{sid, ch, parts: {역할: 윤곽선}}], words: Map, style}. width: 펜 굵기(1/1000 em) */
export function collect(lines, width) {
  const rows = [], hs = [], letters = [], words = new Map(), gaps = [], spaces = [], wob = [];
  for (const ln of lines) if (ln.kind === 'line') {
    const syl = new Map();
    ln.atoms.forEach((q, n) => { const l = ln.lab[n]; if (!l) return; if (!syl.has(l[0])) syl.set(l[0], {}); (syl.get(l[0])[l[1]] ??= []).push(q); });
    const box = new Map([...syl].map(([k, v]) => [k, bbox(...Object.values(v).flat())]));
    rows.push([ln, syl, box]);
    for (const b of box.values()) hs.push(b[3] - b[1]);
  }
  const Hh = hs.length ? Math.max(4, median(hs)) : 60, f = HPX / Hh, s = HANGUL_H / HPX, pen = width / s, em = Hh / (HANGUL_H / 1000);
  for (const [ln, syl, box] of rows) {
    const chars = [...ln.text].filter(c => c !== ' '), ks = [...box.keys()].filter(k => k < chars.length).sort((a, b) => a - b);
    const cx = ks.map(k => (box.get(k)[0] + box.get(k)[2]) / 2), cy = ks.map(k => (box.get(k)[1] + box.get(k)[3]) / 2);
    if (!ks.length) continue;
    const [sl, ic] = ks.length > 3 ? fitLine(cx, cy) : [0, median(cy)], mids = new Map(ks.map((k, i) => [k, sl * cx[i] + ic]));
    // 높낮이 버릇은 절반쯤만 남긴다
    ks.forEach((k, i) => {
      const y = mids.get(k) + .5 * (cy[i] - mids.get(k)) + HANGUL_MID / s / f, parts = {};
      for (const [r, qs] of Object.entries(syl.get(k))) parts[r] = outline(qs, f, pen, cx[i], y, s);
      letters.push({ sid: `${ln.id}:${k}`, ch: chars[k], parts });
    });
    if (ks.length > 3) wob.push(1.4826 * median(cy.map((y, i) => Math.abs(y - sl * cx[i] - ic))) / em);
    const ends = new Set();
    let n = -1;
    for (const c of ln.text) if (c === ' ') ends.add(n); else n++;
    for (const k of ks) if (box.has(k + 1)) (ends.has(k) ? spaces : gaps).push((box.get(k + 1)[0] - box.get(k)[2]) / em);
    // 한 획이 두 글자에 걸치면 이어 쓴 것
    const touch = new Map(), joined = new Set();
    ln.lab.forEach((l, i) => { if (!l) return; if (!touch.has(ln.src[i])) touch.set(ln.src[i], new Set()); touch.get(ln.src[i]).add(l[0]); });
    for (const t of touch.values()) for (const k of t) if (t.has(k + 1) && !ends.has(k)) joined.add(k);
    for (let k = 0; k < chars.length;) {
      let e = k;
      while (joined.has(e)) e++;
      const w = chars.slice(k, e + 1).join(''), run = Array.from({ length: e - k + 1 }, (_, i) => k + i);
      if (e > k && e - k < 4 && run.every(t => syl.has(t)) && !words.has(w)) {
        const qs = run.flatMap(t => Object.values(syl.get(t)).flat()), b = bbox(...qs);
        const m = mean(run.map(t => mids.get(t))), c = mean(run.map(t => (box.get(t)[1] + box.get(t)[3]) / 2));
        words.set(w, outline(qs, f, pen, (b[0] + b[2]) / 2, m + .5 * (c - m) + HANGUL_MID / s / f, s));
      }
      k = e + 1;
    }
  }
  const got = gridCells(lines), { cells, cap } = got;
  for (const [ln, k, ch, qs, b] of cells) {
    const [, y, , h] = ln.cells[k], cx = (b[0] + b[2]) / 2;
    if (LOOSE.includes(ch)) {
      const t = Math.max(b[3] - b[1], .6 * (b[2] - b[0]), 4), g = HPX / t, z = 600 / HPX;
      letters.push({ sid: `${ln.id}:${k}`, ch, parts: { 1: outline(qs, g, width / z, cx, (b[1] + b[3]) / 2 + HANGUL_MID / z / g, z) } });
    } else {
      const g = HPX / Math.max(cap * h, 4), z = 640 / HPX;
      letters.push({ sid: `${ln.id}:${k}`, ch, parts: { 1: outline(qs, g, width / z, cx, y + .72 * h, z) } });
      // 위첨자와 아래첨자는 따로 쓰지 않고, 쓴 글자를 줄여서 만든다. 획이 너무 가늘어지지 않게 펜은 덜 줄인다.
      const n = SMALL.indexOf(ch), t = z * .58;
      if (n >= 0) for (const [set, up] of [[SUP, 330], [SUB, -130]]) if ([...set][n] !== ' ')
        letters.push({ sid: `${ln.id}:${k}${up}`, ch: [...set][n], parts: { 1: outline(qs, g, width * .8 / t, cx, y + .72 * h + up / t / g, t) } });
    }
  }
  // 영문과 숫자를 어지간히 쓴 뒤에는 안 쓴 기호를 그 글씨로 짜 맞춘다
  if (cells.length > 60) {
    const ink = inkOf(got), z = 640 / HPX;
    for (const ch of compose(ink, measure(ink))) letters.push({ sid: 'auto:' + ch, ch, parts: { 1: outline(ink.get(ch), 1 / z, width / z, 0, 0, z) } });
  }
  const style = rows.length >= 3 && gaps.length && spaces.length ? {
    wobble: clip(wob.length ? mean(wob) : .03, .005, .1), gap: clip(median(gaps), -.05, .22),
    gap_sd: clip(sd(gaps) * .6, .01, .09), word_gap: clip(median(spaces), .25, .9),
  } : null;
  return { letters, words, style };
}

// ---- 자모 상자 ----
const GRID = 10, GX = -900, GY = -600, GN = 180;
function dense(cs, step = 24) {
  const out = [];
  for (const c of cs) for (let i = 0; i < c.length; i++) {
    const p = c[i], q = c[(i + 1) % c.length], dx = q[0] - p[0], dy = q[1] - p[1], n = Math.floor(Math.hypot(dx, dy) / step) + 1;
    for (let k = 0; k < n; k++) out.push(p[0] + dx * k / n, p[1] + dy * k / n);
  }
  return Float64Array.from(out);
}
/** 0인 칸까지의 거리(3x3 근사) */
function chamfer(d) {
  const N = GN, A = .955 * GRID, B = 1.3693 * GRID;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const k = y * N + x;
    let v = d[k];
    if (x) v = Math.min(v, d[k - 1] + A);
    if (y) { v = Math.min(v, d[k - N] + A); if (x) v = Math.min(v, d[k - N - 1] + B); if (x < N - 1) v = Math.min(v, d[k - N + 1] + B); }
    d[k] = v;
  }
  for (let y = N - 1; y >= 0; y--) for (let x = N - 1; x >= 0; x--) {
    const k = y * N + x;
    let v = d[k];
    if (x < N - 1) v = Math.min(v, d[k + 1] + A);
    if (y < N - 1) { v = Math.min(v, d[k + N] + A); if (x < N - 1) v = Math.min(v, d[k + N + 1] + B); if (x) v = Math.min(v, d[k + N - 1] + B); }
    d[k] = v;
  }
  return d;
}
export class Piece {
  /** contours는 조각 중심이 원점, center는 글자 안에서의 원래 위치 */
  constructor(contours, center, size, more = {}) { Object.assign(this, { contours, center, size, odd: 0, extra: 0 }, more); }
  static from(cs, more) {
    if (!cs.length) return null;
    const b = bbox(...cs), c = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
    return new Piece(cs.map(q => q.map(p => [p[0] - c[0], p[1] - c[1]])), c, [b[2] - b[0], b[3] - b[1]], more);
  }
  get pts() { return this._pts ??= dense(this.contours); }
  /** 조각까지의 거리(안쪽은 음수). 서로 겹치지 않게 놓을 때 쓴다. */
  get sdf() {
    if (this._sdf) return this._sdf;
    const N = GN, on = new Uint8Array(N * N), cs = this.contours.map(c => c.map(p => [(p[0] - GX) / GRID, (p[1] - GY) / GRID]));
    for (let y = 0; y < N; y++) {
      const xs = [];
      for (const c of cs) for (let i = 0; i < c.length; i++) {
        const p = c[i], q = c[(i + 1) % c.length];
        if (p[1] <= y !== q[1] <= y) xs.push(p[0] + (y - p[1]) / (q[1] - p[1]) * (q[0] - p[0]));
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) for (let x = Math.max(0, Math.ceil(xs[i])); x <= Math.min(N - 1, xs[i + 1]); x++) on[y * N + x] = 1;
    }
    for (let i = 0, p = this.pts; i < p.length; i += 2) {         // 얇은 획도 빠지지 않게 둘레를 칠한다
      const x = Math.round((p[i] - GX) / GRID), y = Math.round((p[i + 1] - GY) / GRID);
      if (x >= 0 && y >= 0 && x < N && y < N) on[y * N + x] = 1;
    }
    const a = new Float32Array(N * N), b = new Float32Array(N * N), out = new Int16Array(N * N);
    for (let i = 0; i < a.length; i++) if (on[i]) b[i] = 1e6; else a[i] = 1e6;
    chamfer(a);
    chamfer(b);
    for (let i = 0; i < a.length; i++) out[i] = clip(Math.round(a[i] - b[i]), -30000, 30000);
    return this._sdf = out;
  }
}
class Placed {
  constructor(piece, pos, scale = [1, 1]) { this.piece = piece; this.pos = [...pos]; this.scale = scale; }
  world() {
    const p = this.piece.pts, out = new Float64Array(p.length);
    for (let i = 0; i < p.length; i += 2) { out[i] = p[i] * this.scale[0] + this.pos[0]; out[i + 1] = p[i + 1] * this.scale[1] + this.pos[1]; }
    return out;
  }
  /** 점들을 (dx, dy)만큼 옮겼을 때 가장 가까운 거리. floor보다 작아지면 그만 본다. */
  near(P, dx = 0, dy = 0, every = 1) {
    const sdf = this.piece.sdf, kx = 1 / this.scale[0] / GRID, ky = 1 / this.scale[1] / GRID;
    const ox = (dx - this.pos[0]) * kx - GX / GRID, oy = (dy - this.pos[1]) * ky - GY / GRID;
    let m = 1e9;
    for (let i = 0; i < P.length; i += 2 * every) {
      let x = P[i] * kx + ox | 0, y = P[i + 1] * ky + oy | 0;
      x = x < 0 ? 0 : x >= GN ? GN - 1 : x;
      y = y < 0 ? 0 : y >= GN ? GN - 1 : y;
      const d = sdf[y * GN + x];
      if (d < m) m = d;
    }
    return m;
  }
}
const shifts = (r, step) => { const o = []; for (let y = -r; y <= r; y += step) for (let x = -r; x <= r; x += step) o.push([x, y, Math.hypot(x, y)]); return o; };
const COARSE = shifts(200, 50), FINE = shifts(30, 15);
/** 가장 조금 움직여서 틈이 [lo, hi]에 들어오는 자리를 찾는다. */
function settle(mover, others, lo, hi) {
  const P = mover.world(), d0 = Math.min(...others.map(o => o.near(P)));
  if (d0 >= lo && d0 <= hi) return [0, 0];
  let best = [0, 0];
  for (const grid of [COARSE, FINE]) {
    const from = best;
    let m = 1e9;
    for (const g of grid) {
      const x = from[0] + g[0], y = from[1] + g[1], far = Math.hypot(x, y) / 100;
      if (far >= m) continue;
      let d = 1e9;
      for (const o of others) d = Math.min(d, o.near(P, x, y, 3));
      const c = far + .08 * Math.max(0, lo - d) + .04 * Math.max(0, d - hi);
      if (c < m) { m = c; best = [x, y]; }
    }
  }
  return best;
}
/** 이 점들이 그 자모의 뼈대와 얼마나 다르게 생겼나. 크기와 무관하며 0에 가까울수록 또렷하다. */
function oddness(role, j, piece) {
  const p = piece.pts, [w, h] = piece.size, st = 2 * Math.max(1, Math.floor(p.length / 2 / 90)), big = Math.max(w, h, 1);
  let best = 1e9;
  for (const { x, y } of shapes(role, j)) {
    const near = new Float64Array(x.length).fill(1e18);
    let sa = 0, n = 0;
    for (let i = 0; i < p.length; i += st, n++) {
      let d = 1e18;
      for (let t = 0; t < x.length; t++) {
        const u = p[i] - (x[t] - .5) * w, v = -p[i + 1] - (y[t] - .5) * h, e = u * u + v * v;
        if (e < d) d = e;
        if (e < near[t]) near[t] = e;
      }
      sa += Math.sqrt(d);
    }
    let sb = 0, mb = 0;
    for (const e of near) { const d = Math.sqrt(e); sb += d; mb = Math.max(mb, d); }
    best = Math.min(best, sa / n + sb / x.length + .5 * mb);
  }
  return best / big + (role === 2 ? 0 : 2 * Math.max(0, .4 - Math.min(w, h) / big));   // 납작한 자음은 잘못 잘린 조각이다
}

const ALIAS = { '。': '.', '、': ',', '・': '·', '‑': '-', '―': '-', '–': '-', '—': '-', '−': '-', '～': '~', '“': '"', '”': '"', '‘': "'", '’': "'", '‚': ',', '′': "'", '″': '"', '∙': '·', '⋅': '·', '∼': '~', '∣': '|', '∕': '/', '∗': '*', '∶': ':', 'µ': 'μ', '∆': 'Δ', '\u2126': 'Ω' };
const push = (o, k, v) => { if (o.has(k)) o.get(k).push(v); else o.set(k, [v]); };

export class Kit {
  /** letters: 화면에 쓴 글자, paper: 예전 PC 프로그램이 내보낸 종이 글씨(불러오기만 지원) */
  constructor({ letters = [], words = new Map(), style = null, paper = null }) {
    this.style = { ...DEFAULT_STYLE, ...(style || paper?.style || {}) };
    this.pieces = { 1: new Map(), 2: new Map(), 3: new Map() };      // 역할 -> 자모 -> [Piece]
    this.whole = new Map();                                          // 한글 외 글자 -> [Piece]
    this.exact = new Map();                                          // 직접 쓴 한글 -> [{역할: Piece}]
    this.all = [];
    this.cache = new Map();
    this.moves = new Map();
    for (const l of letters) this.add(l.ch, l.parts, 0, 0);
    for (const l of paper?.letters || []) this.add(l.ch, l.parts, letters.length ? .6 : 0, l.doubt || 0);
    this.words = new Map();
    for (const [t, cs] of words) { const p = Piece.from(cs); if (p) this.words.set(t, p); }
    for (const r of [1, 2, 3]) for (const [j, ps] of this.pieces[r]) {
      const e = ps.map(p => oddness(r, j, p)), lo = Math.min(...e);
      ps.forEach((p, i) => { p.odd = e[i] - lo; });
    }
    this.stats();
    this.derive();
    this.all.forEach((p, i) => { p.id = i; });
  }
  add(ch, parts, extra, doubt) {
    const sp = split(ch), got = {};
    for (const [r, cs] of Object.entries(parts)) { const p = Piece.from(cs, { ch, role: +r, extra: extra + 2.5 * doubt }); if (p) got[r] = p; }
    if (!sp) { const p = got[1]; if (p) { push(this.whole, ch, p); this.all.push(p); } return; }
    for (const [r, p] of Object.entries(got)) { p.lay = layout(ch); push(this.pieces[r], sp[r - 1], p); this.all.push(p); }
    if (Object.keys(got).length === (sp[2] ? 3 : 2)) push(this.exact, ch, got);
  }
  stats() {
    const acc = new Map(), gaps = new Map();
    for (const r of [1, 2, 3]) for (const ps of this.pieces[r].values()) for (const p of ps) push(acc, r + p.lay, [...p.center, ...p.size]);
    this.box = new Map([...acc].map(([k, v]) => [k, [0, 1, 2, 3].map(i => mean(v.map(t => t[i])))]));
    for (const [ch, gots] of this.exact) for (const got of gots) {
      const pl = {}, lay = layout(ch);
      for (const r in got) pl[r] = new Placed(got[r], got[r].center);
      push(gaps, 2 + lay, pl[2].near(pl[1].world()));
      if (pl[3]) { const P = pl[3].world(); push(gaps, 3 + lay, Math.min(pl[1].near(P), pl[2].near(P))); }
    }
    // 자모 사이 틈도 본인 버릇의 가운데 60%에 맞춘다
    this.gap = new Map([...gaps].map(([k, v]) => [k, [Math.max(8, pct(v, 20)), Math.max(50, pct(v, 80))]]));
  }
  /** 낱자모(ㅋㅋ, ㅠㅠ)와 안 쓴 기호를 가진 재료로 메운다. */
  derive() {
    for (let cp = 0x3131; cp < 0x3164; cp++) {
      const j = String.fromCharCode(cp), ps = [1, 2, 3].map(r => this.pieces[r].get(j)).find(Boolean);
      if (this.whole.has(j) || !ps) continue;
      const p = ps.reduce((a, b) => b.size[1] > a.size[1] ? b : a), k = Math.min(1.5, 620 / Math.max(...p.size));
      const q = new Piece(p.contours.map(c => c.map(v => [v[0] * k, v[1] * k])), [0, HANGUL_MID - 20], p.size.map(v => v * k), { ch: j });
      this.whole.set(j, [q]);
      this.all.push(q);
    }
    // 동그라미 자모(㉠)와 전각 문자
    const ring = this.whole.get('◯')?.[0];
    if (ring) [...'ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ'].forEach((j, i) => {
      const p = this.whole.get(j)?.[0], ch = String.fromCharCode(0x3260 + i);
      if (!p || this.whole.has(ch)) return;
      const k = 430 / Math.max(...p.size), q = new Piece([...ring.contours, ...p.contours.map(c => c.map(v => [v[0] * k, v[1] * k]))], [...ring.center], [...ring.size], { ch });
      this.whole.set(ch, [q]);
      this.all.push(q);
    });
    for (let i = 33; i < 127; i++) { const a = String.fromCharCode(i), b = String.fromCharCode(i + 0xFEE0); if (this.whole.has(a) && !this.whole.has(b)) this.whole.set(b, this.whole.get(a)); }
    for (const [a, b] of Object.entries(ALIAS)) if (!this.whole.has(a) && this.whole.has(b)) this.whole.set(a, this.whole.get(b));
    if (!this.whole.has('…') && this.whole.has('.')) {
      const p = this.whole.get('.')[0], d = p.size[0] + 130;
      const q = new Piece([-1, 0, 1].flatMap(k => p.contours.map(c => c.map(v => [v[0] + k * d, v[1]]))), [...p.center], [p.size[0] + 2 * d, p.size[1]], { ch: '…' });
      this.whole.set('…', [q]);
      this.all.push(q);
    }
  }
  /** 이 자리에 쓸 만한 자모를 [비용, 조각, 배율]로, 좋은 순서대로. */
  candidates(ch, role) {
    const sp = split(ch), lay = layout(ch), key = role === 2 ? 2 + sp[1] + sp[0] + lay : role + sp[role - 1] + sp[1] + lay;
    if (this.cache.has(key)) return this.cache.get(key);
    const target = this.box.get(role + lay), out = [];
    for (const p of this.pieces[role].get(sp[role - 1]) || []) {
      const own = this.box.get(role + p.lay), other = split(p.ch);
      let s = [1, 1], cost = 5 * p.odd + p.extra;
      if (p.lay !== lay) {
        cost += .5;
        if (target) {
          s = [target[2] / Math.max(own[2], 1), target[3] / Math.max(own[3], 1)];
          if (role === 2) s = GROUP_OF[sp[1]] !== 'H' ? [1, s[1]] : [1, 1];           // 모음 길이는 받침 유무만 따른다
          cost += 2.5 * (Math.abs(Math.log(s[0])) + Math.abs(Math.log(s[1])));
        }
      }
      if (role !== 2) for (const i of [0, 1]) cost += 2 * Math.max(0, Math.abs(Math.log(Math.max(p.size[i], 1) / own[2 + i])) - .35);
      if (role !== 2 && other[1] !== sp[1]) cost += .15;
      if (role === 2 && other[0] !== sp[0]) cost += .1;
      out.push([cost, p, s]);
    }
    out.sort((a, b) => a[0] - b[0]);
    this.cache.set(key, out);
    return out;
  }
  covers(ch) {
    const sp = split(ch);
    return sp ? sp.every((j, i) => !j || this.pieces[i + 1].has(j)) : this.whole.has(ch);
  }
  /** 직접 쓴 n번째 모양 그대로 */
  written(ch, n) {
    if (!split(ch)) { const p = this.whole.get(ch)[n]; return [new Placed(p, p.center)]; }
    return Object.values(this.exact.get(ch)[n]).map(p => new Placed(p, p.center));
  }
  compose(ch, pick) {
    const sp = split(ch), lay = layout(ch), out = [];
    for (const r of sp[2] ? [1, 2, 3] : [1, 2]) {
      const [, p, s] = pick(this.candidates(ch, r)), box = this.box.get(r + lay);
      out.push(new Placed(p, p.lay !== lay && box ? box : p.center, s));
      out.at(-1).pos.length = 2;
    }
    const key = out[0].piece.id + ',' + out[1].piece.id + lay;           // 배율과 위치는 조각과 배치로 정해진다
    let mv = this.moves.get(key);
    if (!mv) this.moves.set(key, mv = settle(out[0], [out[1]], ...(this.gap.get(2 + lay) || [20, 90])));
    [.5, .7].forEach((k, i) => { out[0].pos[i] += mv[i] * k; out[1].pos[i] -= mv[i] * (1 - k); });
    if (out[2]) settle(out[2], out.slice(0, 2), ...(this.gap.get(3 + lay) || [20, 90])).forEach((v, i) => { out[2].pos[i] += v; });
    return out;
  }
}
