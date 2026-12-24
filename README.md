# 내 손글씨 폰트

태블릿에 문장을 쓰면 한글 11,172자와 영문, 숫자, 기호가 들어 있는 표준 TrueType 폰트(TTF)를 만들어 줍니다.
바로 써 보기: https://seolmango.github.io/hand-font/

## 이렇게 됩니다

실제 손글씨로 만든 예시입니다.

**1. 문장을 평소처럼 씁니다**

<img src="docs/img/1-write.png" width="700" alt="손으로 쓴 문장: 저녁엔 파를 썰어 볶았다">

**2. 획이 초성(빨강), 중성(파랑), 종성(초록)으로 나뉩니다**

<img src="docs/img/2-split.png" width="700" alt="같은 문장을 초성, 중성, 종성 색으로 나눈 모습">

**3. 나눈 자모를 모아 폰트를 만듭니다. 같은 문장을 폰트로 입력한 모습입니다**

<img src="docs/img/3-font.png" width="700" alt="같은 문장을 완성된 폰트로 입력한 모습">

**4. 한 번도 쓰지 않은 글자도 내 글씨로 나옵니다.** 주황색이 손으로 쓴 적 없는 글자입니다

<img src="docs/img/4-sample.png" width="700" alt="새 문장을 폰트로 입력한 모습. 쓴 적 없는 글자는 주황색">

**5. Word 수식 편집기용 폰트도 만들 수 있습니다.** 실제 Word에서 뽑은 화면입니다

<img src="docs/img/5-math.png" width="600" alt="Word에서 손글씨 수식 폰트로 쓴 근의 공식, 합과 적분, 행렬">

## 쓰는 법

서버 없이 브라우저 안에서만 도는 정적 사이트(`docs/`)입니다. 빌드 과정이 없어 `docs/` 폴더를 그대로 올리면 됩니다.
GitHub Pages에서는 Settings → Pages → Deploy from a branch → `main`의 `/docs`를 고릅니다.

1. **쓰기**에서 문장을 쓰면 바로 글자와 초성/중성/종성으로 나뉩니다. 틀린 곳은 고치거나 다시 씁니다
2. 문장 29개와 영문, 숫자, 기호 9줄을 다 쓰면 모든 글자를 만들 수 있습니다 (12문장은 선택)
   - 일반 기호(「」 ★ ♪ © £ …)와 수식 폰트용 기호(연산자, 화살표, 그리스 문자, 𝔸 𝒜 𝔄 …)는 선택입니다. 쓰고 싶은 칸만 채우면 됩니다.
   - 쓰지 않아도 ①, Ⅳ, ㎝, ½, é, ñ, 「」, ●, → 같은 글자는 쓴 글자를 조합하거나 간단한 도형으로 만듭니다. 위첨자와 아래첨자(² ₁ 등)는 쓴 숫자로 자동으로 만듭니다
3. **폰트**에서 이름과 정보를 적고 만들어서 써 본 뒤 TTF를 저장합니다
   - Word 수식 편집기용 폰트도 따로 만들 수 있습니다. 쓰지 않은 연산자는 쓴 글자(`+ - <` 등)를 조합해 모두 채우고, 쓰지 않은 그리스 문자와 필기체는 Word의 기본 수식 글꼴로 나옵니다
4. **보관**에서 쓴 글씨를 파일로 내보내 둡니다. 예전에 내보낸 파일도 그대로 불러옵니다

쓴 글씨는 그 브라우저에만 저장되고 어디로도 보내지 않습니다. 브라우저 데이터를 지우면 함께 사라집니다.

폰트에는 자주 쓰는 글자마다 모양 3벌(`calt`)과 이어 쓴 말(`liga`)이 들어갑니다. 둘 다 OpenType 표준 기능이며,
지원하지 않는 프로그램에서는 기본 모양으로 나옵니다.

- `hangul.js` 문장과 자모 뼈대 · `split.js` 획을 글자와 자모로 나누기 · `kit.js` 윤곽선과 자모 조합 · `ttf.js` 폰트 파일 쓰기 · `symbols.js` 안 쓴 기호 짜 맞추기 · `math.js` 수식용 폰트(OpenType MATH)
- `guide.woff` 쓰기 화면의 견본 글꼴. STIXGeneral에서 필요한 글자만 남긴 것으로 SIL Open Font License를 따릅니다(`guide-LICENSE.txt`)
- `store.js` 저장과 백업 · `worker.js` 뒤에서 계산 · `app.js`, `index.html` 화면 · `sw.js` 인터넷 없이 열기

## 고치고 시험하기

사이트에는 설치할 것이 없습니다. 아래 도구는 개발할 때만 씁니다. 시험에는 Node.js와 Python이 필요합니다.

```
py -3 -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python -m unittest discover tests
.venv\Scripts\python -m http.server 5180 --bind 127.0.0.1 -d docs
```

받아 쓸 문장의 id와 내용은 이미 쓴 글씨와 이어지므로 바꾸지 말고 새 id로 덧붙입니다.
