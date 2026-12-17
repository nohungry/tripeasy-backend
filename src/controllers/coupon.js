const resStatus = require('../utils/resStatus');
const { pool } = require('../config/database');

// [POST] 編號 61 : 管理者新增優惠卷
async function post_admin_coupon(req, res, next) {
  const { coupon, end_date, discount_amount, description } = req.body;

  try {
    const result = await pool.query(
      `INSERT INTO public."coupon" (code, discount, description, expire_date)
        VALUES ($1, $2, $3, $4::date + time '23:59:59')`,
      [coupon, discount_amount, description, end_date]
    );

    if (result.rowCount > 0) {
      resStatus({
        res,
        status: 201,
        message: '新增成功',
      });
    } else {
      resStatus({
        res,
        status: 201,
        message: '新增失敗',
      });
    }
  } catch (error) {
    // [HTTP 409] 優惠券代碼重複：middleware 預檢之後才被其他請求搶先寫入（唯一約束 coupon_code_key）
    if (error.code === '23505' && error.constraint === 'coupon_code_key') {
      resStatus({
        res,
        status: 409,
        message: '優惠券代碼重複',
      });
      return;
    }
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [GET] 編號 62 : 管理者查看優惠卷清單
async function get_admin_coupon(req, res, next) {
  const { coupon, page, limit } = req.query;

  try {
    const { rows } = await pool.query(
      `WITH filtered AS (
         SELECT c.coupon_id, c.code, c.discount, c.description, c.expire_date, c.created_at
         FROM public."coupon" c
         WHERE ($1::text IS NULL OR c.code = $1::text)
       )
       SELECT p.*, t.total
       FROM (SELECT count(*)::int AS total FROM filtered) t
       LEFT JOIN LATERAL (
         SELECT * FROM filtered ORDER BY created_at DESC, coupon_id LIMIT $2 OFFSET $3
       ) p ON TRUE
       ORDER BY p.created_at DESC, p.coupon_id`,
      [coupon || null, limit, (page - 1) * limit]
    );

    const data = rows.filter((row) => row.coupon_id !== null).map(({ total, ...row }) => row);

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

// [GET] 編號 63 : 管理者查看優惠卷細項
async function get_admin_couponDetails(req, res, next) {
  const { coupon_id } = req.params;

  try {
    const result = await pool.query(`select * from coupon c where coupon_id = $1`, [coupon_id]);

    if (result.rowCount > 0) {
      resStatus({
        res,
        status: 200,
        message: '查詢成功',
        dbdata: result.rows[0],
      });
    } else {
      resStatus({
        res,
        status: 200,
        message: '查無此資料',
      });
    }
  } catch (error) {
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

const AMOUNT_BLOCKED = '此優惠券已有會員套用或使用，不能修改折抵金額；請先取消使用此券的未付款訂單';
const DELETE_BLOCKED = '優惠券已綁定會員，不能刪除；若要停止使用，請改用「改期限」讓它失效';

// 單一 id 或陣列 → 去重後的陣列（middleware 已把驗證後的小寫值寫回 req.body）
function uniqueIds(ids) {
  return [...new Set(Array.isArray(ids) ? ids : [ids])];
}

// 交易內的錯誤路徑一律先 ROLLBACK；連線已斷時交由 release 處理
async function rollbackQuietly(client) {
  if (!client) return;
  try {
    await client.query('ROLLBACK');
  } catch (_) {
    /* 連線已斷 */
  }
}

// 依 coupon_id 遞增對一批券取 FOR UPDATE；筆數不足（檢查之後被刪）→ ROLLBACK、404，回傳 null
async function lockCoupons(client, res, ids) {
  const { rows } = await client.query(
    `SELECT coupon_id FROM public."coupon" WHERE coupon_id = ANY($1::uuid[]) ORDER BY coupon_id FOR UPDATE`,
    [ids]
  );
  if (rows.length < ids.length) {
    const found = new Set(rows.map((row) => row.coupon_id));
    await rollbackQuietly(client);
    resStatus({
      res,
      status: 404,
      message: `查無以下優惠卷: ${ids.filter((id) => !found.has(id)).join(', ')}`,
    });
    return null;
  }
  return rows;
}

// [PATCH] 編號 64 : 管理者修改優惠卷細項
// 交易：券 FOR UPDATE →（金額有送且與現值不同時）該券全部 user_coupon FOR UPDATE，已保留(-1)或已使用(1)的綁定存在則 409 → 只 UPDATE 有送的欄位
async function patch_admin_couponDetails(req, res, next) {
  const { coupon_id } = req.params;
  const { coupon, end_date, discount_amount, description } = req.body;
  let client;

  try {
    client = await pool.connect();
    await client.query('BEGIN');

    const locked = await client.query(
      `SELECT discount FROM public."coupon" WHERE coupon_id = $1 FOR UPDATE`,
      [coupon_id]
    );
    // [HTTP 404] 查無此優惠卷（middleware 檢查之後被刪除）
    if (locked.rowCount === 0) {
      await rollbackQuietly(client);
      resStatus({ res, status: 404, message: '查無此優惠卷' });
      return;
    }

    // 金額與現值相同不算修改（表單會把沒改的金額一起送出）
    if (discount_amount !== undefined && Number(discount_amount) !== locked.rows[0].discount) {
      const bound = await client.query(
        `SELECT user_coupon_id, status FROM public."user_coupon" WHERE coupon_id = $1 ORDER BY user_coupon_id FOR UPDATE`,
        [coupon_id]
      );
      // [HTTP 409] 已有會員保留（-1）或使用（1）此券
      if (bound.rows.some((row) => row.status === -1 || row.status === 1)) {
        await rollbackQuietly(client);
        resStatus({ res, status: 409, message: AMOUNT_BLOCKED });
        return;
      }
    }

    // [HTTP 409] 優惠券代碼與其他券重複
    if (coupon !== undefined) {
      const taken = await client.query(
        `SELECT 1 FROM public."coupon" WHERE code = $1 AND coupon_id <> $2`,
        [coupon, coupon_id]
      );
      if (taken.rowCount > 0) {
        await rollbackQuietly(client);
        resStatus({ res, status: 409, message: '優惠券代碼重複' });
        return;
      }
    }

    // 只更新有送的欄位
    const sets = [];
    const params = [];
    const add = (column, value, cast = '') => {
      params.push(value);
      sets.push(`${column} = $${params.length}${cast}`);
    };
    if (coupon !== undefined) add('code', coupon);
    if (discount_amount !== undefined) add('discount', discount_amount);
    if (description !== undefined) add('description', description);
    if (end_date !== undefined) add('expire_date', end_date, `::date + time '23:59:59'`);
    params.push(coupon_id);

    const result = await client.query(
      `UPDATE public."coupon" SET ${sets.join(', ')} WHERE coupon_id = $${params.length}`,
      params
    );
    await client.query('COMMIT');

    resStatus({
      res,
      status: 200,
      message: result.rowCount > 0 ? '修改成功' : '修改失敗',
    });
  } catch (error) {
    await rollbackQuietly(client);
    // [HTTP 409] 優惠券代碼重複：交易內預檢之後才被其他請求搶先寫入（唯一約束 coupon_code_key）
    if (error.code === '23505' && error.constraint === 'coupon_code_key') {
      resStatus({ res, status: 409, message: '優惠券代碼重複' });
      return;
    }
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  } finally {
    if (client) client.release();
  }
}

// [PATCH] 編號 65 : 管理者修改優惠卷結束期限
// 交易：依 coupon_id 遞增對這批券 FOR UPDATE，之後只 UPDATE 同批列；到期日存當天 23:59:59（與 POST 一致）
async function patch_admin_couponExpiry(req, res, next) {
  const { coupon_ids, end_date } = req.body;
  const ids = uniqueIds(coupon_ids);
  let client;

  try {
    client = await pool.connect();
    await client.query('BEGIN');

    if ((await lockCoupons(client, res, ids)) === null) return;

    const result = await client.query(
      `UPDATE public."coupon" SET expire_date = $1::date + time '23:59:59' WHERE coupon_id = ANY($2::uuid[])`,
      [end_date, ids]
    );
    await client.query('COMMIT');

    resStatus({
      res,
      status: 200,
      message: result.rowCount > 0 ? '修改成功' : '修改失敗',
    });
  } catch (error) {
    await rollbackQuietly(client);
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  } finally {
    if (client) client.release();
  }
}

// [DETELE] 編號 66 : 管理者刪除優惠卷
// 交易：依 coupon_id 遞增對這批券 FOR UPDATE → 任一張已有 user_coupon 綁定就整批不刪（409，列出被擋的券）→ DELETE
async function delete_admin_coupon(req, res, next) {
  const { coupon_ids } = req.body;
  const ids = uniqueIds(coupon_ids);
  let client;

  try {
    client = await pool.connect();
    await client.query('BEGIN');

    if ((await lockCoupons(client, res, ids)) === null) return;

    const bound = await client.query(
      `SELECT DISTINCT coupon_id FROM public."user_coupon" WHERE coupon_id = ANY($1::uuid[]) ORDER BY coupon_id`,
      [ids]
    );
    // [HTTP 409] 已綁定會員的券不能刪
    if (bound.rowCount > 0) {
      await rollbackQuietly(client);
      resStatus({
        res,
        status: 409,
        message: DELETE_BLOCKED,
        dbdata: { blocked: bound.rows.map((row) => row.coupon_id).sort() },
      });
      return;
    }

    const result = await client.query(
      `DELETE FROM public."coupon" WHERE coupon_id = ANY($1::uuid[])`,
      [ids]
    );
    await client.query('COMMIT');

    resStatus({
      res,
      status: 200,
      message: result.rowCount > 0 ? '刪除成功' : '刪除失敗',
    });
  } catch (error) {
    await rollbackQuietly(client);
    // [HTTP 409] 防禦：鎖住券之後不該撞外鍵
    if (error.code === '23503') {
      console.error('❌ 刪除優惠券撞外鍵（防禦分支）:', error.constraint);
      resStatus({ res, status: 409, message: DELETE_BLOCKED });
      return;
    }
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  } finally {
    if (client) client.release();
  }
}

// [POST] 編號 67 : 管理者綁定優惠卷
// 交易：user_ids（已由 validator 保證不重複）排序後單句多列 INSERT，使 FK 檢查對 user 取 KEY SHARE 的順序固定
async function post_admin_assigncoupon(req, res, next) {
  const { coupon, user_ids } = req.body;
  const userIdList = uniqueIds(user_ids)
    .map((id) => id.toLowerCase())
    .sort();
  let client;

  try {
    client = await pool.connect();
    await client.query('BEGIN');

    const couponResult = await client.query(
      `SELECT coupon_id FROM public."coupon" WHERE code = $1`,
      [coupon]
    );
    const couponId = couponResult.rows[0]?.coupon_id;
    // [HTTP 404] 查無此優惠卷（middleware 檢查之後被刪除）
    if (couponId === undefined) {
      await rollbackQuietly(client);
      resStatus({ res, status: 404, message: '查無此優惠卷' });
      return;
    }

    // 產生安全參數化陣列
    const values = [];
    const params = [];

    userIdList.forEach((user_id, index) => {
      values.push(`($${index * 3 + 1}, $${index * 3 + 2}, $${index * 3 + 3})`);
      params.push(user_id, couponId, 0);
    });
    const insertSql = `INSERT INTO public."user_coupon" (user_id, coupon_id, status) VALUES ${values.join(',')}`;

    const result = await client.query(insertSql, params);
    await client.query('COMMIT');

    resStatus({
      res,
      status: 201,
      message: `成功綁定 ${result.rowCount} 位使用者`,
    });
  } catch (error) {
    await rollbackQuietly(client);
    // [HTTP 409] middleware 預檢之後才被其他請求搶先綁定（唯一約束 user_id, coupon_id）
    if (error.code === '23505') {
      resStatus({ res, status: 409, message: '部分會員已綁定此優惠券' });
      return;
    }
    // [HTTP 404] 券在檢查之後被刪除
    if (error.code === '23503' && error.constraint === 'user_coupon_coupon_id_fkey') {
      resStatus({ res, status: 404, message: '查無此優惠卷' });
      return;
    }
    // [HTTP 404] 會員在檢查之後被刪除（不列編號）
    if (error.code === '23503' && error.constraint === 'user_coupon_user_id_fkey') {
      resStatus({ res, status: 404, message: '查無部分會員' });
      return;
    }
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  } finally {
    if (client) client.release();
  }
}

module.exports = {
  post_admin_coupon,
  get_admin_coupon,
  get_admin_couponDetails,
  patch_admin_couponDetails,
  patch_admin_couponExpiry,
  delete_admin_coupon,
  post_admin_assigncoupon,
};
