import io
import os
import unittest
from datetime import datetime
from decimal import Decimal
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient
from PIL import Image

from marketplace_api import main


def png_bytes(**options) -> bytes:
    output = io.BytesIO()
    Image.new("RGB", (8, 8), "red").save(output, format="PNG", **options)
    return output.getvalue()


class GoodsApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(main.app)

    def test_cors_allows_authenticated_image_update(self) -> None:
        response = self.client.options(
            "/goods/4/image",
            headers={
                "Origin": "http://localhost:5500",
                "Access-Control-Request-Method": "PUT",
                "Access-Control-Request-Headers": "authorization,content-type",
            },
        )

        self.assertEqual(response.status_code, 200)
        self.assertIn("PUT", response.headers["access-control-allow-methods"])

    @staticmethod
    def make_good(good_id: int) -> dict[str, object]:
        return {
            "id": good_id,
            "name": f"Book {good_id}",
            "seller_id": 1,
            "description": None,
            "price": Decimal("12.50"),
            "quantity": 1,
            "location": "Campus",
            "status": "available",
            "created_at": datetime(2026, 1, 1),
        }

    def test_registration_hashes_password_before_insert(self) -> None:
        password = "strong-password-123"
        with patch.object(main, "_insert_database", return_value=7) as insert:
            response = self.client.post(
                "/users/register",
                json={
                    "student_id": "123456789",
                    "college": "Example College",
                    "grade": "U2",
                    "username": "student",
                    "password": password,
                    "email": "student@example.com",
                },
            )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json(), {"id": 7, "username": "student"})
        stored_hash = insert.call_args.args[1][4]
        self.assertNotEqual(stored_hash, password)
        self.assertTrue(main.password_hasher.verify(password, stored_hash))

    def test_login_returns_access_token_for_valid_password(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        password_hash = main.password_hasher.hash("strong-password-123")
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(
                main,
                "_query_database",
                return_value=[{"id": 7, "password_hash": password_hash}],
            ),
        ):
            response = self.client.post(
                "/auth/login",
                json={"identifier": "student", "password": "strong-password-123"},
            )

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["token_type"], "bearer")
        self.assertEqual(body["user_id"], 7)
        payload = main.jwt.decode(
            body["access_token"], secret, algorithms=["HS256"]
        )
        self.assertEqual(payload["sub"], "7")

    def test_login_rejects_incorrect_password(self) -> None:
        password_hash = main.password_hasher.hash("correct-password-123")
        with patch.object(
            main,
            "_query_database",
            return_value=[{"id": 7, "password_hash": password_hash}],
        ):
            response = self.client.post(
                "/auth/login",
                json={"identifier": "student", "password": "wrong-password"},
            )

        self.assertEqual(response.status_code, 401)

    def test_login_rejects_malformed_stored_password_hash(self) -> None:
        with patch.object(
            main,
            "_query_database",
            return_value=[{"id": 7, "password_hash": "not-a-real-password-hash"}],
        ):
            response = self.client.post(
                "/auth/login",
                json={"identifier": "student", "password": "some-password"},
            )

        self.assertEqual(response.status_code, 401)

    def test_adding_good_requires_authentication(self) -> None:
        with patch.object(main, "_insert_database") as insert:
            response = self.client.post(
                "/goods",
                json={
                    "name": "Book",
                    "description": None,
                    "price": "12.50",
                    "quantity": 1,
                    "location": "Campus",
                },
            )

        self.assertEqual(response.status_code, 401)
        insert.assert_not_called()

    def test_adding_good_uses_authenticated_seller_and_image_url(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(main, "_insert_good", return_value=17) as insert,
        ):
            token = main._create_access_token(7)
            response = self.client.post(
                "/goods",
                headers={"Authorization": f"Bearer {token}"},
                json={
                    "name": "Book",
                    "price": "12.50",
                    "quantity": 1,
                    "location": "Campus",
                    "image_url": "https://images.example.test/book.jpg",
                },
            )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json(), {"id": 17})
        args, kwargs = insert.call_args
        self.assertEqual(args[0].name, "Book")
        self.assertEqual(str(args[0].image_url), "https://images.example.test/book.jpg")
        self.assertEqual(args[1], 7)
        self.assertEqual(kwargs, {})

    def test_good_image_url_must_be_http_and_fit_database_column(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(main, "_insert_good") as insert,
        ):
            token = main._create_access_token(7)
            response = self.client.post(
                "/goods",
                headers={"Authorization": f"Bearer {token}"},
                json={
                    "name": "Book",
                    "price": "12.50",
                    "location": "Campus",
                    "image_url": "javascript:alert(1)",
                },
            )

        self.assertEqual(response.status_code, 422)
        insert.assert_not_called()

    def test_adding_good_and_image_uses_one_database_transaction(self) -> None:
        connection = Mock()
        cursor = Mock()
        cursor.lastrowid = 17
        connection.cursor.return_value = cursor
        good = main.GoodCreate(
            name="Book",
            description="Used textbook",
            price="12.50",
            quantity=2,
            location="Campus",
            image_url="https://images.example.test/book.jpg",
        )

        with (
            patch.object(main, "_database_config", return_value={}),
            patch.object(main.mysql.connector, "connect", return_value=connection),
        ):
            good_id = main._insert_good(good, seller_id=7)

        self.assertEqual(good_id, 17)
        self.assertEqual(cursor.execute.call_count, 2)
        self.assertEqual(
            cursor.execute.call_args_list[1].args[1],
            (17, "https://images.example.test/book.jpg"),
        )
        connection.commit.assert_called_once_with()
        connection.rollback.assert_not_called()
        cursor.close.assert_called_once_with()
        connection.close.assert_called_once_with()

    def test_good_image_insert_failure_rolls_back_new_good(self) -> None:
        connection = Mock()
        cursor = Mock()
        cursor.lastrowid = 17
        cursor.execute.side_effect = [None, main.mysql.connector.Error("write failed")]
        connection.cursor.return_value = cursor
        good = main.GoodCreate(
            name="Book",
            price="12.50",
            location="Campus",
            image_url="https://images.example.test/book.jpg",
        )

        with (
            patch.object(main, "_database_config", return_value={}),
            patch.object(main.mysql.connector, "connect", return_value=connection),
            self.assertLogs(main.logger, level="ERROR"),
        ):
            with self.assertRaises(main.HTTPException) as error:
                main._insert_good(good, seller_id=7)

        self.assertEqual(error.exception.status_code, 503)
        connection.rollback.assert_called_once_with()
        connection.commit.assert_not_called()

    def test_uploaded_image_and_good_are_created_for_authenticated_seller(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        exif = Image.Exif()
        exif[0x010F] = "SECRET-CAMERA"
        image_bytes = png_bytes(exif=exif.tobytes())
        storage = Mock()
        with (
            patch.dict(
                os.environ,
                {
                    "AUTH_TOKEN_SECRET": secret,
                    "R2_ACCOUNT_ID": "account",
                    "R2_BUCKET_NAME": "marketplace",
                    "R2_ACCESS_KEY_ID": "access-key",
                    "R2_SECRET_ACCESS_KEY": "secret-key",
                },
            ),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(main, "_insert_good", return_value=17) as insert_good,
            patch.object(main.boto3, "client", return_value=storage) as r2_client,
        ):
            token = main._create_access_token(7)
            response = self.client.post(
                "/goods/with-image",
                headers={"Authorization": f"Bearer {token}"},
                data={
                    "name": "Book",
                    "description": "Good condition",
                    "price": "12.50",
                    "quantity": "1",
                    "location": "Campus",
                },
                files={"image": ("book.png", image_bytes, "image/png")},
            )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json(), {"id": 17})
        r2_client.assert_called_once_with(
            "s3",
            endpoint_url="https://account.r2.cloudflarestorage.com",
            aws_access_key_id="access-key",
            aws_secret_access_key="secret-key",
            region_name="auto",
        )
        storage.put_object.assert_called_once()
        upload = storage.put_object.call_args.kwargs
        self.assertEqual(upload["Bucket"], "marketplace")
        # 公開的檔案不能帶有拍攝資訊。
        self.assertIn(b"SECRET-CAMERA", image_bytes)
        self.assertNotIn(b"SECRET-CAMERA", upload["Body"])
        self.assertEqual(Image.open(io.BytesIO(upload["Body"])).size, (8, 8))
        self.assertEqual(upload["ContentType"], "image/png")
        args, kwargs = insert_good.call_args
        self.assertEqual(args[0].name, "Book")
        self.assertEqual(args[1], 7)
        self.assertEqual(kwargs["image_url"], f"{main.R2_PUBLIC_BASE_URL}/{upload['Key']}")
        storage.delete_object.assert_not_called()

    def test_uploaded_r2_image_is_removed_when_good_creation_fails(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        storage = Mock()
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(
                main,
                "_upload_product_image",
                return_value=(
                    "goods/test.png",
                    "https://images.example.test/goods/test.png",
                    storage,
                    "marketplace",
                ),
            ),
            patch.object(
                main,
                "_insert_good",
                side_effect=main.HTTPException(status_code=503, detail="database error"),
            ),
        ):
            token = main._create_access_token(7)
            response = self.client.post(
                "/goods/with-image",
                headers={"Authorization": f"Bearer {token}"},
                data={
                    "name": "Book",
                    "price": "12.50",
                    "quantity": "1",
                    "location": "Campus",
                },
                files={"image": ("book.png", b"\x89PNG\r\n\x1a\n", "image/png")},
            )

        self.assertEqual(response.status_code, 503)
        storage.delete_object.assert_called_once_with(
            Bucket="marketplace", Key="goods/test.png"
        )

    def test_uploaded_image_rejects_non_image_content(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(main.boto3, "client") as r2_client,
        ):
            token = main._create_access_token(7)
            response = self.client.post(
                "/goods/with-image",
                headers={"Authorization": f"Bearer {token}"},
                data={
                    "name": "Book",
                    "price": "12.50",
                    "quantity": "1",
                    "location": "Campus",
                },
                files={"image": ("fake.png", b"<script>not an image</script>", "image/png")},
            )

        self.assertEqual(response.status_code, 400)
        r2_client.assert_not_called()

    def test_damaged_image_is_not_uploaded(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        storage = Mock()
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(main, "_r2_client", return_value=(storage, "marketplace")),
            patch.object(main, "_execute_database") as execute,
        ):
            token = main._create_access_token(7)
            response = self.client.put(
                "/users/me/avatar",
                headers={"Authorization": f"Bearer {token}"},
                files={"image": ("avatar.png", b"\x89PNG\r\n\x1a\nbroken", "image/png")},
            )

        self.assertEqual(response.status_code, 400)
        storage.put_object.assert_not_called()
        execute.assert_not_called()

    def test_uploaded_image_requires_r2_backend_configuration(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        r2_environment = {
            "R2_ACCOUNT_ID": "",
            "R2_BUCKET_NAME": "",
            "R2_ACCESS_KEY_ID": "",
            "R2_SECRET_ACCESS_KEY": "",
        }
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret, **r2_environment}),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(main.boto3, "client") as r2_client,
        ):
            token = main._create_access_token(7)
            response = self.client.post(
                "/goods/with-image",
                headers={"Authorization": f"Bearer {token}"},
                data={
                    "name": "Book",
                    "price": "12.50",
                    "quantity": "1",
                    "location": "Campus",
                },
                files={"image": ("book.png", b"\x89PNG\r\n\x1a\n", "image/png")},
            )

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["detail"], "Image uploads are not configured.")
        r2_client.assert_not_called()

    def test_existing_good_image_is_replaced_for_its_seller(self) -> None:
        connection = Mock()
        cursor = Mock()
        cursor.fetchone.return_value = {"seller_id": 7}
        connection.cursor.return_value = cursor
        image_url = main.GoodImageUpdate(
            image_url="https://images.example.test/new-book.jpg"
        ).image_url

        with (
            patch.object(main, "_database_config", return_value={}),
            patch.object(main.mysql.connector, "connect", return_value=connection),
        ):
            main._replace_good_image(4, 7, image_url)

        self.assertEqual(cursor.execute.call_count, 3)
        self.assertIn("SELECT seller_id FROM goods", cursor.execute.call_args_list[0].args[0])
        self.assertEqual(cursor.execute.call_args_list[1].args[1], (4,))
        self.assertEqual(
            cursor.execute.call_args_list[2].args[1],
            (4, "https://images.example.test/new-book.jpg"),
        )
        connection.commit.assert_called_once_with()
        connection.rollback.assert_not_called()

    def test_seller_cannot_replace_another_goods_image(self) -> None:
        connection = Mock()
        cursor = Mock()
        cursor.fetchone.return_value = {"seller_id": 3}
        connection.cursor.return_value = cursor
        image_url = main.GoodImageUpdate(
            image_url="https://images.example.test/new-book.jpg"
        ).image_url

        with (
            patch.object(main, "_database_config", return_value={}),
            patch.object(main.mysql.connector, "connect", return_value=connection),
        ):
            with self.assertRaises(main.HTTPException) as error:
                main._replace_good_image(4, 7, image_url)

        self.assertEqual(error.exception.status_code, 403)
        self.assertEqual(cursor.execute.call_count, 1)
        connection.rollback.assert_called_once_with()
        connection.commit.assert_not_called()

    def test_image_update_route_uses_authenticated_seller(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(main, "_replace_good_image") as replace_image,
        ):
            token = main._create_access_token(7)
            response = self.client.put(
                "/goods/4/image",
                headers={"Authorization": f"Bearer {token}"},
                json={"image_url": "https://images.example.test/new-book.jpg"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"id": 4})
        args = replace_image.call_args.args
        self.assertEqual(args[0:2], (4, 7))
        self.assertEqual(str(args[2]), "https://images.example.test/new-book.jpg")

    def test_current_user_profile_requires_authentication(self) -> None:
        response = self.client.get("/users/me")

        self.assertEqual(response.status_code, 401)

    def test_current_user_profile_returns_avatar_url(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(
                main,
                "_query_database",
                side_effect=[
                    [{"id": 7}],
                    [
                        {
                            "id": 7,
                            "username": "student",
                            "avatar_url": "avatars/profile.png",
                        }
                    ],
                ],
            ),
        ):
            token = main._create_access_token(7)
            response = self.client.get(
                "/users/me",
                headers={"Authorization": f"Bearer {token}"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {
                "id": 7,
                "username": "student",
                "avatar_url": f"{main.R2_PUBLIC_BASE_URL}/avatars/profile.png",
            },
        )

    def test_avatar_upload_updates_authenticated_user(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        storage = Mock()
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(main, "_r2_client", return_value=(storage, "marketplace")),
            patch.object(main, "_execute_database", return_value=1) as execute,
        ):
            token = main._create_access_token(7)
            response = self.client.put(
                "/users/me/avatar",
                headers={"Authorization": f"Bearer {token}"},
                files={"image": ("avatar.png", png_bytes(), "image/png")},
            )

        self.assertEqual(response.status_code, 200)
        upload = storage.put_object.call_args.kwargs
        self.assertTrue(upload["Key"].startswith("avatars/"))
        image_url = f"{main.R2_PUBLIC_BASE_URL}/{upload['Key']}"
        self.assertEqual(response.json(), {"avatar_url": image_url})
        execute.assert_called_once_with(
            "UPDATE users SET avatar_url = %s WHERE id = %s", (image_url, 7)
        )
        storage.delete_object.assert_not_called()

    def test_avatar_upload_is_removed_when_database_update_fails(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        storage = Mock()
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(
                main,
                "_upload_avatar_image",
                return_value=(
                    "avatars/profile.png",
                    "https://images.example.test/avatars/profile.png",
                    storage,
                    "marketplace",
                ),
            ),
            patch.object(
                main,
                "_execute_database",
                side_effect=main.HTTPException(status_code=503, detail="database error"),
            ),
        ):
            token = main._create_access_token(7)
            response = self.client.put(
                "/users/me/avatar",
                headers={"Authorization": f"Bearer {token}"},
                files={"image": ("avatar.png", b"\x89PNG\r\n\x1a\n", "image/png")},
            )

        self.assertEqual(response.status_code, 503)
        storage.delete_object.assert_called_once_with(
            Bucket="marketplace", Key="avatars/profile.png"
        )

    def test_conversation_uses_authenticated_buyer_id(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(
                main, "_create_conversation", return_value=(11, 12)
            ) as create_conversation,
        ):
            token = main._create_access_token(7)
            response = self.client.post(
                "/conversations",
                headers={"Authorization": f"Bearer {token}"},
                json={"good_id": 4, "content": "Is this still available?"},
            )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json(), {"id": 11, "message_id": 12})
        create_conversation.assert_called_once_with(
            4, 7, "Is this still available?"
        )

    def test_goods_search_filters_and_sorts_with_bound_parameters(self) -> None:
        with patch.object(main, "_query_database", return_value=[]) as query:
            response = self.client.get(
                "/goods",
                params={
                    "q": "physics book",
                    "min_price": "10",
                    "max_price": "30",
                    "location": "Campus",
                    "tag": "textbook",
                    "sort_by": "price_asc",
                },
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            query.call_args.args[1],
            (
                "%physics book%",
                "%physics book%",
                Decimal("10"),
                Decimal("30"),
                "%Campus%",
                "textbook",
                21,
                0,
            ),
        )
        self.assertIn("EXISTS", query.call_args.args[0])
        self.assertIn("ORDER BY price ASC, id ASC", query.call_args.args[0])

    def test_goods_search_rejects_reversed_price_range(self) -> None:
        with patch.object(main, "_query_database") as query:
            response = self.client.get(
                "/goods", params={"min_price": "30", "max_price": "10"}
            )

        self.assertEqual(response.status_code, 422)
        query.assert_not_called()

    def test_goods_search_rejects_blank_keyword(self) -> None:
        with patch.object(main, "_query_database") as query:
            response = self.client.get("/goods", params={"q": "   "})

        self.assertEqual(response.status_code, 422)
        query.assert_not_called()

    def test_authenticated_good_detail_is_added_to_browse_history(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(
                main,
                "_query_database",
                side_effect=[
                    [{"id": 7}],
                    [self.make_good(4)],
                    [],
                ],
            ),
            patch.object(main, "_insert_database", return_value=1) as insert,
        ):
            token = main._create_access_token(7)
            response = self.client.get(
                "/goods/4", headers={"Authorization": f"Bearer {token}"}
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["id"], 4)
        self.assertEqual(
            insert.call_args.args[1],
            (7, 4),
        )

    def test_favorite_routes_use_authenticated_user(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(main, "_query_database", return_value=[{"id": 7}]) as query,
            patch.object(main, "_insert_database", return_value=15) as insert,
            patch.object(main, "_execute_database", return_value=1) as execute,
        ):
            token = main._create_access_token(7)
            headers = {"Authorization": f"Bearer {token}"}
            add_response = self.client.post("/favorites/4", headers=headers)
            remove_response = self.client.delete("/favorites/4", headers=headers)

        self.assertEqual(add_response.status_code, 201)
        self.assertEqual(add_response.json(), {"id": 15, "good_id": 4})
        self.assertEqual(
            insert.call_args.args[1],
            (7, 4),
        )
        self.assertEqual(remove_response.status_code, 200)
        self.assertEqual(remove_response.json(), {"removed": True})
        self.assertEqual(execute.call_args.args[1], (7, 4))
        self.assertEqual(query.call_count, 3)

    def test_favorites_list_includes_images(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(
                main,
                "_query_database",
                side_effect=[[{"id": 7}], [self.make_good(4)], []],
            ),
        ):
            token = main._create_access_token(7)
            response = self.client.get(
                "/favorites", headers={"Authorization": f"Bearer {token}"}
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["items"][0]["id"], 4)
        self.assertEqual(response.json()["items"][0]["image_urls"], [])

    def test_browse_history_is_limited_to_authenticated_user(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        viewed_at = datetime(2026, 1, 2)
        history_row = {**self.make_good(4), "viewed_at": viewed_at}
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(
                main,
                "_query_database",
                side_effect=[[{"id": 7}], [history_row], []],
            ),
        ):
            token = main._create_access_token(7)
            response = self.client.get(
                "/browse-history", headers={"Authorization": f"Bearer {token}"}
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["items"][0]["good"]["id"], 4)
        self.assertEqual(
            response.json()["items"][0]["viewed_at"], "2026-01-02T00:00:00"
        )

    def test_conversation_list_returns_latest_message_and_unread_count(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        conversation_row = {
            "id": 11,
            "good_id": 4,
            "good_name": "Book",
            "buyer_id": 7,
            "seller_id": 2,
            "other_username": "seller",
            "created_at": datetime(2026, 1, 1),
            "latest_message": "Hello",
            "latest_message_at": datetime(2026, 1, 2),
            "unread_count": 1,
        }
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(
                main,
                "_query_database",
                side_effect=[[{"id": 7}], [conversation_row]],
            ) as query,
        ):
            token = main._create_access_token(7)
            response = self.client.get(
                "/conversations", headers={"Authorization": f"Bearer {token}"}
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["items"][0]["latest_message"], "Hello")
        self.assertEqual(response.json()["items"][0]["unread_count"], 1)
        self.assertEqual(response.json()["items"][0]["other_username"], "seller")
        self.assertEqual(query.call_args_list[1].args[1][:4], (7, 7, 7, 7))

    def test_transaction_list_contains_only_user_participation_query(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        row = {
            "id": 31,
            "goods_id": 4,
            "seller_id": 2,
            "buyer_id": 7,
            "quantity": 2,
            "price": Decimal("12.50"),
            "status": "pending",
            "transaction_time": datetime(2026, 1, 2),
        }
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(
                main,
                "_query_database",
                side_effect=[[{"id": 7}], [row]],
            ) as query,
        ):
            token = main._create_access_token(7)
            response = self.client.get(
                "/transactions", headers={"Authorization": f"Bearer {token}"}
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["items"][0]["quantity"], 2)
        self.assertEqual(query.call_args_list[1].args[1], (7, 7, 21, 0))

    def test_conversation_messages_are_marked_read_when_fetched(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        connection = Mock()
        cursor = Mock()
        cursor.fetchone.return_value = {"id": 11}
        cursor.fetchall.return_value = [
            {
                "id": 21,
                "sender_id": 2,
                "content": "Hello",
                "is_read": False,
                "created_at": datetime(2026, 1, 1),
            },
            {
                "id": 22,
                "sender_id": 7,
                "content": "Hi",
                "is_read": False,
                "created_at": datetime(2026, 1, 2),
            },
        ]
        connection.cursor.return_value = cursor
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(main, "_database_config", return_value={}),
            patch.object(main.mysql.connector, "connect", return_value=connection),
        ):
            token = main._create_access_token(7)
            response = self.client.get(
                "/conversations/11/messages",
                headers={"Authorization": f"Bearer {token}"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["items"][0]["is_read"])
        self.assertFalse(response.json()["items"][1]["is_read"])
        update_call = cursor.execute.call_args_list[2]
        self.assertIn("UPDATE messages", update_call.args[0])
        self.assertEqual(update_call.args[1], (21, 7))
        connection.commit.assert_called_once()

    def test_non_participant_cannot_read_conversation_messages(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        connection = Mock()
        cursor = Mock()
        cursor.fetchone.return_value = None
        connection.cursor.return_value = cursor
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(main, "_query_database", return_value=[{"id": 9}]),
            patch.object(main, "_database_config", return_value={}),
            patch.object(main.mysql.connector, "connect", return_value=connection),
        ):
            token = main._create_access_token(9)
            response = self.client.get(
                "/conversations/11/messages",
                headers={"Authorization": f"Bearer {token}"},
            )

        self.assertEqual(response.status_code, 404)
        connection.commit.assert_not_called()
        connection.rollback.assert_called_once()

    def test_transaction_reserves_inventory_atomically(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        connection = Mock()
        cursor = Mock()
        cursor.fetchone.return_value = {
            "id": 4,
            "seller_id": 2,
            "price": Decimal("12.50"),
            "quantity": 2,
            "status": "available",
        }

        def execute(query: str, params: tuple[object, ...]) -> None:
            if query.strip().startswith("INSERT INTO transactions"):
                cursor.lastrowid = 31

        cursor.execute.side_effect = execute
        connection.cursor.return_value = cursor
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(main, "_database_config", return_value={}),
            patch.object(main.mysql.connector, "connect", return_value=connection),
        ):
            token = main._create_access_token(7)
            response = self.client.post(
                "/transactions",
                headers={"Authorization": f"Bearer {token}"},
                json={"good_id": 4, "quantity": 2},
            )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json(), {"id": 31})
        self.assertIn("FOR UPDATE", cursor.execute.call_args_list[0].args[0])
        self.assertEqual(cursor.execute.call_args_list[1].args[1], (0, "sold", 4))
        self.assertEqual(
            cursor.execute.call_args_list[2].args[1],
            (4, 2, 7, 2, Decimal("12.50")),
        )
        connection.commit.assert_called_once()

    def test_transaction_does_not_change_stock_when_quantity_exceeds_stock(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        connection = Mock()
        cursor = Mock()
        cursor.fetchone.return_value = {
            "id": 4,
            "seller_id": 2,
            "price": Decimal("12.50"),
            "quantity": 1,
            "status": "available",
        }
        connection.cursor.return_value = cursor
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(main, "_database_config", return_value={}),
            patch.object(main.mysql.connector, "connect", return_value=connection),
        ):
            token = main._create_access_token(7)
            response = self.client.post(
                "/transactions",
                headers={"Authorization": f"Bearer {token}"},
                json={"good_id": 4, "quantity": 2},
            )

        self.assertEqual(response.status_code, 409)
        cursor.execute.assert_called_once()
        connection.commit.assert_not_called()
        connection.rollback.assert_called_once()

    def test_buyer_can_cancel_pending_transaction_and_restore_stock(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        connection = Mock()
        cursor = Mock()
        cursor.fetchone.return_value = {
            "goods_id": 4,
            "buyer_id": 7,
            "seller_id": 2,
            "quantity": 2,
            "status": "pending",
        }
        connection.cursor.return_value = cursor
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(main, "_query_database", return_value=[{"id": 7}]),
            patch.object(main, "_database_config", return_value={}),
            patch.object(main.mysql.connector, "connect", return_value=connection),
        ):
            token = main._create_access_token(7)
            response = self.client.post(
                "/transactions/31/cancel",
                headers={"Authorization": f"Bearer {token}"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"id": 31, "status": "cancelled"})
        self.assertIn("quantity = quantity + %s", cursor.execute.call_args_list[1].args[0])
        self.assertEqual(cursor.execute.call_args_list[1].args[1], (2, 4))
        self.assertEqual(cursor.execute.call_args_list[2].args[1], (31,))
        connection.commit.assert_called_once()

    def test_only_seller_can_complete_pending_transaction(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        connection = Mock()
        cursor = Mock()
        cursor.fetchone.return_value = {"seller_id": 2, "status": "pending"}
        connection.cursor.return_value = cursor
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(main, "_query_database", return_value=[{"id": 2}]),
            patch.object(main, "_database_config", return_value={}),
            patch.object(main.mysql.connector, "connect", return_value=connection),
        ):
            token = main._create_access_token(2)
            response = self.client.post(
                "/transactions/31/complete",
                headers={"Authorization": f"Bearer {token}"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"id": 31, "status": "completed"})
        self.assertEqual(cursor.execute.call_args_list[1].args[1], (31,))
        connection.commit.assert_called_once()

    def test_conversation_and_initial_message_commit_together(self) -> None:
        connection = Mock()
        cursor = Mock()
        cursor.fetchone.return_value = {
            "id": 4,
            "name": "Book",
            "seller_id": 2,
            "status": "available",
        }

        def execute(query: str, params: tuple[object, ...]) -> None:
            if query.strip().startswith("INSERT INTO conversations"):
                cursor.lastrowid = 21
            elif query.strip().startswith("INSERT INTO messages"):
                cursor.lastrowid = 34

        cursor.execute.side_effect = execute
        connection.cursor.return_value = cursor
        with (
            patch.object(main, "_database_config", return_value={}),
            patch.object(main.mysql.connector, "connect", return_value=connection),
        ):
            result = main._create_conversation(4, 7, "Hello")

        self.assertEqual(result, (21, 34))
        self.assertEqual(cursor.execute.call_args_list[1].args[1], (4, "Book", 7, 2))
        self.assertEqual(cursor.execute.call_args_list[2].args[1], (21, 7, "Hello"))
        connection.commit.assert_called_once()
        connection.rollback.assert_not_called()

    def test_only_conversation_participants_can_send_messages(self) -> None:
        secret = "test-secret-with-at-least-32-characters"
        with (
            patch.dict(os.environ, {"AUTH_TOKEN_SECRET": secret}),
            patch.object(
                main,
                "_query_database",
                side_effect=[[{"id": 7}], [{"id": 11}]],
            ) as query,
            patch.object(main, "_insert_database", return_value=13) as insert,
        ):
            token = main._create_access_token(7)
            response = self.client.post(
                "/conversations/11/messages",
                headers={"Authorization": f"Bearer {token}"},
                json={"content": "Thanks!"},
            )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(
            response.json(), {"id": 13, "conversation_id": 11}
        )
        self.assertEqual(query.call_args_list[1].args[1], (11, 7, 7))
        self.assertEqual(insert.call_args.args[1], (11, 7, "Thanks!"))

    def test_goods_are_paginated_and_include_all_image_urls(self) -> None:
        rows = [self.make_good(good_id) for good_id in range(1, 22)]
        image_rows = [
            {"good_id": 1, "image_url": "https://example.test/1.jpg"},
            {"good_id": 1, "image_url": "https://example.test/1b.jpg"},
        ]

        with patch.object(
            main, "_query_database", side_effect=[rows, image_rows]
        ) as query:
            response = self.client.get("/goods?page=1&page_size=20")

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(len(body["items"]), 20)
        self.assertEqual(body["page"], 1)
        self.assertEqual(body["page_size"], 20)
        self.assertTrue(body["has_next"])
        self.assertEqual(
            body["items"][0]["image_urls"],
            ["https://example.test/1.jpg", "https://example.test/1b.jpg"],
        )
        self.assertEqual(body["items"][1]["image_urls"], [])
        self.assertEqual(query.call_args_list[0].args[1], (21, 0))
        self.assertEqual(
            query.call_args_list[1].args[1],
            tuple(range(1, 21)),
        )

    def test_goods_page_size_only_accepts_supported_options(self) -> None:
        for page_size in (20, 50, 100):
            with self.subTest(page_size=page_size):
                with patch.object(
                    main,
                    "_query_database",
                    side_effect=[[self.make_good(1)], []],
                ):
                    response = self.client.get(
                        "/goods", params={"page_size": page_size}
                    )
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()["page_size"], page_size)

        for page_size in (10, 25, 200):
            with self.subTest(page_size=page_size):
                with patch.object(main, "_query_database") as query:
                    response = self.client.get(
                        "/goods", params={"page_size": page_size}
                    )
                self.assertEqual(response.status_code, 422)
                query.assert_not_called()

    def test_empty_page_skips_image_query(self) -> None:
        with patch.object(main, "_query_database", return_value=[]) as query:
            response = self.client.get("/goods?page=2&page_size=50")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {
                "items": [],
                "page": 2,
                "page_size": 50,
                "has_next": False,
            },
        )
        query.assert_called_once()

    def test_single_good_response_also_includes_images(self) -> None:
        with patch.object(
            main,
            "_query_database",
            side_effect=[
                [self.make_good(1)],
                [{"good_id": 1, "image_url": "https://example.test/1.jpg"}],
            ],
        ):
            response = self.client.get("/goods/1")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json()["image_urls"],
            ["https://example.test/1.jpg"],
        )

    def test_r2_object_key_is_prefixed_with_public_domain(self) -> None:
        with patch.object(
            main,
            "_query_database",
            return_value=[
                {"good_id": 1, "image_url": "87610895_p0_master1200.jpg"}
            ],
        ):
            goods = main._attach_image_urls([self.make_good(1)])

        self.assertEqual(
            goods[0].image_urls,
            [
                "https://pub-da9bdc63809a483993f5eefb1f01f8ef.r2.dev/"
                "87610895_p0_master1200.jpg"
            ],
        )


if __name__ == "__main__":
    unittest.main()
