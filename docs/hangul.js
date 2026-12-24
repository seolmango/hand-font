// 한글 분해, 받아 쓸 문장, 자모 뼈대. handfont/의 charset.py, lines.py, segment.py와 같은 내용이다.
export const INITIALS = [...'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'];
export const MEDIALS = [...'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'];
export const FINALS = ['', ...'ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'];
export const GROUP_OF = {};
for (const [g, ms] of [['V', 'ㅏㅐㅑㅒㅓㅔㅕㅖㅣ'], ['H', 'ㅗㅛㅜㅠㅡ'], ['X', 'ㅘㅙㅚㅝㅞㅟㅢ']]) for (const m of ms) GROUP_OF[m] = g;
export const LOOSE = 'ㅋㅎㅠㅜㅇㄴ';
export const ASCII = Array.from({ length: 94 }, (_, k) => String.fromCharCode(33 + k)).join('');

export function split(ch) {
  const n = ch.charCodeAt(0) - 0xAC00;
  if (!(n >= 0 && n < 11172)) return null;
  return [INITIALS[Math.floor(n / 588)], MEDIALS[Math.floor(n % 588 / 28)], FINALS[n % 28]];
}
export const layout = ch => { const [, m, f] = split(ch); return GROUP_OF[m] + (f ? 'f' : ''); };

// 실제로 쓰이는 2350자(KS X 1001)
export const COMMON = (() => {
  const b = new Uint8Array(25 * 94 * 2);
  let n = 0;
  for (let a = 0xB0; a <= 0xC8; a++) for (let c = 0xA1; c <= 0xFE; c++) { b[n++] = a; b[n++] = c; }
  return new Set(new TextDecoder('euc-kr').decode(b));
})();

// id는 저장된 글씨와 이어지므로 이미 쓴 줄의 id는 바꾸지 않는다.
const CORE = ['오늘 하루도 참 길었다', '그래도 괜찮아 뭐 어때', '나는 글씨를 예쁘게 못 쓴다', '하지만 이게 내 손글씨다',
  '비가 와서 창문을 닫았다', '커피 한 잔 마시고 싶다', '얘야 밖에 눈이 쌓였어', '쟤는 왜 자꾸 웃을까',
  '빨리 뛰면 넘어질 텐데', '꽃잎이 바람에 흩날렸다', '값이 싸고 맛도 좋네요', '의자에 앉아 책을 읽었다',
  '저녁엔 파를 썰어 볶았다', '뾰족한 돌을 밟지 마세요', '계획은 늘 바뀌기 마련', '쥐가 뒤뜰로 휙 숨었다',
  '넋을 잃고 시를 읊었다', '개가 그릇을 핥고 있다', '부엌 옆 쪽문이 닫혔다', '귀여운 돼지 꿈을 꿨다',
  '쾌적한 웬만한 궤짝', '한 곬으로 흐르는 물', '쑥떡 쪄서 나눠 줬다', '티셔츠를 꿰매 봤다', '젊은 화가의 붓끝',
  '휴지는 낮에 집어 둬', '코트에 토끼풀이 묻다', '쉬면서 햇볕을 쬐었다', '최대한 튀지 말자'];
const MORE = ['안녕하세요 반갑습니다', '그런데 말이야 있잖아', '어제는 정말 즐거웠어', '우리 같이 밥 먹으러 가자',
  '아무것도 하기 싫은 날', '그렇게 생각할 수도 있지', '사람은 누구나 실수한다', '내일 다시 해 보려고 한다',
  '좋은 아침입니다 여러분', '조금만 더 기다려 주세요', '학교에서 친구를 만났다', '고맙습니다 또 올게요'];
const GRID = ['ABCDEFGHIJKLM', 'NOPQRSTUVWXYZ', 'abcdefghijklm', 'nopqrstuvwxyz', '0123456789', '.,?!:;\'"-~', '()[]{}<>/\\|_', '@#$%&*+=^`', 'ㅋㅎㅠㅜㅇㄴ“”‘’…·'];
// 수식과 특수 기호(선택)
const MATH = ['×÷±≠≈≤≥∞√∝', '∑∏∫∮∂∇∴∵∠⊥', '∈∉⊂⊃⊆∪∩∅∀∃', '→←↑↓↔⇒⇔∥', 'αβγδεζηθκλ', 'μνξπρστφψω', 'ΓΔΘΛΞΠΣΦΨΩ', '°℃₩€○□△☆♡※'];
const rows = (p, ts, kind, core, from = 0) => ts.map((text, n) => ({ id: p + String(n + from).padStart(2, '0'), text, kind, core }));
export const LINES = [...rows('s', CORE, 'line', true), ...rows('g', GRID, 'grid', true), ...rows('g', MATH, 'grid', false, GRID.length), ...rows('m', MORE, 'line', false)];
export const NEEDS = [...INITIALS.map(j => [1, j]), ...MEDIALS.map(j => [2, j]), ...FINALS.slice(1).map(j => [3, j])];

// ---- 자모 뼈대. 1x1 상자 안의 획 ----
const circle = (cx = .5, cy = .5, rx = .5, ry = .5) => Array.from({ length: 17 }, (_, k) => [cx + rx * Math.cos(k * Math.PI / 8), cy + ry * Math.sin(k * Math.PI / 8)]);
const C = {
  ㄱ: [[[0, 0], [1, 0], [.85, 1]]], ㄴ: [[[0, 0], [0, 1], [1, 1]]], ㄷ: [[[1, 0], [0, 0], [0, 1], [1, 1]]],
  ㄹ: [[[0, 0], [1, 0], [1, .5], [0, .5], [0, 1], [1, 1]]], ㅁ: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]],
  ㅂ: [[[0, 0], [0, 1], [1, 1], [1, 0]], [[0, .5], [1, .5]]], ㅅ: [[[.5, 0], [0, 1]], [[.45, .35], [1, 1]]], ㅇ: [circle()],
  ㅈ: [[[0, 0], [1, 0]], [[.55, 0], [0, 1]], [[.45, .45], [1, 1]]],
  ㅊ: [[[.35, 0], [.65, 0]], [[0, .25], [1, .25]], [[.55, .25], [0, 1]], [[.45, .6], [1, 1]]],
  ㅋ: [[[0, 0], [1, 0], [.85, 1]], [[0, .5], [.95, .5]]], ㅌ: [[[1, 0], [0, 0], [0, 1], [1, 1]], [[0, .5], [1, .5]]],
  ㅍ: [[[0, 0], [1, 0]], [[.3, 0], [.3, 1]], [[.7, 0], [.7, 1]], [[0, 1], [1, 1]]],
  ㅎ: [[[.35, 0], [.65, 0]], [[0, .25], [1, .25]], circle(.5, .7, .35, .3)],
};
const PAIRS = { ㄲ: 'ㄱㄱ', ㄸ: 'ㄷㄷ', ㅃ: 'ㅂㅂ', ㅆ: 'ㅅㅅ', ㅉ: 'ㅈㅈ', ㄳ: 'ㄱㅅ', ㄵ: 'ㄴㅈ', ㄶ: 'ㄴㅎ', ㄺ: 'ㄹㄱ', ㄻ: 'ㄹㅁ', ㄼ: 'ㄹㅂ', ㄽ: 'ㄹㅅ', ㄾ: 'ㄹㅌ', ㄿ: 'ㄹㅍ', ㅀ: 'ㄹㅎ', ㅄ: 'ㅂㅅ' };
const V = {
  ㅏ: [[[0, 0], [0, 1]], [[0, .5], [1, .5]]], ㅑ: [[[0, 0], [0, 1]], [[0, .35], [1, .35]], [[0, .65], [1, .65]]],
  ㅓ: [[[1, 0], [1, 1]], [[0, .5], [1, .5]]], ㅕ: [[[1, 0], [1, 1]], [[0, .35], [1, .35]], [[0, .65], [1, .65]]], ㅣ: [[[.8, 0], [.8, 1]]],
  ㅐ: [[[0, 0], [0, 1]], [[1, 0], [1, 1]], [[0, .5], [1, .5]]], ㅒ: [[[0, 0], [0, 1]], [[1, 0], [1, 1]], [[0, .35], [1, .35]], [[0, .65], [1, .65]]],
  ㅔ: [[[.5, 0], [.5, 1]], [[1, 0], [1, 1]], [[0, .5], [.5, .5]]], ㅖ: [[[.5, 0], [.5, 1]], [[1, 0], [1, 1]], [[0, .35], [.5, .35]], [[0, .65], [.5, .65]]],
  ㅗ: [[[.5, 0], [.5, 1]], [[0, 1], [1, 1]]], ㅛ: [[[.3, 0], [.3, 1]], [[.7, 0], [.7, 1]], [[0, 1], [1, 1]]],
  ㅜ: [[[0, 0], [1, 0]], [[.5, 0], [.5, 1]]], ㅠ: [[[0, 0], [1, 0]], [[.3, 0], [.3, 1]], [[.7, 0], [.7, 1]]], ㅡ: [[[0, .3], [1, .3]]],
};
const MIXED = { ㅘ: 'ㅗㅏ', ㅙ: 'ㅗㅐ', ㅚ: 'ㅗㅣ', ㅝ: 'ㅜㅓ', ㅞ: 'ㅜㅔ', ㅟ: 'ㅜㅣ', ㅢ: 'ㅡㅣ' };
// 흘려 쓸 때 흔한 다른 모양
const ALT = {
  ㅈ: [[[[0, 0], [1, 0], [0, 1]], [[.5, .5], [1, 1]]], [[[0, 0], [.9, 0], [.2, .55], [.9, .55], [1, 1]]]],
  ㅊ: [[[[.2, 0], [.8, 0]], [[0, .3], [1, .3], [0, 1]], [[.5, .65], [1, 1]]], [[[0, 0], [.8, 0]], [[.2, .35], [1, .35], [.2, .7], [.9, .7], [1, 1]]]],
  ㄹ: [[[[0, 0], [1, .05], [.9, .4], [0, 1], [1, 1]]]], ㅌ: [[[[1, 0], [0, .1], [0, .9], [1, 1]], [[0, .5], [1, .45]]]],
  ㅋ: [[[[0, 0], [1, 0], [.4, 1]], [[0, .5], [.8, .45]]]], ㄱ: [[[[0, 0], [1, 0], [.3, 1]]]],
  ㅂ: [[[[0, 0], [0, 1], [1, 1], [1, 0]], [[0, .6], [1, .6]]]], ㅎ: [[[[.5, 0], [.5, .2]], [[0, .28], [1, .28]], circle(.5, .7, .35, .3)]],
};
function sample(strokes, [x0, y0, x1, y1], step = .045) {
  const out = [];
  for (const s of strokes) {
    const q = s.map(([x, y]) => [x * (x1 - x0) + x0, y * (y1 - y0) + y0]);
    for (let i = 1; i < q.length; i++) {
      const [a, b] = [q[i - 1], q[i]], dx = b[0] - a[0], dy = b[1] - a[1];
      const n = Math.max(2, Math.floor(Math.hypot(dx, dy) / step) + 1);
      for (let k = 0; k < n; k++) out.push([a[0] + dx * k / (n - 1), a[1] + dy * k / (n - 1), dx, dy]);
    }
  }
  return out;
}
function raw(role, j) {
  const box = [0, 0, 1, 1];
  if (role === 2) {
    if (!MIXED[j]) return [sample(V[j], box)];
    const [a, b] = MIXED[j], out = [];
    for (const [x, y] of [[.55, .5], [.7, .6], [.7, .35], [.62, .75]]) for (const low of [.85, 1])
      out.push([...sample(V[a], [0, y, x, low]), ...sample(V[b], [x + .08, 0, 1, 1])]);
    return out;
  }
  const all = c => [C[c], ...(ALT[c] || [])];
  if (!PAIRS[j]) return all(j).map(p => sample(p, box));
  const [a, b] = PAIRS[j], out = [];
  for (const x of [.42, .52]) for (const p of all(a)) for (const q of all(b)) out.push([...sample(p, [0, 0, x, 1]), ...sample(q, [x + .06, 0, 1, 1])]);
  return out;
}
const memo = new Map();
/** 점 [x, y, 방향x, 방향y]들을 상자에 꽉 차게 늘린 견본으로. 납작한 축은 가운데(.5)에 둔다. */
export function template(p) {
  if (p.length > 36) p = Array.from({ length: 36 }, (_, i) => p[Math.round(i * (p.length - 1) / 35)]);
  const axis = k => {
    let lo = 1e9, hi = -1e9;
    for (const q of p) { lo = Math.min(lo, q[k]); hi = Math.max(hi, q[k]); }
    const w = hi - lo, flat = w < .05;
    return [Float64Array.from(p, q => flat ? .5 : (q[k] - lo) / w), Float64Array.from(p, q => flat ? 0 : q[k + 2] / w)];
  };
  const [x, tx] = axis(0), [y, ty] = axis(1);
  return { x, y, tx, ty };
}
/** 자모가 가질 수 있는 모양들. */
export function shapes(role, j) {
  const key = (role === 2 ? 2 : 1) + j;
  if (!memo.has(key)) memo.set(key, raw(role, j).map(template));
  return memo.get(key);
}
