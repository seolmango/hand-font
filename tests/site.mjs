// test_site.py가 부르는 도우미. 표준 입력의 JSON을 처리해 결과를 표준 출력으로 낸다.
import { COMMON, LINES, NEEDS, ASCII, PLAIN_GROUP } from '../docs/hangul.js';
import { Kit, collect } from '../docs/kit.js';
import { buildMath, radical } from '../docs/math.js';
import { learn, splitLine } from '../docs/split.js';
import { readBackup } from '../docs/store.js';
import { build } from '../docs/ttf.js';

let text = '';
for await (const c of process.stdin) text += c;
const d = JSON.parse(text), tryOr = f => { try { return f(); } catch (e) { return { error: e.message }; } };
const out = {
  const: () => ({ lines: LINES, needs: NEEDS, ascii: ASCII, plain: PLAIN_GROUP, common: [...COMMON].join('') }),
  split: () => d.items.map(({ strokes, text }) => tryOr(() => splitLine(strokes, text))),
  build: () => {
    const b = readBackup(d.file), c = collect(b.lines.filter(l => l.ok), b.opts?.width ?? 46), r = build(new Kit({ ...c, paper: b.paper }), d.info ?? {});
    return { ttf: Buffer.from(r.bytes).toString('base64'), count: r.count, words: [...c.words.keys()] };
  },
  math: () => { const r = buildMath(readBackup(d.file).lines, d.info ?? {}, d.width ?? 46); return { ...r, bytes: undefined, ttf: Buffer.from(r.bytes).toString('base64') }; },
  radical: () => radical(d.strokes),
  learn: () => Object.fromEntries([...learn(d.lines, 99)].map(([k, v]) => [k, v.length])),
  read: () => d.files.map(f => tryOr(() => { readBackup(f); return 'ok'; })),
}[d.op]();
process.stdout.write(JSON.stringify(out));
