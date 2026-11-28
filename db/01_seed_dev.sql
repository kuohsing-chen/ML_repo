-- 開發用種子資料（只在第一次建立資料庫時執行）
-- 注意：正式的使用者由「註冊」功能建立，這裡的帳號只是讓上架功能能先測試。
USE marketplace;

INSERT IGNORE INTO users (id, student_id, college, grade, username, password_hash, email)
VALUES (1, 'B12345678', '管理學院', '大二', 'dev_seller', 'not-a-real-hash', 'dev_seller@example.com'),
       (2, 'B87654321', '電機學院', '大三', 'dev_buyer',  'not-a-real-hash', 'dev_buyer@example.com');

INSERT IGNORE INTO tags (name) VALUES ('宿舍退宿'), ('租屋必備'), ('甜甜價'), ('可立即取貨'), ('學長姐推薦'), ('九成新');
