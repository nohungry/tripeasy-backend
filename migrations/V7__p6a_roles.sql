-- P6a：user.role 只允許五個值（P6a spec §3.1）
DO $$
DECLARE
  bad text;
BEGIN
  SELECT string_agg(format('%L（%s 筆）', role, n), '、' ORDER BY role)
    INTO bad
    FROM (SELECT role, count(*) AS n FROM "user" GROUP BY role) g
   WHERE role IS NULL
      OR role NOT IN ('admin', 'product_manager', 'marketing', 'support', 'User');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'V7：user.role 有不在清單內的值：%（P6a spec §3.1）', bad;
  END IF;
END $$;

ALTER TABLE "user"
  ADD CONSTRAINT user_role_check
  CHECK (role IN ('admin', 'product_manager', 'marketing', 'support', 'User'));
