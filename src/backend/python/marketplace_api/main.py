# 匯入建立 API、連接 MySQL、處理資料格式與記錄錯誤所需的套件。
import logging
import os
from datetime import datetime
from decimal import Decimal
from enum import IntEnum

import mysql.connector
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

# 紀錄錯誤訊息
logger = logging.getLogger(__name__)

# 公開 R2 網域可用環境變數覆寫；不需在程式碼或前端放入 R2 憑證。
R2_PUBLIC_BASE_URL = os.getenv(
    "R2_PUBLIC_BASE_URL",
    "https://pub-da9bdc63809a483993f5eefb1f01f8ef.r2.dev",
).rstrip("/")

# FastAPI 應用程式實例
app = FastAPI(title="Marketplace API")

# 前端來源設定，允許跨來源請求（目前設定為localhost:5500）
frontend_origins = [
    origin.strip()
    for origin in os.getenv(
        "FRONTEND_ORIGINS",
        "http://localhost:5500,http://127.0.0.1:5500",
    ).split(",")
    if origin.strip()
]

# 設定 CORS，允許指定的前端來源以 GET 方法呼叫 API。
app.add_middleware(
    CORSMiddleware,
    allow_origins=frontend_origins,
    allow_methods=["GET"],
    allow_headers=["*"],
)


# 定義商品 API 回傳資料的欄位與型別，供 FastAPI 驗證和產生文件。
class Good(BaseModel):
    id: int
    name: str
    seller_id: int
    description: str | None
    price: Decimal
    quantity: int
    location: str
    status: str
    created_at: datetime
    image_urls: list[str] = Field(default_factory=list)


# 定義資料庫圖片查詢結果的欄位格式。
class GoodImageRow(BaseModel):
    good_id: int
    image_url: str


# 將資料庫中的 R2 檔名或完整網址轉成前端可直接載入的圖片網址。
def _public_image_url(image_url: str) -> str:
    if image_url.startswith(("https://", "http://")):
        return image_url
    return f"{R2_PUBLIC_BASE_URL}/{image_url.lstrip('/')}"


# 限定商品列表每頁可回傳的筆數。
class PageSize(IntEnum):
    TWENTY = 20
    FIFTY = 50
    HUNDRED = 100


# 定義商品列表分頁回應，讓前端知道目前頁碼和是否還有下一頁。
class GoodsPage(BaseModel):
    items: list[Good]
    page: int
    page_size: int
    has_next: bool


# 從環境變數讀取 MySQL 連線設定，缺少或格式錯誤時回報服務設定問題。
def _database_config() -> dict[str, str | int]:
    required_variables = (
        "MYSQLHOST",
        "MYSQLPORT",
        "MYSQLUSER",
        "MYSQLPASSWORD",
        "MYSQLDATABASE",
    )
    missing_variables = [name for name in required_variables if not os.getenv(name)]
    if missing_variables:
        logger.error("Missing MySQL configuration variables: %s", ", ".join(missing_variables))
        raise HTTPException(
            status_code=503,
            detail=f"Missing MySQL configuration: {', '.join(missing_variables)}",
        )

    try:
        port = int(os.environ["MYSQLPORT"])
    except ValueError as error:
        logger.exception("MYSQLPORT must be an integer")
        raise HTTPException(status_code=503, detail="Invalid MySQL configuration.") from error

    return {
        "host": os.environ["MYSQLHOST"],
        "port": port,
        "user": os.environ["MYSQLUSER"],
        "password": os.environ["MYSQLPASSWORD"],
        "database": os.environ["MYSQLDATABASE"],
        "connection_timeout": 5,
    }


# 建立資料庫連線、執行參數化 SQL，並確保游標和連線會關閉。
def _query_database(
    query: str, params: tuple[object, ...] = ()
) -> list[dict[str, object]]:
    try:
        connection = mysql.connector.connect(**_database_config())
        try:
            cursor = connection.cursor(dictionary=True)
            try:
                cursor.execute(query, params)
                return cursor.fetchall()
            finally:
                cursor.close()
        finally:
            connection.close()
    except mysql.connector.Error as error:
        logger.exception("MySQL query failed")
        raise HTTPException(status_code=503, detail="Unable to query the database.") from error


# 批次查詢一頁商品的圖片，避免每個商品各自建立一次資料庫查詢。
def _attach_image_urls(goods: list[dict[str, object]]) -> list[Good]:
    items = [Good.model_validate(good) for good in goods]
    if not items:
        return items

    placeholders = ", ".join(["%s"] * len(items))
    image_rows = _query_database(
        f"""
        SELECT good_id, image_url
        FROM goods_images
        WHERE good_id IN ({placeholders})
        ORDER BY id
        """,
        tuple(item.id for item in items),
    )
    goods_by_id = {good.id: good for good in items}
    for row in image_rows:
        image = GoodImageRow.model_validate(row)
        goods_by_id[image.good_id].image_urls.append(
            _public_image_url(image.image_url)
        )
    return items


# 提供不連接資料庫的健康檢查，確認 API 程式正在運作。
@app.get("/health")
def health_check() -> dict[str, str]:
    return {"status": "ok"}


# 執行簡單的 SQL 查詢，確認 API 可以連接 MySQL。
@app.get("/health/db")
def database_health_check() -> dict[str, str]:
    _query_database("SELECT 1")
    return {"status": "ok", "database": "connected"}


# 依前端選擇的每頁筆數分頁查詢商品，並附上該頁商品的圖片網址。
@app.get("/goods", response_model=GoodsPage)
def get_goods(
    page: int = Query(default=1, ge=1),
    page_size: PageSize = PageSize.TWENTY,
) -> GoodsPage:
    rows = _query_database(
        """
        SELECT id, name, seller_id, description, price, quantity, location, status, created_at
        FROM goods
        WHERE status = 'available'
        ORDER BY created_at DESC, id DESC
        LIMIT %s OFFSET %s
        """,
        (page_size + 1, (page - 1) * page_size),
    )
    has_next = len(rows) > page_size
    items = _attach_image_urls(rows[:page_size])
    return GoodsPage(
        items=items,
        page=page,
        page_size=page_size,
        has_next=has_next,
    )


# 依商品編號查詢可購買商品；找不到時回傳 404。
@app.get("/goods/{good_id}", response_model=Good)
def get_good(good_id: int) -> dict[str, object]:
    rows = _query_database(
        """
        SELECT id, name, seller_id, description, price, quantity, location, status, created_at
        FROM goods
        WHERE id = %s AND status = 'available'
        """,
        (good_id,),
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Good not found.")
    return _attach_image_urls(rows)[0]