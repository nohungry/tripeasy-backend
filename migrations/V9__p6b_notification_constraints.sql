-- P6b：notification 限定 type、同行程同類型唯一（P6b spec §3.1）
DO $$
DECLARE
  bad text;
BEGIN
  SELECT string_agg(format('%s:%s（%s 筆）', tour_id, type, n), '、' ORDER BY tour_id, type)
    INTO bad
    FROM (
      SELECT tour_id, type, count(*) AS n
        FROM notification
       GROUP BY tour_id, type
      HAVING count(*) > 1 OR type IS NULL OR type NOT IN ('促銷', '異動')
    ) g;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'V9：notification 有重複的 (tour_id, type) 或不在清單內的 type：%（P6b spec §3.1）', bad;
  END IF;
END $$;

ALTER TABLE notification
  ADD CONSTRAINT notification_type_check CHECK (type IN ('促銷', '異動'));

ALTER TABLE notification
  ADD CONSTRAINT notification_tour_id_type_key UNIQUE (tour_id, type);
