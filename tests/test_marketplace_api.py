import unittest
from datetime import datetime
from decimal import Decimal
from unittest.mock import patch

from fastapi.testclient import TestClient

from marketplace_api import main


class GoodsApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(main.app)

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
