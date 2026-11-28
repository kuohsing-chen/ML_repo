# 前端入門：如何連接 Marketplace 後端

這份文件寫給熟悉基礎 Python、但還沒有前端經驗的專案成員。目標是了解前端如何呈現頁面，以及如何透過 API 和 FastAPI 後端溝通。

第一次接觸前端時，不需要先把所有名詞背起來。先記住最重要的一件事：**前端負責畫面，後端負責資料和規則**。接下來會一步一步做出一個按鈕，按下後請求後端，並把後端回覆顯示在畫面上。

## 1. 前端、後端和資料庫

可以把整個網站想成餐廳：

- **前端**：菜單和點餐介面，負責接收使用者操作並展示結果。
- **後端**：廚房，負責處理規則、驗證資料、執行工作。
- **資料庫**：倉庫，負責保存使用者、商品和訊息等資料。

在本專案中，前端透過 HTTP 請求呼叫 FastAPI；FastAPI 再操作 MySQL。前端不應直接連接 MySQL，也不能存放資料庫帳號或密碼。

![前端、後端與資料庫的分工圖](guide-assets/frontend-architecture.svg)

圖中的資料流程可以這樣理解：

1. 使用者在網頁上按按鈕或填表單。
2. 前端把需要的資料交給 FastAPI。
3. FastAPI 檢查資料，必要時讀取或更新 MySQL。
4. FastAPI 把結果回傳給前端，前端再更新畫面。

例如「查看商品」時，前端請求商品資料，後端從資料庫讀出商品，再把商品清單交回前端。前端只顯示資料，不會直接連進資料庫。

## 2. 前端會用到的技術

初期建議先使用原生的 HTML、CSS 和 JavaScript，不急著導入 React 等框架：

- **HTML**：安排頁面內容和結構，例如標題、表單、按鈕。
- **CSS**：控制顏色、間距、字體和版面。
- **JavaScript**：處理按鈕、表單、API 請求和頁面更新。

可先用熟悉的 Python 概念來理解：

| 前端概念 | 可以先這樣理解 |
|---|---|
| JavaScript 函式 | 類似 Python 函式，負責一段工作 |
| 物件（object） | 類似 Python dictionary，可用 key 存取資料 |
| `fetch()` | 向後端送出 HTTP 請求 |
| JSON | 前後端交換資料時常用的格式 |

等頁面變多、需要重複使用元件時，再評估是否導入前端框架。

可以把這三種技術想成做一張海報：

- HTML 決定海報上有哪些東西，例如標題、圖片、按鈕。
- CSS 決定這些東西長什麼樣子，例如顏色、大小和位置。
- JavaScript 決定按鈕按下去會發生什麼事。

這三者通常一起工作，但分開放在不同檔案，日後比較容易找到和修改。

## 3. 建議的前端目錄

前端程式和 Python 後端分開放置：

```text
src/
├── backend/
│   └── python/
│       └── marketplace_api/
│           └── main.py
└── frontend/
    ├── index.html
    ├── styles.css
    └── app.js
```

- `index.html`：頁面內容。
- `styles.css`：頁面外觀。
- `app.js`：互動邏輯和 API 請求。

這就像把不同類型的工作分別放進資料夾：要改頁面文字時看 HTML，要改顏色時看 CSS，要改按鈕行為時看 JavaScript。這樣不用把所有內容塞在同一個檔案裡。

## 4. 建立第一個頁面

建立 `src/frontend/index.html`：

```html
<!-- 告訴瀏覽器這是一份 HTML5 文件 -->
<!doctype html>
<!-- lang 標示頁面語言，讓瀏覽器和輔助工具知道內容是繁體中文 -->
<html lang="zh-Hant">
  <head>
    <!-- 使用 UTF-8，避免中文顯示成亂碼 -->
    <meta charset="UTF-8">
    <!-- 讓頁面在手機螢幕上依照裝置寬度顯示 -->
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <!-- 瀏覽器分頁上顯示的名稱 -->
    <title>Marketplace</title>
    <!-- 載入控制頁面外觀的 CSS 檔案 -->
    <link rel="stylesheet" href="styles.css">
  </head>
  <body>
    <!-- 頁面標題 -->
    <h1>二手課本市集</h1>
    <!-- JavaScript 會用這個 id 找到按鈕並設定點擊行為 -->
    <button id="check-api">測試後端連線</button>
    <!-- JavaScript 會把後端回覆寫到這個段落 -->
    <p id="result">尚未連線</p>

    <!-- 載入控制按鈕行為的 JavaScript 檔案 -->
    <script src="app.js"></script>
  </body>
</html>
```

上面的 HTML 可以先看成頁面的骨架：

- `<h1>` 是大標題。
- `<button>` 是可按的按鈕。
- `<p>` 是一段文字，稍後 JavaScript 會更改它的內容。
- `id="check-api"` 和 `id="result"` 是元素的名字，讓 JavaScript 可以找到它們。
- `<link>` 載入 CSS；`<script>` 載入 JavaScript。

建立 `src/frontend/styles.css`：

```css
/* 設定整個頁面的基本寬度、置中方式、留白和字體 */
body {
  max-width: 720px;
  margin: 40px auto;
  padding: 0 16px;
  font-family: sans-serif;
}

/* 讓按鈕文字周圍有一些空間，比較容易點擊 */
button {
  padding: 8px 12px;
}
```

這裡的 CSS 把頁面內容限制在適合閱讀的寬度，並替按鈕增加留白。你可以先改 `font-family` 或 `padding` 的值，重新整理頁面觀察差異。

## 5. 使用 Marketplace API

後端的 `GET /health` 不連接資料庫，可用來確認 API 有正常啟動：

```python
@app.get("/health")
def health_check():
    return {"status": "ok"}
```

FastAPI 會把這個路由轉成一個 API。瀏覽器呼叫 `GET /health` 時，後端會回傳 JSON：

```json
{"status": "ok"}
```

「健康檢查」就像先敲門確認後端有沒有在運作，不需要建立使用者或連接資料庫。

目前也提供以下路由：

| 方法 | 路徑 | 用途 |
|---|---|---|
| `GET` | `/health` | 確認 API 有啟動 |
| `GET` | `/health/db` | 確認 API 能連上 MySQL |
| `GET` | `/goods` | 分頁列出可購買的商品，附上圖片網址 |
| `GET` | `/goods/{good_id}` | 取得指定商品 |

`/health/db` 和商品路由需要 `Migration/00_init.sql` 的資料表已建立。開啟 `/docs` 後也能直接測試每個路由。

### 商品列表前端串接規格

前端可以讓使用者選擇每頁顯示 20、50 或 100 項，並透過頁碼載入下一頁：

```text
GET /goods?page=1&page_size=20
```

- `page` 從 1 開始，預設為 `1`。
- `page_size` 只接受 `20`、`50` 或 `100`，預設為 `20`；其他值會收到 HTTP `422`。
- 每項商品都有 `image_urls` 陣列；沒有圖片時為空陣列，多張圖片會全部列出。
- 圖片使用公開的 Cloudflare R2 網址：`https://pub-da9bdc63809a483993f5eefb1f01f8ef.r2.dev`。目前圖片放在 bucket 根目錄，因此 object key 是檔名，例如 `87610895_p0_master1200.jpg`。
- `goods_images.image_url` 可存完整網址或只有檔名；API 會將檔名加上 R2 公開網域，再放進 `image_urls`。API 不讀取圖片檔案或產生簽名網址，前端可直接用回傳網址作為圖片元素的 `src`。
- 若日後更換公開網域，可在本機 `.env.local` 或 Railway FastAPI 服務的 Variables 設定 `R2_PUBLIC_BASE_URL`；預設值就是上面的 R2 網域。
- `has_next` 為 `true` 表示還有下一頁，前端可據此顯示「下一頁」按鈕。

回應格式如下，前端從 `items` 取得商品：

```json
{
  "items": [
    {
      "id": 12,
      "name": "示例商品",
      "seller_id": 3,
      "description": null,
      "price": "120.00",
      "quantity": 1,
      "location": "校園",
      "status": "available",
      "created_at": "2026-11-28T00:00:00",
      "image_urls": ["https://pub-da9bdc63809a483993f5eefb1f01f8ef.r2.dev/87610895_p0_master1200.jpg"]
    }
  ],
  "page": 1,
  "page_size": 20,
  "has_next": false
}
```

## 6. 前端如何呼叫 FastAPI？

建立 `src/frontend/app.js`：

```javascript
// 找到 HTML 中 id 為 check-api 的按鈕
const button = document.querySelector("#check-api");
// 找到用來顯示結果的段落
const result = document.querySelector("#result");

// 使用者按下按鈕時，執行裡面的非同步函式
button.addEventListener("click", async () => {
  // 先顯示等待訊息，讓使用者知道按鈕有作用
  result.textContent = "連線中……";

  try {
    // 向 FastAPI 發送 GET 請求；await 會等候伺服器回覆
    const response = await fetch("http://127.0.0.1:8000/health");

    // 網路有回覆不一定代表成功，例如可能收到 404
    if (!response.ok) {
      throw new Error(`HTTP 錯誤：${response.status}`);
    }

    // 將 JSON 回覆轉成 JavaScript 物件
    const data = await response.json();
    // 把回覆中的 status 值顯示在頁面上
    result.textContent = `後端狀態：${data.status}`;
  } catch (error) {
    // 請求失敗時顯示簡單提示，並在開發者工具記錄細節
    result.textContent = "無法連接後端，請確認 FastAPI 是否已啟動。";
    console.error(error);
  }
});
```

先看整個來回流程：

![按鈕到後端再回到頁面的流程圖](guide-assets/frontend-request-flow.svg)

再把 JavaScript 拆成幾個小步驟：

1. `document.querySelector("#check-api")` 找到 HTML 中 `id` 是 `check-api` 的按鈕。
2. `addEventListener("click", ...)` 表示「使用者按下這個按鈕時，執行裡面的程式」。
3. `fetch(...)` 向 FastAPI 的 `/health` 網址發送請求。這裡沒有指定方法，因此使用 `GET`。
4. `await` 表示等候網路回覆後再繼續執行；網路請求可能需要一些時間。
5. `response.json()` 把後端回傳的 JSON 讀成 JavaScript 可以使用的資料。
6. `result.textContent = ...` 把結果顯示在網頁上。
7. 如果連線失敗，`catch` 會顯示提醒，並把詳細錯誤寫到瀏覽器的開發者工具。

`response.ok` 代表 HTTP 回應狀態是否成功；`response.json()` 會讀取 JSON 回應。

把 `fetch()` 想像成寄信：網址是收件地址，請求是寄出的內容，後端回應則是收到的回信。若後端沒啟動、網址打錯或瀏覽器擋下請求，就不會收到預期的回信。

## 7. 啟動前端和後端

在專案根目錄開啟兩個終端機視窗。

前端和後端是兩個分開執行的程式，所以要各開一個終端機視窗。啟動後不要關閉終端機，否則對應的伺服器就會停止。

第一個終端機啟動 FastAPI：

```bash
# 複製範例設定，並在 .env.local 填入本機 MySQL 連線資料
cp .env.example .env.local
# 載入本機環境變數後啟動 FastAPI
uv run --env-file .env.local fastapi dev src/backend/python/marketplace_api/main.py
```

後端預設網址是 `http://127.0.0.1:8000`。FastAPI 的互動式 API 文件可在以下網址查看：

```text
http://127.0.0.1:8000/docs
```

`8000` 是後端使用的連接埠；`/docs` 是 FastAPI 自動產生的 API 操作說明頁。若這個頁面打不開，先確認後端終端機有沒有錯誤訊息。

第二個終端機啟動前端靜態檔案伺服器：

```bash
# 將 src/frontend 裡的檔案提供在本機 5500 連接埠
uv run python -m http.server 5500 --directory src/frontend
```

在瀏覽器開啟：

```text
http://127.0.0.1:5500
```

按下「測試後端連線」，若頁面顯示 `後端狀態：ok`，代表前端成功收到後端回應。

`5500` 是前端使用的連接埠。請注意，前端和後端網址不同：

- 前端頁面：`http://127.0.0.1:5500`
- 後端 API：`http://127.0.0.1:8000`

使用者開啟前端頁面；前端程式再向後端 API 發請求。

## 8. CORS 是什麼？如何設定？

前端和後端使用不同連接埠（`5500` 和 `8000`），瀏覽器會把它們視為不同來源。瀏覽器的 CORS 安全規則會要求後端明確允許前端來源。

可以把 CORS 想成後端入口的訪客名單：瀏覽器先確認前端網站是否在允許名單中。即使前端和後端都在同一台電腦，只要連接埠不同，瀏覽器仍會把它們視為不同來源。

專案已在 `main.py` 設定 CORS，允許本機的 `localhost:5500` 和 `127.0.0.1:5500`。若使用不同的前端網址，設定 `FRONTEND_ORIGINS` 環境變數，填入網址列上的完整來源；多個來源以逗號分隔。例如：

```text
FRONTEND_ORIGINS=https://your-frontend.example.com
```

只允許實際需要的前端網址，不要設定成允許所有網站。

如果看到瀏覽器主控台出現 CORS 錯誤，可以依序確認：

1. FastAPI 後端是否正在執行。
2. `FRONTEND_ORIGINS` 是否包含瀏覽器網址列中的前端來源。
3. 前端 `fetch()` 使用的後端網址和實際後端網址是否一致。

## 9. HTTP 和 API 基本概念

前端和後端使用 HTTP 請求溝通。常見的 HTTP 方法包括：

- `GET`：取得資料，例如讀取商品列表。
- `POST`：新增資料，例如建立帳號或刊登商品。
- `PUT` / `PATCH`：更新資料。
- `DELETE`：刪除資料。

API 的 URL、HTTP 方法、請求內容和回應格式合在一起，就是前後端需要遵守的介面規格。開始寫畫面前，應先確認後端提供了哪些路由，以及每個路由需要和回傳哪些欄位。可先查看 FastAPI 自動產生的 `/docs`。

例如，`GET /health` 可以理解成「到 `/health` 這個地址詢問狀態」，而 `GET /goods?page=1&page_size=20` 則是「向 `/goods` 取得第一頁、每頁 20 項的商品清單」。`GET` 常用來讀取資料，`POST` 常用來新增資料。

前端和後端約定的資料通常使用 JSON。以下是 JSON 物件的例子：

```json
{
  "username": "student01",
  "email": "student@example.com"
}
```

欄位名稱和格式必須跟後端 API 的要求相同；不能只因為前端表單有某欄位，就假設後端也會接受它。

## 10. 前端與後端的責任

前端可以：

- 顯示商品、表單和操作結果。
- 做基本欄位檢查，例如確認必填欄位不是空白。
- 呼叫 API，並顯示載入中、成功或錯誤狀態。

後端必須負責：

- 驗證所有收到的資料。
- 檢查使用者是否有權限執行操作。
- 存取 MySQL 並保存資料。
- 回傳適當的 HTTP 狀態和錯誤訊息。

前端驗證主要是改善使用體驗，不能取代後端驗證，因為使用者可以繞過前端，直接呼叫 API。

例如前端可以提醒「價格不能是空白」，但後端仍必須自己確認價格是有效數字、商品存在，而且目前登入的使用者有權修改該商品。真正的資料安全和權限判斷一定要放在後端。

## 11. 安全注意事項

- 不要在 HTML、JavaScript 或 Git 中放資料庫帳號、密碼或其他秘密。
- 瀏覽器端的程式碼會傳送到使用者的裝置，因此不能把秘密藏在前端程式裡。
- 不要讓瀏覽器直接連 MySQL；資料庫連線只能由後端處理。
- 不要相信前端傳來的使用者 ID、價格或權限資訊；後端必須自行驗證。
- 密碼不可明文儲存，應由後端使用專門的密碼雜湊方式處理。
- 資料庫連線只從環境變數讀取。本機設定可放在不提交到 Git 的 `.env.local`；Railway 則在服務的 Variables 設定。

## 12. 本專案目前的 API 注意事項

目前後端尚未提供使用者註冊或登入路由。雖然資料庫有 `users` 表，但新增帳號前仍需實作輸入驗證、密碼雜湊和權限處理。

不要從前端直接讀寫使用者資料或將密碼明文儲存。

## 13. 建議學習順序

1. 用 HTML 建立標題、表單、按鈕和商品卡片。
2. 用 CSS 調整版面和手機顯示。
3. 用 JavaScript 讀取表單資料並處理按鈕事件。
4. 用 `fetch()` 呼叫 FastAPI。
5. 練習顯示載入中、成功和錯誤訊息。
6. API 規格確認後，再製作商品列表、註冊、登入和聊天室等功能。

## 14. 遇到問題時先檢查什麼？

### 頁面打不開

- 前端伺服器是否還在執行？
- 網址是否為 `http://127.0.0.1:5500`？
- 啟動前端的指令是否在專案根目錄執行？

### 按鈕按了沒有反應

- `index.html` 是否有 `<script src="app.js"></script>`？
- 按鈕的 `id` 是否為 `check-api`？
- 瀏覽器開發者工具的 Console 是否有紅色錯誤？

### 顯示無法連接後端

- FastAPI 是否已啟動？
- `main.py` 是否已加入 `GET /health`？
- 後端網址是否為 `http://127.0.0.1:8000/health`？
- FastAPI 是否設定允許 `http://127.0.0.1:5500` 的 CORS？

排查時可以先看兩個地方：啟動伺服器的終端機會顯示後端錯誤；瀏覽器開發者工具（通常按 F12 開啟）則會顯示前端和網路請求的錯誤。

## Railway 部署後怎麼使用

在 Railway 開啟 FastAPI 服務的 **Settings → Networking**，確認服務已產生 public domain。把下列網址的 `<你的 API 網域>` 換成 Railway 顯示的網域：

```text
https://<你的 API 網域>/health
https://<你的 API 網域>/docs
https://<你的 API 網域>/health/db
```

`/health` 成功表示 API 正在執行；`/health/db` 回傳 `database: connected` 才表示資料庫連線成功。`/docs` 是互動式介面，可在瀏覽器中按 **Try it out** 呼叫 API。

在 FastAPI 服務的 **Variables** 設定 MySQL 連線。以下假設資料庫服務在 Railway 中的名稱為 `MySQL`；名稱不同時請替換掉參照中的 `MySQL`：

```text
MYSQLHOST=${{MySQL.MYSQLHOST}}
MYSQLPORT=${{MySQL.MYSQLPORT}}
MYSQLUSER=${{MySQL.MYSQLUSER}}
MYSQLPASSWORD=${{MySQL.MYSQLPASSWORD}}
MYSQLDATABASE=${{MySQL.MYSQLDATABASE}}
```

請確認 `MYSQLDATABASE` 指向已執行 `Migration/00_init.sql` 的資料庫。這份 migration 會建立並使用 `marketplace` 資料庫；若資料表是在其他資料庫建立，`MYSQLDATABASE` 也必須改成該資料庫名稱。

若 Railway 沒有自動偵測巢狀的 FastAPI 入口，請在 FastAPI 服務的 **Settings → Deploy → Custom Start Command** 設定：

```bash
uv run fastapi run src/backend/python/marketplace_api/main.py --host 0.0.0.0 --port $PORT
```

若前端部署在其他網域，還要在 FastAPI 服務的 Variables 設定 `FRONTEND_ORIGINS` 為前端完整網址（包含 `https://`）。前端呼叫 API 時使用 public domain；只有 FastAPI 後端連線 MySQL，瀏覽器不可連接資料庫。
