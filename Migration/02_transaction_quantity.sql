USE marketplace;

ALTER TABLE transactions
    ADD COLUMN quantity INT NOT NULL DEFAULT 1 AFTER buyer_id;
