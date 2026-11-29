# Marketplace 專案現況與下一步規劃

整理日期：2026-11-29

## 1. 先看結論

- 專案是校園二手商品 Marketplace，目前以 Python + FastAPI + MySQL 實作。
- 後端主要功能已可運作：商品、註冊登入、智慧搜尋、收藏、瀏覽紀錄、對話、交易與庫存預扣。
- 前端已有靜態買家智慧搜尋頁及註冊頁，交易、對話、刊登等功能尚未有完整前端操作介面。
- 交易目前只處理 pending / complete / cancel 狀態，不包含付款、退款或保留期限。
- Git 工作區有未提交變更，主要是前端註冊功能；另有兩個未追蹤的 `.DS_Store` 檔案。
- 已執行測試：38 個 unittest 通過。

## 2. 目前 Git 狀態

- 分支：`main`
- 本機分支與 `origin/main` 目前一致；HEAD 為 `c154390 買家功能整合`。
- 已修改：
  - `src/frontend/README.md`
  - `src/frontend/index.html`
  - `src/frontend/styles.css`
- 未追蹤：
  - `src/frontend/register.html`
  - `src/frontend/register.js`
  - `.DS_Store`
  - `src/.DS_Store`

建議下一步先清理 `.DS_Store`，確認前端變更後再提交。

## 3. 架構與目錄

```text
瀏覽器前端
  -> src/frontend 靜態頁面
  -> FastAPI src/backend/python/marketplace_api/main.py
  -> MySQL
```

- 後端：FastAPI
- 資料庫：MySQL
- 智慧搜尋：規則解析與可選 OpenAI 擴充
- 前端：原生 HTML、CSS、JavaScript
- Python 環境：`uv`；專案目前要求 Python >=3.14
- 部署：Railway；後端上線網址記錄於前端與專案文件中

主要目錄與檔案：

- `src/backend/python/marketplace_api/main.py`：API 路由、認證、資料庫與交易邏輯
- `src/backend/python/marketplace_api/smart_search.py`：自然語言解析、圖片搜尋與商品排序
- `src/frontend/index.html`、`app.js`、`styles.css`：買家智慧搜尋頁
- `src/frontend/register.html`、`register.js`：註冊頁
- `Migration/00_init.sql`：初始資料庫 schema
- `Migration/01_Example_test_data.sql`：開發測試資料
- `Migration/02_transaction_quantity.sql`：交易數量欄位 migration
- `tests/test_marketplace_api.py`：API 測試
- `tests/test_smart_search.py`：智慧搜尋測試

## 4. 已完成功能

### 帳號與商品

- 使用者註冊與雜湊密碼儲存
- 帳號或 Email 登入、Bearer JWT
- 商品建立、瀏覽與依名稱、描述搜尋
- 價格、地點、標籤篩選及新舊、價格排序
- 商品圖片 URL 整理
- 前端註冊、登入與賣家刊登表單；刊登支援直接上傳商品圖片至 R2
- 刊登商品與圖片在同一資料庫交易中寫入

### 智慧搜尋

- `GET /search`：自然語言搜尋與規則解析
- 商品相似度排序、宿舍距離、急售、價格區間與排序
- `GET /search/config`：回傳前端可用搜尋設定
- `POST /search/image`：圖片搜尋端點；需設定 `OPENAI_API_KEY`
- 前端文字搜尋、語音輸入與 AI 同意選項

### 收藏與瀏覽紀錄

- 收藏列表、加入與移除
- 登入使用者瀏覽紀錄
- 匿名瀏覽商品不寫入紀錄

### 對話

- 建立商品對話並送出第一則訊息
- 對話後續訊息
- 列出對話、最後訊息與未讀數
- 讀取對話訊息並標記對方訊息為已讀

### 交易與庫存

- 建立交易時鎖定商品並預扣庫存
- 保存建立交易當下的單價與數量
- 賣家完成交易
- 買賣家取消交易並返還庫存
- 完成或取消後不可再次變更

## 5. API 範圍摘要

- 健康檢查：`GET /health`、`GET /health/db`
- 商品：`GET /goods`、`GET /goods/{good_id}`、`POST /goods`
- 圖片刊登：`POST /goods/with-image`（驗證後上傳至 R2）
- 圖片更新：`PUT /goods/{good_id}/image`（限商品賣家）
- 智慧搜尋：`GET /search`、`GET /search/config`、`POST /search/image`
- 帳號：`POST /users/register`、`POST /auth/login`
- 收藏：`GET /favorites`、`POST /favorites/{good_id}`、`DELETE /favorites/{good_id}`
- 瀏覽紀錄：`GET /browse-history`
- 對話：`POST /conversations`、`GET /conversations`
- 訊息：`GET /conversations/{conversation_id}/messages`、`POST /conversations/{conversation_id}/messages`
- 交易：`GET /transactions`、`POST /transactions`
- 交易狀態：`POST /transactions/{transaction_id}/complete`、`POST /transactions/{transaction_id}/cancel`

需登入的端點會使用 `Authorization: Bearer <access_token>`；使用者身分由後端 token 判定。

## 6. 資料庫與部署注意事項

- 初始部署需先執行 `Migration/00_init.sql`。
- 須再執行 `Migration/02_transaction_quantity.sql`，新增交易數量欄位。
- 範例資料檔僅供開發測試，不應視為正式資料集。
- Railway 後端需設定資料庫連線與 `AUTH_TOKEN_SECRET`。
- 圖片搜尋需設定 `OPENAI_API_KEY`；未設定時圖片搜尋不可用或應保留規則式搜尋。
- 前端跨網域來源需寫入 `FRONTEND_ORIGINS`。
- 賣家圖片上傳需在 FastAPI 環境設定 R2 account、bucket 與 access key 等變數。
- 瀏覽器不應直接連 MySQL，也不應儲存資料庫帳號、密碼或 token secret。

## 7. 測試與驗證狀態

執行指令：

```bash
PYTHONPATH=src/backend/python uv run python -m unittest discover -s tests
```

結果：

- 50 個測試執行
- 全部通過
- 測試輸出有一則預期 AI 解析失敗後切換規則解析的訊息，不影響測試結果

未進行完整驗證：

- Railway 正式環境實際登入與資料庫寫入
- 交易、對話與刊登前端端對端流程
- 圖片搜尋在正式環境與 OpenAI 金鑰下的執行
- 前後端跨瀏覽器與行動裝置版面驗證

## 8. 已知缺口與風險

### 功能缺口

- 前端已有智慧搜尋、商品瀏覽、註冊、登入與商品刊登頁；沒有收藏頁、對話頁與交易頁。
- 註冊成功後不會自動登入；登入 token 目前只暫存於分頁 sessionStorage，前端其他受保護操作尚未串接。
- 商品刊登已可直接上傳圖片至 R2；賣家可替換自己的商品圖片網址。正式環境需先設定 R2 憑證，對話、交易與庫存操作尚未串接完整前端 UI。
- 交易沒有付款或退款流程。
- 缺少訂單冪等鍵、交易保留期限與逾時自動取消規則。

### 工程風險

- 工作區有未提交變更，合併前需檔案比對與測試。
- 未追蹤的系統檔案可能誤入提交。
- `.env.local` 已被忽略，但仍需確認團隊成員沒有在其他地方提交憑證。
- 正式環境資料庫 migration 是否已套用需人工確認。
- 登入 token 暫存於 sessionStorage，分頁同源 JavaScript 仍可讀取；尚未加入登出、更新 token 或 XSS 防護。
- 前端目前公開固定 API URL，也允許瀏覽器切換來源；正式環境部署後需收斂設定方式。

## 9. 建議下一步規劃

### 第一優先：整理並提交目前前端變更

- [ ] 刪除 `.DS_Store` 等系統檔案
- [ ] 檢查註冊頁與樣式的跨瀏覽器版面
- [ ] 補強註冊頁連線失敗、409、503 等錯誤案例
- [ ] 執行完整測試並提交前端註冊功能

### 第二優先：完成核心帳號流程

- [x] 新增登入頁與登入表單
- [x] 實作分頁 sessionStorage token 暫存
- [ ] 加入登出、登入狀態與受保護頁面導向
- [ ] 在 UI 顯示目前使用者身分與 401 重新登入提示

### 第三優先：完成買賣者主要工作流

- [ ] 商品刊登與圖片上傳介面
- [ ] 商品詳情頁與收藏操作
- [ ] 聊天室與未讀訊息介面
- [ ] 建立交易、取消交易與完成交易介面
- [ ] 庫存不足、重複操作與交易權限錯誤提示

### 第四優先：部署與資料完整性

- [ ] 確認 Railway 已套用 migration 00 與 02
- [ ] 建立正式與測試環境的資料庫設定清單
- [ ] 設定並驗證 CORS、OpenAI、JWT secret 等環境變數
- [ ] 補充端對端 smoke test 與部署後健康檢查

### 第五優先：付款與交易治理（需另行規劃）

- [ ] 決定是否串接付款服務
- [ ] 定義退款、糾紛、逾時取消與庫存返還規則
- [ ] 設計交易冪等鍵及重試機制
- [ ] 增加交易商業規則 migration 與測試
