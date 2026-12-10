"""Add demo goods through the public API so the search comparison has items to compare.

Logs in as a demo seller and creates each item that seller does not already have.
With --hide-test-goods it also takes down that seller's goods whose names start with
「【API 測試】」 (status removed, not deleted). Dry run unless --apply is given.

DEMO_LOGIN=帳號或學號 DEMO_PASSWORD=密碼 uv run python scripts/seed_demo_goods.py
DEMO_LOGIN=... DEMO_PASSWORD=... uv run python scripts/seed_demo_goods.py --apply --hide-test-goods
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

DEFAULT_API_URL = "https://marketplace-api-production-153a0a25.up.railway.app"

# (名稱, 描述, 價格, 宿舍, 標籤)：讓「床頭燈」「宿舍好潮濕」等 demo 查詢有對照的商品。
DEMO_GOODS = [
    ('暖光床頭小夜燈', '觸控開關，三段亮度，睡前看書剛好。', 150, '女二舍', ['宿舍退宿']),
    ('夾式閱讀燈', '可夾在床邊或書桌，USB 供電。', 120, '男六舍', ['甜甜價']),
    ('單人記憶床墊', '宿舍單人床尺寸，厚 5 公分，已清洗。', 600, '女五舍', ['宿舍退宿', '急售']),
    ('單人床包三件組', '含枕頭套兩個，淺灰色，洗過一次。', 200, '女十舍', ['甜甜價']),
    ('床底收納箱附輪', '可放進宿舍床底，兩個一起賣。', 150, '男七舍', ['宿舍退宿']),
    ('懶骨頭沙發', '大顆豆袋沙發，外套可拆洗，需自取。', 400, '男八舍', ['急售']),
    ('萬用轉接插頭', '出國用，多國規格，九成新。', 100, '女十二舍', []),
    ('除濕盒三入組', '全新未拆，宿舍衣櫃防潮用。', 120, '女四舍', ['甜甜價', '租屋必備']),
    ('防潮乾燥劑十入', '鞋櫃、衣櫃都能用，剩十包。', 60, '男二舍', ['甜甜價']),
    ('旋轉拖把組', '紫色拖把附脫水桶，有使用痕跡，功能正常。', 250, '女八舍', ['宿舍退宿']),
    ('桌上型循環扇', '小型靜音，三段風速。', 300, '男三舍', ['可立即取貨']),
    ('USB 多孔轉接器', '四孔 USB 充電座，功能正常。', 150, '女十一舍', []),
    ('旋轉辦公椅', '有扶手可調高度，椅背有些微磨損。', 500, '男五舍', ['急售', '宿舍退宿']),
    ('電熱水壺', '1.5 公升，用了一年，功能正常。', 250, '女六舍', ['租屋必備']),
    ('單門小冰箱', '46 公升，適合宿舍，八成新。', 1500, '男四舍', ['急售', '宿舍退宿']),
    ('伸縮曬衣架', '可放陽台或房間，伸縮三段。', 200, '女七舍', []),
    ('24 吋電腦螢幕', '1080p，附 HDMI 線，功能正常。', 1800, '男一舍', []),
    ('藍牙耳機', '音質正常，電池可撐 4 小時。', 400, '女十三舍', ['可立即取貨']),
    ('瑜珈墊', '厚 8 毫米，附收納袋。', 150, '女一舍', ['甜甜價']),
    ('淑女腳踏車', '附車鎖與籃子，輪胎剛換。', 1200, '女三舍', ['急售']),
    ('簡易布衣櫥', '可拆組，宿舍放得下。', 350, '男六舍', ['宿舍退宿']),
    ('普通物理課本', '物理系大一用書，九成新。', 400, '男八舍', ['課本']),
]


def call(api: str, method: str, path: str, token: str | None = None, body: object = None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = json.dumps(body).encode() if body is not None else None
    request = Request(f"{api}{path}", data=data, headers=headers, method=method)
    try:
        with urlopen(request, timeout=30) as response:
            return json.loads(response.read() or b"null")
    except HTTPError as error:
        sys.exit(f"{method} {path} 失敗（HTTP {error.code}）：{error.read().decode(errors='replace')}")
    except URLError as error:
        sys.exit(f"無法連線到 {api}：{error.reason}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", default=os.environ.get("MARKETPLACE_API_URL", DEFAULT_API_URL))
    parser.add_argument("--apply", action="store_true", help="實際寫入；未指定時只列出會做的事")
    parser.add_argument("--hide-test-goods", action="store_true")
    args = parser.parse_args()
    login, password = os.environ.get("DEMO_LOGIN"), os.environ.get("DEMO_PASSWORD")
    if not login or not password:
        sys.exit("請設定 DEMO_LOGIN 與 DEMO_PASSWORD 環境變數（demo 賣家的帳號與密碼）。")

    api = args.api.rstrip("/")
    token = call(api, "POST", "/auth/login", body={"identifier": login, "password": password})[
        "access_token"
    ]
    mine = call(api, "GET", "/seller/goods", token)
    existing = {good["name"] for good in mine}
    to_add = [row for row in DEMO_GOODS if row[0] not in existing]
    to_hide = [
        good for good in mine
        if args.hide_test_goods and good["name"].startswith("【API 測試】") and good["status"] == "available"
    ]

    print(f"API：{api}")
    print(f"新增 {len(to_add)} 件（已存在 {len(DEMO_GOODS) - len(to_add)} 件，略過）")
    for name, _, price, location, _ in to_add:
        print(f"  + {name}　NT${price}　{location}")
    if args.hide_test_goods:
        print(f"下架 {len(to_hide)} 件測試商品")
        for good in to_hide:
            print(f"  - #{good['id']} {good['name']}")
    if not args.apply:
        print("\n這是預覽。確認無誤後加上 --apply 執行。")
        return

    for name, description, price, location, tags in to_add:
        body = {"name": name, "description": description, "price": price, "location": location, "tags": tags}
        good_id = call(api, "POST", "/goods", token, body)["id"]
        print(f"已新增 #{good_id} {name}")
    for good in to_hide:
        call(api, "PATCH", f"/seller/goods/{good['id']}", token, {"status": "removed"})
        print(f"已下架 #{good['id']} {good['name']}")


if __name__ == "__main__":
    main()
