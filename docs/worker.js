// 오래 걸리는 계산은 화면이 멈추지 않게 여기서 한다.
import { Kit, collect } from './kit.js';
import { learn, splitLine } from './split.js';
import { buildMath } from './math.js';
import { build } from './ttf.js';

onmessage = ({ data: { id, op, args } }) => {
  try {
    if (op === 'split') return postMessage({ id, ok: splitLine(args[0], args[1], learn(args[2], 4)) });
    if (op === 'math') { const r = buildMath(...args); return postMessage({ id, ok: r }, [r.bytes.buffer]); }
    const [lines, paper, info, width] = args;
    const r = build(new Kit({ ...collect(lines, width), paper }), info, p => postMessage({ id, progress: p }));
    postMessage({ id, ok: r }, [r.bytes.buffer]);
  } catch (e) {
    postMessage({ id, error: e.message });
  }
};
