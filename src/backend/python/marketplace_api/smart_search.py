import base64
import logging
import re
import threading
from collections import OrderedDict
from datetime import datetime
from decimal import Decimal
from math import isfinite
from unicodedata import normalize
from urllib.error import URLError

from .ai_client import ai_available, chat_json

logger = logging.getLogger(__name__)

DORM_ZONES = [
    ["男一舍", "男二舍", "男三舍", "男四舍"],
    ["男五舍", "男六舍", "男七舍", "男八舍"],
    ["女一舍", "女二舍", "女三舍", "女四舍"],
    ["女五舍", "女六舍", "女七舍", "女八舍"],
    ["女九舍", "女十舍", "女十一舍", "女十二舍"],
    ["女十三舍", "女十四舍"],
]
DORM_LIST = [dorm for zone in DORM_ZONES for dorm in zone]

WEIGHTS = {
    "relevance": 0.38,
    "price": 0.16,
    "distance": 0.14,
    "condition": 0.10,
    "urgency": 0.14,
    "freshness": 0.08,
}
PREFER_BOOST = {"cheap": 1.8, "nearby": 1.8, "immediate": 1.8}
RELEVANCE_GATE = (0.55, 0.45)
DISTANCE_SCORE = (1.0, 0.65, 0.3)
BADGE_TAGS = {
    "sweet": {"甜甜價"},
    "urgent": {"急售", "退宿倒數", "釋放空間"},
    "immediate": {"可立即取貨", "即刻可取貨", "可立即面交"},
}
CONDITION_RULES = [
    (re.compile(r"不正常|不能用|無法使用|故障|損壞|瑕疵|破損|壞掉|有問題|裂"), 0.2, "有瑕疵"),
    (re.compile(r"全新|未拆|未使用|未開封"), 1.0, "全新"),
    (re.compile(r"九成新|9成新|9 成新|近全新|99新|95新"), 0.9, "九成新"),
    (re.compile(r"八成新|8成新|8 成新|狀況良好|功能正常|正常使用|運作正常"), 0.75, "功能正常"),
    (re.compile(r"七成新|7成新|使用痕跡|有使用感"), 0.6, "有使用痕跡"),
]
SYNONYM_GROUPS = [
    ["除濕機", "除溼機", "除濕器", "乾燥機", "除濕", "防潮"],
    ["電風扇", "風扇", "電扇", "循環扇", "立扇", "桌扇", "涼扇"],
    ["課本", "教科書", "書本", "用書", "原文書", "參考書"],
    ["檯燈", "桌燈", "護眼燈", "夾燈", "閱讀燈"],
    ["吹風機", "整髮器"],
    ["收納櫃", "收納箱", "置物櫃", "置物架", "層架", "收納盒", "收納", "衣櫃"],
    ["電鍋", "電子鍋", "小電鍋"],
    ["冰箱", "小冰箱", "冷藏櫃"],
    ["棉被", "被子", "寢具", "床墊", "枕頭", "床包", "涼被"],
    ["椅子", "電腦椅", "座椅", "折疊椅"],
    ["書桌", "電腦桌", "小桌子", "折疊桌"],
    ["熱水壺", "電熱水壺", "快煮壺"],
    ["延長線", "插座", "排插"],
    ["腳踏車", "自行車", "單車"],
    ["筆電", "筆記型電腦", "平板"],
    ["螢幕", "顯示器"],
    ["雨傘", "雨具", "傘"],
]
PREFER_PATTERNS = {
    "cheap": re.compile(r"便宜|划算|俗|CP值|cp值|甜甜價|省錢|預算有限"),
    "nearby": re.compile(r"附近|很近|同棟|我這棟|我們這棟|旁邊|近一點"),
    "immediate": re.compile(r"現在|今天|今晚|立刻|馬上|立即|急需|趕快|快考試|快要考試|明天|可取貨|可面交"),
}
_DIGIT = dict(zip("零一二三四五六七八九", range(10), strict=True))
_DIGIT["兩"] = 2
_UNIT = {"十": 10, "百": 100, "千": 1000}
_NUM = r"(\d+(?:\.\d+)?|[零一二兩三四五六七八九十百千]+)"
_MONEY = r"(?:元|塊錢|塊|NT\$?|台幣)?"
_FILLER_LEAD = re.compile(
    r"^(?:請問|請問有|有沒有人|有沒有|有没有|有人在賣|有人賣|有人有|我想要找|我想要|我想找|我想買|我要找|我要買|我要|想要找|想要|想找|想買|幫我找|幫我|找一下|找|買|需要)+"
)
_FILLER_TAIL = re.compile(r"(?:的話|之類的|之類|那種|這類|等等|一類|嗎|呢|啊|吧|喔|哦|呀)+$")
_NOISE = re.compile(
    r"快考試了|快要考試了|快考試|附近的?|同棟的?|很近的?|便宜的?|划算的?|現在|今天|今晚|馬上|立刻|立即|趕快|急需|比較|一些|一個|一台|一張|一本|一件|二手|的東西|東西|可以|能夠|能取貨|能取|可取貨|可取|取貨|面交|能面交"
)
_AI_CACHE: OrderedDict[str, dict[str, object]] = OrderedDict()
_AI_CACHE_LOCK = threading.Lock()
_AI_CACHE_MAX = 300

_AI_SYSTEM_PROMPT = """你是校園宿舍二手交易平台的搜尋助理。請把買家的需求轉成 JSON，欄位：
{"terms":["簡短商品名詞"],"synonyms":["語意相近或可替代的商品/用詞，最多8個"],
 "max_price":整數或null,"min_price":整數或null,
 "prefer":{"cheap":布林,"nearby":布林,"immediate":布林},
 "summary":"一句繁體中文白話說明需求，30字內"}
只輸出 JSON，不要多餘文字。"""


def cn_to_number(value: str) -> float:
    if re.fullmatch(r"\d+(?:\.\d+)?", value):
        return float(value)
    total = 0
    current = 0
    saw_unit = False
    for char in value:
        if char in _DIGIT:
            current = _DIGIT[char]
        elif char in _UNIT:
            total += (current or 1) * _UNIT[char]
            current = 0
            saw_unit = True
        else:
            return float("nan")
    if saw_unit and current:
        if re.search(r"千[零一二兩三四五六七八九]$", value):
            total += current * 100
        elif re.search(r"百[零一二兩三四五六七八九]$", value):
            total += current * 10
        else:
            total += current
    else:
        total += current
    return float(total) if total else float("nan")


def _extract_price(text: str) -> tuple[float | None, float | None, str]:
    maximum = None
    minimum = None
    rest = text

    def take(pattern: str, callback) -> None:
        nonlocal rest

        def replace(match: re.Match[str]) -> str:
            callback(match)
            return " "

        rest = re.sub(pattern, replace, rest)

    def set_max(match: re.Match[str]) -> None:
        nonlocal maximum
        value = cn_to_number(match.group(1))
        if value == value:
            maximum = value

    def set_min(match: re.Match[str]) -> None:
        nonlocal minimum
        value = cn_to_number(match.group(1))
        if value == value:
            minimum = value

    def set_range(match: re.Match[str]) -> None:
        nonlocal minimum, maximum
        low = cn_to_number(match.group(1))
        high = cn_to_number(match.group(2))
        if low == low and high == high:
            minimum, maximum = min(low, high), max(low, high)

    take(
        rf"{_NUM}\s*{_MONEY}\s*(?:到|至|~|～|-|–)\s*{_NUM}\s*{_MONEY}",
        set_range,
    )
    take(
        rf"(?:低於|不超過|少於|小於|最多|預算(?:是|約|大概)?|不要超過)\s*{_NUM}\s*{_MONEY}",
        set_max,
    )
    take(rf"(?:高於|超過|至少|大於)\s*{_NUM}\s*{_MONEY}", set_min)
    take(rf"{_NUM}\s*{_MONEY}\s*(?:以下|以內|之內|內|不到|為限)", set_max)
    take(rf"{_NUM}\s*{_MONEY}\s*(?:以上|起跳|起)", set_min)
    if maximum is None and minimum is None:
        def set_approximate_max(match: re.Match[str]) -> None:
            nonlocal maximum
            value = cn_to_number(match.group(1))
            if value == value:
                maximum = round(value * 1.2)

        take(rf"{_NUM}\s*(?:元|塊錢|塊|NT\$?|台幣)(?:左右|上下)?", set_approximate_max)
    if re.search(r"免費|不用錢|送我|贈送|白送", rest):
        maximum = 0
        rest = re.sub(r"免費|不用錢|送我|贈送|白送", " ", rest)
    return maximum, minimum, rest


def rule_intent(query: str) -> dict[str, object]:
    raw = normalize("NFKC", str(query or "")).strip()
    prefer = {key: bool(pattern.search(raw)) for key, pattern in PREFER_PATTERNS.items()}
    maximum, minimum, rest = _extract_price(raw)
    terms = []
    for value in re.split(r"[，,。？?！!、;；\s或和跟及與還是以及]+", _NOISE.sub(" ", rest)):
        term = _FILLER_LEAD.sub("", value)
        term = _FILLER_TAIL.sub("", term)
        term = re.sub(r"^的+|的+$", "", term).strip()
        if (
            term
            and not re.fullmatch(r"[\d.]+", term)
            and term not in {"東西", "物品", "商品", "貨", "物", "好物", "二手物品"}
            and term not in terms
        ):
            terms.append(term)
        if len(terms) >= 6:
            break
    return {
        "raw": raw,
        "terms": terms,
        "synonyms": [],
        "maxPrice": maximum,
        "minPrice": minimum,
        "prefer": prefer,
        "source": "rules",
    }


def _call_openai(content: object) -> dict[str, object]:
    return chat_json(_AI_SYSTEM_PROMPT, content, timeout=20)


# AI 有時把補充或替代說法寫進同一個詞，例如「旋轉拖把 (清潔用具)」「手辦/模型」，
# 整串比對會找不到商品。
_QUALIFIER_PATTERN = re.compile(r"[（(【\[][^（）()【】\[\]]*[）)】\]]")
_ALTERNATIVE_PATTERN = re.compile(r"[/／、]")


def _clean_phrases(values: list[str]) -> list[str]:
    """拿掉括號補充、拆開斜線分隔的說法，並移除重複。"""
    result: list[str] = []
    for value in values:
        # 整個詞都在括號裡時，保留括號內的文字。
        text = _QUALIFIER_PATTERN.sub(" ", value).strip() or value.strip("（）()【】[] ")
        parts = [part.strip() for part in _ALTERNATIVE_PATTERN.split(text)]
        if len(parts) > 1:
            # 拆出來的單一字太容易誤配，捨棄。
            parts = [part for part in parts if len(part) >= 2] or [text]
        result.extend(part for part in parts if part)
    return list(dict.fromkeys(result))


def _merge_ai(base: dict[str, object], ai: dict[str, object], source: str) -> dict[str, object]:
    def string_list(value: object, limit: int) -> list[str]:
        if not isinstance(value, list):
            return []
        return [
            item.strip()[:80]
            for item in value
            if isinstance(item, str) and item.strip()
        ][:limit]

    def number_or_none(value: object) -> float | None:
        if value is None or isinstance(value, bool) or value == "":
            return None
        try:
            number = float(value)
        except (TypeError, ValueError):
            return None
        return number if isfinite(number) else None

    terms = _clean_phrases(string_list(ai.get("terms"), 6))
    synonyms = _clean_phrases(string_list(ai.get("synonyms"), 8))
    base_prefer = base["prefer"]
    ai_prefer = ai.get("prefer") if isinstance(ai.get("prefer"), dict) else {}
    return {
        **base,
        "terms": terms or base["terms"],
        "synonyms": synonyms,
        "maxPrice": base["maxPrice"] if base["maxPrice"] is not None else number_or_none(ai.get("max_price")),
        "minPrice": base["minPrice"] if base["minPrice"] is not None else number_or_none(ai.get("min_price")),
        "prefer": {
            key: bool(base_prefer[key] or ai_prefer.get(key) is True)
            for key in ("cheap", "nearby", "immediate")
        },
        "summary": str(ai["summary"])[:80] if isinstance(ai.get("summary"), str) else None,
        "source": source,
    }


def parse_intent(query: str, *, use_ai: bool = False) -> dict[str, object]:
    base = rule_intent(query)
    if not use_ai or not ai_available() or not base["raw"]:
        return base
    raw = str(base["raw"])
    with _AI_CACHE_LOCK:
        cached = _AI_CACHE.get(raw)
        if cached is not None:
            _AI_CACHE.move_to_end(raw)
            return cached
    try:
        intent = _merge_ai(base, _call_openai(f"買家說：{raw}"), "ai")
    except (OSError, URLError, ValueError, KeyError, TypeError) as error:
        logger.warning("AI intent parsing failed; using rule parser: %s", error)
        # 不寫入快取，下次搜尋會再試一次 AI。
        return {**base, "ai_failed": True}
    with _AI_CACHE_LOCK:
        _AI_CACHE[raw] = intent
        _AI_CACHE.move_to_end(raw)
        if len(_AI_CACHE) > _AI_CACHE_MAX:
            _AI_CACHE.popitem(last=False)
    return intent


def needs_ai_call(query: str) -> bool:
    """這次搜尋是否真的會呼叫 AI；空白字串與快取命中不會。"""
    raw = str(rule_intent(query)["raw"])
    if not raw or not ai_available():
        return False
    with _AI_CACHE_LOCK:
        return raw not in _AI_CACHE


def parse_image_intent(image: bytes, mime: str, hint: str = "") -> dict[str, object]:
    if not ai_available():
        raise RuntimeError("圖片搜尋需要設定 OPENAI_API_KEY")
    data_url = f"data:{mime};base64,{base64.b64encode(image).decode('ascii')}"
    prompt = (
        "買家上傳了一張圖片想找外觀相似或功能相近的二手商品。"
        "請辨識圖中主要物品，terms 填商品名稱與類別，synonyms 填相近替代品。"
    )
    if hint:
        prompt += f"買家補充：{hint}"
    ai = _call_openai(
        [
            {"type": "text", "text": prompt},
            {"type": "image_url", "image_url": {"url": data_url}},
        ]
    )
    return _merge_ai(rule_intent(hint), ai, "ai-image")


def _expand_term(term: str, ai_synonyms: list[str]) -> dict[str, float]:
    variants = {term: 1.0}
    for group in SYNONYM_GROUPS:
        if any(member == term or (len(member) >= 2 and member in term) or (len(term) >= 2 and term in member) for member in group):
            for member in group:
                variants.setdefault(member, 0.75)
    for synonym in ai_synonyms:
        variants.setdefault(synonym, 0.7)
    return variants


def _split_category(term: str) -> tuple[str, list[str], str] | None:
    best = None
    for group in SYNONYM_GROUPS:
        for member in group:
            if len(member) < 2 or len(term) <= len(member) or member not in term:
                continue
            rest = term.replace(member, "", 1).strip()
            if len(rest) >= 2 and (best is None or len(member) > len(best[0])):
                best = (member, group, rest)
    return best


def _is_abbrev(abbreviation: str, text: str) -> bool:
    chars = list(abbreviation)
    if len(chars) < 2 or len(set(chars)) != len(chars):
        return False
    position = 0
    for char in chars:
        position = text.find(char, position)
        if position < 0:
            return False
        position += 1
    return True


def _score_variant(
    variant: str,
    name: str,
    tags: list[str],
    description: str,
    haystack: str,
    strict: bool = False,
    fuzzy_weight: float = 0.65,
) -> float:
    if len(variant) == 1:
        return 0.8 if variant in name else 0
    if variant in name:
        return 1
    if any(variant in tag or tag in variant for tag in tags):
        return 0.9
    if strict:
        return 0
    if variant in description:
        return 0.6
    if len(variant) < 4:
        return 0
    bigrams = {variant[index:index + 2] for index in range(len(variant) - 1)}
    if not bigrams:
        return 0
    coverage = sum(bigram in haystack for bigram in bigrams) / len(bigrams)
    return coverage * fuzzy_weight if coverage >= 0.5 else 0


def _text_match(
    good: dict[str, object],
    terms: list[str],
    expanded: dict[str, dict[str, float]],
) -> tuple[float, list[dict[str, object]]]:
    name = str(good["name"]).lower()
    description = str(good.get("description") or "").lower()
    tags = [str(tag).lower() for tag in good.get("tags", [])]
    haystack = f"{name} {' '.join(tags)} {description}"
    best = 0.0
    matched = []
    for term in terms:
        term_best = 0.0
        via = None
        split = _split_category(term)
        for variant, weight in expanded[term].items():
            if split and variant != term and variant in split[1]:
                continue
            score = _score_variant(variant.lower(), name, tags, description, haystack, weight < 1) * weight
            if score > term_best:
                term_best, via = score, variant
        if split:
            category_score = 0.0
            category_via = None
            for variant, weight in expanded[term].items():
                if variant not in split[1]:
                    continue
                score = _score_variant(variant.lower(), name, tags, description, haystack, True)
                score *= 1 if variant == split[0] else 0.75
                if score > category_score:
                    category_score, category_via = score, variant
            specific_score = _score_variant(
                split[2].lower(), name, tags, description, haystack, fuzzy_weight=0.95
            )
            if _is_abbrev(split[2].lower(), name):
                specific_score = max(specific_score, 0.8)
            combo = 0.5 * category_score + 0.5 * specific_score * (1 if category_score > 0 else 0.6)
            if combo > term_best:
                term_best = combo
                via = split[0] if specific_score >= 0.5 else category_via
        if term_best > 0:
            matched.append(
                {"term": term, "via": via, "score": term_best, "strong": term_best >= 0.8}
            )
        best = max(best, term_best)
    bonus = min(0.1, 0.03 * (len(matched) - 1)) if len(matched) > 1 else 0
    return min(1.0, best + bonus), matched


TEXT_METHODS = {"rule", "ngram"}
# 離線實驗（docs/dataset-evaluation.md）在 dev 上限制雜訊後選出的設定：
# 取規則分數與「1–2 字元 TF-IDF 相似度 × 1.0」的較大值。
NGRAM_RANGE = (1, 2)
NGRAM_SCALE = 1.0


def _char_ngrams(text: str, low: int, high: int) -> list[str]:
    # 與 scikit-learn TfidfVectorizer(analyzer="char", lowercase=True) 相同的切法。
    text = re.sub(r"\s\s+", " ", text.lower())
    return [
        text[start:start + size]
        for size in range(low, min(high, len(text)) + 1)
        for start in range(len(text) - size + 1)
    ]


def char_ngram_similarities(
    query: str, titles: list[str], ngrams: tuple[int, int] = NGRAM_RANGE
) -> list[float]:
    """Cosine similarity of char n-gram TF-IDF vectors (smooth idf, l2), fit on titles."""
    from collections import Counter
    from math import log, sqrt

    counts = [Counter(_char_ngrams(title, *ngrams)) for title in titles]
    document_frequency = Counter(gram for count in counts for gram in count)
    total = len(titles)
    idf = {gram: log((1 + total) / (1 + df)) + 1 for gram, df in document_frequency.items()}

    def vector(count: Counter) -> dict[str, float]:
        weights = {gram: value * idf[gram] for gram, value in count.items() if gram in idf}
        norm = sqrt(sum(value * value for value in weights.values()))
        return {gram: value / norm for gram, value in weights.items()} if norm else {}

    query_vector = vector(Counter(_char_ngrams(query, *ngrams)))
    return [
        sum(weight * query_vector.get(gram, 0.0) for gram, weight in vector(count).items())
        for count in counts
    ]


def distance_info(user_location: str | None, item_location: str) -> dict[str, object]:
    if not user_location:
        return {"tier": None, "score": 0.5, "label": None}
    if user_location == item_location:
        return {"tier": 0, "score": DISTANCE_SCORE[0], "label": "同一棟，可直接面交"}
    zone = next((zone for zone in DORM_ZONES if user_location in zone), None)
    if zone and item_location in zone:
        return {"tier": 1, "score": DISTANCE_SCORE[1], "label": "附近宿舍"}
    return {"tier": 2, "score": DISTANCE_SCORE[2], "label": "距離較遠"}


def _condition_info(good: dict[str, object]) -> tuple[float, str | None]:
    text = f"{good['name']} {' '.join(good.get('tags', []))} {good.get('description') or ''}"
    for pattern, score, label in CONDITION_RULES:
        if pattern.search(text):
            return score, label
    return 0.5, None


def _badges_of(good: dict[str, object]) -> dict[str, bool]:
    tags = set(good.get("tags", []))
    return {key: bool(tags & names) for key, names in BADGE_TAGS.items()}


def rank_goods(
    goods: list[dict[str, object]],
    intent: dict[str, object],
    *,
    location: str | None = None,
    sort: str = "smart",
    badges: list[str] | None = None,
    min_price: Decimal | float | None = None,
    max_price: Decimal | float | None = None,
    limit: int = 60,
    text_method: str = "rule",
) -> tuple[int, list[dict[str, object]]]:
    minimum = min_price if min_price is not None else intent.get("minPrice")
    maximum = max_price if max_price is not None else intent.get("maxPrice")
    required_badges = badges or []
    terms = intent["terms"]
    expanded = {term: _expand_term(term, intent["synonyms"]) for term in terms}
    ngram_scores: dict[int, float] = {}
    if text_method == "ngram" and terms and goods:
        similarity = char_ngram_similarities(
            " ".join(terms), [str(good["name"]) for good in goods]
        )
        ngram_scores = {
            index: min(1.0, NGRAM_SCALE * value) for index, value in enumerate(similarity)
        }
    items = []
    for index, good in enumerate(goods):
        price = Decimal(str(good["price"]))
        if maximum is not None and price > Decimal(str(maximum)):
            continue
        if minimum is not None and price < Decimal(str(minimum)):
            continue
        item_badges = _badges_of(good)
        if any(not item_badges.get(badge, False) for badge in required_badges):
            continue
        text_score, matched = _text_match(good, terms, expanded) if terms else (0.0, [])
        by_ngram = ngram_scores.get(index, 0.0) > text_score
        if by_ngram:
            text_score = ngram_scores[index]
        if terms and text_score < 0.3:
            continue
        items.append(
            {
                "good": good,
                "badges": item_badges,
                "text": text_score,
                "matched": matched,
                "by_ngram": by_ngram,
            }
        )

    prices = sorted(Decimal(str(item["good"]["price"])) for item in items)

    def price_score(price: Decimal) -> float:
        if price == 0:
            return 1.0
        if len(prices) < 2:
            return 0.5
        rank = sum(candidate < price for candidate in prices)
        return 1 - rank / (len(prices) - 1)

    weights = WEIGHTS.copy()
    has_query = bool(terms)
    if not has_query:
        weights["relevance"] = 0
    prefer = intent["prefer"]
    if prefer["cheap"]:
        weights["price"] *= PREFER_BOOST["cheap"]
    if prefer["nearby"]:
        weights["distance"] *= PREFER_BOOST["nearby"]
    if prefer["immediate"]:
        weights["urgency"] *= PREFER_BOOST["immediate"]
    if not location:
        weights["distance"] = 0
    weight_sum = sum(weights.values())
    now = datetime.now()

    for item in items:
        good = item["good"]
        item_badges = item["badges"]
        text_score = item["text"]
        created_at = good["created_at"]
        local_now = datetime.now(created_at.tzinfo) if created_at.tzinfo else now
        age_days = max(0.0, (local_now - created_at).total_seconds() / 86400)
        distance = distance_info(location, str(good["location"]))
        condition_score, condition_label = _condition_info(good)
        p_score = price_score(Decimal(str(good["price"])))
        urgency = 0.3
        if item_badges["sweet"]:
            urgency = max(urgency, 0.8)
        if item_badges["immediate"]:
            urgency = max(urgency, 1.0 if prefer["immediate"] else 0.65)
        if item_badges["urgent"]:
            urgency = 1.0
        if age_days > 3:
            urgency = min(1.0, urgency + 0.1)
        parts = {
            "relevance": text_score,
            "price": p_score,
            "distance": distance["score"],
            "condition": condition_score,
            "urgency": urgency,
            "freshness": 0.5 ** (age_days / 7),
        }
        score = sum(weights[key] * parts[key] for key in weights) / weight_sum
        if has_query:
            score *= RELEVANCE_GATE[0] + RELEVANCE_GATE[1] * text_score
        reasons = []
        top = max(item["matched"], key=lambda match: match["score"], default=None)
        if item["by_ngram"]:
            reasons.append("商品名稱有相同的字")
        elif top:
            if top["strong"] or top["via"] == top["term"]:
                reasons.append(f"符合「{top['term']}」")
            else:
                reasons.append(f"相近商品：{top['via']}（你搜尋「{top['term']}」）")
        if maximum is not None:
            reasons.append("免費" if good["price"] == 0 else f"在預算 NT${maximum} 內")
        elif p_score >= 0.8 and len(prices) >= 3:
            reasons.append("同類商品中價格偏低")
        if distance["tier"] in (0, 1):
            reasons.append(str(distance["label"]))
        if condition_score >= 0.9:
            reasons.append(f"狀況佳（{condition_label}）")
        if item_badges["urgent"]:
            reasons.append("賣家急售，釋放空間中")
        if item_badges["sweet"]:
            reasons.append("甜甜價")
        if item_badges["immediate"]:
            reasons.append("可立即取貨")
        item["match"] = {
            "score": round(score * 100),
            "parts": {key: round(value, 2) for key, value in parts.items()},
            "distance": {"tier": distance["tier"], "label": distance["label"]},
            "condition": condition_label,
            "badges": [key for key, value in item_badges.items() if value],
            "reasons": reasons[:4],
        }

    comparators = {
        "smart": lambda item: (-item["match"]["score"], -item["good"]["id"]),
        "price_asc": lambda item: (Decimal(str(item["good"]["price"])), -item["match"]["score"]),
        "price_desc": lambda item: (-Decimal(str(item["good"]["price"])), -item["match"]["score"]),
        "newest": lambda item: (-item["good"]["created_at"].timestamp(),),
        "nearest": lambda item: (
            item["match"]["distance"]["tier"] if item["match"]["distance"]["tier"] is not None else 9,
            -item["match"]["score"],
        ),
    }
    items.sort(key=comparators.get(sort, comparators["smart"]))
    total = len(items)
    results = []
    for item in items[:limit]:
        result = dict(item["good"])
        result["match"] = item["match"]
        results.append(result)
    return total, results
