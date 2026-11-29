-- 選用：開發/展示用範例商品。請先註冊並登入至少一個帳號再執行；
-- 商品會掛在 users 表中 id 最小的帳號底下。可重複執行（同名商品不會重複新增）。
-- 不要在正式環境執行。
USE marketplace;

SET @seller = (SELECT MIN(id) FROM users);

INSERT IGNORE INTO tags (name) VALUES
  ('甜甜價'), ('急售'), ('可立即取貨'), ('宿舍退宿'), ('租屋必備'), ('課本');

-- (名稱, 描述, 價格, 數量, 宿舍, 上架幾天前)
INSERT INTO goods (name, seller_id, description, price, quantity, location, created_at)
SELECT d.name, @seller, d.description, d.price, 1, d.location,
       DATE_SUB(NOW(), INTERVAL d.days DAY)
FROM (
  SELECT '國際牌除濕機' AS name, '用了兩年，功能正常，附水箱。' AS description, 500 AS price, '男一舍' AS location, 1 AS days
  UNION ALL SELECT '大同電風扇', '九成新，三段風速，退宿急售。', 150, '男二舍', 5
  UNION ALL SELECT '護眼檯燈', 'LED 護眼，功能正常，可調亮度。', 120, '女三舍', 2
  UNION ALL SELECT '財務管理課本', '財金系用書，有使用痕跡，有少量筆記。', 300, '男三舍', 6
  UNION ALL SELECT 'IKEA 收納櫃', '三層收納，狀況良好，需自行搬運。', 400, '男一舍', 8
  UNION ALL SELECT '吹風機', '功能正常，用了半年。', 200, '女十四舍', 3
  UNION ALL SELECT '小電鍋', '大同小電鍋，八成新，附蒸架。', 350, '女一舍', 4
  UNION ALL SELECT '折疊小桌', '全新未使用，買錯尺寸。', 180, '男五舍', 0
  UNION ALL SELECT '延長線（6 孔）', '功能正常，免費送給學弟妹。', 0, '男四舍', 7
  UNION ALL SELECT '微積分課本', '九成新，附解答本。', 250, '女九舍', 1
) AS d
WHERE @seller IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM goods g WHERE g.seller_id = @seller AND g.name = d.name
  );

INSERT IGNORE INTO goods_tags (good_id, tag_id)
SELECT g.id, t.id
FROM (
  SELECT '國際牌除濕機' AS gname, '甜甜價' AS tname
  UNION ALL SELECT '國際牌除濕機', '租屋必備'
  UNION ALL SELECT '大同電風扇', '急售'
  UNION ALL SELECT '大同電風扇', '可立即取貨'
  UNION ALL SELECT '護眼檯燈', '宿舍退宿'
  UNION ALL SELECT '財務管理課本', '課本'
  UNION ALL SELECT 'IKEA 收納櫃', '急售'
  UNION ALL SELECT 'IKEA 收納櫃', '宿舍退宿'
  UNION ALL SELECT '吹風機', '甜甜價'
  UNION ALL SELECT '小電鍋', '租屋必備'
  UNION ALL SELECT '折疊小桌', '可立即取貨'
  UNION ALL SELECT '延長線（6 孔）', '宿舍退宿'
  UNION ALL SELECT '微積分課本', '課本'
) AS p
JOIN goods g ON g.name = p.gname AND g.seller_id = @seller
JOIN tags t ON t.name = p.tname;
