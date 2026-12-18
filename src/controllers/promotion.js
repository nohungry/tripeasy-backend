const resStatus = require('../utils/resStatus');
const { pool } = require('../config/database');
const { reversePreferenceMap } = require('../utils/Validator/userprofile_Validator');
const { escapeLike } = require('../utils/sqlText');

// 「notification 寫入鎖」：交易內第一句，依 tour_id 遞增對 tour 取 FOR KEY SHARE（與刪除商品的 FOR UPDATE 互斥）。
// 鎖到的列數少於 id 數 → 有行程已不存在。回傳鎖到的列（已去重、由 PG 排序）；缺少時回傳 null 並已 ROLLBACK、回 404。
async function lockTours(client, res, ids) {
  const locked = await client.query(
    'SELECT tour_id FROM public."tour" WHERE tour_id = ANY($1::uuid[]) ORDER BY tour_id FOR KEY SHARE',
    [ids]
  );
  if (locked.rowCount < ids.length) {
    const found = new Set(locked.rows.map((row) => row.tour_id));
    const missing = ids.filter((id) => !found.has(id));
    await client.query('ROLLBACK');
    resStatus({ res, status: 404, message: `查無旅遊項目：${missing.join(', ')}` });
    return null;
  }
  return locked.rows;
}

function uniqueIds(tour_ids) {
  return [...new Set([].concat(tour_ids))];
}

// [GET] 編號 57 : 管理者查看促銷清單
async function get_admin_promotion(req, res, next) {
  try {
    const { page, limit, keyword, country, region, create_date } = req.query;
    const kw = keyword ? `%${escapeLike(keyword)}%` : null;

    const { rows } = await pool.query(
      `WITH filtered AS (
         SELECT tb.*, n.discount::int AS discount_percent
         FROM public."tour_base" tb
         JOIN public."notification" n ON n.tour_id = tb."旅遊編號" AND n.type = '促銷'
         WHERE ($1::text IS NULL OR tb."旅遊名稱" ILIKE $1 ESCAPE '\\')
           AND ($2::text IS NULL OR tb."所屬國家" = $2)
           AND ($3::text IS NULL OR tb."所屬地區" = $3)
           AND ($4::text IS NULL OR (tb."建立時間" AT TIME ZONE 'Asia/Taipei')::date = $4::date)
       )
       SELECT p.*, t.total
       FROM (SELECT count(*)::int AS total FROM filtered) t
       LEFT JOIN LATERAL (
         SELECT * FROM filtered ORDER BY "更新時間" DESC, "旅遊編號" LIMIT $5 OFFSET $6
       ) p ON TRUE
       ORDER BY p."更新時間" DESC, p."旅遊編號"`,
      [kw, country || null, region || null, create_date || null, limit, (page - 1) * limit]
    );

    const data = rows
      .filter((row) => row['旅遊編號'] !== null)
      .map(({ total, ...row }) => {
        // 將偏好分類數字轉換為文字陣列，保留其他欄位，並移除 1/2/3
        const { 偏好分類1, 偏好分類2, 偏好分類3, ...rest } = row;
        const preferences = [
          reversePreferenceMap[偏好分類1],
          reversePreferenceMap[偏好分類2],
          reversePreferenceMap[偏好分類3],
        ];
        return { ...rest, 偏好分類: preferences.filter(Boolean) };
      });

    // [HTTP 200] 呈現數據
    resStatus({
      res,
      status: 200,
      message: '查詢成功',
      dbdata: { data, total: rows[0].total },
    });
  } catch (error) {
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [GET] 管理者挑選行程：全部行程（含下架）與其目前的促銷狀態
async function get_admin_promotionTours(req, res, next) {
  try {
    const { page, limit, keyword } = req.query;
    const kw = keyword ? `%${escapeLike(keyword)}%` : null;

    const { rows } = await pool.query(
      `WITH filtered AS (
         SELECT t.tour_id, t.title, t.status, t.price, t.created_at,
                n.notification_id AS promo_id, n.discount::int AS discount,
                to_char(n.start_date, 'YYYY-MM-DD') AS promo_start,
                to_char(n.end_date, 'YYYY-MM-DD') AS promo_end,
                n.promo_price
         FROM public."tour" t
         LEFT JOIN public."notification" n ON n.tour_id = t.tour_id AND n.type = '促銷'
         WHERE ($1::text IS NULL OR t.title ILIKE $1 ESCAPE '\\')
       )
       SELECT p.*, t.total
       FROM (SELECT count(*)::int AS total FROM filtered) t
       LEFT JOIN LATERAL (
         SELECT * FROM filtered ORDER BY created_at DESC, tour_id LIMIT $2 OFFSET $3
       ) p ON TRUE
       ORDER BY p.created_at DESC, p.tour_id`,
      [kw, limit, (page - 1) * limit]
    );

    const data = rows
      .filter((row) => row.tour_id !== null)
      .map((row) => ({
        tour_id: row.tour_id,
        title: row.title,
        status: row.status,
        price: row.price,
        promotion:
          row.promo_id === null
            ? null
            : {
                start_date: row.promo_start,
                end_date: row.promo_end,
                discount_percent: row.discount,
                promo_price: row.promo_price,
              },
      }));

    resStatus({
      res,
      status: 200,
      message: '查詢成功',
      dbdata: { data, total: rows[0].total },
    });
  } catch (error) {
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [POST] 編號 58 : 管理者新增/修改促銷內容
async function post_admin_promotion(req, res, next) {
  const { tour_ids, discount_percent, start_date, end_date } = req.body;
  const ids = uniqueIds(tour_ids);
  let client;

  try {
    client = await pool.connect();
    await client.query('BEGIN');

    const locked = await lockTours(client, res, ids);
    if (locked === null) return;

    // 只寫 type = '促銷' 的列（ON CONFLICT 對 (tour_id, type)），依 tour_id 遞增逐筆；促銷價在 SQL 計算（.5 進位）
    for (const { tour_id } of locked) {
      await client.query(
        `INSERT INTO public."notification" (tour_id, type, discount, start_date, end_date, promo_price)
         SELECT t.tour_id, '促銷', $2::int, $3::date, $4::date + time '23:59:59', round(t.price::numeric * (100 - $2::int) / 100.0)
         FROM public."tour" t WHERE t.tour_id = $1::uuid
         ON CONFLICT (tour_id, type) DO UPDATE SET
           discount = EXCLUDED.discount,
           start_date = EXCLUDED.start_date,
           end_date = EXCLUDED.end_date,
           promo_price = EXCLUDED.promo_price`,
        [tour_id, discount_percent, start_date, end_date]
      );
    }
    await client.query('COMMIT');

    // [HTTP 200] 呈現數據
    resStatus({ res, status: 200, message: '新增/修改成功' });
  } catch (error) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch (_) { /* 連線已斷，交由 release 處理 */ }
    }
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  } finally {
    if (client) client.release();
  }
}

// [DETELE] 編號 59 : 管理者刪除促銷內容
async function delete_admin_promotion(req, res, next) {
  const ids = uniqueIds(req.body.tour_ids);
  let client;

  try {
    client = await pool.connect();
    await client.query('BEGIN');

    const locked = await lockTours(client, res, ids);
    if (locked === null) return;

    // 只鎖、只刪 type = '促銷' 的列，異動通知不動
    await client.query(
      `SELECT notification_id FROM public."notification"
       WHERE tour_id = ANY($1::uuid[]) AND type = '促銷' ORDER BY tour_id FOR UPDATE`,
      [ids]
    );
    const result = await client.query(
      `DELETE FROM public."notification" WHERE tour_id = ANY($1::uuid[]) AND type = '促銷'`,
      [ids]
    );
    await client.query('COMMIT');

    // [HTTP 200] 呈現資料
    resStatus({ res, status: 200, message: result.rowCount > 0 ? '刪除成功' : '刪除失敗' });
  } catch (error) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch (_) { /* 連線已斷，交由 release 處理 */ }
    }
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  } finally {
    if (client) client.release();
  }
}

module.exports = {
  get_admin_promotion,
  get_admin_promotionTours,
  post_admin_promotion,
  delete_admin_promotion,
};
