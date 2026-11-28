# ML_repo

校園二手商品 Marketplace，使用者可以刊登商品、搜尋與收藏商品、聯絡賣家並建立交易。

## 主要功能

- 使用者註冊與登入
- 商品刊登、瀏覽、搜尋與篩選
- 買家自然語言智慧搜尋、語音搜尋與推薦排序
- 商品收藏及瀏覽紀錄
- 買賣家對話與訊息
- 交易建立、庫存保留、取消與完成

## 專案狀態

- Python/FastAPI 後端 API 與 MySQL 資料庫功能已實作。
- `src/frontend/` 提供本機 API 測試頁與買家智慧搜尋頁。
- 交易目前處理狀態與庫存，尚未串接付款。

## 技術

- 後端：Python、FastAPI
- 資料庫：MySQL
- 部署：Railway

詳細 API、環境設定、資料庫 migration 與測試方式請見 [`src/backend/README.md`](src/backend/README.md)。正式前端的 API 串接規格請見 [`src/frontend/README.md`](src/frontend/README.md)；前端入門教學請見 [`guide.md`](guide.md)。
