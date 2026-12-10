# 匯入建立 API、連接 MySQL、處理資料格式與記錄錯誤所需的套件。
import logging
import os
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from enum import Enum, IntEnum
from typing import Literal
from uuid import uuid4

import boto3
import jwt
import mysql.connector
from botocore.client import BaseClient
from botocore.exceptions import BotoCoreError, ClientError
from mysql.connector import errorcode
from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field, HttpUrl, field_validator
from pwdlib import PasswordHash, exceptions

from . import ai_limit, image_privacy, seller_tools
from .smart_search import (
    DORM_LIST,
    TEXT_METHODS,
    ai_available,
    needs_ai_call,
    parse_image_intent,
    parse_intent,
    rank_goods,
)

# 紀錄錯誤訊息
logger = logging.getLogger(__name__)
password_hasher = PasswordHash.recommended()
bearer_scheme = HTTPBearer(auto_error=False)
ACCESS_TOKEN_MINUTES = 60
MAX_IMAGE_BYTES = 8 * 1024 * 1024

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

# 設定 CORS，允許指定的前端來源讀取資料和送出資料。
app.add_middleware(
    CORSMiddleware,
    allow_origins=frontend_origins,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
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


# 定義新增商品時前端可以提供的欄位；賣家 ID 由登入 token 決定。
class GoodCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    description: str | None = None
    price: Decimal = Field(gt=0, max_digits=10, decimal_places=2)
    quantity: int = Field(default=1, ge=1)
    location: str = Field(min_length=1, max_length=100)
    image_url: HttpUrl | None = None
    tags: list[str] = Field(default_factory=list, max_length=30)

    @field_validator("image_url")
    @classmethod
    def validate_image_url_length(cls, value: HttpUrl | None) -> HttpUrl | None:
        if value is not None and len(str(value)) > 255:
            raise ValueError("Image URL must not exceed 255 characters.")
        return value

    @field_validator("tags")
    @classmethod
    def clean_tags(cls, value: list[str]) -> list[str]:
        return seller_tools.normalize_tags(value)


class GoodImageUpdate(BaseModel):
    image_url: HttpUrl

    @field_validator("image_url")
    @classmethod
    def validate_image_url_length(cls, value: HttpUrl) -> HttpUrl:
        if len(str(value)) > 255:
            raise ValueError("Image URL must not exceed 255 characters.")
        return value


class SellerGood(Good):
    tags: list[str] = Field(default_factory=list)
    days_listed: int = 0
    markdown_suggestion: dict[str, object] | None = None


class PriceEstimate(BaseModel):
    low: int
    high: int
    middle: int
    reference_new_price: int
    assumed_age_years: float
    is_estimate: bool
    known_category: bool


# POST /seller/draft 的回傳格式。前端用它預填刊登表單，使用者確認後才呼叫 POST /goods。
class ListingDraft(BaseModel):
    name: str
    category: str | None
    brand: str
    age_years: float | None
    condition_note: str
    description: str
    asking_price: int | None
    # 價目表沒有該類別時，price_estimate 為 null；賣家也沒開價時 suggested_price 為 null。
    suggested_price: int | None
    price_estimate: PriceEstimate | None
    tags: list[str]
    follow_up_questions: list[str]
    source: Literal["ai", "rules"]
    ai_enabled: bool
    ai_failed: bool = False
    note: str | None = None


class MoveOutItem(BaseModel):
    name: str
    category: str | None
    position: str
    description: str
    suggested_price: int | None
    price_estimate: PriceEstimate | None
    tags: list[str]


# POST /seller/move-out 的回傳格式：房間照片中可能轉售的物品。
class MoveOutResult(BaseModel):
    items: list[MoveOutItem]


class SellerGoodUpdate(BaseModel):
    price: Decimal | None = Field(default=None, gt=0, max_digits=10, decimal_places=2)
    status: str | None = Field(default=None, pattern=r"^(available|removed)$")
    urgent: bool | None = None
    description: str | None = Field(default=None, max_length=5000)


class UserRegister(BaseModel):
    student_id: str = Field(pattern=r"^\d{9}$")
    college: str = Field(min_length=1, max_length=100)
    grade: str = Field(min_length=1, max_length=10)
    username: str = Field(min_length=1, max_length=50)
    password: str = Field(min_length=8, max_length=128)
    email: str = Field(min_length=3, max_length=100)


class LoginRequest(BaseModel):
    identifier: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=1, max_length=128)


class UserCredentialRow(BaseModel):
    id: int
    password_hash: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user_id: int


class UserProfile(BaseModel):
    id: int
    username: str
    avatar_url: str | None


class UserAvatarResponse(BaseModel):
    avatar_url: str


class ConversationCreate(BaseModel):
    good_id: int = Field(gt=0)
    content: str = Field(min_length=1, max_length=10000)


class MessageCreate(BaseModel):
    content: str = Field(min_length=1, max_length=10000)


class ConversationGoodRow(BaseModel):
    id: int
    name: str
    seller_id: int
    status: str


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


class GoodsSort(str, Enum):
    NEWEST = "newest"
    PRICE_ASC = "price_asc"
    PRICE_DESC = "price_desc"


class BrowseHistoryEntry(BaseModel):
    good: Good
    viewed_at: datetime


class BrowseHistoryPage(BaseModel):
    items: list[BrowseHistoryEntry]
    page: int
    page_size: int
    has_next: bool


class ConversationSummary(BaseModel):
    id: int
    good_id: int
    good_name: str
    buyer_id: int
    seller_id: int
    other_username: str
    created_at: datetime
    latest_message: str | None
    latest_message_at: datetime | None
    unread_count: int


class ConversationPage(BaseModel):
    items: list[ConversationSummary]
    page: int
    page_size: int
    has_next: bool


class MessageResponse(BaseModel):
    id: int
    sender_id: int
    content: str
    is_read: bool
    created_at: datetime


class MessagePage(BaseModel):
    items: list[MessageResponse]
    page: int
    page_size: int
    has_next: bool


class TransactionCreate(BaseModel):
    good_id: int = Field(gt=0)
    quantity: int = Field(ge=1)


class TransactionResponse(BaseModel):
    id: int
    goods_id: int
    seller_id: int
    buyer_id: int
    quantity: int
    price: Decimal
    status: str
    transaction_time: datetime


class TransactionPage(BaseModel):
    items: list[TransactionResponse]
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


def _insert_database(query: str, params: tuple[object, ...] = ()) -> int:
    connection = None
    cursor = None
    try:
        connection = mysql.connector.connect(**_database_config())
        cursor = connection.cursor()
        cursor.execute(query, params)
        inserted_id = cursor.lastrowid
        if inserted_id is None:
            raise HTTPException(
                status_code=500, detail="The database did not return an inserted ID."
            )
        connection.commit()
        return inserted_id
    except HTTPException:
        if connection is not None:
            connection.rollback()
        raise
    except mysql.connector.Error as error:
        if connection is not None:
            connection.rollback()
        if error.errno == errorcode.ER_DUP_ENTRY:
            raise HTTPException(
                status_code=409,
                detail="A record with the same unique value already exists.",
            ) from error
        logger.exception("MySQL insert failed")
        raise HTTPException(
            status_code=503, detail="Unable to write to the database."
        ) from error
    finally:
        try:
            if cursor is not None:
                cursor.close()
        finally:
            if connection is not None:
                connection.close()


def _execute_database(query: str, params: tuple[object, ...] = ()) -> int:
    connection = None
    cursor = None
    try:
        connection = mysql.connector.connect(**_database_config())
        cursor = connection.cursor()
        cursor.execute(query, params)
        affected_rows = cursor.rowcount
        connection.commit()
        return affected_rows
    except mysql.connector.Error as error:
        if connection is not None:
            connection.rollback()
        logger.exception("MySQL write failed")
        raise HTTPException(
            status_code=503, detail="Unable to write to the database."
        ) from error
    finally:
        try:
            if cursor is not None:
                cursor.close()
        finally:
            if connection is not None:
                connection.close()


def _auth_secret() -> str:
    secret = os.getenv("AUTH_TOKEN_SECRET", "")
    if len(secret) < 32:
        logger.error("AUTH_TOKEN_SECRET must contain at least 32 characters")
        raise HTTPException(
            status_code=503, detail="Authentication is not configured."
        )
    return secret


def _verify_password(password: str, password_hash: str) -> bool:
    try:
        return password_hasher.verify(password, password_hash)
    except (exceptions.HashVerificationError, exceptions.UnknownHashError):
        return False


def _attach_tag(cursor, good_id: int, tag: str) -> None:
    """在呼叫端的資料庫交易內建立標籤（若不存在）並綁定商品。"""
    cursor.execute("INSERT IGNORE INTO tags (name) VALUES (%s)", (tag,))
    cursor.execute(
        """
        INSERT IGNORE INTO goods_tags (good_id, tag_id)
        SELECT %s, id FROM tags WHERE name = %s
        """,
        (good_id, tag),
    )


def _insert_good(
    good: GoodCreate,
    seller_id: int,
    *,
    image_url: str | None = None,
) -> int:
    connection = None
    cursor = None
    try:
        connection = mysql.connector.connect(**_database_config())
        cursor = connection.cursor()
        cursor.execute(
            """
            INSERT INTO goods
                (name, seller_id, description, price, quantity, location)
            VALUES (%s, %s, %s, %s, %s, %s)
            """,
            (
                good.name,
                seller_id,
                good.description,
                good.price,
                good.quantity,
                good.location,
            ),
        )
        good_id = cursor.lastrowid
        if good_id is None:
            raise HTTPException(
                status_code=500, detail="The database did not return an inserted ID."
            )
        if image_url is not None:
            image_to_store = image_url
        elif good.image_url is not None:
            image_to_store = str(good.image_url)
        else:
            image_to_store = None
        if image_to_store is not None:
            cursor.execute(
                "INSERT INTO goods_images (good_id, image_url) VALUES (%s, %s)",
                (good_id, image_to_store),
            )
        for tag in good.tags:
            _attach_tag(cursor, good_id, tag)
        connection.commit()
        return good_id
    except HTTPException:
        if connection is not None:
            connection.rollback()
        raise
    except mysql.connector.Error as error:
        if connection is not None:
            connection.rollback()
        if error.errno == errorcode.ER_DUP_ENTRY:
            raise HTTPException(
                status_code=409,
                detail="A record with the same unique value already exists.",
            ) from error
        logger.exception("MySQL good insert failed")
        raise HTTPException(
            status_code=503, detail="Unable to write the good to the database."
        ) from error
    finally:
        try:
            if cursor is not None:
                cursor.close()
        finally:
            if connection is not None:
                connection.close()


def _r2_client() -> tuple[BaseClient, str]:
    account_id = os.getenv("R2_ACCOUNT_ID", "")
    bucket_name = os.getenv("R2_BUCKET_NAME", "")
    access_key_id = os.getenv("R2_ACCESS_KEY_ID", "")
    secret_access_key = os.getenv("R2_SECRET_ACCESS_KEY", "")
    missing = [
        name
        for name, value in (
            ("R2_ACCOUNT_ID", account_id),
            ("R2_BUCKET_NAME", bucket_name),
            ("R2_ACCESS_KEY_ID", access_key_id),
            ("R2_SECRET_ACCESS_KEY", secret_access_key),
        )
        if not value
    ]
    if missing:
        logger.error("R2 image upload is missing configuration: %s", ", ".join(missing))
        raise HTTPException(
            status_code=503, detail="Image uploads are not configured."
        )
    client = boto3.client(
        "s3",
        endpoint_url=f"https://{account_id}.r2.cloudflarestorage.com",
        aws_access_key_id=access_key_id,
        aws_secret_access_key=secret_access_key,
        region_name="auto",
    )
    return client, bucket_name


def _strip_photo_metadata(image_bytes: bytes) -> bytes:
    """照片公開或送到 AI 服務前，移除拍攝位置等資訊。"""
    try:
        return image_privacy.strip_metadata(image_bytes)
    except image_privacy.InvalidImageError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error


def _upload_r2_image(
    image: UploadFile, object_prefix: str, image_kind: str
) -> tuple[str, str, BaseClient, str]:
    image.file.seek(0, os.SEEK_END)
    image_size = image.file.tell()
    image.file.seek(0)
    if image_size == 0:
        raise HTTPException(status_code=400, detail="圖片不可為空。")
    if image_size > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="圖片太大（上限 8MB）。")

    image_bytes = image.file.read(MAX_IMAGE_BYTES + 1)
    if len(image_bytes) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="圖片太大（上限 8MB）。")

    if image_bytes.startswith(b"\xff\xd8\xff"):
        extension, content_type = "jpg", "image/jpeg"
    elif image_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        extension, content_type = "png", "image/png"
    elif image_bytes.startswith((b"GIF87a", b"GIF89a")):
        extension, content_type = "gif", "image/gif"
    elif (
        len(image_bytes) >= 12
        and image_bytes[:4] == b"RIFF"
        and image_bytes[8:12] == b"WEBP"
    ):
        extension, content_type = "webp", "image/webp"
    else:
        raise HTTPException(
            status_code=400,
            detail="只接受有效的 JPG、PNG、WebP 或 GIF 圖片。",
        )

    client, bucket_name = _r2_client()
    image_bytes = _strip_photo_metadata(image_bytes)
    object_key = f"{object_prefix}/{uuid4().hex}.{extension}"
    try:
        client.put_object(
            Bucket=bucket_name,
            Key=object_key,
            Body=image_bytes,
            ContentType=content_type,
            CacheControl="public, max-age=31536000, immutable",
        )
    except (BotoCoreError, ClientError) as error:
        logger.exception("R2 %s image upload failed", image_kind)
        raise HTTPException(
            status_code=503, detail=f"Unable to upload the {image_kind} image."
        ) from error
    return (
        object_key,
        f"{R2_PUBLIC_BASE_URL}/{object_key}",
        client,
        bucket_name,
    )


def _upload_product_image(image: UploadFile) -> tuple[str, str, BaseClient, str]:
    return _upload_r2_image(image, "goods", "product")


def _upload_avatar_image(image: UploadFile) -> tuple[str, str, BaseClient, str]:
    return _upload_r2_image(image, "avatars", "avatar")


def _replace_good_image(good_id: int, seller_id: int, image_url: HttpUrl) -> None:
    connection = None
    cursor = None
    try:
        connection = mysql.connector.connect(**_database_config())
        cursor = connection.cursor(dictionary=True)
        cursor.execute("SELECT seller_id FROM goods WHERE id = %s", (good_id,))
        good = cursor.fetchone()
        if good is None:
            raise HTTPException(status_code=404, detail="Good not found.")
        if good["seller_id"] != seller_id:
            raise HTTPException(
                status_code=403, detail="You can only update images for your own goods."
            )
        cursor.execute("DELETE FROM goods_images WHERE good_id = %s", (good_id,))
        cursor.execute(
            "INSERT INTO goods_images (good_id, image_url) VALUES (%s, %s)",
            (good_id, str(image_url)),
        )
        connection.commit()
    except HTTPException:
        if connection is not None:
            connection.rollback()
        raise
    except mysql.connector.Error as error:
        if connection is not None:
            connection.rollback()
        logger.exception("MySQL good image update failed")
        raise HTTPException(
            status_code=503, detail="Unable to update the product image."
        ) from error
    finally:
        try:
            if cursor is not None:
                cursor.close()
        finally:
            if connection is not None:
                connection.close()


def _create_access_token(user_id: int) -> str:
    return jwt.encode(
        {
            "sub": str(user_id),
            "exp": datetime.now(timezone.utc)
            + timedelta(minutes=ACCESS_TOKEN_MINUTES),
        },
        _auth_secret(),
        algorithm="HS256",
    )


def _get_user_id_from_token(token: str) -> int:
    try:
        payload = jwt.decode(
            token,
            _auth_secret(),
            algorithms=["HS256"],
        )
        user_id = int(payload["sub"])
        if user_id < 1:
            raise ValueError("Invalid user ID")
    except (jwt.InvalidTokenError, KeyError, TypeError, ValueError) as error:
        raise HTTPException(
            status_code=401,
            detail="Invalid or expired access token.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from error

    rows = _query_database("SELECT id FROM users WHERE id = %s", (user_id,))
    if not rows:
        raise HTTPException(
            status_code=401,
            detail="Invalid or expired access token.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user_id


def get_optional_user_id(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> int | None:
    if credentials is None:
        return None
    return _get_user_id_from_token(credentials.credentials)


def get_current_user_id(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> int:
    if credentials is None:
        raise HTTPException(
            status_code=401,
            detail="Authentication required.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return _get_user_id_from_token(credentials.credentials)


# 超過每人每分鐘的 AI 呼叫上限時回傳 429。
def _require_ai_quota(user_id: int) -> None:
    wait_seconds = ai_limit.acquire(user_id)
    if wait_seconds:
        raise HTTPException(
            status_code=429,
            detail=f"AI 使用太頻繁，請 {wait_seconds} 秒後再試。",
            headers={"Retry-After": str(wait_seconds)},
        )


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
    q: str | None = Query(default=None, min_length=1, max_length=100),
    min_price: Decimal | None = Query(default=None, ge=0),
    max_price: Decimal | None = Query(default=None, ge=0),
    location: str | None = Query(default=None, min_length=1, max_length=100),
    tag: str | None = Query(default=None, min_length=1, max_length=50),
    sort_by: GoodsSort = GoodsSort.NEWEST,
) -> GoodsPage:
    if min_price is not None and max_price is not None and min_price > max_price:
        raise HTTPException(
            status_code=422, detail="min_price cannot be greater than max_price."
        )

    filters = ["status = 'available'"]
    params: list[object] = []
    if q is not None:
        keyword = q.strip()
        if not keyword:
            raise HTTPException(status_code=422, detail="q cannot be blank.")
        filters.append("(name LIKE %s OR description LIKE %s)")
        params.extend((f"%{keyword}%", f"%{keyword}%"))
    if min_price is not None:
        filters.append("price >= %s")
        params.append(min_price)
    if max_price is not None:
        filters.append("price <= %s")
        params.append(max_price)
    if location is not None:
        search_location = location.strip()
        if not search_location:
            raise HTTPException(status_code=422, detail="location cannot be blank.")
        filters.append("location LIKE %s")
        params.append(f"%{search_location}%")
    if tag is not None:
        tag_name = tag.strip()
        if not tag_name:
            raise HTTPException(status_code=422, detail="tag cannot be blank.")
        filters.append(
            """
            EXISTS (
                SELECT 1
                FROM goods_tags
                JOIN tags ON tags.id = goods_tags.tag_id
                WHERE goods_tags.good_id = goods.id AND tags.name = %s
            )
            """
        )
        params.append(tag_name)

    order_by = {
        GoodsSort.NEWEST: "created_at DESC, id DESC",
        GoodsSort.PRICE_ASC: "price ASC, id ASC",
        GoodsSort.PRICE_DESC: "price DESC, id DESC",
    }[sort_by]
    rows = _query_database(
        f"""
        SELECT id, name, seller_id, description, price, quantity, location, status, created_at
        FROM goods
        WHERE {" AND ".join(filters)}
        ORDER BY {order_by}
        LIMIT %s OFFSET %s
        """,
        (*params, page_size + 1, (page - 1) * page_size),
    )
    has_next = len(rows) > page_size
    items = _attach_image_urls(rows[:page_size])
    return GoodsPage(
        items=items,
        page=page,
        page_size=page_size,
        has_next=has_next,
    )


def _load_search_candidates() -> list[dict[str, object]]:
    rows = _query_database(
        """
        SELECT id, name, seller_id, description, price, quantity, location, status, created_at
        FROM goods
        WHERE status = 'available' AND quantity > 0
        ORDER BY id DESC
        LIMIT %s
        """,
        (1500,),
    )
    goods = _attach_image_urls(rows)
    if not goods:
        return []

    ids = [good.id for good in goods]
    placeholders = ", ".join(["%s"] * len(ids))
    tag_rows = _query_database(
        f"""
        SELECT gt.good_id, t.name
        FROM goods_tags gt
        JOIN tags t ON t.id = gt.tag_id
        WHERE gt.good_id IN ({placeholders})
        ORDER BY t.id
        """,
        tuple(ids),
    )
    tags_by_id: dict[int, list[str]] = {good_id: [] for good_id in ids}
    for row in tag_rows:
        tags_by_id[int(row["good_id"])].append(str(row["name"]))

    result = []
    for good in goods:
        item = good.model_dump()
        item["tags"] = tags_by_id[good.id]
        result.append(item)
    return result


def _search_response(
    intent: dict[str, object],
    *,
    location: str | None,
    sort: str,
    badges: list[str],
    min_price: Decimal | None,
    max_price: Decimal | None,
    limit: int,
    text_method: str = "rule",
) -> dict[str, object]:
    total, results = rank_goods(
        _load_search_candidates(),
        intent,
        location=location,
        sort=sort,
        badges=badges,
        min_price=min_price,
        max_price=max_price,
        limit=limit,
        text_method=text_method,
    )
    return {
        "query": intent["raw"],
        "method": text_method,
        "intent": {
            "terms": intent["terms"],
            "synonyms": intent["synonyms"],
            "maxPrice": max_price if max_price is not None else intent["maxPrice"],
            "minPrice": min_price if min_price is not None else intent["minPrice"],
            "prefer": intent["prefer"],
            "summary": intent.get("summary"),
            "source": intent["source"],
        },
        "sort": sort,
        "total": total,
        "results": results,
    }


@app.get("/search")
def smart_search(
    q: str = Query(default="", max_length=200),
    location: str | None = Query(default=None, max_length=100),
    sort: str = Query(default="smart"),
    badge: str = Query(default=""),
    use_ai: bool = Query(default=False),
    method: str = Query(default="rule"),
    min_price: Decimal | None = Query(default=None, ge=0),
    max_price: Decimal | None = Query(default=None, ge=0),
    limit: int = Query(default=60, ge=1, le=100),
    user_id: int | None = Depends(get_optional_user_id),
) -> dict[str, object]:
    if use_ai and user_id is None:
        raise HTTPException(
            status_code=401,
            detail="登入後才能使用 AI 搜尋。",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if min_price is not None and max_price is not None and min_price > max_price:
        raise HTTPException(
            status_code=422,
            detail="min_price cannot be greater than max_price.",
        )
    sort_options = {"smart", "price_asc", "price_desc", "newest", "nearest"}
    badge_options = {"sweet", "urgent", "immediate"}
    selected_sort = sort if sort in sort_options else "smart"
    selected_badges = [value for value in badge.split(",") if value in badge_options]
    # 文字搜尋超過上限時不擋搜尋，改用規則式並告知使用者。
    over_limit = bool(use_ai and needs_ai_call(q) and ai_limit.acquire(user_id))
    intent = parse_intent(q, use_ai=use_ai and not over_limit)
    response = _search_response(
        intent,
        location=location,
        sort=selected_sort,
        badges=selected_badges,
        min_price=min_price,
        max_price=max_price,
        limit=limit,
        text_method=method if method in TEXT_METHODS else "rule",
    )
    if over_limit:
        response["notice"] = "AI 使用太頻繁，本次改用一般搜尋，請稍後再試。"
    elif intent.get("ai_failed"):
        response["notice"] = "AI 暫時無法使用，本次改用一般搜尋。"
    return response


@app.get("/search/config")
def smart_search_config() -> dict[str, object]:
    return {"dorms": DORM_LIST, "aiEnabled": ai_available()}


@app.post("/search/image")
def smart_image_search(
    image: UploadFile = File(...),
    text: str = Form(default="", max_length=200),
    location: str | None = Form(default=None, max_length=100),
    sort: str = Form(default="smart"),
    badge: str = Form(default=""),
    use_ai: bool = Form(default=False),
    min_price: Decimal | None = Form(default=None, ge=0),
    max_price: Decimal | None = Form(default=None, ge=0),
    limit: int = Form(default=60, ge=1, le=100),
    user_id: int = Depends(get_current_user_id),
) -> dict[str, object]:
    if image.content_type not in {"image/jpeg", "image/png", "image/webp", "image/gif"}:
        raise HTTPException(
            status_code=400,
            detail="只能上傳 JPG、PNG、WebP 或 GIF 圖片。",
        )
    image.file.seek(0, 2)
    image_size = image.file.tell()
    image.file.seek(0)
    if image_size > 8 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="圖片太大（上限 8MB）。")
    if not ai_available():
        raise HTTPException(status_code=501, detail="圖片搜尋需要設定 OPENAI_API_KEY。")
    if not use_ai:
        raise HTTPException(
            status_code=400,
            detail="圖片搜尋前請先勾選同意將圖片送至 AI 服務辨識。",
        )
    if min_price is not None and max_price is not None and min_price > max_price:
        raise HTTPException(
            status_code=422,
            detail="min_price cannot be greater than max_price.",
        )
    # 先檢查照片，無法讀取的檔案不佔用 AI 次數。
    photo = _strip_photo_metadata(image.file.read())
    _require_ai_quota(user_id)
    try:
        intent = parse_image_intent(photo, image.content_type, text)
    except (OSError, ValueError, KeyError) as error:
        logger.exception("Image search intent parsing failed")
        raise HTTPException(status_code=502, detail="圖片辨識服務目前無法使用。") from error
    sort_options = {"smart", "price_asc", "price_desc", "newest", "nearest"}
    badge_options = {"sweet", "urgent", "immediate"}
    selected_badges = [value for value in badge.split(",") if value in badge_options]
    return _search_response(
        intent,
        location=location,
        sort=sort if sort in sort_options else "smart",
        badges=selected_badges,
        min_price=min_price,
        max_price=max_price,
        limit=limit,
    )


# 依商品編號查詢可購買商品；找不到時回傳 404。
@app.get("/goods/{good_id}", response_model=Good)
def get_good(
    good_id: int,
    user_id: int | None = Depends(get_optional_user_id),
) -> Good:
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
    if user_id is not None:
        _insert_database(
            "INSERT INTO browse_history (user_id, good_id) VALUES (%s, %s)",
            (user_id, good_id),
        )
    return _attach_image_urls(rows)[0]


@app.get("/browse-history", response_model=BrowseHistoryPage)
def get_browse_history(
    page: int = Query(default=1, ge=1),
    page_size: PageSize = PageSize.TWENTY,
    user_id: int = Depends(get_current_user_id),
) -> BrowseHistoryPage:
    rows = _query_database(
        """
        SELECT goods.id, goods.name, goods.seller_id, goods.description,
               goods.price, goods.quantity, goods.location, goods.status,
               goods.created_at, browse_history.viewed_at
        FROM browse_history
        JOIN goods ON goods.id = browse_history.good_id
        WHERE browse_history.user_id = %s
        ORDER BY browse_history.viewed_at DESC, browse_history.id DESC
        LIMIT %s OFFSET %s
        """,
        (user_id, page_size + 1, (page - 1) * page_size),
    )
    has_next = len(rows) > page_size
    page_rows = rows[:page_size]
    goods = _attach_image_urls(page_rows)
    items = [
        BrowseHistoryEntry(good=good, viewed_at=row["viewed_at"])
        for row, good in zip(page_rows, goods, strict=True)
    ]
    return BrowseHistoryPage(
        items=items,
        page=page,
        page_size=page_size,
        has_next=has_next,
    )


@app.get("/favorites", response_model=GoodsPage)
def get_favorites(
    page: int = Query(default=1, ge=1),
    page_size: PageSize = PageSize.TWENTY,
    user_id: int = Depends(get_current_user_id),
) -> GoodsPage:
    rows = _query_database(
        """
        SELECT goods.id, goods.name, goods.seller_id, goods.description,
               goods.price, goods.quantity, goods.location, goods.status,
               goods.created_at
        FROM favorites
        JOIN goods ON goods.id = favorites.good_id
        WHERE favorites.user_id = %s
        ORDER BY favorites.created_at DESC, favorites.id DESC
        LIMIT %s OFFSET %s
        """,
        (user_id, page_size + 1, (page - 1) * page_size),
    )
    has_next = len(rows) > page_size
    items = _attach_image_urls(rows[:page_size])
    return GoodsPage(
        items=items,
        page=page,
        page_size=page_size,
        has_next=has_next,
    )


@app.post("/favorites/{good_id}", status_code=201)
def add_favorite(
    good_id: int,
    user_id: int = Depends(get_current_user_id),
) -> dict[str, int]:
    goods = _query_database("SELECT id FROM goods WHERE id = %s", (good_id,))
    if not goods:
        raise HTTPException(status_code=404, detail="Good not found.")
    favorite_id = _insert_database(
        "INSERT INTO favorites (user_id, good_id) VALUES (%s, %s)",
        (user_id, good_id),
    )
    return {"id": favorite_id, "good_id": good_id}


@app.delete("/favorites/{good_id}")
def remove_favorite(
    good_id: int,
    user_id: int = Depends(get_current_user_id),
) -> dict[str, bool]:
    _execute_database(
        "DELETE FROM favorites WHERE user_id = %s AND good_id = %s",
        (user_id, good_id),
    )
    return {"removed": True}


@app.post("/users/register", status_code=201)
def register_user(user: UserRegister) -> dict[str, int | str]:
    user_id = _insert_database(
        """
        INSERT INTO users
            (student_id, college, grade, username, password_hash, email)
        VALUES (%s, %s, %s, %s, %s, %s)
        """,
        (
            user.student_id,
            user.college,
            user.grade,
            user.username,
            password_hasher.hash(user.password),
            user.email,
        ),
    )
    return {"id": user_id, "username": user.username}


@app.post("/auth/login", response_model=TokenResponse)
def login(credentials: LoginRequest) -> TokenResponse:
    rows = _query_database(
        """
        SELECT id, password_hash
        FROM users
        WHERE username = %s OR email = %s
        LIMIT 1
        """,
        (credentials.identifier, credentials.identifier),
    )
    if not rows:
        raise HTTPException(status_code=401, detail="Invalid username/email or password.")

    user = UserCredentialRow.model_validate(rows[0])
    if not _verify_password(credentials.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid username/email or password.")
    return TokenResponse(
        access_token=_create_access_token(user.id),
        user_id=user.id,
    )


@app.get("/users/me", response_model=UserProfile)
def get_current_user_profile(
    user_id: int = Depends(get_current_user_id),
) -> UserProfile:
    rows = _query_database(
        "SELECT id, username, avatar_url FROM users WHERE id = %s",
        (user_id,),
    )
    if not rows:
        raise HTTPException(status_code=404, detail="User not found.")

    profile = UserProfile.model_validate(rows[0])
    if profile.avatar_url:
        profile.avatar_url = _public_image_url(profile.avatar_url)
    return profile


@app.put("/users/me/avatar", response_model=UserAvatarResponse)
def update_current_user_avatar(
    image: UploadFile = File(...),
    user_id: int = Depends(get_current_user_id),
) -> UserAvatarResponse:
    object_key, image_url, client, bucket_name = _upload_avatar_image(image)
    try:
        affected_rows = _execute_database(
            "UPDATE users SET avatar_url = %s WHERE id = %s",
            (image_url, user_id),
        )
        if affected_rows == 0:
            raise HTTPException(status_code=404, detail="User not found.")
    except HTTPException:
        try:
            client.delete_object(Bucket=bucket_name, Key=object_key)
        except (BotoCoreError, ClientError):
            logger.exception("Unable to clean up uploaded avatar %s", object_key)
        raise
    return UserAvatarResponse(avatar_url=image_url)


@app.post("/goods", status_code=201)
def create_good(
    good: GoodCreate,
    seller_id: int = Depends(get_current_user_id),
) -> dict[str, int]:
    return {"id": _insert_good(good, seller_id)}


@app.post("/goods/with-image", status_code=201)
def create_good_with_image(
    name: str = Form(min_length=1, max_length=100),
    description: str | None = Form(default=None),
    price: Decimal = Form(gt=0, max_digits=10, decimal_places=2),
    quantity: int = Form(default=1, ge=1),
    location: str = Form(min_length=1, max_length=100),
    tags: str = Form(default="", max_length=600),
    image: UploadFile = File(...),
    seller_id: int = Depends(get_current_user_id),
) -> dict[str, int]:
    good = GoodCreate(
        name=name,
        description=description,
        price=price,
        quantity=quantity,
        location=location,
        tags=seller_tools.parse_tag_text(tags),
    )
    object_key, image_url, client, bucket_name = _upload_product_image(image)
    try:
        good_id = _insert_good(good, seller_id, image_url=image_url)
    except HTTPException:
        try:
            client.delete_object(Bucket=bucket_name, Key=object_key)
        except (BotoCoreError, ClientError):
            logger.exception("Unable to clean up uploaded R2 image %s", object_key)
        raise
    return {"id": good_id}


@app.put("/goods/{good_id}/image")
def replace_good_image(
    good_id: int,
    image: GoodImageUpdate,
    seller_id: int = Depends(get_current_user_id),
) -> dict[str, int]:
    _replace_good_image(good_id, seller_id, image.image_url)
    return {"id": good_id}


# ---------------------------------------------------------------------------
# 賣家功能：拍－說－上架草稿、我的商品、降價/急售/下架、永續成果
# ---------------------------------------------------------------------------
IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp", "image/gif"}


@app.post("/seller/draft", response_model=ListingDraft)
def seller_draft(
    text: str = Form(default="", max_length=500),
    use_ai: bool = Form(default=False),
    image: UploadFile | None = File(default=None),
    seller_id: int = Depends(get_current_user_id),
) -> dict[str, object]:
    """依照片與簡短描述產生上架草稿；不會寫入資料庫，賣家確認後才呼叫 POST /goods。"""
    image_bytes = None
    mime = None
    if image is not None and image.filename:
        if image.content_type not in IMAGE_TYPES:
            raise HTTPException(
                status_code=400, detail="只能上傳 JPG、PNG、WebP 或 GIF 圖片。"
            )
        image_bytes = image.file.read(MAX_IMAGE_BYTES + 1)
        if len(image_bytes) > MAX_IMAGE_BYTES:
            raise HTTPException(status_code=413, detail="圖片太大（上限 8MB）。")
        mime = image.content_type
    wants_ai = use_ai and seller_tools.ai_available()
    # 只有要送給 AI 的照片需要處理。
    photo = _strip_photo_metadata(image_bytes) if wants_ai and image_bytes else None
    if wants_ai and (image_bytes or text.strip()):
        _require_ai_quota(seller_id)
    draft = seller_tools.draft_listing(
        text=text,
        image=photo,
        mime=mime,
        use_ai=wants_ai,
    )
    draft["ai_enabled"] = seller_tools.ai_available()
    if draft.get("ai_failed"):
        if not text.strip():
            raise HTTPException(
                status_code=502,
                detail="AI 辨識暫時失敗，請補上文字描述或稍後再試。",
            )
        draft["note"] = "AI 辨識失敗，以下是依文字產生的規則式草稿" + (
            "，照片沒有被辨識。" if image_bytes else "。"
        )
    elif use_ai and not wants_ai:
        draft["note"] = "伺服器尚未設定 OPENAI_API_KEY，已改用規則式草稿。"
    elif image_bytes and not use_ai:
        draft["note"] = "未勾選 AI 同意，照片沒有送出辨識；僅依文字產生草稿。"
    return draft


@app.post("/seller/move-out", response_model=MoveOutResult)
def seller_move_out(
    image: UploadFile = File(...),
    use_ai: bool = Form(default=False),
    seller_id: int = Depends(get_current_user_id),
) -> dict[str, object]:
    """退宿盤點：辨識房間照片中可轉售的物品；不儲存照片，也不寫入資料庫。"""
    if image.content_type not in IMAGE_TYPES:
        raise HTTPException(status_code=400, detail="只能上傳 JPG、PNG、WebP 或 GIF 圖片。")
    if not seller_tools.ai_available():
        raise HTTPException(status_code=501, detail="退宿盤點需要設定 OPENAI_API_KEY。")
    if not use_ai:
        raise HTTPException(status_code=400, detail="盤點前請先勾選同意將照片送至 AI 服務辨識。")
    image_bytes = image.file.read(MAX_IMAGE_BYTES + 1)
    if len(image_bytes) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="圖片太大（上限 8MB）。")
    photo = _strip_photo_metadata(image_bytes)
    _require_ai_quota(seller_id)
    try:
        items = seller_tools.scan_room(photo, image.content_type)
    except (OSError, ValueError, KeyError, TypeError) as error:
        logger.exception("Move-out scan failed")
        raise HTTPException(status_code=502, detail="AI 辨識暫時失敗，請稍後再試。") from error
    return {"items": items}


def _tags_for_goods(good_ids: list[int]) -> dict[int, list[str]]:
    tags_by_id: dict[int, list[str]] = {good_id: [] for good_id in good_ids}
    if not good_ids:
        return tags_by_id
    placeholders = ", ".join(["%s"] * len(good_ids))
    rows = _query_database(
        f"""
        SELECT gt.good_id, t.name
        FROM goods_tags gt
        JOIN tags t ON t.id = gt.tag_id
        WHERE gt.good_id IN ({placeholders})
        ORDER BY t.id
        """,
        tuple(good_ids),
    )
    for row in rows:
        tags_by_id[int(row["good_id"])].append(str(row["name"]))
    return tags_by_id


@app.get("/seller/goods", response_model=list[SellerGood])
def get_seller_goods(
    seller_id: int = Depends(get_current_user_id),
) -> list[SellerGood]:
    """登入賣家自己的所有商品（含已下架、已售完），附降價建議。"""
    rows = _query_database(
        """
        SELECT id, name, seller_id, description, price, quantity, location,
               status, created_at,
               TIMESTAMPDIFF(HOUR, created_at, NOW()) AS hours_listed,
               TIMESTAMPDIFF(HOUR, price_updated_at, NOW()) AS hours_since_price_change
        FROM goods
        WHERE seller_id = %s
        ORDER BY id DESC
        LIMIT 200
        """,
        (seller_id,),
    )
    hours = {int(row["id"]): int(row["hours_listed"] or 0) for row in rows}
    days_since_price_change = {
        int(row["id"]): row["hours_since_price_change"] / 24
        for row in rows
        if row["hours_since_price_change"] is not None
    }
    goods = _attach_image_urls(rows)
    tags_by_id = _tags_for_goods([good.id for good in goods])
    result = []
    for good in goods:
        item = SellerGood.model_validate(good.model_dump())
        item.tags = tags_by_id[good.id]
        item.days_listed = hours[good.id] // 24
        if good.status == "available" and good.quantity > 0:
            item.markdown_suggestion = seller_tools.suggest_markdown(
                price=good.price,
                days_listed=hours[good.id] / 24,
                tags=item.tags,
                days_since_price_change=days_since_price_change.get(good.id),
            )
        result.append(item)
    return result


def _update_seller_good(
    good_id: int, seller_id: int, update: SellerGoodUpdate
) -> None:
    connection = None
    cursor = None
    try:
        connection = mysql.connector.connect(**_database_config())
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            "SELECT seller_id, status, price FROM goods WHERE id = %s FOR UPDATE",
            (good_id,),
        )
        good = cursor.fetchone()
        if good is None:
            raise HTTPException(status_code=404, detail="Good not found.")
        if good["seller_id"] != seller_id:
            raise HTTPException(
                status_code=403, detail="You can only update your own goods."
            )
        if good["status"] == "sold":
            raise HTTPException(status_code=409, detail="已售出的商品不能修改。")
        if update.status == "removed":
            cursor.execute(
                "SELECT COUNT(*) AS pending FROM transactions "
                "WHERE goods_id = %s AND status = 'pending'",
                (good_id,),
            )
            if int(cursor.fetchone()["pending"]) > 0:
                raise HTTPException(
                    status_code=409,
                    detail="還有待處理的交易，請先完成或取消交易再下架。",
                )
        assignments = []
        params: list[object] = []
        if update.price is not None:
            assignments.append("price = %s")
            params.append(update.price)
            if update.price != good["price"]:
                assignments.append("price_updated_at = NOW()")
        if update.status is not None:
            assignments.append("status = %s")
            params.append(update.status)
        if update.description is not None:
            assignments.append("description = %s")
            params.append(update.description)
        if assignments:
            cursor.execute(
                f"UPDATE goods SET {', '.join(assignments)} WHERE id = %s",
                (*params, good_id),
            )
        if update.urgent is True:
            _attach_tag(cursor, good_id, seller_tools.TAG_URGENT)
        elif update.urgent is False:
            cursor.execute(
                """
                DELETE gt FROM goods_tags gt
                JOIN tags t ON t.id = gt.tag_id
                WHERE gt.good_id = %s AND t.name = %s
                """,
                (good_id, seller_tools.TAG_URGENT),
            )
        connection.commit()
    except HTTPException:
        if connection is not None:
            connection.rollback()
        raise
    except mysql.connector.Error as error:
        if connection is not None:
            connection.rollback()
        logger.exception("MySQL seller good update failed")
        raise HTTPException(
            status_code=503, detail="Unable to update the good."
        ) from error
    finally:
        try:
            if cursor is not None:
                cursor.close()
        finally:
            if connection is not None:
                connection.close()


@app.patch("/seller/goods/{good_id}")
def update_seller_good(
    good_id: int,
    update: SellerGoodUpdate,
    seller_id: int = Depends(get_current_user_id),
) -> dict[str, int]:
    """賣家調整售價、切換急售標籤、上架/下架或修改描述。"""
    if not update.model_fields_set:
        raise HTTPException(status_code=422, detail="沒有要更新的欄位。")
    _update_seller_good(good_id, seller_id, update)
    return {"id": good_id}


@app.get("/seller/impact")
def get_seller_impact(
    seller_id: int = Depends(get_current_user_id),
) -> dict[str, object]:
    """賣家成功循環的件數與估算減碳量（空間釋放指數的基礎資料）。"""
    rows = _query_database(
        """
        SELECT COUNT(*) AS orders, COALESCE(SUM(quantity), 0) AS items
        FROM transactions
        WHERE seller_id = %s AND status = 'completed'
        """,
        (seller_id,),
    )
    row = rows[0] if rows else {"orders": 0, "items": 0}
    return seller_tools.impact_summary(int(row["items"]), int(row["orders"]))


def _create_conversation(
    good_id: int, buyer_id: int, content: str
) -> tuple[int, int]:
    connection = None
    cursor = None
    try:
        connection = mysql.connector.connect(**_database_config())
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            "SELECT id, name, seller_id, status FROM goods WHERE id = %s",
            (good_id,),
        )
        row = cursor.fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Good not found.")

        good = ConversationGoodRow.model_validate(row)
        if good.status != "available":
            raise HTTPException(status_code=409, detail="Good is not available.")
        if good.seller_id == buyer_id:
            raise HTTPException(
                status_code=400, detail="You cannot start a conversation with yourself."
            )

        cursor.execute(
            """
            INSERT INTO conversations (good_id, good_name, buyer_id, seller_id)
            VALUES (%s, %s, %s, %s)
            """,
            (good.id, good.name, buyer_id, good.seller_id),
        )
        conversation_id = cursor.lastrowid
        if conversation_id is None:
            raise HTTPException(
                status_code=500, detail="The database did not return an inserted ID."
            )

        cursor.execute(
            """
            INSERT INTO messages (conversation_id, sender_id, content)
            VALUES (%s, %s, %s)
            """,
            (conversation_id, buyer_id, content),
        )
        message_id = cursor.lastrowid
        if message_id is None:
            raise HTTPException(
                status_code=500, detail="The database did not return an inserted ID."
            )
        connection.commit()
        return conversation_id, message_id
    except HTTPException:
        if connection is not None:
            connection.rollback()
        raise
    except mysql.connector.Error as error:
        if connection is not None:
            connection.rollback()
        if error.errno == errorcode.ER_DUP_ENTRY:
            raise HTTPException(
                status_code=409,
                detail="A conversation for this good already exists.",
            ) from error
        logger.exception("MySQL conversation insert failed")
        raise HTTPException(
            status_code=503, detail="Unable to write the conversation."
        ) from error
    finally:
        try:
            if cursor is not None:
                cursor.close()
        finally:
            if connection is not None:
                connection.close()


@app.post("/conversations", status_code=201)
def create_conversation(
    conversation: ConversationCreate,
    buyer_id: int = Depends(get_current_user_id),
) -> dict[str, int]:
    conversation_id, message_id = _create_conversation(
        conversation.good_id, buyer_id, conversation.content
    )
    return {"id": conversation_id, "message_id": message_id}


@app.post("/conversations/{conversation_id}/messages", status_code=201)
def create_message(
    conversation_id: int,
    message: MessageCreate,
    sender_id: int = Depends(get_current_user_id),
) -> dict[str, int]:
    conversations = _query_database(
        """
        SELECT id
        FROM conversations
        WHERE id = %s AND (buyer_id = %s OR seller_id = %s)
        """,
        (conversation_id, sender_id, sender_id),
    )
    if not conversations:
        raise HTTPException(status_code=404, detail="Conversation not found.")

    message_id = _insert_database(
        """
        INSERT INTO messages (conversation_id, sender_id, content)
        VALUES (%s, %s, %s)
        """,
        (conversation_id, sender_id, message.content),
    )
    return {"id": message_id, "conversation_id": conversation_id}


@app.get("/conversations", response_model=ConversationPage)
def get_conversations(
    page: int = Query(default=1, ge=1),
    page_size: PageSize = PageSize.TWENTY,
    user_id: int = Depends(get_current_user_id),
) -> ConversationPage:
    rows = _query_database(
        """
        SELECT conversations.id, conversations.good_id, conversations.good_name,
               conversations.buyer_id, conversations.seller_id,
               CASE WHEN conversations.buyer_id = %s
                    THEN seller_user.username ELSE buyer_user.username
               END AS other_username,
               conversations.created_at,
               (
                   SELECT messages.content
                   FROM messages
                   WHERE messages.conversation_id = conversations.id
                   ORDER BY messages.id DESC
                   LIMIT 1
               ) AS latest_message,
               (
                   SELECT messages.created_at
                   FROM messages
                   WHERE messages.conversation_id = conversations.id
                   ORDER BY messages.id DESC
                   LIMIT 1
               ) AS latest_message_at,
               (
                   SELECT COUNT(*)
                   FROM messages
                   WHERE messages.conversation_id = conversations.id
                     AND messages.sender_id <> %s
                     AND messages.is_read = FALSE
               ) AS unread_count
        FROM conversations
        JOIN users AS buyer_user ON buyer_user.id = conversations.buyer_id
        JOIN users AS seller_user ON seller_user.id = conversations.seller_id
        WHERE conversations.buyer_id = %s OR conversations.seller_id = %s
        ORDER BY latest_message_at DESC, conversations.created_at DESC,
                 conversations.id DESC
        LIMIT %s OFFSET %s
        """,
        (
            user_id,
            user_id,
            user_id,
            user_id,
            page_size + 1,
            (page - 1) * page_size,
        ),
    )
    has_next = len(rows) > page_size
    return ConversationPage(
        items=[ConversationSummary.model_validate(row) for row in rows[:page_size]],
        page=page,
        page_size=page_size,
        has_next=has_next,
    )


@app.get(
    "/conversations/{conversation_id}/messages",
    response_model=MessagePage,
)
def get_conversation_messages(
    conversation_id: int,
    page: int = Query(default=1, ge=1),
    page_size: PageSize = PageSize.TWENTY,
    user_id: int = Depends(get_current_user_id),
) -> MessagePage:
    connection = None
    cursor = None
    try:
        connection = mysql.connector.connect(**_database_config())
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            """
            SELECT id FROM conversations
            WHERE id = %s AND (buyer_id = %s OR seller_id = %s)
            """,
            (conversation_id, user_id, user_id),
        )
        if cursor.fetchone() is None:
            raise HTTPException(status_code=404, detail="Conversation not found.")

        cursor.execute(
            """
            SELECT id, sender_id, content, is_read, created_at
            FROM messages
            WHERE conversation_id = %s
            ORDER BY id ASC
            LIMIT %s OFFSET %s
            """,
            (conversation_id, page_size + 1, (page - 1) * page_size),
        )
        rows = cursor.fetchall()
        has_next = len(rows) > page_size
        page_rows = rows[:page_size]
        unread_ids = [
            row["id"]
            for row in page_rows
            if row["sender_id"] != user_id and not row["is_read"]
        ]
        if unread_ids:
            placeholders = ", ".join(["%s"] * len(unread_ids))
            cursor.execute(
                f"""
                UPDATE messages
                SET is_read = TRUE
                WHERE id IN ({placeholders}) AND sender_id <> %s
                """,
                (*unread_ids, user_id),
            )
            for row in page_rows:
                if row["id"] in unread_ids:
                    row["is_read"] = True
        connection.commit()
        items = [MessageResponse.model_validate(row) for row in page_rows]
    except HTTPException:
        if connection is not None:
            connection.rollback()
        raise
    except mysql.connector.Error as error:
        if connection is not None:
            connection.rollback()
        logger.exception("MySQL conversation read failed")
        raise HTTPException(
            status_code=503, detail="Unable to read the conversation."
        ) from error
    finally:
        try:
            if cursor is not None:
                cursor.close()
        finally:
            if connection is not None:
                connection.close()

    return MessagePage(
        items=items,
        page=page,
        page_size=page_size,
        has_next=has_next,
    )


@app.get("/transactions", response_model=TransactionPage)
def get_transactions(
    page: int = Query(default=1, ge=1),
    page_size: PageSize = PageSize.TWENTY,
    user_id: int = Depends(get_current_user_id),
) -> TransactionPage:
    rows = _query_database(
        """
        SELECT id, goods_id, seller_id, buyer_id, quantity, price, status,
               transaction_time
        FROM transactions
        WHERE buyer_id = %s OR seller_id = %s
        ORDER BY transaction_time DESC, id DESC
        LIMIT %s OFFSET %s
        """,
        (user_id, user_id, page_size + 1, (page - 1) * page_size),
    )
    has_next = len(rows) > page_size
    return TransactionPage(
        items=[
            TransactionResponse.model_validate(row) for row in rows[:page_size]
        ],
        page=page,
        page_size=page_size,
        has_next=has_next,
    )


@app.post("/transactions", status_code=201)
def create_transaction(
    transaction: TransactionCreate,
    buyer_id: int = Depends(get_current_user_id),
) -> dict[str, int]:
    connection = None
    cursor = None
    try:
        connection = mysql.connector.connect(**_database_config())
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            """
            SELECT id, seller_id, price, quantity, status
            FROM goods
            WHERE id = %s
            FOR UPDATE
            """,
            (transaction.good_id,),
        )
        good_row = cursor.fetchone()
        if good_row is None:
            raise HTTPException(status_code=404, detail="Good not found.")
        if good_row["status"] != "available":
            raise HTTPException(status_code=409, detail="Good is not available.")
        if good_row["seller_id"] == buyer_id:
            raise HTTPException(
                status_code=400, detail="You cannot buy your own good."
            )
        if transaction.quantity > good_row["quantity"]:
            raise HTTPException(
                status_code=409, detail="Requested quantity is not available."
            )

        remaining_quantity = good_row["quantity"] - transaction.quantity
        new_status = "sold" if remaining_quantity == 0 else "available"
        cursor.execute(
            "UPDATE goods SET quantity = %s, status = %s WHERE id = %s",
            (remaining_quantity, new_status, transaction.good_id),
        )
        cursor.execute(
            """
            INSERT INTO transactions
                (goods_id, seller_id, buyer_id, quantity, price)
            VALUES (%s, %s, %s, %s, %s)
            """,
            (
                transaction.good_id,
                good_row["seller_id"],
                buyer_id,
                transaction.quantity,
                good_row["price"],
            ),
        )
        transaction_id = cursor.lastrowid
        if transaction_id is None:
            raise HTTPException(
                status_code=500, detail="The database did not return an inserted ID."
            )
        connection.commit()
        return {"id": transaction_id}
    except HTTPException:
        if connection is not None:
            connection.rollback()
        raise
    except mysql.connector.Error as error:
        if connection is not None:
            connection.rollback()
        logger.exception("MySQL transaction creation failed")
        raise HTTPException(
            status_code=503, detail="Unable to create the transaction."
        ) from error
    finally:
        try:
            if cursor is not None:
                cursor.close()
        finally:
            if connection is not None:
                connection.close()


@app.post("/transactions/{transaction_id}/complete")
def complete_transaction(
    transaction_id: int,
    seller_id: int = Depends(get_current_user_id),
) -> dict[str, int | str]:
    connection = None
    cursor = None
    try:
        connection = mysql.connector.connect(**_database_config())
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            """
            SELECT seller_id, status FROM transactions
            WHERE id = %s
            FOR UPDATE
            """,
            (transaction_id,),
        )
        row = cursor.fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Transaction not found.")
        if row["seller_id"] != seller_id:
            raise HTTPException(
                status_code=403, detail="Only the seller can complete this transaction."
            )
        if row["status"] != "pending":
            raise HTTPException(
                status_code=409, detail="Only pending transactions can be completed."
            )
        cursor.execute(
            "UPDATE transactions SET status = 'completed' WHERE id = %s",
            (transaction_id,),
        )
        connection.commit()
    except HTTPException:
        if connection is not None:
            connection.rollback()
        raise
    except mysql.connector.Error as error:
        if connection is not None:
            connection.rollback()
        logger.exception("MySQL transaction completion failed")
        raise HTTPException(
            status_code=503, detail="Unable to complete the transaction."
        ) from error
    finally:
        try:
            if cursor is not None:
                cursor.close()
        finally:
            if connection is not None:
                connection.close()
    return {"id": transaction_id, "status": "completed"}


@app.post("/transactions/{transaction_id}/cancel")
def cancel_transaction(
    transaction_id: int,
    user_id: int = Depends(get_current_user_id),
) -> dict[str, int | str]:
    connection = None
    cursor = None
    try:
        connection = mysql.connector.connect(**_database_config())
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            """
            SELECT goods_id, buyer_id, seller_id, quantity, status
            FROM transactions
            WHERE id = %s
            FOR UPDATE
            """,
            (transaction_id,),
        )
        row = cursor.fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Transaction not found.")
        if user_id not in (row["buyer_id"], row["seller_id"]):
            raise HTTPException(
                status_code=403, detail="Only transaction participants can cancel it."
            )
        if row["status"] != "pending":
            raise HTTPException(
                status_code=409, detail="Only pending transactions can be cancelled."
            )

        cursor.execute(
            """
            UPDATE goods
            SET quantity = quantity + %s,
                status = CASE WHEN status = 'sold' THEN 'available' ELSE status END
            WHERE id = %s
            """,
            (row["quantity"], row["goods_id"]),
        )
        cursor.execute(
            "UPDATE transactions SET status = 'cancelled' WHERE id = %s",
            (transaction_id,),
        )
        connection.commit()
    except HTTPException:
        if connection is not None:
            connection.rollback()
        raise
    except mysql.connector.Error as error:
        if connection is not None:
            connection.rollback()
        logger.exception("MySQL transaction cancellation failed")
        raise HTTPException(
            status_code=503, detail="Unable to cancel the transaction."
        ) from error
    finally:
        try:
            if cursor is not None:
                cursor.close()
        finally:
            if connection is not None:
                connection.close()
    return {"id": transaction_id, "status": "cancelled"}