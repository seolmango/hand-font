// Kit -> TrueType 폰트(.ttf). 표준 표만 쓴다: 글자마다 모양 3벌은 GSUB calt, 이어 쓴 말은 GSUB liga.
import { COMMON, FINALS, INITIALS, MEDIALS, split } from './hangul.js';

const VARIANTS = 3, HM = 340;
export const INFO = { name: '내 손글씨', name_en: 'My Handwriting', version: '1.0', designer: '', copyright: '', license: '', description: '' };
/** 사용자가 적은 폰트 정보를 파일에 넣을 수 있게 다듬는다. 잘못된 값은 이유를 알려 준다. */
export function cleanInfo(d) {
  const out = {};
  for (const k in INFO) out[k] = String(d[k] ?? '').split(/\s+/).filter(Boolean).join(' ').slice(0, k.startsWith('name') ? 30 : 1000);
  out.name = out.name.replace(/[^\p{L}\p{N}_\s-]/gu, '').trim() || INFO.name;
  out.name_en ||= /^[\x20-\x7e]+$/.test(out.name) ? out.name.replaceAll('_', ' ').trim() : INFO.name_en;
  if (!/^[A-Za-z0-9 -]+$/.test(out.name_en) || !/[A-Za-z]/.test(out.name_en)) throw Error('영문 이름은 영문자, 숫자, 띄어쓰기, 붙임표(-)로 적어 주세요.');
  out.version ||= INFO.version;
  if (!/^\d{1,3}(\.\d{1,3})?$/.test(out.version)) throw Error('버전은 1.0처럼 숫자로 적어 주세요.');
  return out;
}

export class Bytes {
  constructor(n = 256) { this.b = new Uint8Array(n); this.v = new DataView(this.b.buffer); this.n = 0; }
  room(k) {
    if (this.n + k <= this.b.length) return;
    const b = new Uint8Array(Math.max(this.b.length * 2, this.n + k));
    b.set(this.b.subarray(0, this.n));
    this.b = b;
    this.v = new DataView(b.buffer);
  }
  u8(...a) { this.room(a.length); for (const x of a) this.b[this.n++] = x; return this; }
  u16(...a) {
    this.room(2 * a.length);
    for (const x of a) { if (!(x >= -32768 && x <= 65535)) throw Error('폰트에 담을 수 있는 크기를 넘었습니다.'); this.v.setUint16(this.n, x & 65535); this.n += 2; }
    return this;
  }
  u32(...a) { this.room(4 * a.length); for (const x of a) { this.v.setUint32(this.n, x >>> 0); this.n += 4; } return this; }
  tag(s) { return this.u8(...[...s].map(c => c.charCodeAt(0))); }
  add(x) { const b = x instanceof Bytes ? x.done() : x; this.room(b.length); this.b.set(b, this.n); this.n += b.length; return this; }
  pad(k) { while (this.n % k) this.u8(0); return this; }
  done() { return this.b.subarray(0, this.n); }
}

// ---- 글리프 ----
const R = Math.round;
export function simple(cs, on = false) {
  const pts = [], ends = [];
  for (const c of cs) { for (const p of c) pts.push([R(p[0]), R(p[1])]); ends.push(pts.length - 1); }
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const o = new Bytes(pts.length * 4 + 40), X = new Bytes(), Y = new Bytes(), flags = [];
  let px = 0, py = 0;
  for (const [x, y] of pts) {
    let f = on ? 1 : 0;
    const one = (d, B, short, same) => {
      if (!d) f |= same;
      else if (Math.abs(d) < 256) { f |= short | (d > 0 ? same : 0); B.u8(Math.abs(d)); } else B.u16(d);
    };
    one(x - px, X, 2, 16);
    one(y - py, Y, 4, 32);
    flags.push(f);
    px = x;
    py = y;
  }
  o.u16(cs.length, ...box, ...ends, 0);
  for (let i = 0; i < flags.length;) {
    let k = 1;
    while (k < 256 && flags[i + k] === flags[i]) k++;
    if (k > 2) o.u8(flags[i] | 8, k - 1); else for (let j = 0; j < k; j++) o.u8(flags[i]);
    i += k;
  }
  return { data: o.add(X).add(Y).pad(4).done(), box, np: pts.length, nc: cs.length };
}
/** 없는 글자 자리에 나오는 네모와 빈칸 */
export const BOX = simple([[[60, -60], [60, 740], [540, 740], [540, -60]], [[110, -10], [490, -10], [490, 690], [110, 690]]], true);
export const BLANK = { data: new Uint8Array(0), box: [0, 0, 0, 0] };
const f2 = v => R(v * 16384);
function composite(parts, box) {
  const o = new Bytes(64).u16(-1, ...box);
  parts.forEach(({ gid, m, x, y }, i) => {
    const q = m.map(f2), plain = q[0] === 16384 && q[3] === 16384 && !q[1] && !q[2], diag = !q[1] && !q[2];
    o.u16(0x1 | 0x2 | 0x4 | (i < parts.length - 1 ? 0x20 : 0) | (plain ? 0 : diag ? 0x40 : 0x80), gid, x, y);
    if (!plain) o.u16(...diag ? [q[0], q[3]] : q);
  });
  return { data: o.pad(4).done(), box };
}

function rng(seed) {
  const u = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  return s => s * Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
}
const clip = (v, a, b) => Math.min(b, Math.max(a, v));

/** v번째 모양 -> [조각들, 기울기, 크기, 높이] */
function variant(kit, ch, v, normal) {
  const own = split(ch) ? kit.exact.get(ch) : kit.whole.get(ch);
  if (own && v < own.length) return [kit.written(ch, v), 0, 1, 0];       // 여러 번 쓴 글자는 쓴 그대로 돌려 쓴다
  const h = ch.charCodeAt(0) * 7, choose = c => {
    const ok = c.filter(t => t[0] <= c[0][0] + .75);
    return v === 0 ? ok[0] : ok.length > 2 ? ok[(v + h) % ok.length] : ok[v % ok.length];
  };
  const placed = split(ch) ? kit.compose(ch, choose) : kit.written(ch, choose(own.map((_, i) => [0, i]))[1]);
  if (!v) return [placed, 0, 1, 0];
  return [placed, normal(.022), 1 + clip(normal(.035), -.07, .07), clip(normal(kit.style.wobble * 800), -60, 60)];
}

// ---- 표 ----
/** 글리프 번호 목록 -> Coverage. 이어진 번호가 많으면 구간으로 적는다. */
export function coverage(gids) {
  const g = [...new Set(gids)].sort((a, b) => a - b), runs = [];
  g.forEach((x, i) => { if (i && x === g[i - 1] + 1) runs.at(-1)[1] = x; else runs.push([x, x, i]); });
  const o = new Bytes();
  if (runs.length * 3 < g.length) { o.u16(2, runs.length); for (const r of runs) o.u16(...r); } else o.u16(1, g.length, ...g);
  return o;
}
/** 머리(offsets 자리를 비운 채)와 딸린 덩어리들을 붙인다. head(o, offs)가 머리를 적는다. */
export function table(kids, head) {
  const size = head(new Bytes(), kids.map(() => 0)).n, offs = [];
  let at = size;
  for (const k of kids) { offs.push(at); at += k.n; }
  const o = head(new Bytes(at), offs);
  for (const k of kids) o.add(k);
  return o;
}
const lookup = (type, subs) => table(subs, (o, f) => o.u16(type, 0, subs.length, ...f));

function gsub(first, base, alts, ligs) {
  // 상태(직전 글자의 모양 번호)로 다음 모양을 정한다. 글자를 두 무리로 나눠 한쪽은 +1, 한쪽은 +2씩 넘기므로
  // 규칙적인 반복이 덜 보이고, 같은 글자가 이어지면 항상 다른 모양이 나온다.
  const hasLig = ligs.length > 0, at = hasLig ? 1 : 0, state = [[...first, ...ligs.map(l => l.gid)], ...alts], chain = [];
  const step = [base.filter((_, k) => [0, 2, 3].includes(k % 5)), base.filter((_, k) => [1, 4].includes(k % 5))].map(coverage), states = state.map(coverage), space = coverage([1]);
  for (let s = 0; s < VARIANTS; s++) for (let g = 0; g < 2; g++) for (const gap of [false, true]) {
    const t = (s + g + 1) % VARIANTS, back = gap ? [space, states[s]] : [states[s]];
    if (step[g].n > 4) chain.push(table([...back, step[g]], (o, f) => {
      o.u16(3, back.length, ...f.slice(0, -1), 1, f.at(-1), 0, t ? 1 : 0);
      return t ? o.u16(0, at + t) : o;
    }));
  }
  const order = base.map((g, i) => [g, i]).sort((a, b) => a[0] - b[0]);
  const single = alt => lookup(1, [table([coverage(base)], (o, f) => o.u16(2, f[0], base.length, ...order.map(([, i]) => alt[i])))]);
  const lookups = [lookup(6, chain), single(alts[0]), single(alts[1])], feats = [['calt', at]];
  if (hasLig) {                               // 합자를 먼저 묶고 나서 나머지 글자의 모양을 돌린다
    const by = new Map();
    for (const l of [...ligs].sort((a, b) => b.parts.length - a.parts.length)) by.set(l.parts[0], [...(by.get(l.parts[0]) || []), l]);
    const heads = [...by.keys()].sort((a, b) => a - b);
    const sets = heads.map(h => table(by.get(h).map(l => new Bytes().u16(l.gid, l.parts.length, ...l.parts.slice(1))), (o, f) => o.u16(f.length, ...f)));
    lookups.unshift(lookup(4, [table([coverage(heads), ...sets], (o, f) => o.u16(1, f[0], sets.length, ...f.slice(1)))]));
    feats.push(['liga', 0]);
  }
  const lang = new Bytes().u16(4, 0, 0, 0xFFFF, feats.length, ...feats.map((_, i) => i));
  const scripts = table(['DFLT', 'hang', 'latn'].map(() => lang), (o, f) => { o.u16(3); ['DFLT', 'hang', 'latn'].forEach((t, i) => o.tag(t).u16(f[i])); return o; });
  const features = table(feats.map(([, l]) => new Bytes().u16(0, 1, l)), (o, f) => { o.u16(feats.length); feats.forEach(([t], i) => o.tag(t).u16(f[i])); return o; });
  return table([scripts, features, table(lookups, (o, f) => o.u16(f.length, ...f))], (o, f) => o.u16(1, 0, ...f));
}

function cmap(map) {
  const codes = [...map.keys()].sort((a, b) => a - b), segs = [], far = codes.at(-1) > 0xFFFF, long = [];
  for (const c of codes) {
    const g = map.get(c), s = segs.at(-1), t = long.at(-1);
    if (c < 0xFFFF) { if (s && c === s[1] + 1 && g - c === s[2]) s[1] = c; else segs.push([c, c, g - c]); }
    if (t && c === t[1] + 1 && g - c === t[2] - t[0]) t[1] = c; else long.push([c, c, g]);
  }
  segs.push([0xFFFF, 0xFFFF, 1]);
  const n = segs.length, e = Math.floor(Math.log2(n)), r = 2 * 2 ** e;
  const sub = new Bytes().u16(4, 16 + 8 * n, 0, 2 * n, r, e, 2 * n - r, ...segs.map(s => s[1]), 0, ...segs.map(s => s[0]), ...segs.map(s => s[2] & 65535), ...segs.map(() => 0));
  if (!far) return new Bytes().u16(0, 2, 0, 3).u32(20).u16(3, 1).u32(20).add(sub);
  const at = 28 + sub.pad(4).n;                                 // U+FFFF를 넘는 글자는 12번 형식에만 담긴다
  const all = new Bytes().u16(12, 0).u32(16 + 12 * long.length, 0, long.length, ...long.flat());
  return new Bytes().u16(0, 3, 0, 3).u32(28).u16(3, 1).u32(28).u16(3, 10).u32(at).add(sub).add(all);
}

function nameTable(info, ver, now) {
  const ps = info.name_en.replace(/[^A-Za-z0-9-]/g, ''), both = (id, en, ko) => [[0x409, id, en], [0x412, id, ko]];
  const rec = [...both(1, info.name_en, info.name), ...both(2, 'Regular', 'Regular'), [0x409, 3, `${ps}-${ver}-${now}`], ...both(4, info.name_en, info.name),
    [0x409, 5, `Version ${ver}`], [0x409, 6, ps]];
  for (const [id, k] of [[0, 'copyright'], [9, 'designer'], [10, 'description'], [13, 'license']]) if (info[k]) rec.push(...both(id, info[k], info[k]));
  rec.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const o = new Bytes().u16(0, rec.length, 6 + 12 * rec.length), text = new Bytes();
  for (const [lang, id, s] of rec) { o.u16(3, 1, lang, id, 2 * s.length, text.n); for (let i = 0; i < s.length; i++) text.u16(s.charCodeAt(i)); }
  return o.add(text);
}

// 폰트가 담는 유니코드 구역 [비트, 처음, 끝]
const RANGES = [[0, 0x20, 0x7E], [1, 0xA0, 0xFF], [2, 0x100, 0x17F], [3, 0x180, 0x24F], [29, 0x1E00, 0x1EFF], [6, 0x300, 0x36F], [7, 0x370, 0x3FF], [31, 0x2000, 0x206F], [32, 0x2070, 0x209F], [33, 0x20A0, 0x20CF], [34, 0x20D0, 0x20FF], [35, 0x2100, 0x214F], [36, 0x2150, 0x218F], [37, 0x2190, 0x21FF], [38, 0x2200, 0x22FF], [38, 0x27C0, 0x27EF], [38, 0x2A00, 0x2AFF], [42, 0x2460, 0x24FF], [47, 0x2700, 0x27BF], [54, 0x3200, 0x32FF], [55, 0x3300, 0x33FF], [39, 0x2300, 0x23FF], [45, 0x25A0, 0x25FF], [46, 0x2600, 0x26FF], [48, 0x3000, 0x303F], [52, 0x3130, 0x318F], [56, 0xAC00, 0xD7AF], [57, 0x10000, 0x10FFFF], [68, 0xFF00, 0xFFEF], [89, 0x1D400, 0x1D7FF]];

/** 글리프와 글자 대응표 -> 폰트 파일. extra는 GSUB, MATH처럼 덧붙일 표 */
export function pack({ glyphs, adv, map, info, extra, korean = true }) {
  const T = { ...extra }, parts = glyphs.filter(g => g.np), glyf = new Bytes(1 << 20), loca = new Bytes(4 * glyphs.length + 4), hmtx = new Bytes(4 * glyphs.length);
  const all = [1e9, 1e9, -1e9, -1e9];
  let rsb = 1e9;
  glyphs.forEach((g, i) => {
    loca.u32(glyf.n);
    glyf.add(g.data);
    hmtx.u16(adv[i], g.box[0]);
    if (!g.data.length) return;
    [0, 1].forEach(k => { all[k] = Math.min(all[k], g.box[k]); all[k + 2] = Math.max(all[k + 2], g.box[k + 2]); });
    rsb = Math.min(rsb, adv[i] - g.box[2]);
  });
  loca.u32(glyf.n);
  const [major, minor = '0'] = info.version.split('.'), ver = `${+major}.${minor.padEnd(3, '0')}`, now = Math.floor(Date.now() / 1000);
  const stamp = now + 2082844800, np = Math.max(8, ...parts.map(g => g.np)), nc = Math.max(2, ...parts.map(g => g.nc)), advMax = Math.max(...adv);
  T.head = new Bytes().u16(1, 0).u32(R(+ver * 65536), 0, 0x5F0F3CF5).u16(3, 1000).u32(Math.floor(stamp / 2 ** 32), stamp, Math.floor(stamp / 2 ** 32), stamp).u16(...all, 0, 8, 2, 1, 0);
  T.hhea = new Bytes().u16(1, 0, 950, -250, 0, advMax, all[0], rsb, all[2], 1, 0, 0, 0, 0, 0, 0, 0, glyphs.length);
  T.maxp = new Bytes().u16(1, 0, glyphs.length, np, nc, 3 * np, 3 * nc, 1, 0, 0, 0, 0, 0, 0, 3, 1);
  const uni = [0, 0, 0, 0], codes = [...map.keys()], used = adv.filter(Boolean);
  for (const [bit, a, b] of RANGES) if (codes.some(c => c >= a && c <= b)) uni[bit >> 5] |= 1 << (bit & 31);
  T['OS/2'] = new Bytes().u16(4, R(used.reduce((s, v) => s + v, 0) / used.length), 400, 5, 0, 650, 600, 0, 75, 650, 600, 0, 350, 50, 300, 0).u8(...new Array(10).fill(0)).u32(...uni).tag('HAND')
    .u16(0x40, Math.min(...codes), Math.min(0xFFFF, Math.max(...codes)), 950, -250, 100, 1050, 350).u32(korean ? 1 | 1 << 19 : 1, 0).u16(480, 680, 0, 32, 4);
  T.hmtx = hmtx;
  T.cmap = cmap(map);
  T.loca = loca;
  T.glyf = glyf;
  T.name = nameTable(info, ver, now);
  T.post = new Bytes().u16(3, 0, 0, 0, -100, 50).u32(0, 0, 0, 0, 0);
  const tags = Object.keys(T).sort((a, b) => a < b ? -1 : 1), n = tags.length, e = Math.floor(Math.log2(n)), sr = 16 * 2 ** e;
  const sum = b => { const v = new DataView(b.buffer, b.byteOffset, b.length); let s = 0; for (let i = 0; i < b.length; i += 4) s = s + v.getUint32(i) >>> 0; return s; };
  const file = new Bytes(glyf.n * 2).u32(0x10000).u16(n, sr, e, 16 * n - sr);
  let at = 12 + 16 * n;
  for (const t of tags) { const len = T[t].n; T[t].pad(4); file.tag(t).u32(sum(T[t].done().slice()), at, len); T[t].at = at; at += T[t].n; }
  for (const t of tags) file.add(T[t]);
  file.pad(4);
  file.v.setUint32(T.head.at + 8, 0xB1B0AFBA - sum(file.done().slice()) >>> 0);
  return file.done().slice();
}

/** -> {bytes, count} */
export function build(kit, rawInfo, progress = () => {}) {
  const info = cleanInfo({ ...INFO, ...rawInfo }), normal = rng(7);
  const chars = [...kit.whole.keys()].sort();
  for (const i of INITIALS) for (const m of MEDIALS) for (const f of FINALS) {
    const c = String.fromCharCode(0xAC00 + INITIALS.indexOf(i) * 588 + MEDIALS.indexOf(m) * 28 + FINALS.indexOf(f));
    if (kit.covers(c)) chars.push(c);
  }
  if (!chars.length) throw Error('폰트로 만들 글자가 없습니다.');
  const gap = clip(kit.style.gap, -.05, .22) * 1000, glyphs = [], adv = [], put = (g, w) => { glyphs.push(g); adv.push(R(w)); return glyphs.length - 1; };
  put(BOX, 600);
  put(BLANK, clip(kit.style.word_gap * 1000 - gap, 180, 900));
  for (const p of kit.all) p.gid = put(simple(p.contours), 0);

  const one = (ch, v) => {
    const [placed, a, s, dy] = variant(kit, ch, v, normal), c = Math.cos(a) * s, n = Math.sin(a) * s, mid = split(ch) ? HM : 250;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    const put2 = placed.map(q => {
      const lim = t => clip(t, -1.99, 1.99);               // TrueType 부품은 2배까지만 늘릴 수 있다
      const m = [lim(c * q.scale[0]), lim(n * q.scale[0]), lim(-n * q.scale[1]), lim(c * q.scale[1])];
      const x = c * q.pos[0] - n * (q.pos[1] - mid), y = n * q.pos[0] + c * (q.pos[1] - mid) + mid + dy, P = q.piece.pts;
      for (let i = 0; i < P.length; i += 2) {
        const u = P[i] * m[0] + P[i + 1] * m[2] + x, w = P[i] * m[1] + P[i + 1] * m[3] + y;
        if (u < x0) x0 = u;
        if (u > x1) x1 = u;
        if (w < y0) y0 = w;
        if (w > y1) y1 = w;
      }
      return { gid: q.piece.gid, m, x, y };
    });
    const w = x1 - x0 + gap + (v ? clip(normal(kit.style.gap_sd * 500), -35, 35) : 0), dx = gap / 2 - x0;
    for (const q of put2) { q.x = R(q.x + dx); q.y = R(q.y); }
    return put(composite(put2, [Math.floor(gap / 2), Math.floor(y0), Math.ceil(x1 - x0 + gap / 2), Math.ceil(y1)]), Math.max(0, w));
  };
  const often = chars.filter(c => !split(c) || COMMON.has(c)), total = chars.length + 2 * often.length;
  let done = 0;
  const layer = (cs, v) => cs.map(c => { if (++done % 500 === 0) progress(done / total * .9); return one(c, v); });
  const first = layer(chars, 0), gidOf = new Map(chars.map((c, i) => [c, first[i]])), ligs = [];
  for (const [t, p] of kit.words) if ([...t].every(c => gidOf.has(c))) {          // 이어 쓴 말은 통째로 한 글리프
    const x = p.size[0] / 2 + gap / 2, g = simple(p.contours.map(c => c.map(q => [q[0] + x, q[1] + p.center[1]])));
    ligs.push({ gid: put(g, Math.max(0, p.size[0] + gap)), parts: [...t].map(c => gidOf.get(c)) });
  }
  const base = often.map(c => gidOf.get(c)), alts = [layer(often, 1), layer(often, 2)];
  if (glyphs.length > 65000) throw Error('글자 모양이 너무 많아 한 폰트에 담을 수 없습니다.');

  const map = new Map(chars.map((c, i) => [c.codePointAt(0), first[i]]));
  for (const c of [0x20, 0xA0, 0x3000]) map.set(c, 1);
  const bytes = pack({ glyphs, adv, map, info, extra: { GSUB: gsub(first, base, alts, ligs) } });
  progress(1);
  return { bytes, count: chars.length };
}
