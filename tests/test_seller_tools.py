import unittest
from datetime import datetime, timedelta
from decimal import Decimal
from unittest.mock import patch

from marketplace_api import seller_tools
from marketplace_api.smart_search import rank_goods, rule_intent
from marketplace_api.seller_tools import (
    draft_listing,
    estimate_price,
    rule_draft,
    impact_summary,
    normalize_tags,
    parse_age_years,
    parse_asking_price,
    parse_tag_text,
    suggest_markdown,
)


class SellerDraftTests(unittest.TestCase):
    def test_rule_draft_from_voice_style_sentence(self) -> None:
        draft = draft_listing(text="用了兩年的國際牌除濕機，500 元出售，功能正常")
        self.assertEqual(draft["category"], "除濕機")
        self.assertEqual(draft["brand"], "國際牌")
        self.assertEqual(draft["age_years"], 2.0)
        self.assertEqual(draft["asking_price"], 500)
        self.assertEqual(draft["source"], "rules")
        self.assertIn("除濕機", draft["tags"])
        self.assertIn("宿舍退宿", draft["tags"])
        self.assertTrue(draft["price_estimate"]["is_estimate"])

    def test_missing_information_triggers_follow_up_questions(self) -> None:
        draft = draft_listing(text="電風扇 300 元")
        self.assertIn("使用多久了？", draft["follow_up_questions"])
        self.assertLessEqual(len(draft["follow_up_questions"]), 3)

    def test_urgent_and_sweet_tags_match_search_badges(self) -> None:
        draft = draft_listing(text="退宿急售除濕機 用了半年 200元")
        self.assertIn(seller_tools.TAG_URGENT, draft["tags"])
        self.assertIn(seller_tools.TAG_SWEET, draft["tags"])

    def test_free_item_and_price_parsing(self) -> None:
        self.assertEqual(parse_asking_price("免費送給學弟妹"), 0)
        self.assertEqual(parse_asking_price("三百五十元"), 350)
        self.assertIsNone(parse_asking_price("九成新的桌燈"))
        self.assertEqual(parse_age_years("用了半年"), 0.5)
        self.assertEqual(parse_age_years("買了6個月"), 0.5)
        self.assertEqual(parse_age_years("用了3年"), 3.0)

    def test_ai_is_optional_and_failure_falls_back(self) -> None:
        with (
            patch.dict("os.environ", {"OPENAI_API_KEY": "test-key"}),
            patch.object(
                seller_tools, "_call_openai_vision", side_effect=ValueError("boom")
            ),
        ):
            draft = draft_listing(text="檯燈 100元", use_ai=True)
        self.assertEqual(draft["source"], "rules")
        self.assertEqual(draft["asking_price"], 100)

    def test_ai_result_is_sanitised(self) -> None:
        ai = {
            "name": "Panasonic 除濕機",
            "category": "除濕機",
            "brand": "Panasonic",
            "age_years": -5,
            "asking_price": "很便宜",
            "description": "AI 介紹",
            "tags": ["#甜甜價", "甜甜價", 123],
            "follow_up_questions": ["使用多久？", "", 5],
        }
        with (
            patch.dict("os.environ", {"OPENAI_API_KEY": "test-key"}),
            patch.object(seller_tools, "_call_openai_vision", return_value=ai),
        ):
            draft = draft_listing(text="除濕機 500元", use_ai=True)
        self.assertEqual(draft["source"], "ai")
        self.assertEqual(draft["asking_price"], 500)  # AI 給了不合法的價格 → 保留文字解析值
        self.assertEqual(draft["tags"].count("甜甜價"), 1)
        self.assertEqual(draft["follow_up_questions"], ["使用多久？"])

    def test_ai_not_called_without_consent(self) -> None:
        with (
            patch.dict("os.environ", {"OPENAI_API_KEY": "test-key"}),
            patch.object(seller_tools, "_call_openai_vision") as call,
        ):
            draft_listing(text="檯燈", image=b"x", mime="image/png", use_ai=False)
        call.assert_not_called()


class PriceAndTagTests(unittest.TestCase):
    def test_older_items_are_cheaper_and_range_is_ordered(self) -> None:
        new = estimate_price("除濕機", 0.5, 0.75)
        old = estimate_price("除濕機", 5, 0.75)
        self.assertGreater(new["middle"], old["middle"])
        self.assertLessEqual(old["low"], old["high"])
        self.assertGreaterEqual(old["low"], 10)

    def test_unknown_category_leaves_price_to_the_seller(self) -> None:
        draft = rule_draft("貓耳公仔一個")

        self.assertIsNone(draft["suggested_price"])
        self.assertIsNone(draft["price_estimate"])

    def test_unknown_category_keeps_asking_price_without_sweet_tag(self) -> None:
        draft = rule_draft("貓耳公仔 50元")

        self.assertEqual(draft["suggested_price"], 50)
        self.assertIsNone(draft["price_estimate"])
        self.assertNotIn(seller_tools.TAG_SWEET, draft["tags"])

    def test_unknown_category_still_returns_estimate(self) -> None:
        estimate = estimate_price(None, None)
        self.assertFalse(estimate["known_category"])
        self.assertGreater(estimate["middle"], 0)

    def test_tag_normalisation(self) -> None:
        self.assertEqual(normalize_tags(["#甜甜價", " 甜甜價", "", "急售"]), ["甜甜價", "急售"])
        self.assertEqual(parse_tag_text("甜甜價, #急售 租屋必備"), ["甜甜價", "急售", "租屋必備"])
        self.assertEqual(len(normalize_tags([f"t{i}" for i in range(30)])), seller_tools.MAX_TAGS)

    def test_markdown_only_after_three_days(self) -> None:
        self.assertIsNone(suggest_markdown(price=500, days_listed=2, tags=[]))
        suggestion = suggest_markdown(price=500, days_listed=4, tags=[])
        self.assertLess(suggestion["suggested_price"], 500)
        self.assertTrue(suggestion["enable_urgent"])
        again = suggest_markdown(price=500, days_listed=4, tags=["急售"])
        self.assertFalse(again["enable_urgent"])

    def test_markdown_waits_again_after_price_change(self) -> None:
        self.assertIsNone(
            suggest_markdown(
                price=399, days_listed=7, tags=[], days_since_price_change=0
            )
        )
        suggestion = suggest_markdown(
            price=399, days_listed=10, tags=[], days_since_price_change=3
        )
        self.assertEqual(suggestion["suggested_price"], 349)
        self.assertEqual(suggestion["days_listed"], 10)
        self.assertIn("上次調價後 3 天", suggestion["message"])

    def test_markdown_never_increases_price(self) -> None:
        for price in (1, 2, 8, 10, 11, 35, 999):
            suggestion = suggest_markdown(price=price, days_listed=10, tags=[])
            if suggestion is not None:
                self.assertLess(suggestion["suggested_price"], price)
        self.assertIsNone(suggest_markdown(price=0, days_listed=10, tags=[]))

    def test_impact_summary(self) -> None:
        summary = impact_summary(4, 3)
        self.assertEqual(summary["circulated_items"], 4)
        self.assertEqual(summary["estimated_co2_kg"], 20.0)


class RankingRegressionTests(unittest.TestCase):
    def test_older_listing_gets_lower_freshness(self) -> None:
        def good(good_id: int, days: int) -> dict[str, object]:
            return {
                "id": good_id, "name": "檯燈", "seller_id": 1, "description": "",
                "price": Decimal(100), "quantity": 1, "location": "男一舍",
                "status": "available", "tags": [],
                "created_at": datetime.now() - timedelta(days=days),
            }

        _, results = rank_goods([good(1, 0), good(2, 20)], rule_intent("檯燈"))
        parts = {item["id"]: item["match"]["parts"]["freshness"] for item in results}
        self.assertGreater(parts[1], parts[2])
        self.assertLess(parts[2], 0.2)  # 20 天前：0.5 ** (20/7) 約 0.14


class RoomScanTests(unittest.TestCase):
    def scan(self, reply: dict[str, object]) -> list[dict[str, object]]:
        with patch.object(seller_tools, "chat_json", return_value=reply):
            return seller_tools.scan_room(b"photo", "image/jpeg")

    def test_prices_only_known_categories(self) -> None:
        items = self.scan(
            {
                "items": [
                    {"name": "立扇", "category": "電風扇", "position": "門邊"},
                    {"name": "公仔", "category": "模型", "position": "書架"},
                ]
            }
        )

        self.assertEqual([item["name"] for item in items], ["立扇", "公仔"])
        self.assertEqual(items[0]["suggested_price"], items[0]["price_estimate"]["middle"])
        self.assertIsNone(items[1]["suggested_price"])
        self.assertIsNone(items[1]["price_estimate"])
        # 照片看不出狀況，描述裡不能替賣家宣稱。
        self.assertNotIn("狀況", items[0]["description"])
        self.assertNotIn("甜甜價", items[0]["tags"])

    def test_skips_invalid_and_duplicate_entries_and_limits_count(self) -> None:
        entries = ["檯燈", {"category": "檯燈"}, {"name": " "}, {"name": "檯燈"}, {"name": "檯燈"}]
        entries += [{"name": f"物品{index}"} for index in range(20)]

        items = self.scan({"items": entries})

        self.assertEqual(len(items), seller_tools.MOVE_OUT_MAX_ITEMS)
        self.assertEqual([item["name"] for item in items[:2]], ["檯燈", "物品0"])
        self.assertEqual(items[0]["position"], "")

    def test_empty_room_and_malformed_reply(self) -> None:
        self.assertEqual(self.scan({"items": []}), [])
        with self.assertRaises(ValueError):
            self.scan({"items": "檯燈"})


if __name__ == "__main__":
    unittest.main()
