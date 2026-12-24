// 쓴 글씨를 이 브라우저(IndexedDB)에 저장하고, 계산은 worker에 맡긴다. 밖으로 보내는 것은 없다.
import { ASCII, LINES, NEEDS, split, PLAIN_GROUP } from './hangul.js';
import { bbox, tidy } from './split.js';
import { INFO, cleanInfo } from './ttf.js';

const BY = new Map(LINES.map(l => [l.id, l])), DOUBT = .16;      // 글자당 나누기 비용이 이보다 크면 확인을 권한다
const lines = new Map(), syls = t => [...t].filter(c => c !== ' ');
const drafts = new Map();
let db, meta = {}, paper = null, font = null, math = null;
const jobs = {};
const fresh = () => ({ rev: 0, opts: { width: 46, paper: true }, info: { ...INFO }, exported: 0 });

// ---- 저장소 ----
const wait = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
/** 여러 값을 한 번에 저장한다. undefined는 지운다. */
function put(pairs) {
  return new Promise((ok, no) => {
    const t = db.transaction('kv', 'readwrite'), s = t.objectStore('kv');
    for (const [k, v] of pairs) if (v === undefined) s.delete(k); else s.put(v, k);
    t.oncomplete = ok;
    t.onerror = t.onabort = () => no(Error('저장하지 못했습니다. 기기의 저장 공간을 확인해 주세요.'));
  });
}
export async function open() {
  const r = indexedDB.open('hand-font', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  db = await wait(r);
  db.onversionchange = () => db.close();
  const s = db.transaction('kv').objectStore('kv'), [keys, vals] = await Promise.all([wait(s.getAllKeys()), wait(s.getAll())]);
  meta = fresh();
  keys.forEach((k, i) => {
    if (k.startsWith('line:') && BY.has(k.slice(5))) lines.set(k.slice(5), { ...vals[i], text: BY.get(k.slice(5)).text });
    else if (k.startsWith('draft:')) drafts.set(k.slice(6), vals[i]);
    else if (k === 'meta') meta = { ...meta, ...vals[i] };
    else if (k === 'paper') paper = vals[i];
    else if (k === 'font') font = vals[i];
    else if (k === 'math') math = vals[i];
  });
}
async function putLine(ln, extra = []) {
  const m = { ...meta, rev: meta.rev + 1 };
  await put([['line:' + ln.id, ln], ['meta', m], ...extra]);
  if (!lines.size) navigator.storage?.persist?.().catch(() => {});     // 브라우저가 함부로 지우지 않게 부탁한다
  lines.set(ln.id, ln);
  meta = m;
  return ln;
}

// ---- 계산 ----
let worker, seq = 0;
const calls = new Map();
function ask(op, args, onProgress) {
  if (!worker) {
    worker = new Worker(new URL('worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data: d }) => {
      const c = calls.get(d.id);
      if (!c) return;
      if ('progress' in d) return c.onProgress?.(d.progress);
      calls.delete(d.id);
      if (d.error) c.no(Error(d.error)); else c.ok(d.ok);
    };
    worker.onerror = e => {
      e.preventDefault();
      for (const c of calls.values()) c.no(Error('계산을 시작하지 못했습니다. 브라우저를 최신 버전으로 올려 주세요.'));
      calls.clear();
      worker = null;
    };
  }
  return new Promise((ok, no) => { calls.set(++seq, { ok, no, onProgress }); worker.postMessage({ id: seq, op, args }); });
}

// ---- 줄 ----
export const get = id => lines.get(id) || null;
/** 확인을 마친 다른 문장들. 본인 자모 견본으로 써서, 쓸수록 더 잘 나눈다. */
const taught = id => [...lines.values()].filter(l => l.kind === 'line' && l.ok && l.id !== id);
/** 아직 나누지 않은, 쓰던 문장. 탭을 옮기거나 새로고침해도 남아 있게 한다. d가 없으면 지운다. */
export const getDraft = id => drafts.get(id) || null;
export async function putDraft(id, d) {
  await put([['draft:' + id, d || undefined]]);
  if (d) drafts.set(id, d); else drafts.delete(id);
}
/** 다 지운 줄을 없앤다. */
export async function clear(id) {
  const m = { ...meta, rev: meta.rev + 1 };
  await put([['line:' + id, undefined], ['meta', m]]);
  lines.delete(id);
  meta = m;
}
/** 획이 들어 있는, 또는 가장 가까운 칸의 번호 */
export function cellOf(q, cells) {
  const b = bbox(q), x = (b[0] + b[2]) / 2, y = (b[1] + b[3]) / 2;
  const d = cells.map(([cx, cy, cw, ch]) => Math.max(0, Math.abs(x - cx - cw / 2) - cw / 2) + Math.max(0, Math.abs(y - cy - ch / 2) - ch / 2));
  return d.indexOf(Math.min(...d));
}
/** 새로 쓴 줄을 나눠서 저장한다. 문장은 사람이 확인하기 전까지 폰트에 쓰지 않는다. */
export async function write(id, strokes, w, h, cells) {
  const { text, kind } = BY.get(id), ln = { id, text, kind, w, h };
  if (kind === 'line') {
    const { cost, ...r } = await ask('split', [strokes, text, taught(id)]);
    const done = await putLine({ ...ln, ...r, flag: cost.map(c => c > DOUBT), ok: false }, [['draft:' + id, undefined]]);
    drafts.delete(id);
    return done;
  }
  const st = tidy(strokes, cells[0][3] * .5);
  if (!st.length) throw Error('쓴 글씨가 없습니다.');
  const lab = st.map(q => [cellOf(q, cells), 1]);
  return putLine({ ...ln, atoms: st.map(q => q.map(p => p.map(v => Math.round(v * 100) / 100))), src: st.map((_, i) => i), lab, cells, ok: new Set(lab.map(l => l[0])).size === cells.length });
}
/** 나눈 결과를 고친다. ok면 확인을 마친 것으로 한다. seen은 방금 고친 글자. */
export async function edit(id, { atoms, src, lab }, ok, seen) {
  const ln = lines.get(id), chars = syls(ln.text);
  if (ok) {
    const have = new Set(lab.filter(Boolean).map(l => l.join()));
    const bad = chars.filter((c, k) => split(c).some((j, r) => j && !have.has([k, r + 1].join())));
    if (bad.length) throw Error('자모가 빠진 글자가 있습니다: ' + bad.join(' '));
  }
  return putLine({ ...ln, atoms, src, lab, ok, flag: ln.flag.map((f, k) => f && !ok && k !== seen) });
}
/** 문장 속 글자 하나를 다시 쓴 것으로 바꾼다. 원래 글자의 자리와 키에 맞춘다. */
export async function rewrite(id, k, strokes) {
  const ln = lines.get(id), r = await ask('split', [strokes, syls(ln.text)[k], taught(id)]), mine = l => l && l[0] === k;
  const old = ln.atoms.filter((_, n) => mine(ln.lab[n])), b = bbox(...r.atoms), o = old.length ? bbox(...old) : null;
  const size = o ? o[3] - o[1] : ln.em, c = o ? [(o[0] + o[2]) / 2, (o[1] + o[3]) / 2] : [ln.w / 2, ln.h / 2];
  const s = Math.min(1.4 * ln.em, Math.max(.5 * ln.em, size)) / Math.max(b[3] - b[1], .5 * (b[2] - b[0]), 1);
  const moved = r.atoms.map(q => q.map(p => [(p[0] - (b[0] + b[2]) / 2) * s + c[0], (p[1] - (b[1] + b[3]) / 2) * s + c[1], p[2]]));
  let at = ln.lab.findIndex(l => l && l[0] >= k);
  if (at < 0) at = ln.lab.length;
  const base = Math.max(0, ...ln.src) + 1, swap = (a, add) => [...a.filter((_, n) => n < at && !mine(ln.lab[n])), ...add, ...a.filter((_, n) => n >= at && !mine(ln.lab[n]))];
  return putLine({ ...ln, ok: false, flag: ln.flag.map((f, i) => i === k ? r.cost[0] > DOUBT * 1.4 : f),
    atoms: swap(ln.atoms, moved), src: swap(ln.src, r.src.map(n => base + n)), lab: swap(ln.lab, r.lab.map(l => [k, l[1]])) });
}

export function list() {
  const have = new Set(), got = new Set();
  for (const ln of lines.values()) if (ln.ok || ln.kind === 'grid') {
    if (ln.kind === 'grid') for (const l of ln.lab) { if (l) got.add([...ln.text][l[0]]); }
    else for (const c of syls(ln.text)) split(c).forEach((j, r) => j && have.add(r + 1 + j));
  }
  return {
    lines: LINES.map(l => ({ ...l, state: !lines.has(l.id) ? 'none' : lines.get(l.id).ok ? 'done' : 'check' })),
    opts: meta.opts, info: meta.info, exported: meta.exported, paper: paper?.letters.length || 0,
    miss: NEEDS.filter(([r, j]) => !have.has(r + j)).map(([r, j]) => ['', '초성', '중성', '종성'][r] + ' ' + j),
    misschars: [...ASCII].filter(c => !got.has(c)).join(''),
    plain: PLAIN_GROUP, letters: [...got].some(c => /[A-Za-z0-9]/.test(c)), font: status('font', font), math: status('math', math),
  };
}

// ---- 폰트 ----
async function setMeta(change) { const m = { ...meta, ...change }; await put([['meta', m]]); meta = m; }
export const setOpts = opts => setMeta({ opts, rev: meta.rev + 1 });
export const fontBytes = () => font.bytes;
export const mathBytes = () => math.bytes;
function status(kind, f) {
  return jobs[kind] || (f ? { state: 'done', progress: 1, name: f.name, count: f.count, size: f.bytes.length, at: f.at, made: f.made, wrote: f.wrote, fresh: f.rev === meta.rev } : { state: 'none', progress: 0 });
}
/** kind: 'font'(일반 폰트) 또는 'math'(수식용 폰트) */
export async function build(kind, raw, changed) {
  if (jobs[kind]?.state === 'running') return;
  const info = cleanInfo(raw);
  await setMeta({ info });
  const rev = meta.rev, use = meta.opts.paper ? paper : null, mine = [...lines.values()].filter(l => l.ok || l.kind === 'grid');
  const job = jobs[kind] = { state: 'running', progress: 0 };
  changed();
  try {
    const args = kind === 'math' ? [mine.filter(l => l.kind === 'grid'), info, meta.opts.width] : [mine, use, info, meta.opts.width];
    const r = await ask(kind === 'math' ? 'math' : 'build', args, p => { job.progress = p; changed(); }), f = { name: info.name, ...r, rev, at: Date.now() };
    await put([[kind, f]]);
    if (kind === 'math') math = f; else font = f;
    delete jobs[kind];
  } catch (e) {
    jobs[kind] = { state: 'error', progress: 0, error: e.message };
  }
}

// ---- 내보내기, 불러오기 ----
export async function backup() {
  await setMeta({ exported: Date.now() });
  return JSON.stringify({ app: 'hand-font', v: 1, lines: [...lines.values()], paper, info: meta.info, opts: meta.opts });
}
const num = v => typeof v === 'number' && Number.isFinite(v), int = v => Number.isInteger(v) && v >= 0;
/** 파일 내용이 우리가 쓰는 모양인지 하나하나 확인한다. */
export function readBackup(text) {
  const bad = () => { throw Error('이 프로그램에서 내보낸 파일이 아니거나 내용이 손상되었습니다.'); }, need = c => c || bad(), arr = a => need(Array.isArray(a)) && a;
  let d;
  try { d = JSON.parse(text); } catch { bad(); }
  need(d && d.app === 'hand-font');
  if (d.v !== 1) throw Error('더 새로운 버전에서 만든 파일입니다. 사이트를 새로고침한 뒤 다시 불러와 주세요.');
  const points = (a, k) => arr(a).map(p => need(arr(p).length === k && p.every(num)) && p);
  const out = arr(d.lines ?? []).filter(l => need(typeof l?.id === 'string') && BY.has(l.id)).map(l => {      // 모르는 줄은 건너뛴다
    const t = BY.get(l.id), n = t.kind === 'line' ? syls(t.text).length : [...t.text].length;
    need(num(l.w) && l.w > 0 && num(l.h) && l.h > 0 && arr(l.atoms).length && arr(l.src).length === l.atoms.length && arr(l.lab).length === l.atoms.length);
    const ln = { id: t.id, text: t.text, kind: t.kind, w: l.w, h: l.h, ok: l.ok === true, src: l.src.map(v => need(int(v)) && v),
      atoms: l.atoms.map(q => need(arr(q).length) && points(q, 3)), lab: l.lab.map(x => x === null ? null : need(arr(x).length === 2 && int(x[0]) && x[0] < n && [1, 2, 3].includes(x[1])) && x) };
    if (t.kind === 'grid') return { ...ln, cells: need(points(l.cells, 4).length === n && l.cells.every(c => c[2] > 0 && c[3] > 0)) && l.cells };
    return { ...ln, em: need(num(l.em) && l.em > 0) && l.em, flag: need(arr(l.flag).length === n) && l.flag.map(Boolean) };
  });
  let pap = null;
  if (d.paper) {
    pap = { style: null, letters: arr(d.paper.letters).map(l => {
      need(typeof l?.ch === 'string' && l.ch.length === 1 && l.parts && typeof l.parts === 'object');
      const parts = {};
      for (const r of split(l.ch) ? [1, 2, 3] : [1]) if (l.parts[r]) parts[r] = arr(l.parts[r]).map(c => need(arr(c).length > 2) && points(c, 2));
      return { ch: l.ch, doubt: num(l.doubt) ? l.doubt : 0, parts };
    }) };
    if (d.paper.style) { const s = d.paper.style; need(['wobble', 'gap', 'gap_sd', 'word_gap'].every(k => num(s[k]))); pap.style = { wobble: s.wobble, gap: s.gap, gap_sd: s.gap_sd, word_gap: s.word_gap }; }
  }
  const res = { lines: out, paper: pap, info: null, opts: null };
  if (d.info) try { res.info = cleanInfo(d.info); } catch { /* 이름이 이상하면 지금 것을 둔다 */ }
  if (d.opts && num(d.opts.width)) res.opts = { width: Math.min(80, Math.max(24, d.opts.width)), paper: d.opts.paper !== false };
  return res;
}
export async function restore(d) {
  const m = { ...meta, rev: meta.rev + 1, info: d.info || meta.info, opts: d.opts || meta.opts };
  await put([...d.lines.flatMap(l => [['line:' + l.id, l], ['draft:' + l.id, undefined]]), ...(d.paper ? [['paper', d.paper]] : []), ['meta', m]]);
  for (const l of d.lines) { lines.set(l.id, l); drafts.delete(l.id); }
  if (d.paper) paper = d.paper;
  meta = m;
}
export async function wipe() {
  const t = db.transaction('kv', 'readwrite');
  await wait(t.objectStore('kv').clear());
}
