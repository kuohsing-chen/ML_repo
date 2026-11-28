# 前端設計與 API 串接

這份文件記錄目前 Marketplace API 的前端串接方式。`index.html`、`styles.css`、`app.js` 是以 `Buyer-Functions` 分支為基礎的買家智慧搜尋頁。

## 架構與本機測試

```text
瀏覽器前端 -> 公開 FastAPI -> Railway 私有 MySQL
```

瀏覽器只呼叫 API，不直接連 MySQL。資料庫帳號、密碼與 `AUTH_TOKEN_SECRET` 只能放在後端環境變數，不能放進前端檔案。

從專案根目錄執行前端靜態伺服器：

```bash
python3 -m http.server 5500 --directory src/frontend
```

開啟 `http://127.0.0.1:5500`。搜尋頁預設呼叫：

```text
https://marketplace-api-production-153a0a25.up.railway.app
```

可展開「API 連線設定」修改 FastAPI 位址；設定只會儲存在目前瀏覽器。其他裝置使用頁面時，需在該裝置啟動靜態伺服器，並將其 origin 加入 FastAPI 的 `FRONTEND_ORIGINS`。瀏覽器不會直接連 MySQL。直接用 Swagger 測試時，開啟 API 網址加上 `/docs`。

## 帳號流程

### 註冊

呼叫 `POST /users/register`，JSON 欄位如下：

```json
{
  "student_id": "123456789",
  "college": "測試學院",
  "grade": "U2",
  "username": "sample_student",
  "password": "SamplePass-123",
  "email": "sample_student@example.com"
}
```

- `student_id` 必須是 9 位數字。
- `college`、`grade`、`username`、`email` 不可空白。
- `password` 長度為 8 至 128 字元。
- 註冊成功回傳 `201` 和 `{ "id": 1, "username": "sample_student" }`；註冊不會自動登入，接著呼叫登入 API。

### 登入與授權

呼叫 `POST /auth/login`：

```json
{
  "identifier": "sample_student",
  "password": "SamplePass-123"
}
```

`identifier` 可使用帳號或 Email。成功回應包含 `access_token`、`token_type` 和 `user_id`。需要登入的 API 都要帶：

```http
Authorization: Bearer <access_token>
```

Token 有效時間為 60 分鐘。收到 `401` 時提示重新登入，不要把 token 印到畫面、錯誤訊息或 log。正式前端設計 token 儲存方式時，請另外評估 XSS 防護。

## 商品流程

### 瀏覽與搜尋

呼叫 `GET /goods`，例如：

```text
GET /goods?page=1&page_size=20&q=課本&min_price=10&max_price=500&location=中央大學&sort_by=price_asc
```

支援的查詢參數：

| 參數 | 用途 |
|---|---|
| `page` | 從 1 開始，預設 1 |
| `page_size` | 每頁筆數，只接受 20、50、100，預設 20 |
| `q` | 搜尋名稱或描述 |
| `min_price`、`max_price` | 價格範圍 |
| `location` | 地點部分符合 |
| `tag` | 標籤名稱精確符合 |
| `sort_by` | `newest`、`price_asc`、`price_desc` |

回應格式：

```json
{
  "items": [
    {
      "id": 1,
      "name": "二手課本",
      "seller_id": 1,
      "description": "九成新",
      "price": "120.00",
      "quantity": 1,
      "location": "中央大學",
      "status": "available",
      "created_at": "2026-11-28T10:00:00",
      "image_urls": []
    }
  ],
  "page": 1,
  "page_size": 20,
  "has_next": false
}
```

商品卡片可顯示名稱、價格、地點、庫存與第一張 `image_urls` 圖片；沒有圖片時顯示預設佔位圖。分頁按鈕依 `has_next` 啟用或停用。

### 買家智慧搜尋頁

`index.html` 呼叫 `GET /search`，支援自然語言商品與價格解析、同義詞、宿舍距離排序、價格排序及急售標籤篩選。頁面也提供瀏覽器語音輸入；`POST /search/image` 圖片搜尋則需要在 FastAPI Railway service 設定 `OPENAI_API_KEY`。使用者必須勾選 AI 同意選項，文字或圖片才會傳送到所設定的 AI 服務；不勾選時仍可使用規則式搜尋。

### 刊登商品

登入後呼叫 `POST /goods`，並帶上 Bearer token：

```json
{
  "name": "二手課本",
  "description": "九成新",
  "price": 120,
  "quantity": 1,
  "location": "中央大學"
}
```

`name` 與 `location` 必填；`price` 必須大於 0；`quantity` 至少為 1；`description` 可省略。不要從前端傳 `seller_id`，後端會從登入者 token 決定賣家。成功回傳 `201` 和 `{ "id": 1 }`，前端可接著重新載入商品列表。

## 前端實作建議

- 將 API base URL 放在單一設定處，避免每個 `fetch()` 各自寫一份網址。
- 將共用請求封裝成 helper：設定 JSON header、附加 Bearer token、檢查 `response.ok`，並解析 API 的 `detail` 錯誤。
- 表單在送出中停用按鈕或顯示進度；成功後顯示結果，刊登成功後刷新商品列表。
- 表單可先做基本格式驗證，但後端驗證才是最終依據。
- 用 `textContent` 或安全的元件綁定顯示 API 資料，不要把商品名稱或描述直接插入 HTML 字串。
- 登入失敗、欄位驗證失敗和網路錯誤都要明確告知使用者；不要只顯示成功或空清單。

## CORS 與測試資料

後端預設允許 `http://localhost:5500` 和 `http://127.0.0.1:5500`。若日後把前端放到其他網域，需在 FastAPI Railway service 的 `FRONTEND_ORIGINS` 設定該前端的完整 origin（含 scheme、host、port）；多個 origin 用逗號分隔。CORS 是瀏覽器限制，不是 API 身分驗證。

買家智慧搜尋頁只讀取商品，不會建立或修改資料。註冊、刊登與其他寫入 API 仍會更新其連接的資料庫；測試時不要輸入真實密碼或不必要的個人資料。
