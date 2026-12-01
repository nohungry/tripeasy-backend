-- P6a：orders.discount_type 的「無折扣」一律為 NULL（P6a spec §13 第 2 點）
UPDATE orders SET discount_type = NULL WHERE discount_type = 'none';

DO $$
DECLARE
  n integer;
BEGIN
  SELECT count(*) INTO n FROM orders WHERE discount_type = 'none';
  IF n > 0 THEN
    RAISE EXCEPTION 'V8：orders.discount_type 仍有 % 筆 ''none''', n;
  END IF;
END $$;
