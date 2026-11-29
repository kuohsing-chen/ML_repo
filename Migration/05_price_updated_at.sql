-- 記錄賣家上次調價時間，讓降價建議在調價後重新起算。
USE marketplace;

ALTER TABLE goods
    ADD COLUMN price_updated_at TIMESTAMP NULL DEFAULT NULL AFTER price;
