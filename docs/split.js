// 펜으로 쓴 문장 -> 글자와 자모.
// 한글은 왼쪽 글자부터 초성, 중성, 종성 순으로 쓴다. 획 토막을 시간순으로 늘어놓고 어디서 끊을지를
// 각 묶음이 그 자모답게 생겼는지와 서로의 위치를 보고 동적 계획법으로 한꺼번에 고른다.
import { GROUP_OF, shapes, split, template } from './hangul.js';

const LMAX = 16, NP = 20, BIG = 1e6;
const [X, Y, TX, TY, near] = Array.from({ length: 5 }, () => new Float64Array(400));
const pos = v => v > 0 ? v : 0;
export const pct = (a, p) => {
  const s = Float64Array.from(a).sort(), k = (s.length - 1) * p / 100, i = Math.floor(k);
  return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (k - i);
};
export const median = a => pct(a, 50);
/** 직선 맞춤 -> [기울기, 절편] */
export function fitLine(x, y) {
  const n = x.length;
  let mx = 0, my = 0, a = 0, b = 0;
  for (let i = 0; i < n; i++) { mx += x[i] / n; my += y[i] / n; }
  for (let i = 0; i < n; i++) { a += (x[i] - mx) * (y[i] - my); b += (x[i] - mx) ** 2; }
  const s = b > 1e-9 ? a / b : 0;
  return [s, my - s * mx];
}
/** 점들의 상자 [x0, y0, x1, y1] */
export function bbox(...lists) {
  const b = [1e9, 1e9, -1e9, -1e9];
  for (const l of lists) for (const p of l) {
    if (p[0] < b[0]) b[0] = p[0];
    if (p[1] < b[1]) b[1] = p[1];
    if (p[0] > b[2]) b[2] = p[0];
    if (p[1] > b[3]) b[3] = p[1];
  }
  return b;
}
/** 꺾은선을 단순하게(Douglas-Peucker). 남는 점의 번호. */
export function simplify(p, eps) {
  const keep = new Uint8Array(p.length), st = [[0, p.length - 1]];
  keep[0] = keep[p.length - 1] = 1;
  while (st.length) {
    const [a, b] = st.pop(), dx = p[b][0] - p[a][0], dy = p[b][1] - p[a][1], len = Math.hypot(dx, dy);
    let m = eps, k = -1;
    for (let i = a + 1; i < b; i++) {
      const u = p[i][0] - p[a][0], v = p[i][1] - p[a][1], d = len > 1e-9 ? Math.abs(dx * v - dy * u) / len : Math.hypot(u, v);
      if (d > m) { m = d; k = i; }
    }
    if (k > 0) { keep[k] = 1; st.push([a, k], [k, b]); }
  }
  const out = [];
  keep.forEach((v, i) => v && out.push(i));
  return out;
}

/** 점 간격을 고르게 하고 손떨림 수준의 잡음만 덜어 낸다. */
export function tidy(strokes, h) {
  const step = .025 * h, out = [];
  for (let s of strokes) {
    if (!s.length || s.some(p => p.length !== 3 || !p.every(Number.isFinite))) continue;
    if (s.length < 2) s = [s[0], s[0]];
    const at = [0];
    for (let i = 1; i < s.length; i++) at.push(at[i - 1] + Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]));
    const end = at.at(-1);
    if (end < step) { out.push([s[0].slice(), s.at(-1).slice()]); continue; }
    const n = Math.max(2, Math.round(end / step) + 1), q = [];
    for (let k = 0, i = 0; k < n; k++) {
      const t = end * k / (n - 1);
      while (i < s.length - 2 && at[i + 1] < t) i++;
      const w = at[i + 1] > at[i] ? Math.min(1, (t - at[i]) / (at[i + 1] - at[i])) : 0;
      q.push(s[i].map((v, d) => v + (s[i + 1][d] - v) * w));
    }
    out.push(q.length > 4 ? q.map((p, k) => k && k < q.length - 1 ? p.map((v, d) => q[k - 1][d] * .25 + v * .5 + q[k + 1][d] * .25) : p) : q);
  }
  return out;
}

/** 글자 하나의 키. 줄이 기울었을 수 있어 기울기를 빼고 잰다. */
function height(strokes, one) {
  const p = strokes.flat(), b = bbox(p), w = b[2] - b[0], h = b[3] - b[1];
  if (one) return Math.max(w, h, 4);
  if (w < 2.5 * h) return Math.max(h, 4);
  const [s, c] = fitLine(p.map(q => q[0]), p.map(q => q[1]));
  const r = p.map(q => q[1] - s * q[0] - c), g = Math.max(pct(r, 98) - pct(r, 2), 4), bins = new Map();
  p.forEach((q, i) => {
    const k = Math.floor((q[0] - b[0]) / g), v = bins.get(k) || [0, 1e9, -1e9];
    bins.set(k, [v[0] + 1, Math.min(v[1], r[i]), Math.max(v[2], r[i])]);
  });
  const hs = [...bins.values()].filter(v => v[0] > 5).map(v => v[2] - v[1]);
  return hs.length ? Math.max(pct(hs, 65), 4) : g;
}

/** 획이 자기 앞부분에 다시 닿는 자리들. ㅇ을 닫고 떼지 않은 채 모음으로 넘어가면 꺾이지 않아도 여기서 잘라야 한다. */
function closures(q, h) {
  const at = [0], out = [];
  for (let i = 1; i < q.length; i++) at.push(at[i - 1] + Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]));
  let run = null;
  for (let i = 0; i <= q.length; i++) {
    let d = 1e9;
    if (i < q.length) for (let a = 0; a < i && at[i] - at[a] > .4 * h; a++) d = Math.min(d, Math.hypot(q[i][0] - q[a][0], q[i][1] - q[a][1]));
    if (d < W.touch * h) {
      if (!run) run = { from: i, i, d };
      if (d < run.d) { run.d = d; run.i = i; }
      run.to = i;
    } else if (run) {
      out.push(run.i);
      if (run.to - run.i >= 4) out.push(run.to);            // 겹쳐 지나갔으면 떨어져 나오는 자리에서도
      run = null;
    }
  }
  return out;
}
/** 획을 뚜렷이 꺾인 곳에서 토막 낸다. -> [[점들, 획 번호]] */
function atoms(strokes, h) {
  const out = [];
  strokes.forEach((q, n) => {
    const cuts = [0];
    if (q.length > 8) {
      const at = simplify(q, W.eps * h);
      for (let i = 1; i < at.length - 1; i++) {
        const [a, b, e] = [q[at[i - 1]], q[at[i]], q[at[i + 1]]];
        const ux = b[0] - a[0], uy = b[1] - a[1], wx = e[0] - b[0], wy = e[1] - b[1];
        if (ux * wx + uy * wy < W.bend * (Math.hypot(ux, uy) * Math.hypot(wx, wy) + 1e-6) && at[i] - cuts.at(-1) >= 3 && q.length - at[i] >= 3) cuts.push(at[i]);
      }
    }
    for (const c of closures(q, h)) if (cuts.every(k => Math.abs(k - c) >= 3) && c >= 3 && q.length - c >= 4) cuts.push(c);
    cuts.push(q.length - 1);
    cuts.sort((a, b) => a - b);
    for (let i = 1; i < cuts.length; i++) out.push([q.slice(cuts[i - 1], cuts[i] + 1), n]);
  });
  return out;
}

// 실제로 쓴 41문장(직접 확인한 정답)으로 맞춘 값
export const W = { turn: .07, near: .83, back: 1, worst: .087, cut: .053, own: .008, place: .45, next: 1.45, eps: .0546, bend: .92, size: 1.2, touch: .08, slim: .8 };
const TWO = 'ㅐㅒㅔㅖ';
/** 자모치고 너무 작거나 큰 정도 */
function sizeCost(w, h, role, j) {
  if (role === 2) {
    const g = GROUP_OF[j];
    if (g === 'V') return .5 * pos(.32 - h) + .3 * pos(w - .6) + (j === 'ㅣ' ? .4 * pos(w - .3 * h) : W.slim * pos((TWO.includes(j) ? .22 : .16) - w));
    if (g === 'H') return .5 * pos(.3 - w) + .3 * pos(h - .6) + (j === 'ㅡ' ? .5 * pos(h - .35 * w) : W.slim * pos(.16 - h));
    return .5 * pos(.4 - w) + .5 * pos(.35 - h);
  }
  const big = Math.max(w, h), small = Math.min(w, h);
  return .5 * pos(.2 - big) + .4 * pos(big - .85) + .35 * pos(.35 - small / Math.max(big, 1e-3));
}
/** 토막 묶음이 자모 j답지 않은 정도. 길이 단위는 글자 키. 점마다 위치와 획의 방향을 함께 본다. */
function shapeCost(P, o, bx, bo, ink, role, j, own) {
  const x0 = bx[bo], y0 = bx[bo + 1], w = bx[bo + 2] - x0, h = bx[bo + 3] - y0, k = W.near * Math.min(1.6, Math.max(.35, ink / 1.4));
  const pen = W.size * sizeCost(w, h, role, j);
  if (pen > .3) return BIG;
  let best = BIG;
  const std = shapes(role, j), n = std.length + (own ? own.length : 0);
  for (let s = 0; s < n; s++) {
    const { x, y, tx, ty } = s < std.length ? std[s] : own[s - std.length], m = x.length;
    for (let t = 0; t < m; t++) {
      const u = tx[t] * w, v = ty[t] * h, l = Math.hypot(u, v) || 1;
      X[t] = x[t] * w; Y[t] = y[t] * h; TX[t] = u / l; TY[t] = v / l; near[t] = 1e9;
    }
    let sa = 0, ma = 0, sb = 0, mb = 0;
    for (let a = o; a < o + 4 * NP; a += 4) {
      const px = P[a] - x0, py = P[a + 1] - y0, qx = P[a + 2], qy = P[a + 3];
      let d = 1e9;
      for (let t = 0; t < m; t++) {
        const u = px - X[t], v = py - Y[t], c = qx * TY[t] - qy * TX[t], e = u * u + v * v + W.turn * c * c;
        if (e < d) d = e;
        if (e < near[t]) near[t] = e;
      }
      d = Math.sqrt(d);
      sa += d;
      if (d > ma) ma = d;
    }
    for (let t = 0; t < m; t++) { const d = Math.sqrt(near[t]); sb += d; if (d > mb) mb = d; }
    best = Math.min(best, k * sa / NP + W.back * sb / m + W.worst * (ma + mb) - (s < std.length ? 0 : W.own));
  }
  return best + pen;
}

/** 앞 자모 상자(B[p..])와 다음 자모 상자(B[c..])의 자리 관계가 어색한 정도. */
function pair(B, p, c, kind, g, space) {
  const p0 = B[p], p1 = B[p + 1], p2 = B[p + 2], p3 = B[p + 3], c0 = B[c], c1 = B[c + 1], c2 = B[c + 2], c3 = B[c + 3];
  const dx = (c0 + c2 - p0 - p2) / 2, dy = (c1 + c3 - p1 - p3) / 2;
  if (kind === 'IM') {
    if (g === 'V') return .5 * pos(.2 - dx) + .3 * pos(Math.abs(dy) - .3) + .4 * pos(c0 - p2 - .3);
    if (g === 'H') return .5 * pos(.2 - dy) + .3 * pos(Math.abs(dx) - .25) + .4 * pos(c1 - p3 - .3);
    return .5 * pos(.12 - (c2 - p2)) + .4 * pos(.05 - (c3 - p3)) + .3 * pos(dx - .6);
  }
  if (kind === 'MF') return .6 * pos(.25 - dy) + .4 * pos(c1 - p3 - .3) + .3 * pos(Math.abs(dx) - .4) + .4 * pos(p1 + .1 - c1);
  const gap = c0 - p2;                       // 앞 글자의 끝 자모 -> 다음 글자의 초성
  return .5 * pos(.3 - dx) + .4 * pos(c1 - p3 + .1) + (kind === 'FI' ? .5 * pos(.15 + dy) : g === 'H' ? .4 * pos(dy + .05) : 0)
    + (space ? .5 * pos(.3 - gap) : .35 * pos(gap - .4) + .2 * pos(-.35 - gap));
}

/** -> {atoms, src, lab, cost, em}. lab[k] = [글자 번호(띄어쓰기 제외), 역할] */
export function splitLine(strokes, text, own) {
  const none = () => { throw Error('쓴 글씨가 없습니다.'); };
  const given = strokes.filter(s => s.length);
  if (!given.length) none();
  const syls = [...text].filter(c => c !== ' '), h = height(given, syls.length === 1), st = tidy(given, h);
  if (!st.length) none();
  // 한참 쓰고 돌아와 덧댄 획은 순서에서 빼 두었다가 가까운 자모에 붙인다.
  const late = new Set();
  let reach = -1e9;
  st.forEach((s, n) => { const r = bbox(s)[2]; if (r < reach - 1.35 * h) late.add(n); else reach = Math.max(reach, r); });
  const A = atoms(st, h), pickMain = () => A.map((_, k) => k).filter(k => !late.has(A[k][1]));
  let main = pickMain();
  const units = [];
  let k = -1, space = false, last = null;
  for (const ch of text) {
    if (ch === ' ') { space = true; continue; }
    k++;
    const [i, m, f] = split(ch), g = GROUP_OF[m];
    units.push({ k, role: 1, j: i, kind: last?.[0], g: last?.[1], space }, { k, role: 2, j: m, kind: 'IM', g });
    if (f) units.push({ k, role: 3, j: f, kind: 'MF', g });
    last = [f ? 'FI' : 'MI', g];
    space = false;
  }
  const U = units.length;
  while (main.length < U) {                  // 토막이 자모보다 적으면 긴 토막을 더 나눈다
    const big = main.reduce((a, b) => A[b][0].length > A[a][0].length ? b : a), [q, src] = A[big];
    if (q.length < 6) throw Error('획이 너무 적습니다. 문장을 끝까지 썼는지 확인해 주세요.');
    const c = q.length >> 1;
    A.splice(big, 1, [q.slice(0, c + 1), src], [q.slice(c), src]);
    main = pickMain();
  }
  const n = main.length;
  if (n > U * LMAX * .8) throw Error('획이 너무 많습니다. 다른 글을 썼는지 확인해 주세요.');

  const M = main.map(q => A[q][0].map((p, i, a) => {
    const u = a[Math.max(0, i - 1)], v = a[Math.min(a.length - 1, i + 1)], dx = v[0] - u[0], dy = v[1] - u[1], l = Math.hypot(dx, dy) || 1;
    return [p[0] / h, p[1] / h, dx / l, dy / l];
  })), srcs = main.map(q => A[q][1]), ab = M.map(m => bbox(m));
  const al = M.map(m => m.reduce((s, p, i) => i ? s + Math.hypot(p[0] - m[i - 1][0], p[1] - m[i - 1][1]) : 0, 0));
  // 묶음 [s, s+L]의 상자, 길이, 대표점
  const box = new Float64Array(n * LMAX * 4), ink = new Float64Array(n * LMAX), ok = new Uint8Array(n * LMAX), P = new Float64Array(n * LMAX * NP * 4);
  for (let s = 0; s < n; s++) {
    let b = [1e9, 1e9, -1e9, -1e9], len = 0, q = [];
    for (let L = 0; L < LMAX && s + L < n; L++) {
      const a = ab[s + L], z = s * LMAX + L;
      b = [Math.min(b[0], a[0]), Math.min(b[1], a[1]), Math.max(b[2], a[2]), Math.max(b[3], a[3])];
      if (Math.max(b[2] - b[0], b[3] - b[1]) > 1.5) break;
      len += al[s + L];
      q = q.concat(M[s + L]);
      box.set(b, z * 4);
      ink[z] = len;
      ok[z] = 1;
      for (let t = 0; t < NP; t++) { const p = q[Math.floor((q.length - 1) * t / (NP - 1))]; P.set(p, (z * NP + t) * 4); }
    }
  }
  const memo = new Map();
  const shape = (role, j) => {
    const key = (role === 2 ? 2 : 1) + j;
    if (!memo.has(key)) {
      const c = new Float64Array(n * LMAX).fill(-1), mine = own?.get(key);
      memo.set(key, z => c[z] < 0 ? c[z] = shapeCost(P, z * NP * 4, box, z * 4, ink[z], role, j, mine) : c[z]);
    }
    return memo.get(key);
  };
  const cost = [], back = [], first = new Float64Array(n * LMAX).fill(BIG);
  for (let z = 0; z < LMAX; z++) if (ok[z]) first[z] = shape(1, units[0].j)(z);
  cost.push(first);
  back.push(null);
  for (let u = 1; u < U; u++) {
    const { role, j, kind, g, space } = units[u], C = shape(role, j), prev = cost[u - 1], now = new Float64Array(n * LMAX).fill(BIG), bk = new Uint8Array(n * LMAX);
    const mid = u / U * n, band = .15 * n + 12;                // 문장에서 대충 이쯤일 자리만 본다
    for (let s = Math.max(1, Math.floor(mid - band)); s < Math.min(n, mid + band); s++) {
      const cut = srcs[s] === srcs[s - 1] ? W.cut : 0;
      for (let L = 0; L < LMAX; L++) {
        const z = s * LMAX + L;
        if (!ok[z]) continue;
        let best = BIG, w = 0;
        for (let l = 0; l < LMAX && s - l - 1 >= 0; l++) {
          const y = (s - l - 1) * LMAX + l;
          if (prev[y] >= best) continue;
          const c = prev[y] + (kind === 'IM' || kind === 'MF' ? W.place : W.next) * pair(box, y * 4, z * 4, kind, g, space);
          if (c < best) { best = c; w = l; }
        }
        if (best < BIG) { now[z] = best + C(z) + cut; bk[z] = w; }
      }
    }
    cost.push(now);
    back.push(bk);
  }
  let L = 0, fin = BIG;
  for (let l = 0; l < LMAX && l < n; l++) { const c = cost[U - 1][(n - 1 - l) * LMAX + l]; if (c < fin) { fin = c; L = l; } }
  if (fin >= BIG) throw Error('글씨를 문장에 맞춰 나누지 못했습니다. 빠진 글자가 없는지 보고 다시 써 주세요.');
  let s = n - 1 - L;
  const lab = A.map(() => null), sc = syls.map(() => 0);
  for (let u = U - 1; u >= 0; u--) {
    const { k, role } = units[u];
    for (let t = s; t <= s + L; t++) lab[main[t]] = [k, role];
    sc[k] += cost[u][s * LMAX + L];
    if (u) {
      const z = back[u][s * LMAX + L];
      s -= z + 1;
      L = z;
      sc[k] -= cost[u - 1][s * LMAX + L];
    }
  }
  A.forEach(([q], k) => {
    if (lab[k]) return;
    let d = 1e18, w = main[0];
    for (const t of main) for (const p of A[t][0]) for (const r of q) { const e = (p[0] - r[0]) ** 2 + (p[1] - r[1]) ** 2; if (e < d) { d = e; w = t; } }
    lab[k] = lab[w].slice();
  });
  const r2 = v => Math.round(v * 100) / 100;
  return { atoms: A.map(([q]) => q.map(p => p.map(r2))), src: A.map(a => a[1]), lab, cost: sc.map((c, i) => c / (split(syls[i])[2] ? 3 : 2)), em: r2(h) };
}

/** 확인을 마친 줄들에서 본인 자모 견본을 모은다: 역할+자모 -> 견본들(새것부터 최대 most개) */
export function learn(lines, most = 5) {
  const out = new Map();
  for (const ln of [...lines].reverse()) {
    const by = new Map(), chars = [...ln.text].filter(c => c !== ' ');
    ln.atoms.forEach((q, n) => {
      const l = ln.lab[n];
      if (!l) return;
      const key = l.join(), p = by.get(key) || [];
      q.forEach((a, i) => { const u = q[Math.max(0, i - 1)], v = q[Math.min(q.length - 1, i + 1)]; p.push([a[0] / ln.em, a[1] / ln.em, v[0] - u[0], v[1] - u[1]]); });
      by.set(key, p);
    });
    for (const [key, p] of by) {
      const [k, r] = key.split(',').map(Number), j = split(chars[k])[r - 1], id = (r === 2 ? 2 : 1) + j, have = out.get(id) || [];
      if (!j || p.length < 4 || have.length >= most) continue;
      have.push(template(p));
      out.set(id, have);
    }
  }
  return out;
}
