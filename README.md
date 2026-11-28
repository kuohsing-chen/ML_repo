# SmartDorm 宿舍二手交易平台

宿舍搬遷與資源循環智慧助理 —— 校園二手交易網站。

技術：Node.js (Express) ＋ MySQL 8 ＋ 純 HTML / CSS / JavaScript（不需要打包工具）。

目前已完成：**買家端的智慧搜尋與結果排序**（`/search.html`）。上架、商品詳細頁、留言由其他組員完成後加入。

## 第一次啟動

需要先安裝：**Node.js 20+**、**Docker Desktop**、**Git**。

```bash
# 1. 啟動資料庫（第一次會自動建立資料表、測試帳號與 28 件範例商品）
docker compose up -d

# 2. 安裝並啟動後端
cd server
cp .env.example .env        # Windows PowerShell 用： copy .env.example .env
npm install
npm run dev
```

打開瀏覽器：<http://localhost:3000/search.html>

試試看：「有沒有 300 元以下的除濕機或電風扇？」、「快考試了，有沒有財金系財務管理課本？」、「免費」。

> 手機測試：手機和電腦連同一個 Wi-Fi，手機瀏覽器開 `http://電腦的區網IP:3000/search.html`。
> 手機上的語音搜尋可能需要 HTTPS；電腦 Chrome 開 localhost 則可以。

## 自動測試

```bash
cd server
npm test        # 不需要資料庫，驗證解析與排序邏輯
```

## 資料夾說明

```
db/                 資料庫建表與測試資料（docker 第一次啟動時依檔名順序執行）
  00_init.sql         資料表（團隊共用，改動前請先討論）
  01_seed_dev.sql     開發用測試帳號
  02_seed_goods.sql   28 件範例商品（測搜尋用；上架功能完成後可以刪掉這個檔案）
server/src/
  index.js          伺服器進入點，各功能路由在這裡掛上
  db.js, auth.js    共用資料庫連線、目前登入使用者（登入功能完成前的暫代版本）
  routes/search.js  搜尋 API
  search/           搜尋核心：config.js（可調參數）、intent.js（意圖理解）、rank.js（比對與排序）
public/             前端頁面（直接用網址存取）
  css/common.css    共用設計變數（最後統一美術用）
docs/               說明文件
```

## 常用指令

```bash
docker compose up -d         # 啟動資料庫
docker compose down          # 關閉資料庫（資料保留）
docker compose down -v       # 關閉並「清空」資料庫（改了 db/*.sql 後要重建就用這個）
npm run dev                  # 啟動後端（改程式會自動重啟）
```

## 選用：AI 智慧理解與圖片搜尋（gpt-4o-mini）

在 `server/.env` 填入 `OPENAI_API_KEY=你的金鑰`，重啟後：文字搜尋會用 AI 理解口語需求並補充相近詞，搜尋框旁會出現 📷 圖片搜尋。
沒有金鑰時一切照常運作（改用規則解析）。**金鑰絕對不要上傳到 GitHub**（`.env` 已被 `.gitignore` 排除）。

## 文件

- [搜尋與排序說明](docs/搜尋與排序說明.md)（含 API、權重調整、與其他組員的資料約定）
- [GitHub 教學](docs/GitHub教學.md)
