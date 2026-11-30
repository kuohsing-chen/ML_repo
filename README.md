# NCU Marketplace：中大校園二手市集

讓中央大學學生買賣二手用品的網站。買家可以用一句話或一張照片找商品，賣家拍照或說一句話就能產生上架草稿，退宿時可以用房間照片盤點可轉售的物品。AI 功能使用 Azure OpenAI（`gpt-5-mini`）。

## AI 功能展示

AI 是選用功能：登入並勾選同意後，文字或圖片才會送到 AI 服務。

以下畫面取自 2026-11-30 的本機測試環境，使用測試帳號與測試商品。

### 1. 用口語描述需求

搜尋文字：「宿舍好潮濕，預算大概三百，有什麼可以解決的嗎」

| 未使用 AI（規則式） | 使用 AI |
|---|---|
| ![規則式搜尋找不到商品](docs/showcase/images/search-rules.png) | ![AI 搜尋找到除濕盒](docs/showcase/images/search-ai.png) |

- 規則式搜尋把句子拆成「宿舍好潮濕」「有什麼」「解決」，找不到商品。
- AI 理解成「預算 300 元內的除濕用品」，並聯想除濕盒、乾燥劑等相近詞，找到「除濕盒三入組」。

### 2. 拍一張照片就能上架

賣家只上傳這張照片，沒有輸入任何文字：

<img src="docs/showcase/images/sample-mop.png" alt="靠在牆角的紫色旋轉拖把與脫水桶" width="320">

AI 產生的名稱與描述：

> **旋轉拖把與桶組 (紫色)**
> 紫色旋轉拖把與搭配桶組，含拖把桿與脫水桶，適合平常地面濕拖使用。照片可見使用痕跡與桶內水漬，整體結構看起來完整，方便宿舍或小家庭清潔。

<img src="docs/showcase/images/listing-from-photo.png" alt="AI 依照片填好刊登表單" width="600">

- AI 同時列出需要賣家補充的問題，例如脫水功能是否正常、是否包含替換拖把頭。
- 照片會自動帶到刊登表單，賣家確認內容、定價並選擇面交地點後即可刊登。

### 3. 說一句話就能上架

輸入：「大同電鍋用了兩年，功能正常，鍋蓋有一點刮痕，想賣500元，這週要退宿」

<img src="docs/showcase/images/listing-from-text.png" alt="AI 依文字填好刊登表單" width="600">

系統從一句話整理出商品名稱、描述、售價與標籤（急售、宿舍退宿、租屋必備等）。建議售價由系統的價目表估算，不是 AI 估價；價目表沒有的類別（例如拖把）請賣家自行定價。

### 4. 用照片找相似商品

上傳同一張拖把照片，AI 辨識出「紫色旋轉拖把」，找到測試資料中的拖把商品。

<img src="docs/showcase/images/search-by-photo.png" alt="用拖把照片找到拖把" width="600">

### 5. 退宿盤點

在刊登頁拍一張房間照片，AI 列出最多 10 件可能轉售的物品。價目表有收錄的類別會顯示估算金額與合計；賣家逐件帶到刊登表單，確認售價、單獨拍照後上架。房間照片不會公開。

AI 可能漏掉或認錯物品，估價沒有考慮型號與實際狀況，需要賣家確認。

### 負責任地使用 AI

| 項目 | 做法 |
|---|---|
| 同意 | 勾選同意後才送出文字或圖片 |
| 人工確認 | AI 只產生草稿，賣家確認後才刊登 |
| 存取控制 | 登入後才能使用 AI，每人每分鐘預設最多 10 次 |
| 服務故障 | 文字搜尋與文字上架改用規則式流程並告知使用者，圖片功能顯示錯誤訊息 |
| 照片隱私 | 照片公開或送到 AI 服務前，移除拍攝位置等中繼資料 |

### 回應時間

少量測試的結果，會隨網路與服務狀況改變。

| 功能 | 秒數 |
|---|---|
| 口語搜尋 | 約 4–5 |
| 文字產生草稿 | 約 5–6 |
| 照片產生草稿 | 約 8–10 |
| 圖片搜尋 | 約 7.5–8.5 |

### AI 目前的限制

- AI 描述可能寫出照片或輸入中沒有的細節，刊登前需要賣家確認。
- 範例照片拖把轉盤上的品牌字樣沒有被辨識出來。
- 同一張照片多次辨識，類別名稱與狀況描述可能不同。
- 價目表只收錄部分類別，其他商品沒有建議售價。
- AI 每次回傳的搜尋詞寫法不同，圖片搜尋結果可能不一致，少數情況會找不到商品。
- 以上是個別範例，尚未做大量樣本的準確率評估。

## 其他功能

| 對象 | 功能 |
|---|---|
| 帳號 | 註冊、以帳號或 Email 登入、更換頭像 |
| 買家 | 中文智慧搜尋、語音輸入（需瀏覽器支援）、宿舍距離與價格排序、「甜甜價／急售／可立即取貨」篩選、推薦原因說明 |
| 買家 | 收藏、聯絡賣家、建立與取消交易 |
| 賣家 | 刊登商品與圖片、管理上下架與售價、降價建議、切換急售標籤 |
| 賣家 | 循環件數與估算減碳量（每件減碳量為暫定假設值） |

交易功能只管理訂單狀態與庫存，**沒有串接付款**。

## 系統架構

```mermaid
flowchart LR
  A["瀏覽器<br>HTML / CSS / JavaScript"] -->|HTTPS| B["FastAPI 後端<br>Railway"]
  B --> C[("MySQL<br>Railway")]
  B --> D["Cloudflare R2<br>商品圖與頭像"]
  B -->|使用者同意後| E["Azure OpenAI<br>gpt-5-mini"]
```

後端部署在 Railway。前端目前沒有部署，需要在自己的電腦上執行。

## 在本機執行

### 只開前端（連線到已部署的後端）

需要 Python 3。在專案根目錄執行：

```bash
python3 -m http.server 5500 --bind 127.0.0.1 --directory src/frontend
```

開啟 `http://localhost:5500`。

> 這個模式使用正式環境的資料，註冊、刊登和交易都會寫入正式資料庫。

### 同時在本機執行後端

需要 Python 3.14 以上、[`uv`](https://docs.astral.sh/uv/) 和 MySQL。

1. 複製環境變數範例，填入資料庫設定與至少 32 個字元的隨機 `AUTH_TOKEN_SECRET`：

   ```bash
   cp .env.example .env.local
   ```

2. 依序套用 [`Migration/`](Migration/) 的 `00`、`02`、`03`、`05`（`04` 是選用的展示資料），指令見[後端文件](src/backend/README.md#團隊成員的資料庫設定)。
3. 啟動後端：

   ```bash
   uv run --env-file .env.local fastapi dev src/backend/python/marketplace_api/main.py
   ```

4. 依上一節啟動前端，在搜尋頁下方的「API 連線設定」把位址改成 `http://127.0.0.1:8000`。

AI 功能需要另外設定 `OPENAI_API_KEY`、`OPENAI_BASE_URL` 和 `OPENAI_MODEL`；沒有設定時，規則式搜尋與文字上架仍可使用。圖片上傳需要 Cloudflare R2 設定。`.env.local` 含有密鑰，不可提交到 Git。

## 測試

```bash
PYTHONPATH=src/backend/python uv run python -m unittest discover -s tests -v
```

目前有 118 項自動測試，使用 mock，不需要資料庫或任何密鑰。GitHub Actions 會在每個 pull request 和推送到 `main` 時執行。

## 專案目錄

| 路徑 | 內容 |
|---|---|
| `src/backend/python/marketplace_api/` | FastAPI 路由、智慧搜尋、賣家工具、AI 呼叫與次數限制 |
| `src/frontend/` | 網頁前端 |
| `Migration/` | 資料庫 schema 與 migration |
| `tests/` | 自動測試 |
| `docs/showcase/images/` | 本頁使用的展示畫面 |

## 文件

- [後端文件](src/backend/README.md)：API 路由、環境設定、資料庫 migration
- [前端文件](src/frontend/README.md)：API 串接規格與樣式結構
- [前端入門教學](guide.md)
