# Backend

本目錄包含 Marketplace 的 Python/FastAPI 後端。API 實作位於 [`python/marketplace_api/main.py`](python/marketplace_api/main.py)；前端 API 規格見 [`../frontend/README.md`](../frontend/README.md)，入門教學見專案根目錄的 [`guide.md`](../../guide.md)。

## 功能

- 註冊、Argon2 密碼雜湊、帳號或 Email 登入及 Bearer token 驗證。
- 商品列表、詳情、分頁、關鍵字搜尋、價格/地點/標籤篩選及排序。
- 登入使用者新增商品、收藏/取消收藏和瀏覽紀錄。
- 商品對話、訊息讀取與傳送、未讀數及已讀狀態。
- 交易建立時預扣庫存；待處理交易可取消並返還庫存，賣家可完成交易。
- 健康檢查及 MySQL 連線檢查。

交易 API 僅處理交易狀態和庫存，不包含付款或退款。

## API 路由

| 方法 | 路徑 | 說明 |
|---|---|---|
| `GET` | `/health` | API 健康檢查 |
| `GET` | `/health/db` | MySQL 連線檢查 |
| `GET` | `/goods` | 商品搜尋、篩選、排序與分頁 |
| `GET` | `/goods/{good_id}` | 商品詳情；登入使用者查看時記錄瀏覽 |
| `GET` | `/search` | 買家自然語言搜尋與智慧排序 |
| `GET` | `/search/config` | 智慧搜尋宿舍清單與 AI 可用狀態 |
| `POST` | `/search/image` | 選用 AI 圖片搜尋（multipart 欄位 `image`） |
| `POST` | `/users/register` | 註冊 |
| `POST` | `/auth/login` | 登入並取得 access token |
| `GET` | `/users/me` | 查詢目前登入者的帳號與頭像 |
| `PUT` | `/users/me/avatar` | 上傳或更換目前登入者的頭像 |
| `POST` | `/goods` | 新增商品 |
| `POST` | `/goods/with-image` | 上傳圖片至 R2 並新增商品（multipart） |
| `PUT` | `/goods/{good_id}/image` | 商品賣家更換商品圖片網址 |
| `POST` | `/seller/draft` | 拍－說－上架：依照片與文字產生上架草稿（不寫入資料庫；`use_ai=true` 才送出照片） |
| `POST` | `/seller/move-out` | 退宿盤點：辨識房間照片中可轉售的物品（multipart `image` 與 `use_ai=true`；不儲存照片、不寫入資料庫） |
| `GET` | `/seller/goods` | 登入賣家自己的商品，附上架天數與降價建議 |
| `PATCH` | `/seller/goods/{good_id}` | 調整售價、切換「急售」標籤、上架/下架、修改描述 |
| `GET` | `/seller/impact` | 賣家已完成循環件數與估算減碳量 |
| `GET` | `/favorites` | 查詢登入者收藏 |
| `POST` | `/favorites/{good_id}` | 收藏商品 |
| `DELETE` | `/favorites/{good_id}` | 取消收藏 |
| `GET` | `/browse-history` | 查詢登入者瀏覽紀錄 |
| `POST` | `/conversations` | 建立對話並傳送第一則訊息 |
| `GET` | `/conversations` | 查詢登入者參與的對話、對方帳號與未讀數 |
| `GET` | `/conversations/{conversation_id}/messages` | 讀取對話訊息並標記對方訊息為已讀 |
| `POST` | `/conversations/{conversation_id}/messages` | 傳送訊息 |
| `GET` | `/transactions` | 查詢登入者參與的交易 |
| `POST` | `/transactions` | 建立交易並預扣庫存 |
| `POST` | `/transactions/{transaction_id}/complete` | 賣家完成交易 |
| `POST` | `/transactions/{transaction_id}/cancel` | 買賣任一方取消 pending 交易 |

除健康檢查和商品瀏覽外，其他操作需要登入，並在 request header 傳入：

```text
Authorization: Bearer <access_token>
```

`POST /goods/with-image` 同樣需要登入，表單包含 `name`、`price`、`location`、選填的 `description`、`quantity` 和 `image` 檔案。圖片限 JPG、PNG、WebP、GIF 且不超過 8 MB；FastAPI 會驗證圖片簽名，再上傳到 Cloudflare R2。商品資料與圖片網址會一併寫入 MySQL。若 R2 上傳成功但資料庫寫入失敗，API 會嘗試刪除該圖片。

商品圖片與頭像寫入 R2 前，以及同意使用 AI 的照片送出前（`/search/image`、`/seller/draft`、`/seller/move-out`），都會由 `image_privacy.py` 重新編碼，移除 EXIF（含拍攝位置）、XMP 與註解；照片方向會先轉正，色彩描述檔、透明度與動畫保留。損壞或超過 6000 萬像素（動畫以所有影格合計）的圖片回傳 400。以網址指定的外部圖片不經過此處理。

`PUT /goods/{good_id}/image` 需要登入商品賣家，JSON body 為 `{"image_url": "https://..."}`。此操作會取代該商品原有的圖片網址；其他賣家的商品會收到 `403`。

`GET /users/me` 回傳目前登入者的 `id`、`username` 和 `avatar_url`。`PUT /users/me/avatar` 使用 multipart 欄位 `image` 上傳 JPG、PNG、WebP 或 GIF（最多 8 MB），圖片放在 R2 的 `avatars/` prefix，公開網址存入 `users.avatar_url`。若資料庫更新失敗，API 會嘗試刪除剛上傳的 R2 物件。

啟用商品或頭像圖片上傳需在 FastAPI 環境變數設定 `R2_ACCOUNT_ID`、`R2_BUCKET_NAME`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY` 和公開網址 `R2_PUBLIC_BASE_URL`。R2 憑證只放在後端環境，不可放進瀏覽器或前端設定。

`POST /goods` 與 `POST /goods/with-image` 可帶 `tags`（JSON 陣列；multipart 為逗號分隔字串）。標籤會寫入 `tags`／`goods_tags`，買家端的「甜甜價／急售／可立即取貨」篩選與智慧排序都依這些標籤。

`GET /goods` 支援 `q`、`min_price`、`max_price`、`location`、`tag` 和 `sort_by`。排序值為 `newest`、`price_asc`、`price_desc`；分頁使用 `page` 和 `page_size`，每頁限 20、50 或 100 項。互動式 API 文件可在服務啟動後開啟 `/docs`。

### 買家智慧搜尋

`GET /search` 支援 `q`、`location`、`min_price`、`max_price`、`badge`、`sort` 和 `limit`。搜尋會解析中文商品詞與預算，並依相關度、價格、宿舍距離、商品狀況、標籤及上架時間排序。`sort` 可用 `smart`、`price_asc`、`price_desc`、`nearest`、`newest`；`badge` 可用逗號分隔 `sweet`、`urgent`、`immediate`。

```text
GET /search?q=快考試了，有沒有300元以下的除濕機&location=男一舍&sort=smart
```

沒有 AI 設定時，規則式中文搜尋與排序仍可使用。`/search` 的 `method=ngram` 會在規則比對之外，再以商品名稱的 1–2 字元 TF-IDF 相似度比對（取兩者較大值，設定來自 [`docs/dataset-evaluation.md`](../../docs/dataset-evaluation.md) 的離線實驗）；預設 `method=rule`，回應的 `method` 欄位標示實際使用的方式。搜尋頁的「並排比較三種搜尋方式」會同時呼叫 `rule`、`ngram` 與 `use_ai=true`。`use_ai=true` 的文字搜尋與 `/search/image` 需要登入（`Authorization: Bearer <token>`），未登入回傳 401；一般搜尋不需登入。若在 FastAPI 的 Railway service 設定 `OPENAI_API_KEY`，搜尋頁會提供明確的 AI 同意選項；只有使用者勾選並送出後，`/search?use_ai=true` 才會呼叫 OpenAI 做語意理解，`/search/image` 也要求 multipart 欄位 `use_ai=true` 才會辨識圖片。`OPENAI_BASE_URL` 可選擇設定相容 API 的 base URL，`OPENAI_MODEL` 指定模型。圖片限 JPG、PNG、WebP、GIF，且不超過 8 MB。

## 本機啟動

需求：Python 3.14 以上、`uv`、已建立 schema 的 MySQL。

從專案根目錄複製環境變數範例並填入本機設定：

```bash
cp .env.example .env.local
```

必填變數：`MYSQLHOST`、`MYSQLPORT`、`MYSQLUSER`、`MYSQLPASSWORD`、`MYSQLDATABASE` 和至少 32 個字元的隨機 `AUTH_TOKEN_SECRET`。`.env.local` 不可提交到 Git；正式密鑰不要放在前端。

`OPENAI_API_KEY`、`OPENAI_BASE_URL`、`OPENAI_MODEL`、`OPENAI_REASONING_EFFORT` 為選用設定；若啟用 AI，請將金鑰存放在 Railway service variables 或本機 `.env.local`，不要提交金鑰。

使用 Azure OpenAI（Microsoft Foundry）時：`OPENAI_BASE_URL` 填 `https://<資源名稱>.openai.azure.com/openai/v1`，`OPENAI_MODEL` 填部署名稱（需支援圖片輸入），程式呼叫層在 `ai_client.py`。每位使用者每分鐘最多呼叫 AI 10 次（可用 `AI_RATE_LIMIT_PER_MINUTE` 調整；計數在單一程序記憶體中，重新部署會歸零）。超過時 `/seller/draft`、`/seller/move-out` 與 `/search/image` 回傳 429，文字搜尋改用規則式並在回應附上 `notice`（AI 呼叫失敗時也一樣）；快取過的相同搜尋文字不計次。建議售價由 `seller_tools.py` 的價目表估算（不是 AI 估價）；價目表沒有該類別時 `price_estimate` 為 null，賣家未開價則 `suggested_price` 也是 null。AI 呼叫失敗時 `/seller/draft` 會回傳規則式草稿並標記 `ai_failed`；只有照片、沒有文字時回傳 502。

`/seller/move-out` 需要 AI 設定（未設定回傳 501）與同意（否則 400），回傳 `{"items": [...]}`，每項有 `name`、`category`、`position`、`description`、`suggested_price`、`price_estimate`、`tags`，最多 10 項。估價沿用價目表，假設用約 1 年、一般狀況；價目表沒有的類別兩個價格欄位為 null。AI 失敗回傳 502。

### 團隊成員的資料庫設定

不要把 `.env.local` 或資料庫密碼傳給其他成員。每位開發者應複製 `.env.example` 為自己的 `.env.local`，再選擇下列任一方式：

1. **使用自己的本機 MySQL**：設定 `MYSQLHOST=127.0.0.1`，並建立 `marketplace` 資料庫。
2. **使用 Railway 部署環境的資料庫**：只有部署在同一個 Railway private network 的 FastAPI service 可以使用 `MYSQLHOST=${{MySQL.MYSQLHOST}}`。本機電腦通常無法解析 `.railway.internal` 主機名稱。
3. **讓本機後端連接遠端共有資料庫**：在 Railway MySQL 的 Networking 中啟用 TCP proxy，並設定連線主機和公開連接埠。公開連線應交由團隊管理員建立專用帳號，不要讓多位成員共用 `root`。

所有本機資料庫都應先執行 migration：

```bash
mysql -h "$MYSQLHOST" -P "$MYSQLPORT" -u "$MYSQLUSER" -p "$MYSQLDATABASE" < Migration/00_init.sql
mysql -h "$MYSQLHOST" -P "$MYSQLPORT" -u "$MYSQLUSER" -p "$MYSQLDATABASE" < Migration/02_transaction_quantity.sql
mysql -h "$MYSQLHOST" -P "$MYSQLPORT" -u "$MYSQLUSER" -p "$MYSQLDATABASE" < Migration/03_user_avatar.sql
mysql -h "$MYSQLHOST" -P "$MYSQLPORT" -u "$MYSQLUSER" -p "$MYSQLDATABASE" < Migration/05_price_updated_at.sql
```

`00_init.sql` 會建立並使用名為 `marketplace` 的資料庫，因此部署環境的 `MYSQLDATABASE` 通常也應為 `marketplace`。只有確定資料表已建立在其他資料庫時才更改此值。上述命令適用於全新的資料庫；既有資料庫若已套用 migration 02，不要重跑 00 或 02，先確認 `users.avatar_url` 不存在，再只執行 migration 03。

Migration 03 為 `users` 加入 nullable `avatar_url`。無論新舊資料庫，都只應在該欄位不存在時執行一次：

```bash
mysql -h "$MYSQLHOST" -P "$MYSQLPORT" -u "$MYSQLUSER" -p "$MYSQLDATABASE" < Migration/03_user_avatar.sql
```

Migration 05 為 `goods` 加入 nullable `price_updated_at`，賣家中心用它讓降價建議在調價後重新起算。新舊資料庫都只執行一次；**既有資料庫必須先執行這個 migration，再部署新版後端**，否則 `/seller/goods` 和調價會回傳 503。

```bash
mysql -h "$MYSQLHOST" -P "$MYSQLPORT" -u "$MYSQLUSER" -p "$MYSQLDATABASE" < Migration/05_price_updated_at.sql
```

`Migration/04_demo_goods.sql` 是選用的開發展示資料，不要在正式環境執行。

啟動後端：

```bash
uv run --env-file .env.local fastapi dev src/backend/python/marketplace_api/main.py
```

預設 API 位址為 `http://127.0.0.1:8000`，Swagger 文件位址為 `http://127.0.0.1:8000/docs`。

若要在本機開啟簡易前端測試頁（預設呼叫已部署的 Railway API），從專案根目錄執行：

```bash
python3 -m http.server 5500 --directory src/frontend
```

再開啟 `http://127.0.0.1:5500`。帳號頁可填入範例資料後註冊、登入；刊登頁可填入測試商品，資料會寫入 API 所連接的資料庫。

## 資料庫

schema 和 migrations 位於專案根目錄 [`Migration/`](../../Migration/)：

1. 新資料庫執行 `00_init.sql` 建立 Marketplace schema。
2. `01_Example_test_data.sql` 是選用的開發用範例帳號資料。
3. `02_transaction_quantity.sql` 為 `transactions` 加入 `quantity` 欄位。新資料庫在 `00_init.sql` 後執行；既有資料庫先確認欄位尚未存在，再執行一次。
4. `03_user_avatar.sql` 為 `users` 表加入 nullable `avatar_url`。新資料庫在 `00_init.sql` 後執行；既有資料庫先確認欄位不存在，再執行一次。

連線變數由 Railway FastAPI service 環境變數提供；後端透過 Railway 私有網路連資料庫。部署新 API 前，確認目標資料庫已套用適用的 migration。

## 測試

從專案根目錄執行：

```bash
PYTHONPATH=src/backend/python uv run python -m unittest discover -s tests -v
```

測試使用 `unittest`、FastAPI `TestClient` 和資料庫 mocks，不會連接正式 MySQL。
