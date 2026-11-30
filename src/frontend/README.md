# 前端設計與 API 串接

這份文件記錄目前 Marketplace API 的前端串接方式。`index.html`、`styles.css`、`app.js` 是以 `Buyer-Functions` 分支為基礎的買家智慧搜尋頁；`register.html`、`register.js` 提供註冊表單，`login.html`、`login.js` 提供登入表單。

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

### 前端呼叫 FastAPI

其他前端可使用上述公開 API 網址作為 base URL，透過 `fetch()` 呼叫端點。瀏覽商品不需要登入，例如：

```js
const API_BASE_URL =
  "https://marketplace-api-production-153a0a25.up.railway.app";

const response = await fetch(`${API_BASE_URL}/goods?page=1&page_size=20`);
if (!response.ok) {
  throw new Error(`API request failed: ${response.status}`);
}

const goodsPage = await response.json();
console.log(goodsPage.items);
```

FastAPI 會查詢它連接的 MySQL，並以 JSON 回傳資料；前端不應直接連資料庫或存放資料庫帳號密碼。可用 `/health` 檢查 API、`/health/db` 檢查資料庫連線，並在 API 網址後加 `/docs` 查看及測試端點。`127.0.0.1` 只指向目前使用者自己的電腦，不是可供其他人共用的 API 網址。

搜尋頁右上角未登入時可開啟登入頁或註冊頁；登入頁與註冊頁也能互相切換。登入後搜尋頁會呼叫 `GET /users/me` 顯示使用者頭像，未設定頭像時以帳號名稱首字顯示；帳號選單可上傳頭像或登出。註冊頁使用相同的 API URL 設定及 `marketplace_api_url` localStorage key，送出至 `POST /users/register`；確認密碼只在瀏覽器比對，不會傳給後端。成功註冊不會自動登入。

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

Token 有效時間為 60 分鐘。登入頁目前將 token 存在 `sessionStorage`，關閉該分頁後即清除；同源 JavaScript 仍可讀取，因此不能防止 XSS。登入成功後會在同一分頁返回 `next` 指定的同源頁面；未提供或不是同源網址時回到 `index.html`。賣家頁未登入時點選圖片更新，會先導向登入頁，登入後返回圖片表單。收到 `401` 時提示重新登入，不要把 token 印到畫面、錯誤訊息或 log。正式部署仍應評估 XSS 防護及改用 HttpOnly、Secure、SameSite cookie 的認證設計。

搜尋頁以 `sessionStorage` 中的 token 查詢 `/users/me` 及上傳 `PUT /users/me/avatar`。頭像檔案透過 multipart 欄位 `image` 傳送；後端驗證格式與大小後存到 R2，MySQL 的 `users.avatar_url` 只保存公開網址。服務暫時無法連線時，前端保留 token；只有 API 回傳 `401` 時才清除登入狀態。

### 密碼安全

瀏覽器不應自行「加密」密碼後送出；前端加密不能取代 HTTPS，也不能保護資料庫外洩。正式環境登入與註冊必須透過 HTTPS 傳送密碼；後端使用 `pwdlib` 的 `PasswordHash.recommended()`（目前設定為 Argon2id）產生密碼雜湊並驗證，資料庫只保存雜湊，不保存明文密碼。密碼雜湊是單向且帶有隨機 salt 的慢速雜湊，與可解密的加密不同。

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

商品卡片可顯示名稱、價格、地點、庫存與第一張 `image_urls` 圖片；點選圖片或名稱可進入 `good.html?good_id=...` 商品詳情頁。詳情頁呼叫 `GET /goods/{good_id}` 顯示完整描述、價格、庫存、取貨地點、上架時間與賣家編號，並支援多張圖片切換，以及收藏、聯絡賣家和購買入口。從搜尋結果進入時，返回連結會保留原本的搜尋條件。分頁按鈕依 `has_next` 啟用或停用。

### 買家智慧搜尋頁

`index.html` 呼叫 `GET /search`，支援自然語言商品與價格解析、同義詞、宿舍距離排序、價格排序及急售標籤篩選。頁面也提供瀏覽器語音輸入；`POST /search/image` 圖片搜尋則需要在 FastAPI Railway service 設定 `OPENAI_API_KEY`。使用者必須登入並勾選 AI 同意選項，文字或圖片才會傳送到所設定的 AI 服務；訪客或不勾選時仍可使用規則式搜尋。

### 收藏

搜尋結果的「收藏」按鈕呼叫 `POST /favorites/{good_id}`，需要登入；未登入時會先前往登入頁，登入後返回原搜尋頁。導覽列的「收藏」會開啟 `favorites.html`，透過 `GET /favorites?page=...&page_size=20` 顯示登入者收藏，並以 `DELETE /favorites/{good_id}` 取消收藏。此頁支援分頁，未登入或 token 失效時會導向登入頁。

### 購買與交易紀錄

搜尋結果和收藏商品可選「立即購買」前往 `purchase.html?good_id=...`。頁面載入商品資料、選擇數量並顯示小計，再以 `POST /transactions` 建立交易；後端會檢查商品狀態、庫存與是否為自己的商品，並在同一資料庫交易中預留庫存。成功後會顯示訂單編號，並以 `GET /transactions` 列出登入者的購買紀錄；尚未完成的交易可呼叫 `POST /transactions/{transaction_id}/cancel` 取消並恢復庫存。

此流程只建立待處理交易並預留庫存，沒有線上付款功能；使用者需自行聯絡賣家安排交易。未登入時會先導向登入頁，登入後返回原購買頁。

### 訊息與聊天

搜尋結果和可購買的收藏商品可選「聯絡賣家」進入 `messages.html?good_id=...`，輸入第一則訊息後建立對話。訊息頁使用 `GET /conversations` 顯示收件匣、`GET /conversations/{conversation_id}/messages` 載入訊息，並用 `POST /conversations/{conversation_id}/messages` 傳送訊息；開啟對話時會標記對方訊息為已讀，對話中的新訊息每 8 秒自動更新。未登入時會先登入，再返回原對話入口。

### 刊登商品

賣家刊登頁為 `sell.html`。登入後表單會附上 Bearer token。沒有圖片時呼叫 `POST /goods` JSON；選擇圖片時以 multipart 呼叫 `POST /goods/with-image`，由後端將 JPG、PNG、WebP 或 GIF（最多 8 MB）上傳至 R2，再將圖片網址與商品一併寫入 MySQL。R2 憑證只能放在 FastAPI 的環境變數，參見 `src/backend/README.md`。

AI 啟用時，`sell.html` 另有「退宿盤點」：瀏覽器先把房間照片縮到長邊 2048 像素，呼叫 `POST /seller/move-out`，清單中的物品逐件帶到刊登表單。面交地點在換下一件時保留；房間照片不會當作商品圖片。清單只存在目前頁面，重新整理後清空。

頁面也提供更換既有商品圖片的表單，呼叫 `PUT /goods/{good_id}/image`。後端會確認該商品屬於目前登入的賣家，再替換圖片網址。

一般 `POST /goods` JSON 格式如下，也接受可選的公開圖片網址：

```json
{
  "name": "二手課本",
  "description": "九成新",
  "price": 120,
  "quantity": 1,
  "location": "中央大學",
  "image_url": "https://example.com/book.jpg"
}
```

`name` 與 `location` 必填；`price` 必須大於 0；`quantity` 至少為 1；`description` 和 `image_url` 可省略。圖片網址僅接受 HTTP/HTTPS，最長 255 字元。不要從前端傳 `seller_id`，後端會從登入者 token 決定賣家。成功回傳 `201` 和 `{ "id": 1 }`。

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

## 版面與樣式結構

介面設計來自 jason114ncu 的 `frontend UI re-design`（`89026a7`），移植到目前的多頁面前端。

- `styles.css`：只負責依序 `@import`，各頁面仍然只引用這一個檔案。
- `css/theme.css`：顏色、字型、圓角、陰影與動畫時長。要換色先改這裡。
- `css/base.css`、`css/animations.css`：基礎排版與動畫。
- `css/layout.css`：各頁面的版面結構。
- `css/components.css`：頁首與頭像選單、返回列、按鈕、表單、通知。
- `css/pages/`：首頁與商品卡片（`goods.css`）、其他子頁（`subpages.css`）。
- `navigation.js`：全站共用頁首、登入狀態、更換頭像與登出。頁面需放 `<header id="siteHeader">`，並在自己的程式之前載入它。

首頁一次向 `/search` 取最多 100 件商品，每次顯示 12 件，捲到底再顯示下一批。
