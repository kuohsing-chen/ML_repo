# Buyer Functions 開發交接

這份文件提供 Buyer-Functions 分支的開發者，說明目前 `database` 分支已有的後端功能、資料庫 migration 和後續前端整合方式。

## 先看結論

Buyer-Functions 原分支只有 `.gitignore`、`README.md` 和 `docker-compose.yml`，沒有搜尋頁、搜尋 API 或 Node.js 後端程式。原 README 描述的 `server/`、`public/`、`db/` 結構並不存在於目前專案。

本專案目前的後端是 **Python + FastAPI + MySQL**，不是 Node.js + Express。請以本文件列出的現有實作為基礎，不要另建一套 Node.js API 或平行資料庫 schema；如有更換技術堆疊的需求，請先和團隊確認。

## 目前專案現況

| 項目 | 目前位置 | 現況 |
|---|---|---|
| FastAPI 後端與路由 | `src/backend/python/marketplace_api/main.py` | 健康檢查、商品搜尋/讀取/上架、註冊登入、收藏、瀏覽紀錄、對話讀寫和交易 API 已實作 |
| MySQL schema | `Migration/00_init.sql`、`Migration/02_transaction_quantity.sql` | 使用者、商品、圖片、標籤、收藏、交易、對話、訊息和瀏覽紀錄資料表已定義；交易數量欄位由 migration 02 新增 |
| 範例資料 | `Migration/01_Example_test_data.sql` | 有一筆開發用測試帳號資料；不是 Buyer 搜尋商品資料集 |
| API 與本機操作說明 | `guide.md` | 有 API 路由、商品列表回應、啟動方式和安全注意事項 |
| API 測試 | `tests/test_marketplace_api.py` | 使用 `unittest`、FastAPI `TestClient` 和 mock 測試，不需要連正式資料庫 |
| 依賴與 Python 版本 | `pyproject.toml`、`.python-version` | 以 `uv` 管理 Python 專案；目前版本檔為 Python 3.14 |

`guide.md` 提到的 `src/frontend` 前端啟動方式，不代表 Buyer-Functions 原分支已包含買家 UI。新增前端之前，請先確認團隊目前採用的前端目錄與技術。

## 已有 API：請重用，不要重複建立

### 商品瀏覽

- `GET /goods?page=1&page_size=20`
  - 只列出 `status = available` 的商品。
  - `page` 從 1 起算；`page_size` 限定為 20、50、100，預設 20。
  - 支援 `q` 名稱/描述搜尋、`min_price` / `max_price`、`location`、`tag` 和 `sort_by`（`newest`、`price_asc`、`price_desc`）。
  - 回傳格式為 `{ items, page, page_size, has_next }`。
  - 商品欄位包含 `id`、`name`、`seller_id`、`description`、`price`、`quantity`、`location`、`status`、`created_at`、`image_urls`。
  - 圖片 URL 已由後端整理，無圖片時 `image_urls` 是空陣列。
- `GET /goods/{good_id}`
  - 回傳指定的可購買商品；找不到或不可購買時回傳 404。登入使用者查看商品時會記錄瀏覽紀錄。

### 帳號、上架與聯絡賣家

- `POST /users/register`：註冊；密碼由後端雜湊。
- `POST /auth/login`：以帳號或 Email 登入，取得 Bearer token。
- `POST /goods`：登入後新增商品；賣家 ID 從 token 取得，不接受前端自行指定。
- `POST /conversations`：登入後對商品建立對話並送出第一則訊息。
- `POST /conversations/{conversation_id}/messages`：對話買家或賣家可傳送後續訊息。
- `GET /conversations`：列出登入使用者參與的對話、最後訊息和未讀數。
- `GET /conversations/{conversation_id}/messages`：對話參與者可讀取訊息；讀取到的對方訊息會標記為已讀。

需要登入的 API 使用 `Authorization: Bearer <access_token>`。使用者身分應由後端的 `get_current_user_id` 取得，不要信任前端傳來的 `user_id`。

### 收藏、瀏覽紀錄與交易

- `GET /favorites`、`POST /favorites/{good_id}`、`DELETE /favorites/{good_id}`：列出、加入或移除登入使用者的收藏。
- `GET /browse-history`：列出登入使用者的瀏覽紀錄；匿名查看商品不寫入紀錄。
- `GET /transactions`：列出登入使用者參與的交易。
- `POST /transactions`：以 `good_id` 和 `quantity` 建立 pending 交易，並在資料庫交易中預扣庫存；`price` 保存建立當下的單價。
- `POST /transactions/{transaction_id}/complete`：只有賣家能完成 pending 交易。
- `POST /transactions/{transaction_id}/cancel`：買家或賣家可取消 pending 交易，並返還預扣庫存。

交易 API 不處理付款；完成、取消後不能再次變更。執行初始 schema 後，還必須執行一次 `Migration/02_transaction_quantity.sql` 為交易表新增數量欄位。資料表沿用既有 `favorites`、`browse_history`、`transactions`、`tags` 和 `goods_tags`，不要建立重複 schema。

## 已完成的買家 API 與後續注意事項

商品搜尋、價格/地點/標籤篩選、排序、收藏、登入使用者的瀏覽紀錄、對話讀取、未讀標記與交易狀態 API 已接入現有 FastAPI。交易建立時會鎖定商品並預扣庫存；取消會返還庫存，完成不處理付款。

前端透過 HTTP 呼叫 FastAPI，不可直接連 MySQL。API 文件可在本機後端啟動後由 `/docs` 查看。實作 UI 時沿用現有商品欄位、分頁和圖片 URL 格式，並確認 `FRONTEND_ORIGINS` / CORS 設定。

交易數量欄位需先套用 `Migration/02_transaction_quantity.sql`。若未來加入付款、退款、訂單冪等鍵或交易保留期限，需另外定義商業規則並新增 migration 和測試。

## 本機啟動與測試

依 `guide.md` 的設定，從專案根目錄啟動 API：

```bash
cp .env.example .env.local
# 在 .env.local 設定本機 MySQL 連線與 AUTH_TOKEN_SECRET
uv run --env-file .env.local fastapi dev src/backend/python/marketplace_api/main.py
```

FastAPI 互動式 API 文件：`http://127.0.0.1:8000/docs`。

測試使用 `unittest`，從專案根目錄執行：

```bash
PYTHONPATH=src/backend/python uv run python -m unittest discover -s tests
```

測試不要使用正式資料庫或真實憑證；沿用現有測試中的 mock 和測試用環境變數。

## 合併前檢查清單

- [ ] 買家功能接在現有 FastAPI 專案，而非另外建立 Node.js/Express 後端。
- [ ] API 和前端沿用現有商品欄位、分頁與圖片 URL 格式，或在文件中說明必要的相容性變更。
- [ ] SQL 值使用參數化查詢；登入身分由 token 驗證。
- [ ] 新增或修改的路由有對應的 `unittest`。
- [ ] `guide.md` 已更新，並說明查詢參數、回應和錯誤情況。
- [ ] 沒有提交 `.env.local`、資料庫密碼、token secret 或其他憑證。
