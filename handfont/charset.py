"""양식에 들어갈 글자 목록과 한글 분해 유틸리티."""
from functools import lru_cache

INITIALS = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"
MEDIALS = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ"
FINALS = ["", *"ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ"]
GROUPS = {"V": "ㅏㅐㅑㅒㅓㅔㅕㅖㅣ", "H": "ㅗㅛㅜㅠㅡ", "X": "ㅘㅙㅚㅝㅞㅟㅢ"}
GROUP_OF = {m: g for g, ms in GROUPS.items() for m in ms}

# 겹받침은 실제로 쓰이는 글자로 받는다.
SEEDS = "값넋앉많닭젊밟핥읊싫곬"
COMMON = ("이다는을가에하고의지사한도로를은기시리어나서대자그아있수해일게인것들없요"
          "거말우정보내부면니만원라전제스야여구오안주")
N_COMMON = 36
LOOSE_JAMO = "ㅋㅎㅠㅜㅇㄴ"
ASCII = "".join(chr(c) for c in range(33, 127))
EXTRA = "0123456789.,?!"          # 자주 나오는 것은 한 번 더
TYPO = "“”‘’…·"

FREE_LINES = [
    "오늘 하루도 참 길었다 그래도 괜찮아",
    "나는 글씨를 예쁘게 쓰지 못한다",
    "하지만 이게 바로 내 손글씨다",
    "비가 오면 창문을 열고 음악을 듣는다",
    "내일은 조금 더 일찍 일어나야지",
]

COLS, ROWS = 10, 12


def split(ch):
    n = ord(ch) - 0xAC00
    if not 0 <= n < 11172:
        return None
    return INITIALS[n // 588], MEDIALS[n % 588 // 28], FINALS[n % 28]


def join(i, m, f=""):
    return chr(0xAC00 + INITIALS.index(i) * 588 + MEDIALS.index(m) * 28 + FINALS.index(f))


def is_common(ch):
    """실제로 쓰이는 2350자(KS X 1001)인가. 나머지는 euc-kr에서 8바이트로 풀어 쓴다."""
    try:
        return len(ch.encode("euc-kr")) == 2
    except UnicodeEncodeError:
        return False


def layout(ch):
    _, m, f = split(ch)
    return GROUP_OF[m] + ("f" if f else "")


@lru_cache
def core_syllables():
    """초성 19 x 배치 6 = 114자. 모든 중성/종성이 고르게 나오도록 고른다."""
    taken = {(split(c)[0], layout(c)): c for c in SEEDS}
    med, fin = {}, {}

    def count(c):
        _, m, f = split(c)
        med[m, bool(f)] = med.get((m, bool(f)), 0) + 1
        fin[f] = fin.get(f, 0) + 1

    for c in taken.values():
        count(c)
    singles = [f for f in FINALS[1:] if not any(split(c)[2] == f for c in SEEDS)]
    for hasf in (True, False):
        for g, ms in GROUPS.items():
            for i in INITIALS:
                key = i, g + ("f" if hasf else "")
                if key in taken:
                    continue

                def cost(c):
                    _, m, f = split(c)
                    rare = 0 if is_common(c) else 3
                    return 2 * med.get((m, hasf), 0) + (2 * fin.get(f, 0) if hasf else 0) + rare
                best = min((join(i, m, f) for m in ms for f in (singles if hasf else [""])), key=cost)
                taken[key] = best
                count(best)
    return sorted(taken.values())


@lru_cache
def cells():
    """[(id, 글자)] 양식 순서대로."""
    core = core_syllables()
    common = [c for c in COMMON if c not in core][:N_COMMON]
    chars = [*core, *common, *LOOSE_JAMO, *ASCII, *EXTRA, *TYPO]
    return [(f"c{n:03d}", c) for n, c in enumerate(chars)]


def pages():
    cs, per = cells(), COLS * ROWS
    return [cs[i:i + per] for i in range(0, len(cs), per)]
