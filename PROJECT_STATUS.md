# Marketplace 專案完整進度

整理日期：2026-11-29

## 1. 專案概況

本專案是宿舍搬遷與資源循環智慧助理​ Marketplace，主體由原生 HTML/CSS/JavaScript 前端、Python FastAPI 後端與 MySQL 資料庫組成。目前已具備帳號、商品瀏覽與刊登、智慧搜尋、收藏、訊息、購買與庫存預扣等主要功能。

- 專案根目錄：`ML_repo`
- Git 分支：`main`
- 本機與遠端：`main` 與 `origin/main` 一致
- HEAD：`5a73a31 簡單的前端上架`
- 後端：Python + FastAPI
- 資料庫：MySQL
- 前端：原生 HTML、CSS、JavaScript
- Python 環境管理：`uv`
- 部署平台：Railway

## 2. 目前 Git 與工作區狀態

最新提交已包含目前的前端、後端、migration 與測試內容。

- 工作區只有修改：根目錄 `.DS_Store`
- `src/.DS_Store` 已被 Git 追蹤，但目前沒有修改
- 專案沒有待提交的原始碼或文件變更
- 建議提交前移除或停止追蹤 `.DS_Store`，並補上 `.DS_Store` 至 `.gitignore`

## 3. 專案架構

```text
瀏覽器
  -> src/frontend 靜態前端
  -> FastAPI src/backend/python/marketplace_api/main.py
  -> MySQL
  -> Cloudflare R2（商品圖與頭像）
```

主要目錄：

- `src/backend/python/marketplace_api/main.py`：FastAPI 路由、認證、商品、收藏、訊息與交易邏輯
- `src/backend/python/marketplace_api/smart_search.py`：規則式中文搜尋、智慧排序與選用 AI 功能
- `src/frontend/`：搜尋、註冊、登入、商品、收藏、購買、訊息與刊登頁面
- `Migration/`：資料庫 schema 與 migration
- `tests/`：API 與智慧搜尋 unittest
- `guide.md`：專案啟動、API 與安全說明
- `src/backend/README.md`：後端與部署操作說明
- `src/frontend/README.md`：前端串接規格

## 4. 已完成功能

### 帳號與權限

- 使用者註冊，包含學號、學院、年級、帳號、Email 與密碼驗證
- 密碼使用 Argon2id 雜湊後儲存
- 帳號或 Email 登入
- JWT Bearer token 驗證
- 取得目前登入者資料：帳號與頭像
- 登入頁支援 `next` 同源導回參數
- 前端以 `sessionStorage` 暫存 access token
- 登入後顯示目前使用者與帳號頭像
- 登入失敗、401、連線失敗與登出流程已有基本處理
- 可透過 multipart 上傳或更換使用者頭像至 R2

### 商品與圖片

- 商品建立、詳情瀏覽、名稱/描述搜尋
- 價格、地點、標籤篩選與新舊/價格排序
- 商品分頁，支援 `20`、`50`、`100` 每頁筆數
- 商品圖片 URL 正規化與多張圖片回傳
- 登入賣家刊登商品
- 商品賣家圖片直接上傳至 Cloudflare R2
- 商品資料與圖片網址在資料庫交易中一併寫入
- 賣家可替換自己商品的圖片
- 圖片格式、簽名與檔案大小驗證
- 賣家與商品圖片上傳失敗時會嘗試清理 R2 物件

### 買家智慧搜尋

- `GET /search` 自然語言商品與價格解析
- 中文數字、預算區間與常見商品同義詞
- 商品相似度、宿舍距離、急售、價格與上架時間排序
- `GET /search/config` 回傳宿舍與 AI 可用設定
- `POST /search/image` 圖片搜尋端點
- 未設定 AI 時保留規則式搜尋
- OpenAI 呼叫須由使用者明確勾選同意
- 圖片搜尋需同時設定 AI key 與明確 consent
- 前端提供文字搜尋、語音輸入與智慧排序 UI

### 收藏與瀏覽紀錄

- 新增、移除與列出登入者收藏
- 收藏頁支援分頁與取消收藏
- 登入者瀏覽商品時記錄瀏覽紀錄
- 匿名瀏覽商品不寫入瀏覽紀錄
- 瀏覽紀錄僅列出目前登入者資料

### 訊息與對話

- 建立商品對話並送出第一則訊息
- 列出目前登入者參與的對話
- 顯示對方帳號、最後訊息與未讀數
- 讀取對話訊息並標記對方訊息為已讀
- 傳送後續訊息
- 防止非參與者讀取或傳送訊息
- 前端聊天頁每 8 秒輪詢更新對話與訊息
- 未登入時導向登入頁並保留原對話入口

### 交易與庫存

- 建立交易時鎖定商品並預扣庫存
- 保存交易建立當下的單價與數量
- 查詢登入者參與的交易
- 賣家完成待處理交易
- 買家或賣家取消待處理交易並返還庫存
- 完成或取消後不可再次變更
- 庫存不足時拒絕建立交易
- 防止賣家購買自己的商品
- 前端購買頁支援數量選擇、小計與交易紀錄

## 5. 前端頁面與主要檔案

| 頁面 | 檔案 | 功能 |
|---|---|---|
| 搜尋首頁 | `index.html`、`app.js` | 商品智慧搜尋、語音輸入、AI consent、商品卡片 |
| 註冊 | `register.html`、`register.js` | 表單驗證、註冊、錯誤提示 |
| 登入 | `login.html`、`login.js` | 帳號/Email 登入、token 暫存、導回原頁 |
| 商品詳情 | `good.html`、`good.js` | 商品資訊、多圖瀏覽、收藏、聯絡賣家、購買 |
| 收藏 | `favorites.html`、`favorites.js` | 收藏列表、分頁、取消收藏 |
| 購買 | `purchase.html`、`purchase.js` | 商品載入、數量、小計、建立交易、交易紀錄 |
| 訊息 | `messages.html`、`messages.js` | 收件匣、對話載入、傳送與輪詢更新 |
| 賣家刊登 | `sell.html`、`sell.js` | JSON 或 multipart 商品刊登、圖片上傳與替換 |
| 共用導覽 | `navigation.js` | 帳號選單、登入狀態、頭像、登出 |

前端共用：

- `styles.css`：全站樣式與響應式版面
- API base URL 可由介面設定並儲存在瀏覽器
- 多數受保護操作會附加 `Authorization: Bearer <access_token>`
- 收到 401 時導向登入或提示重新登入

## 6. API 範圍

### 健康與商品

- `GET /health`
- `GET /health/db`
- `GET /goods`
- `GET /goods/{good_id}`
- `POST /goods`
- `POST /goods/with-image`
- `PUT /goods/{good_id}/image`
- `GET /search`
- `GET /search/config`
- `POST /search/image`

### 帳號與頭像

- `POST /users/register`
- `POST /auth/login`
- `GET /users/me`
- `PUT /users/me/avatar`

### 收藏與瀏覽紀錄

- `GET /favorites`
- `POST /favorites/{good_id}`
- `DELETE /favorites/{good_id}`
- `GET /browse-history`

### 訊息與交易

- `POST /conversations`
- `GET /conversations`
- `GET /conversations/{conversation_id}/messages`
- `POST /conversations/{conversation_id}/messages`
- `GET /transactions`
- `POST /transactions`
- `POST /transactions/{transaction_id}/complete`
- `POST /transactions/{transaction_id}/cancel`

除公開健康檢查、商品瀏覽與搜尋外，寫入及使用者資料操作均需 Bearer token。

## 7. 資料庫與 Migration

- `Migration/00_init.sql`：建立初始 Marketplace schema
- `Migration/01_Example_test_data.sql`：開發用範例資料，不應視為正式測試資料集
- `Migration/02_transaction_quantity.sql`：交易表加入數量欄位
- `Migration/03_user_avatar.sql`：使用者表加入 nullable `avatar_url`

部署時需依資料庫實際狀態確認 migration 是否已套用：

1. 新資料庫先執行 `00_init.sql`
2. 確認交易欄位後執行 `02_transaction_quantity.sql`
3. 確認頭像欄位不存在後執行 `03_user_avatar.sql`
4. 不要對既有資料庫重跑已套用的 migration

後端環境需設定 MySQL 連線、`AUTH_TOKEN_SECRET`、CORS origins，以及選用的 OpenAI 與 Cloudflare R2 資料。

## 8. 測試與驗證狀態

執行完整 unittest：

```bash
PYTHONPATH=src/backend/python uv run python -m unittest discover -s tests -v
```

最新驗證結果：

- 執行 54 個測試
- 54 個測試全部通過
- 覆蓋商品、圖片、註冊登入、收藏、瀏覽紀錄、對話、交易、庫存、智慧搜尋與圖片搜尋 consent
- 測試輸出包含預期的 AI parsing fallback 訊息，不表示測試失敗

測試使用 mock 與 `TestClient`，不連正式 MySQL 或真實憑證。

尚未完成的整合驗證：

- Railway 正式環境完整登入與資料庫寫入
- Migration 在正式資料庫上的實際套用與回滾檢查
- Cloudflare R2 商品圖與頭像上傳正式環境驗證
- OpenAI 圖片與文字 AI 正式環境驗證
- 前後端端對端交易、訊息、收藏與刊登流程
- 多瀏覽器、行動裝置與不同解析度版面驗證

## 9. 已知缺口與風險

### 功能缺口

- 尚未串接線上付款、退款與糾紛流程
- 尚未定義交易保留期限與逾時自動取消
- 尚未加入交易冪等鍵或重複建立防護
- 前端交易取消與賣家完成介面仍需完整工作流驗證
- 尚未建立完整的前端登出後頁面權限一致性規則
- 尚未進行正式環境端對端 smoke test

### 安全與工程風險

- access token 暫存於 `sessionStorage`；關閉分頁後清除，但同源 JavaScript 可讀取
- 尚未有完整 XSS 防護與 HttpOnly cookie 認證設計
- `.DS_Store` 已被追蹤，需清理並補上 ignore rule
- `.env.local` 不可提交；目前應保持在本機且未納入 Git
- 正式環境的 JWT secret、資料庫密碼、OpenAI key 與 R2 key 都只能放在後端環境
- 前端仍允許瀏覽器切換 API URL，正式部署後應收斂來源設定
- 部分功能的正式環境資料庫 migration、R2 與外部 API 設定尚需人工確認

## 10. 下一步建議

### 第一優先：工作區與部署整理

- [ ] 清理或停止追蹤 `.DS_Store`
- [ ] 在 `.gitignore` 加入 `.DS_Store`
- [ ] 確認 Railway 已套用 migration 00、02、03
- [ ] 確認正式環境 CORS、JWT、MySQL、R2 與 OpenAI 設定
- [ ] 執行正式環境 `/health`、`/health/db` 與核心 API smoke test

### 第二優先：完成主要工作流驗證

- [ ] 驗證註冊、登入、登出與 `next` 導回
- [ ] 驗證商品刊登、圖片上傳與圖片替換
- [ ] 驗證收藏、商品詳情與瀏覽紀錄
- [ ] 驗證建立對話、收件匣、讀取與未讀數
- [ ] 驗證建立交易、庫存預扣、賣家完成與取消返還
- [ ] 補足 API 與前端錯誤情境的端對端測試

### 第三優先：交易治理

- [ ] 決定是否串接付款服務
- [ ] 定義退款、糾紛與交易逾時規則
- [ ] 設計交易保留期限與自動取消
- [ ] 設計交易冪等鍵與重試機制
- [ ] 新增交易治理 migration 與對應 unittest

### 第四優先：部署與品質

- [ ] 收斂前端 API base URL 設定
- [ ] 評估改用 HttpOnly、Secure、SameSite cookie
- [ ] 補充瀏覽器與行動裝置版面測試
- [ ] 建立部署後健康檢查與回滾程序
