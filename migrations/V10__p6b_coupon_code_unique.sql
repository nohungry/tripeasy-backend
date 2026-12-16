-- P6b：優惠券代碼唯一（P6b spec §4.1）
DO $$
DECLARE
  dup text;
  bad text;
BEGIN
  SELECT string_agg(format('%s（%s 筆）', code, n), '、' ORDER BY code)
    INTO dup
    FROM (
      SELECT code, count(*) AS n
        FROM coupon
       GROUP BY code
      HAVING count(*) > 1
    ) g;
  IF dup IS NOT NULL THEN
    RAISE EXCEPTION 'V10：coupon.code 有重複：%（P6b spec §4.1）', dup;
  END IF;

  -- 不符 6 碼大寫英數的代碼只列出、不中止（既有資料不自動修正）
  SELECT string_agg(code, '、' ORDER BY code)
    INTO bad
    FROM coupon
   WHERE code !~ '^[A-Z0-9]{6}$';
  IF bad IS NOT NULL THEN
    RAISE NOTICE 'V10：coupon.code 不符 6 碼大寫英數：%', bad;
  END IF;
END $$;

ALTER TABLE coupon
  ADD CONSTRAINT coupon_code_key UNIQUE (code);
