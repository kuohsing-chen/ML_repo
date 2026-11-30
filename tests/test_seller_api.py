import base64
import io
import os
import unittest
from decimal import Decimal
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image

from marketplace_api import main

SECRET = "test-secret-with-at-least-32-characters"


def photo_with_camera_info() -> bytes:
    exif = Image.Exif()
    exif[0x010F] = "SECRET-CAMERA"
    output = io.BytesIO()
    Image.new("RGB", (8, 8), "red").save(output, format="JPEG", exif=exif.tobytes())
    return output.getvalue()


class SellerApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(main.app)

    def auth(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {main._create_access_token(7)}"}

    def test_cors_allows_patch_for_seller_updates(self) -> None:
        response = self.client.options(
            "/seller/goods/4",
            headers={
                "Origin": "http://localhost:5500",
                "Access-Control-Request-Method": "PATCH",
                "Access-Control-Request-Headers": "authorization,content-type",
            },
        )
        self.assertEqual(response.status_code, 200)
        self.assertIn("PATCH", response.headers["access-control-allow-methods"])

    def test_draft_requires_login(self) -> None:
        response = self.client.post("/seller/draft", data={"text": "檯燈 100元"})
        self.assertEqual(response.status_code, 401)

    def test_draft_uses_rules_without_ai(self) -> None:
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": SECRET}),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
        ):
            response = self.client.post(
                "/seller/draft",
                headers=self.auth(),
                data={"text": "用了兩年的國際牌除濕機，500 元出售", "use_ai": "false"},
            )
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["category"], "除濕機")
        self.assertEqual(body["asking_price"], 500)
        self.assertEqual(body["source"], "rules")

    def test_draft_rejects_non_image_upload(self) -> None:
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": SECRET}),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
        ):
            response = self.client.post(
                "/seller/draft",
                headers=self.auth(),
                data={"text": "x"},
                files={"image": ("a.txt", b"hello", "text/plain")},
            )
        self.assertEqual(response.status_code, 400)

    def test_draft_over_limit_blocks_ai_but_not_rules(self) -> None:
        with (
            patch.dict(
                os.environ,
                {"AUTH_TOKEN_SECRET": SECRET, "OPENAI_API_KEY": "test-key"},
            ),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(main.ai_limit, "acquire", return_value=30) as acquire,
            patch.object(main.seller_tools, "_call_openai_vision") as call,
        ):
            limited = self.client.post(
                "/seller/draft",
                headers=self.auth(),
                data={"text": "檯燈 100元", "use_ai": "true"},
            )
            rules = self.client.post(
                "/seller/draft",
                headers=self.auth(),
                data={"text": "檯燈 100元", "use_ai": "false"},
            )

        self.assertEqual(limited.status_code, 429)
        self.assertEqual(rules.status_code, 200)
        acquire.assert_called_once_with(7)
        call.assert_not_called()

    def test_draft_without_reference_price_returns_null_price(self) -> None:
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": SECRET}),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
        ):
            response = self.client.post(
                "/seller/draft",
                headers=self.auth(),
                data={"text": "貓耳公仔一個", "use_ai": "false"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.json()["suggested_price"])
        self.assertIsNone(response.json()["price_estimate"])

    def test_draft_reports_ai_failure(self) -> None:
        env = {"AUTH_TOKEN_SECRET": SECRET, "OPENAI_API_KEY": "test-key"}
        with (
            patch.dict(os.environ, env),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(
                main.seller_tools, "_call_openai_vision", side_effect=OSError("down")
            ),
        ):
            with_text = self.client.post(
                "/seller/draft",
                headers=self.auth(),
                data={"text": "檯燈 100元", "use_ai": "true"},
                files={"image": ("a.jpg", photo_with_camera_info(), "image/jpeg")},
            )
            photo_only = self.client.post(
                "/seller/draft",
                headers=self.auth(),
                data={"use_ai": "true"},
                files={"image": ("a.jpg", photo_with_camera_info(), "image/jpeg")},
            )
        self.assertEqual(with_text.status_code, 200)
        self.assertTrue(with_text.json()["ai_failed"])
        self.assertEqual(with_text.json()["source"], "rules")
        self.assertIn("照片沒有被辨識", with_text.json()["note"])
        self.assertEqual(photo_only.status_code, 502)

    def test_draft_removes_camera_info_before_calling_ai(self) -> None:
        env = {"AUTH_TOKEN_SECRET": SECRET, "OPENAI_API_KEY": "test-key"}
        with (
            patch.dict(os.environ, env),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(main.ai_limit, "acquire", return_value=0),
            patch.object(
                main.seller_tools, "_call_openai_vision", return_value={"name": "檯燈"}
            ) as call,
        ):
            response = self.client.post(
                "/seller/draft",
                headers=self.auth(),
                data={"use_ai": "true"},
                files={"image": ("a.jpg", photo_with_camera_info(), "image/jpeg")},
            )

        self.assertEqual(response.status_code, 200)
        sent = call.call_args.args[0]
        self.assertNotIn(b"SECRET-CAMERA", sent)
        self.assertEqual(Image.open(io.BytesIO(sent)).size, (8, 8))

    def test_draft_rejects_damaged_photo_without_using_quota(self) -> None:
        env = {"AUTH_TOKEN_SECRET": SECRET, "OPENAI_API_KEY": "test-key"}
        with (
            patch.dict(os.environ, env),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(main.ai_limit, "acquire") as acquire,
            patch.object(main.seller_tools, "_call_openai_vision") as call,
        ):
            response = self.client.post(
                "/seller/draft",
                headers=self.auth(),
                data={"text": "檯燈", "use_ai": "true"},
                files={"image": ("a.png", b"broken", "image/png")},
            )

        self.assertEqual(response.status_code, 400)
        acquire.assert_not_called()
        call.assert_not_called()

    def post_room(self, *, use_ai: str = "true", photo: bytes | None = None):
        return self.client.post(
            "/seller/move-out",
            headers=self.auth(),
            data={"use_ai": use_ai},
            files={"image": ("room.jpg", photo or photo_with_camera_info(), "image/jpeg")},
        )

    def test_move_out_requires_login(self) -> None:
        response = self.client.post(
            "/seller/move-out",
            data={"use_ai": "true"},
            files={"image": ("room.jpg", b"x", "image/jpeg")},
        )
        self.assertEqual(response.status_code, 401)

    def test_move_out_requires_ai_key_and_consent(self) -> None:
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": SECRET}, clear=True),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(main.ai_limit, "acquire") as acquire,
            patch.object(main.seller_tools, "chat_json") as call,
        ):
            without_key = self.post_room()
            os.environ["OPENAI_API_KEY"] = "test-key"
            without_consent = self.post_room(use_ai="false")

        self.assertEqual(without_key.status_code, 501)
        self.assertEqual(without_consent.status_code, 400)
        acquire.assert_not_called()
        call.assert_not_called()

    def test_move_out_lists_items_and_removes_camera_info(self) -> None:
        env = {"AUTH_TOKEN_SECRET": SECRET, "OPENAI_API_KEY": "test-key"}
        reply = {"items": [{"name": "桌上型電風扇", "category": "電風扇", "position": "桌面左側"}]}
        with (
            patch.dict(os.environ, env),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(main.ai_limit, "acquire", return_value=0) as acquire,
            patch.object(main.seller_tools, "chat_json", return_value=reply) as call,
            patch.object(main, "_insert_database") as insert,
        ):
            response = self.post_room()

        self.assertEqual(response.status_code, 200)
        [item] = response.json()["items"]
        self.assertEqual(item["position"], "桌面左側")
        self.assertGreater(item["suggested_price"], 0)
        self.assertIn("宿舍退宿", item["tags"])
        url = call.call_args.args[1][1]["image_url"]["url"]
        sent = base64.b64decode(url.split(",", 1)[1])
        self.assertNotIn(b"SECRET-CAMERA", sent)
        acquire.assert_called_once_with(7)
        insert.assert_not_called()

    def test_move_out_over_limit_or_damaged_photo_does_not_call_ai(self) -> None:
        env = {"AUTH_TOKEN_SECRET": SECRET, "OPENAI_API_KEY": "test-key"}
        with (
            patch.dict(os.environ, env),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(main.ai_limit, "acquire", return_value=20) as acquire,
            patch.object(main.seller_tools, "chat_json") as call,
        ):
            damaged = self.post_room(photo=b"broken")
            acquire.assert_not_called()
            limited = self.post_room()

        self.assertEqual(damaged.status_code, 400)
        self.assertEqual(limited.status_code, 429)
        call.assert_not_called()

    def test_move_out_reports_ai_failure(self) -> None:
        env = {"AUTH_TOKEN_SECRET": SECRET, "OPENAI_API_KEY": "test-key"}
        with (
            patch.dict(os.environ, env),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(main.ai_limit, "acquire", return_value=0),
        ):
            with patch.object(main.seller_tools, "chat_json", side_effect=OSError("down")):
                down = self.post_room()
            with patch.object(main.seller_tools, "chat_json", return_value={"oops": 1}):
                malformed = self.post_room()

        self.assertEqual(down.status_code, 502)
        self.assertEqual(malformed.status_code, 502)

    def test_create_good_passes_cleaned_tags(self) -> None:
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": SECRET}),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(main, "_insert_good", return_value=21) as insert,
        ):
            response = self.client.post(
                "/goods",
                headers=self.auth(),
                json={
                    "name": "除濕機",
                    "price": "500",
                    "location": "男一舍",
                    "tags": ["#甜甜價", "甜甜價", "急售"],
                },
            )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(insert.call_args.args[0].tags, ["甜甜價", "急售"])

    def test_patch_requires_a_field_and_valid_status(self) -> None:
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": SECRET}),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(main, "_update_seller_good") as update,
        ):
            empty = self.client.patch("/seller/goods/4", headers=self.auth(), json={})
            bad_status = self.client.patch(
                "/seller/goods/4", headers=self.auth(), json={"status": "sold"}
            )
            bad_price = self.client.patch(
                "/seller/goods/4", headers=self.auth(), json={"price": 0}
            )
        self.assertEqual(empty.status_code, 422)
        self.assertEqual(bad_status.status_code, 422)
        self.assertEqual(bad_price.status_code, 422)
        update.assert_not_called()

    def test_patch_uses_authenticated_seller(self) -> None:
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": SECRET}),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(main, "_update_seller_good") as update,
        ):
            response = self.client.patch(
                "/seller/goods/4",
                headers=self.auth(),
                json={"price": "399", "urgent": True},
            )
        self.assertEqual(response.status_code, 200)
        args = update.call_args.args
        self.assertEqual((args[0], args[1]), (4, 7))
        self.assertTrue(args[2].urgent)

    def test_price_change_time_recorded_only_when_price_differs(self) -> None:
        for new_price, expected in (("399", True), ("500.00", False)):
            with (
                patch.object(main, "_database_config", return_value={}),
                patch.object(main.mysql.connector, "connect") as connect,
            ):
                cursor = connect.return_value.cursor.return_value
                cursor.fetchone.return_value = {
                    "seller_id": 7,
                    "status": "available",
                    "price": Decimal("500.00"),
                }
                main._update_seller_good(
                    4, 7, main.SellerGoodUpdate(price=Decimal(new_price))
                )
            statement = cursor.execute.call_args_list[-1].args[0]
            self.assertEqual("price_updated_at = NOW()" in statement, expected)
            connect.return_value.commit.assert_called_once()

    def test_impact_counts_completed_sales(self) -> None:
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": SECRET}),
            patch.object(
                main,
                "_query_database",
                side_effect=[[{"id": 7}], [{"orders": 2, "items": 3}]],
            ),
        ):
            response = self.client.get("/seller/impact", headers=self.auth())
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["circulated_items"], 3)


if __name__ == "__main__":
    unittest.main()
