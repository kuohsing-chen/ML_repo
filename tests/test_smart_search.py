import io
import unittest
from datetime import datetime
from decimal import Decimal
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image

from marketplace_api import main
from marketplace_api import smart_search
from marketplace_api.smart_search import cn_to_number, rank_goods, rule_intent


def photo_with_camera_info() -> bytes:
    exif = Image.Exif()
    exif[0x010F] = "SECRET-CAMERA"
    output = io.BytesIO()
    Image.new("RGB", (8, 8), "red").save(output, format="JPEG", exif=exif.tobytes())
    return output.getvalue()


def make_good(
    good_id: int,
    name: str,
    price: int,
    location: str,
    tags: list[str] | None = None,
    description: str = "",
) -> dict[str, object]:
    return {
        "id": good_id,
        "name": name,
        "seller_id": 1,
        "description": description,
        "price": Decimal(price),
        "quantity": 1,
        "location": location,
        "status": "available",
        "created_at": datetime(2026, 11, 28),
        "image_urls": [],
        "tags": tags or [],
    }


class SmartSearchUnitTests(unittest.TestCase):
    def test_chinese_numbers_and_natural_language_price(self) -> None:
        self.assertEqual(cn_to_number("三百五"), 350)
        self.assertEqual(cn_to_number("一千二"), 1200)

        intent = rule_intent("快考試了，有沒有300元以下的除濕機或電風扇？")
        self.assertEqual(intent["terms"], ["除濕機", "電風扇"])
        self.assertEqual(intent["maxPrice"], 300)
        self.assertTrue(intent["prefer"]["immediate"])

    def test_price_range_and_free_search(self) -> None:
        price_range = rule_intent("200到400元的吹風機")
        self.assertEqual(price_range["minPrice"], 200)
        self.assertEqual(price_range["maxPrice"], 400)
        self.assertEqual(rule_intent("免費")["maxPrice"], 0)

    def test_ai_intent_is_optional_and_falls_back_on_failure(self) -> None:
        with (
            patch.dict("os.environ", {"OPENAI_API_KEY": "test-key"}),
            patch.object(
                smart_search,
                "_call_openai",
                side_effect=ValueError("bad response"),
            ) as call_ai,
        ):
            without_consent = smart_search.parse_intent("找一下乾燥機")
            intent = smart_search.parse_intent("找一下乾燥機", use_ai=True)

        call_ai.assert_called_once()
        self.assertEqual(without_consent["source"], "rules")
        self.assertEqual(intent["source"], "rules")
        self.assertEqual(intent["terms"], ["乾燥機"])
        self.assertTrue(intent["ai_failed"])
        self.assertNotIn("ai_failed", without_consent)
        # 失敗結果不快取，下次仍會重試。
        self.assertNotIn(intent["raw"], smart_search._AI_CACHE)

    def test_synonyms_and_category_content_matching(self) -> None:
        goods = [
            make_good(1, "小型乾燥機", 280, "女三舍"),
            make_good(2, "財務管理 課本", 300, "男二舍"),
            make_good(3, "統計學教科書", 200, "男一舍"),
        ]
        _, synonyms = rank_goods(goods, rule_intent("除濕機"))
        self.assertEqual(synonyms[0]["name"], "小型乾燥機")

        _, textbooks = rank_goods(goods, rule_intent("財金系財務管理課本"))
        self.assertEqual(textbooks[0]["name"], "財務管理 課本")

    def test_budget_is_hard_filter_and_badge_is_required(self) -> None:
        goods = [
            make_good(1, "除濕機", 500, "男一舍"),
            make_good(2, "除濕機", 250, "男二舍", ["急售"]),
        ]
        _, results = rank_goods(goods, rule_intent("300元以下的除濕機"), badges=["urgent"])
        self.assertEqual([good["id"] for good in results], [2])

    def test_location_and_price_sorting(self) -> None:
        goods = [
            make_good(1, "電風扇", 300, "女一舍"),
            make_good(2, "電風扇", 200, "男一舍"),
        ]
        _, nearby = rank_goods(
            goods,
            rule_intent("電風扇"),
            location="男二舍",
            sort="nearest",
        )
        self.assertEqual(nearby[0]["id"], 2)

        _, cheapest = rank_goods(goods, rule_intent(""), sort="price_asc")
        self.assertEqual([good["price"] for good in cheapest], [Decimal(200), Decimal(300)])


class NgramSearchTests(unittest.TestCase):
    def test_similarity_matches_scikit_learn(self) -> None:
        try:
            from sklearn.feature_extraction.text import TfidfVectorizer
        except ImportError:
            self.skipTest("scikit-learn is only installed with the evaluation extra")
        titles = ["暖光床頭小夜燈", "懶骨頭沙發", "LED 檯燈", "單人  記憶床墊", "USB 多孔轉接器"]
        for query in ["床頭燈", "led 燈", "轉接"]:
            vectorizer = TfidfVectorizer(analyzer="char", ngram_range=(1, 2), lowercase=True)
            matrix = vectorizer.fit_transform(titles)
            expected = (matrix @ vectorizer.transform([query]).T).toarray().ravel()
            actual = smart_search.char_ngram_similarities(query, titles)
            for want, got in zip(expected, actual, strict=True):
                self.assertAlmostEqual(want, got, places=9)

    def test_ngram_finds_item_the_rules_miss(self) -> None:
        goods = [
            make_good(1, "暖光床頭小夜燈", 150, "女二舍"),
            make_good(2, "懶骨頭沙發", 400, "男八舍"),
            make_good(3, "旋轉拖把組", 250, "女八舍"),
        ]
        intent = rule_intent("床頭燈")

        rule_total, _ = rank_goods(goods, intent)
        total, results = rank_goods(goods, intent, text_method="ngram")

        self.assertEqual(rule_total, 0)
        self.assertEqual(total, 1)
        self.assertEqual(results[0]["name"], "暖光床頭小夜燈")
        self.assertIn("商品名稱有相同的字", results[0]["match"]["reasons"])

    def test_ngram_keeps_rule_matches(self) -> None:
        goods = [make_good(1, "國際牌除濕機", 500, "男一舍"), make_good(2, "電風扇", 150, "男二舍")]
        intent = rule_intent("除濕機")

        _, rule_results = rank_goods(goods, intent)
        _, ngram_results = rank_goods(goods, intent, text_method="ngram")

        self.assertEqual(
            [item["name"] for item in rule_results], [item["name"] for item in ngram_results]
        )


class AiPhraseTests(unittest.TestCase):
    def test_bracketed_qualifier_still_finds_the_item(self) -> None:
        # 實測時 AI 回傳過這種寫法，整串比對會得到 0 筆。
        reply = {"terms": ["旋轉拖把 (清潔用具)"], "synonyms": ["拖把桶"]}
        intent = smart_search._merge_ai(rule_intent(""), reply, "ai-image")

        self.assertEqual(intent["terms"], ["旋轉拖把"])
        total, _ = rank_goods([make_good(1, "旋轉拖把附脫水桶", 200, "男一舍")], intent)
        self.assertEqual(total, 1)

    def test_cleans_alternatives_and_duplicates(self) -> None:
        self.assertEqual(
            smart_search._clean_phrases(
                ["單速公路車 / 自行車", "固定齒輪車（fixie）", "自行車", "（公仔）", "鍋"]
            ),
            ["單速公路車", "自行車", "固定齒輪車", "公仔", "鍋"],
        )


class SmartSearchApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(main.app)

    def sign_in(self) -> None:
        main.app.dependency_overrides[main.get_current_user_id] = lambda: 7
        self.addCleanup(main.app.dependency_overrides.clear)

    def test_ai_search_requires_login(self) -> None:
        with (
            patch.object(main, "parse_intent") as parse,
            patch.object(main, "parse_image_intent") as parse_image,
        ):
            text = self.client.get("/search?q=除濕機&use_ai=true")
            image = self.client.post(
                "/search/image",
                data={"use_ai": "true"},
                files={"image": ("item.png", b"image", "image/png")},
            )

        self.assertEqual(text.status_code, 401)
        self.assertEqual(image.status_code, 401)
        parse.assert_not_called()
        parse_image.assert_not_called()

    def test_signed_in_user_can_use_ai_search(self) -> None:
        main.app.dependency_overrides[main.get_optional_user_id] = lambda: 7
        self.addCleanup(main.app.dependency_overrides.clear)
        with (
            patch.object(main, "parse_intent", return_value=rule_intent("除濕機")) as parse,
            patch.object(main, "_query_database", return_value=[]),
        ):
            response = self.client.get("/search?q=除濕機&use_ai=true")

        self.assertEqual(response.status_code, 200)
        parse.assert_called_once_with("除濕機", use_ai=True)

    def test_search_endpoint_returns_ranked_tagged_results(self) -> None:
        good = make_good(1, "除濕機", 250, "男一舍", ["急售"])
        row = {key: value for key, value in good.items() if key != "tags"}
        with patch.object(
            main,
            "_query_database",
            side_effect=[
                [row],
                [],
                [{"good_id": 1, "name": "急售"}],
            ],
        ):
            response = self.client.get("/search?q=300元以下的除濕機&badge=urgent")

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["intent"]["maxPrice"], 300)
        self.assertEqual(body["total"], 1)
        self.assertEqual(body["results"][0]["tags"], ["急售"])
        self.assertEqual(body["results"][0]["match"]["badges"], ["urgent"])

    def test_search_endpoint_accepts_ngram_method(self) -> None:
        row = {key: value for key, value in make_good(1, "暖光床頭小夜燈", 150, "女二舍").items() if key != "tags"}
        with patch.object(main, "_query_database", side_effect=[[row], [], [], [row], [], []]):
            plain = self.client.get("/search?q=床頭燈")
            ngram = self.client.get("/search?q=床頭燈&method=ngram")
        with patch.object(main, "_query_database", return_value=[]):
            unknown = self.client.get("/search?q=床頭燈&method=other")

        self.assertEqual((plain.json()["method"], plain.json()["total"]), ("rule", 0))
        self.assertEqual((ngram.json()["method"], ngram.json()["total"]), ("ngram", 1))
        self.assertEqual(unknown.json()["method"], "rule")

    def test_search_rejects_reversed_price_range_without_querying_database(self) -> None:
        with patch.object(main, "_query_database") as query:
            response = self.client.get("/search?min_price=500&max_price=100")

        self.assertEqual(response.status_code, 422)
        query.assert_not_called()

    def test_text_search_over_limit_falls_back_to_rules(self) -> None:
        main.app.dependency_overrides[main.get_optional_user_id] = lambda: 7
        self.addCleanup(main.app.dependency_overrides.clear)
        with (
            patch.object(main, "needs_ai_call", return_value=True),
            patch.object(main.ai_limit, "acquire", return_value=12),
            patch.object(main, "parse_intent", return_value=rule_intent("除濕機")) as parse,
            patch.object(main, "_query_database", return_value=[]),
        ):
            response = self.client.get("/search?q=除濕機&use_ai=true")

        self.assertEqual(response.status_code, 200)
        self.assertIn("改用一般搜尋", response.json()["notice"])
        parse.assert_called_once_with("除濕機", use_ai=False)

    def test_text_search_tells_user_when_ai_fails(self) -> None:
        main.app.dependency_overrides[main.get_optional_user_id] = lambda: 7
        self.addCleanup(main.app.dependency_overrides.clear)
        smart_search._AI_CACHE.clear()
        main.ai_limit.reset()
        self.addCleanup(main.ai_limit.reset)
        with (
            patch.dict("os.environ", {"OPENAI_API_KEY": "test-key"}),
            patch.object(smart_search, "_call_openai", side_effect=OSError("timeout")),
            patch.object(main, "_query_database", return_value=[]),
        ):
            failed = self.client.get("/search?q=除濕機&use_ai=true")
            plain = self.client.get("/search?q=除濕機")

        self.assertEqual(failed.status_code, 200)
        self.assertIn("AI 暫時無法使用", failed.json()["notice"])
        self.assertEqual(failed.json()["intent"]["source"], "rules")
        self.assertNotIn("notice", plain.json())

    def test_cached_or_empty_query_does_not_need_ai_call(self) -> None:
        smart_search._AI_CACHE.clear()
        self.addCleanup(smart_search._AI_CACHE.clear)
        with patch.dict("os.environ", {"OPENAI_API_KEY": "test-key"}):
            self.assertFalse(smart_search.needs_ai_call("   "))
            self.assertTrue(smart_search.needs_ai_call("除濕機"))
            smart_search._AI_CACHE[rule_intent("除濕機")["raw"]] = rule_intent("除濕機")
            self.assertFalse(smart_search.needs_ai_call("除濕機"))

    def test_image_search_over_limit_returns_429_without_calling_ai(self) -> None:
        self.sign_in()
        with (
            patch.dict("os.environ", {"OPENAI_API_KEY": "test-key"}),
            patch.object(main.ai_limit, "acquire", return_value=12),
            patch.object(main, "parse_image_intent") as parse,
        ):
            response = self.client.post(
                "/search/image",
                data={"use_ai": "true"},
                files={"image": ("item.jpg", photo_with_camera_info(), "image/jpeg")},
            )

        self.assertEqual(response.status_code, 429)
        self.assertEqual(response.headers["retry-after"], "12")
        parse.assert_not_called()

    def test_image_search_removes_camera_info_before_calling_ai(self) -> None:
        self.sign_in()
        with (
            patch.dict("os.environ", {"OPENAI_API_KEY": "test-key"}),
            patch.object(main.ai_limit, "acquire", return_value=0),
            patch.object(main, "parse_image_intent", return_value=rule_intent("除濕機")) as parse,
            patch.object(main, "_query_database", return_value=[]),
        ):
            response = self.client.post(
                "/search/image",
                data={"use_ai": "true"},
                files={"image": ("item.jpg", photo_with_camera_info(), "image/jpeg")},
            )

        self.assertEqual(response.status_code, 200)
        sent = parse.call_args.args[0]
        self.assertNotIn(b"SECRET-CAMERA", sent)
        self.assertEqual(Image.open(io.BytesIO(sent)).size, (8, 8))

    def test_image_search_rejects_damaged_photo_without_using_quota(self) -> None:
        self.sign_in()
        with (
            patch.dict("os.environ", {"OPENAI_API_KEY": "test-key"}),
            patch.object(main.ai_limit, "acquire") as acquire,
            patch.object(main, "parse_image_intent") as parse,
        ):
            response = self.client.post(
                "/search/image",
                data={"use_ai": "true"},
                files={"image": ("item.png", b"broken", "image/png")},
            )

        self.assertEqual(response.status_code, 400)
        acquire.assert_not_called()
        parse.assert_not_called()

    def test_image_search_requires_ai_key(self) -> None:
        self.sign_in()
        with patch.dict("os.environ", {}, clear=True):
            response = self.client.post(
                "/search/image",
                files={"image": ("item.png", b"image", "image/png")},
            )

        self.assertEqual(response.status_code, 501)

    def test_image_search_requires_explicit_ai_consent(self) -> None:
        self.sign_in()
        with patch.dict("os.environ", {"OPENAI_API_KEY": "test-key"}):
            response = self.client.post(
                "/search/image",
                files={"image": ("item.png", b"image", "image/png")},
            )

        self.assertEqual(response.status_code, 400)


if __name__ == "__main__":
    unittest.main()
