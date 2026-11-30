"""賣家端工具：拍－說－上架草稿、剩餘價值估算、降價建議與標籤整理。

只使用標準函式庫，因此可以在沒有資料庫、沒有 FastAPI 的情況下單獨測試。
沒有設定 OPENAI_API_KEY（或使用者未同意使用 AI）時，一律走規則式流程，
功能仍可使用，只是辨識精準度較低。
"""

import base64
import logging
import re
from decimal import Decimal
from unicodedata import normalize

from .ai_client import ai_available, chat_json
from .smart_search import CONDITION_RULES, SYNONYM_GROUPS, cn_to_number

logger = logging.getLogger(__name__)

# 與 smart_search.BADGE_TAGS 對應：搜尋頁的快速篩選就是靠這些標籤名稱。
TAG_SWEET = "甜甜價"
TAG_URGENT = "急售"
TAG_IMMEDIATE = "可立即取貨"
MAX_TAGS = 10
MAX_TAG_LENGTH = 50

# 各類別的「參考新品價」與校園二手折扣。這些是團隊假設值，不是市場統計；
# 只用來產生建議售價區間，介面上必須標示為「估算」，請隊員依校園實際成交行情調整。
CATEGORY_REFERENCE_PRICE = {
    "除濕機": 2500,
    "電風扇": 900,
    "課本": 700,
    "檯燈": 500,
    "吹風機": 800,
    "收納櫃": 600,
    "電鍋": 1200,
    "冰箱": 4500,
    "棉被": 1000,
    "椅子": 800,
    "書桌": 1200,
    "熱水壺": 600,
    "延長線": 250,
    "腳踏車": 3000,
    "筆電": 15000,
    "螢幕": 3500,
    "雨傘": 300,
}
DEFAULT_REFERENCE_PRICE = 500
CAMPUS_RESALE_FACTOR = 0.5  # 宿舍二手成交價通常明顯低於一般二手市場
# 每年保值比例；課本與 3C 折舊較快。
YEARLY_RETENTION = {"課本": 0.55, "筆電": 0.7, "螢幕": 0.75}
DEFAULT_YEARLY_RETENTION = 0.75
PRICE_FLOOR_RATIO = 0.12  # 再舊也不低於參考新品價的 12%
PRICE_BAND = 0.15  # 建議區間 = 估算中位數 ±15%

# 「用多久」關鍵字 → 年；標籤用詞也從這裡來。
_AGE_PATTERNS = [
    (re.compile(r"半年"), 0.5),
    (re.compile(r"([零一二兩三四五六七八九十\d]+)\s*(?:個)?月"), "month"),
    (re.compile(r"([零一二兩三四五六七八九十\d]+(?:\.\d+)?)\s*年"), "year"),
]
_PRICE_PATTERN = re.compile(
    r"(\d+(?:\.\d+)?|[零一二兩三四五六七八九十百千]+)\s*(?:元|塊錢|塊|NT\$?|台幣)"
)
_URGENT_PATTERN = re.compile(r"急(?:售|出|讓)|退宿|搬家|畢業|這週|本週|要搬|快搬|趕快|越快越好")
_IMMEDIATE_PATTERN = re.compile(r"可立即|馬上|現在可|隨時|今天可|今晚|立刻")
_FREE_PATTERN = re.compile(r"免費|送(?:人|你|給)|不用錢|贈送")
_BRAND_LIST = [
    "國際牌", "Panasonic", "大同", "象印", "虎牌", "日立", "HITACHI", "聲寶", "歌林",
    "三洋", "Apple", "ASUS", "華碩", "Acer", "宏碁", "HP", "Dell", "Lenovo", "聯想",
    "小米", "IKEA", "Dyson", "戴森", "SONY", "Samsung", "三星", "Philips", "飛利浦",
    "TATUNG", "SAMPO", "Muji", "無印良品", "Giant", "巨大",
]
_DORM_APPLIANCES = {"除濕機", "電風扇", "檯燈", "吹風機", "電鍋", "冰箱", "熱水壺", "延長線", "收納櫃", "棉被", "椅子", "書桌"}
_DECLARED_CONDITIONS = [
    (re.compile(r"功能正常|正常使用|運作正常|沒問題|可正常"), "功能正常"),
    (re.compile(r"全新|未拆|未使用"), "全新"),
]

_DRAFT_SYSTEM_PROMPT = """你是校園宿舍二手交易平台的上架助理。請根據賣家的照片與簡短描述，輸出 JSON：
{"name":"商品名稱(30字內，含品牌更好)","category":"商品類別，例如除濕機/電風扇/課本",
 "brand":"品牌或空字串","condition_note":"外觀或功能狀況的客觀描述(沒有證據就留空字串)",
 "age_years":數字或null,"asking_price":整數或null,
 "description":"繁體中文商品介紹，60到120字，不得編造照片和描述中沒有的功能或規格",
 "tags":["最多6個短標籤，不含#"],
 "follow_up_questions":["資訊不足時，最多3個要問賣家的問題"]}
只輸出 JSON，不要多餘文字。"""


MOVE_OUT_MAX_ITEMS = 10
_MOVE_OUT_SYSTEM_PROMPT = f"""你是校園宿舍退宿盤點助理。照片是學生的房間，請列出屬於學生個人、可能轉售的物品，輸出 JSON：
{{"items":[{{"name":"物品名稱(30字內)","category":"商品類別，例如電風扇/檯燈/課本","position":"在照片中的位置(15字內)"}}]}}
規則：
- 最多 {MOVE_OUT_MAX_ITEMS} 項，同類的多件物品合併成一項
- 不要列出固定在房間的設備（床架、固定衣櫃、固定書桌、冷氣、天花板燈具等，通常屬於宿舍或房東）
- 不要列出人物、寵物、證件、文件、藥品、食物、貼身衣物和垃圾
- 外箱或物品上清楚印有品牌、型號時，照印的文字寫進名稱；只看到外箱時，名稱註明「（外箱）」
- 沒有印任何商品資訊的空紙箱和包裝材料不要列
- 看不清楚或無法確定是什麼的物品不要列
- 照片上沒有印出來的品牌，以及功能、狀況、購買年限都不要推測
只輸出 JSON，不要多餘文字。"""


def normalize_tags(tags: list[str] | None) -> list[str]:
    """去除 #、空白、重複與過長標籤，保留順序。"""
    result: list[str] = []
    for tag in tags or []:
        cleaned = normalize("NFKC", str(tag)).strip().lstrip("#＃").strip()
        if not cleaned or len(cleaned) > MAX_TAG_LENGTH or cleaned in result:
            continue
        result.append(cleaned)
        if len(result) >= MAX_TAGS:
            break
    return result


def parse_tag_text(value: str | None) -> list[str]:
    """把 "甜甜價, #急售 租屋必備" 這類字串切成標籤清單。"""
    return normalize_tags(re.split(r"[,，、\s]+", value or ""))


def detect_category(text: str) -> str | None:
    """用 smart_search 的同義詞表找出類別；回傳群組第一個詞當作標準類別。"""
    best: tuple[int, str] | None = None
    for group in SYNONYM_GROUPS:
        for word in group:
            position = text.find(word)
            if position < 0:
                continue
            candidate = (-len(word), group[0])
            if best is None or candidate < best:
                best = candidate
    return best[1] if best else None


def detect_brand(text: str) -> str:
    lowered = text.lower()
    for brand in _BRAND_LIST:
        if brand.lower() in lowered:
            return brand
    return ""


def parse_age_years(text: str) -> float | None:
    for pattern, kind in _AGE_PATTERNS:
        match = pattern.search(text)
        if not match:
            continue
        if isinstance(kind, float):
            return kind
        value = cn_to_number(match.group(1))
        if value != value:  # NaN
            continue
        return round(value / 12, 2) if kind == "month" else float(value)
    return None


def parse_asking_price(text: str) -> int | None:
    if _FREE_PATTERN.search(text):
        return 0
    match = _PRICE_PATTERN.search(text)
    if not match:
        return None
    value = cn_to_number(match.group(1))
    if value != value or value < 0:
        return None
    return int(value)


def condition_score_of(text: str) -> tuple[float, str | None]:
    for pattern, score, label in CONDITION_RULES:
        if pattern.search(text):
            return score, label
    return 0.6, None


def estimate_price(
    category: str | None,
    age_years: float | None,
    condition_score: float = 0.6,
) -> dict[str, object]:
    """依類別、使用年數、狀況估算建議售價區間（元）。"""
    reference = CATEGORY_REFERENCE_PRICE.get(category or "", DEFAULT_REFERENCE_PRICE)
    retention = YEARLY_RETENTION.get(category or "", DEFAULT_YEARLY_RETENTION)
    years = 1.0 if age_years is None else max(0.0, age_years)
    ratio = max(PRICE_FLOOR_RATIO, retention**years)
    # 狀況 0.5 為基準，0.2（瑕疵）約打 6 折，1.0（全新）約 1.2 倍。
    condition_factor = 0.6 + 0.6 * condition_score
    middle = reference * ratio * condition_factor * CAMPUS_RESALE_FACTOR
    low = _round_price(middle * (1 - PRICE_BAND))
    high = _round_price(middle * (1 + PRICE_BAND))
    return {
        "low": low,
        "high": max(high, low),
        "middle": _round_price(middle),
        "reference_new_price": reference,
        "assumed_age_years": years,
        "is_estimate": True,
        "known_category": bool(category and category in CATEGORY_REFERENCE_PRICE),
    }


def _round_price(value: float) -> int:
    """四捨五入到 10 元；小額商品至少 10 元。"""
    return max(10, int(round(value / 10.0)) * 10)


def build_tags(
    *,
    text: str,
    category: str | None,
    asking_price: int | None,
    estimate: dict[str, object],
    extra: list[str] | None = None,
) -> list[str]:
    tags: list[str] = []
    if _URGENT_PATTERN.search(text):
        tags.extend([TAG_URGENT, "宿舍退宿"])
    else:
        tags.append("宿舍退宿")
    if _IMMEDIATE_PATTERN.search(text):
        tags.append(TAG_IMMEDIATE)
    if category in _DORM_APPLIANCES:
        tags.append("租屋必備")
    # 沒有該類別的參考價時，無從判斷是否便宜，不自動加「甜甜價」。
    if (
        estimate["known_category"]
        and asking_price is not None
        and 0 < asking_price <= int(estimate["middle"]) * 0.85
    ):
        tags.append(TAG_SWEET)
    if category:
        tags.append(category)
    tags.extend(extra or [])
    return normalize_tags(tags)


def follow_up_questions(text: str, age_years: float | None) -> list[str]:
    questions: list[str] = []
    if age_years is None:
        questions.append("使用多久了？")
    if not re.search(r"正常|故障|損壞|壞掉|瑕疵|能用|可用|全新|運作", text):
        questions.append("功能是否正常？")
    if not re.search(r"損傷|破損|刮痕|裂|髒|無損|完好|全新|九成新|八成新|外觀", text):
        questions.append("外觀是否有明顯損傷？")
    return questions[:3]


def compose_description(
    *,
    name: str,
    age_years: float | None,
    condition_note: str,
    brand: str,
    asking_price: int | None,
) -> str:
    parts = [f"出售{name}。"]
    if age_years is not None:
        parts.append(f"已使用約 {age_years:g} 年。")
    if condition_note:
        parts.append(f"狀況：{condition_note}。")
    if brand and brand not in name:
        parts.append(f"品牌：{brand}。")
    parts.append("可於宿舍面交，歡迎私訊預約時間。")
    return "".join(parts)


def rule_draft(text: str, hint_name: str | None = None) -> dict[str, object]:
    """沒有 AI 時的規則式草稿。"""
    cleaned = normalize("NFKC", text or "").strip()
    category = detect_category(cleaned)
    brand = detect_brand(cleaned)
    age_years = parse_age_years(cleaned)
    asking_price = parse_asking_price(cleaned)
    _, label = condition_score_of(cleaned)
    for pattern, declared in _DECLARED_CONDITIONS:
        if label is None and pattern.search(cleaned):
            label = declared
    name = hint_name or (f"{brand}{category}" if brand and category else category or "")
    if not name:
        name = cleaned[:30]
    return _finish_draft(
        text=cleaned,
        name=name,
        category=category,
        brand=brand,
        age_years=age_years,
        asking_price=asking_price,
        condition_note=label or "",
        description=None,
        extra_tags=[],
        questions=None,
        source="rules",
    )


def _finish_draft(
    *,
    text: str,
    name: str,
    category: str | None,
    brand: str,
    age_years: float | None,
    asking_price: int | None,
    condition_note: str,
    description: str | None,
    extra_tags: list[str],
    questions: list[str] | None,
    source: str,
) -> dict[str, object]:
    score, _ = condition_score_of(f"{text} {condition_note}")
    estimate = estimate_price(category, age_years, score)
    tags = build_tags(
        text=text,
        category=category,
        asking_price=asking_price,
        estimate=estimate,
        extra=extra_tags,
    )
    if questions is None:
        questions = follow_up_questions(text, age_years)
    # 價目表沒有的類別只能套用通用預設值，數字沒有參考意義，不回傳給賣家。
    if not estimate["known_category"]:
        estimate = None
    suggested = asking_price
    if suggested is None and estimate:
        suggested = estimate["middle"]
    return {
        "name": name[:100],
        "category": category,
        "brand": brand,
        "age_years": age_years,
        "condition_note": condition_note,
        "description": description
        or compose_description(
            name=name,
            age_years=age_years,
            condition_note=condition_note,
            brand=brand,
            asking_price=asking_price,
        ),
        "asking_price": asking_price,
        "suggested_price": suggested,
        "price_estimate": estimate,
        "tags": tags,
        "follow_up_questions": questions[:3],
        "source": source,
    }


def _call_openai_vision(image: bytes | None, mime: str | None, text: str) -> dict[str, object]:
    content: list[dict[str, object]] = [
        {"type": "text", "text": f"賣家描述：{text or '（沒有文字描述，請只依照片判斷）'}"}
    ]
    if image:
        encoded = base64.b64encode(image).decode()
        content.append(
            {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{encoded}"}}
        )
    return chat_json(_DRAFT_SYSTEM_PROMPT, content, timeout=45)


def _clean_str(value: object, limit: int) -> str:
    return str(value).strip()[:limit] if isinstance(value, str) else ""


def _clean_number(value: object, *, minimum: float = 0, maximum: float = 10_000_000) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if value != value or value < minimum or value > maximum:
        return None
    return float(value)


def scan_room(image: bytes, mime: str) -> list[dict[str, object]]:
    """退宿盤點：從房間照片列出可轉售物品，每一項都是一份上架草稿。

    AI 呼叫失敗時拋出 OSError，回覆格式不符時拋出 ValueError。
    """
    encoded = base64.b64encode(image).decode()
    reply = chat_json(
        _MOVE_OUT_SYSTEM_PROMPT,
        [
            {"type": "text", "text": "請盤點這張房間照片。"},
            {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{encoded}"}},
        ],
        timeout=60,
    )
    entries = reply.get("items")
    if not isinstance(entries, list):
        raise ValueError("Invalid AI response")

    items: list[dict[str, object]] = []
    names: set[str] = set()
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        name = _clean_str(entry.get("name"), 100)
        if not name or name in names:
            continue
        names.add(name)
        category = _clean_str(entry.get("category"), 30)
        # 房間照片看不出使用年數和狀況，不請 AI 猜；估價採用預設假設，由賣家確認。
        draft = _finish_draft(
            text="",
            name=name,
            category=detect_category(category) or category or None,
            brand="",
            age_years=None,
            asking_price=None,
            condition_note="",
            description=None,
            extra_tags=[],
            questions=None,
            source="ai",
        )
        draft["position"] = _clean_str(entry.get("position"), 30)
        items.append(draft)
        if len(items) >= MOVE_OUT_MAX_ITEMS:
            break
    return items


def draft_listing(
    *,
    text: str,
    image: bytes | None = None,
    mime: str | None = None,
    use_ai: bool = False,
) -> dict[str, object]:
    """產生上架草稿。AI 失敗或未啟用時退回規則式結果。"""
    base = rule_draft(text)
    if not use_ai or not ai_available() or (not image and not text.strip()):
        return base
    try:
        ai = _call_openai_vision(image, mime, text)
    except Exception:  # 網路、逾時、格式錯誤都退回規則式，不讓賣家卡住
        logger.exception("AI listing draft failed; using rule-based draft")
        return {**base, "ai_failed": True}

    category = _clean_str(ai.get("category"), 30) or base["category"]
    category = detect_category(str(category)) or category or None
    brand = _clean_str(ai.get("brand"), 30) or str(base["brand"])
    age = _clean_number(ai.get("age_years"), maximum=60)
    age_years = age if age is not None else base["age_years"]
    price = _clean_number(ai.get("asking_price"))
    asking = int(price) if price is not None else base["asking_price"]
    name = _clean_str(ai.get("name"), 100) or str(base["name"])
    questions = [
        question
        for question in (ai.get("follow_up_questions") or [])
        if isinstance(question, str) and question.strip()
    ][:3]
    ai_tags = [tag for tag in (ai.get("tags") or []) if isinstance(tag, str)]
    return _finish_draft(
        text=normalize("NFKC", text or ""),
        name=name,
        category=category,
        brand=brand,
        age_years=age_years,
        asking_price=asking,
        condition_note=_clean_str(ai.get("condition_note"), 100),
        description=_clean_str(ai.get("description"), 1000) or None,
        extra_tags=ai_tags,
        questions=questions,
        source="ai",
    )


def suggest_markdown(
    *,
    price: Decimal | float | int,
    days_listed: float,
    tags: list[str],
    category: str | None = None,
    threshold_days: int = 3,
    days_since_price_change: float | None = None,
) -> dict[str, object] | None:
    """上架超過門檻天數仍未售出時，提出降價與急售建議；否則回傳 None。

    調過價的商品改從上次調價起算，避免套用建議後立刻又建議再降。
    降價幅度依起算天數分級（每滿 3 天加 10%，最多 30%），價格取整到結尾 9。
    不承諾「成交機率提升 X%」——沒有真實資料可以佐證。
    """
    current = Decimal(str(price))
    waiting_days = (
        days_listed if days_since_price_change is None else days_since_price_change
    )
    if current <= 0 or waiting_days < threshold_days:
        return None
    steps = min(3, int(waiting_days // threshold_days))
    ratio = Decimal("1") - Decimal("0.1") * steps
    discounted = int(current * ratio)
    target = discounted // 10 * 10 - 1  # 取結尾 9 的價格，且不高於折後價
    if target < 1:
        target = max(discounted, 1)
    if target >= current:
        return None  # 價格已低到無法再降
    already_urgent = TAG_URGENT in tags
    waited = (
        f"已上架 {int(days_listed)} 天尚未售出"
        if days_since_price_change is None
        else f"上次調價後 {int(waiting_days)} 天仍未售出"
    )
    return {
        "suggested_price": target,
        "current_price": float(current),
        "days_listed": int(days_listed),
        "enable_urgent": not already_urgent,
        "message": (
            f"{waited}，建議降價至 NT${target}"
            + ("，並切換為「急售」模式增加曝光。" if not already_urgent else "。")
        ),
    }


# 每件循環商品的減碳量只是團隊假設值，不是實測；對外成果報告要換成有出處的係數。
CO2_KG_PER_ITEM = Decimal("5")


def impact_summary(circulated_items: int, completed_orders: int) -> dict[str, object]:
    items = max(0, int(circulated_items))
    return {
        "circulated_items": items,
        "completed_orders": max(0, int(completed_orders)),
        "estimated_co2_kg": float(CO2_KG_PER_ITEM * items),
        "co2_factor_note": "每件 5 kg 為暫定假設係數，正式報告前請替換為有出處的數值。",
    }
