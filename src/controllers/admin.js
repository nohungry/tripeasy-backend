const resStatus = require('../utils/resStatus');
const { pool } = require('../config/database');
const { CONFLICT } = require('http-status-codes');
const { escapeLike } = require('../utils/sqlText');
const { TradeError, refundOrder, ORDER_STATUS } = require('../utils/trade');

// [GET] 42 : 管理者查看註冊用戶資料（含角色、總數，支援關鍵字與角色篩選）
async function get_userinfo(req, res, next) {
  try {
    const { page, limit, keyword, role } = req.query;
    const kw = keyword ? `%${escapeLike(keyword)}%` : null;

    const { rows } = await pool.query(
      `WITH filtered AS (
         SELECT user_id, name, email, role, created_at
         FROM public."user"
         WHERE ($1::text IS NULL OR name ILIKE $1 ESCAPE '\\' OR email ILIKE $1 ESCAPE '\\')
           AND ($2::text IS NULL OR role = $2)
       )
       SELECT p.*, t.total
       FROM (SELECT count(*)::int AS total FROM filtered) t
       LEFT JOIN LATERAL (
         SELECT * FROM filtered ORDER BY created_at DESC, user_id LIMIT $3 OFFSET $4
       ) p ON TRUE
       ORDER BY p.created_at DESC, p.user_id`,
      [kw, role || null, limit, (page - 1) * limit]
    );

    resStatus({
      res: res,
      status: 200,
      message: '查詢成功',
      dbdata: {
        data: rows.filter((r) => r.user_id !== null).map(({ total, ...row }) => row),
        total: rows[0].total,
      },
    });
  } catch (error) {
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [GET] 43 : 管理者查看註冊用戶詳細資料
async function get_userDetailinfo(req, res, next) {
  try {
    const { lang } = req.query;

    const userRepo = await pool.query(
      'select * from public."user_adminList" WHERE 使用者編號 = $1',
      [req.params.user_id]
    );

    resStatus({
      res: res,
      status: 200,
      message: '查詢成功',
      dbdata: {
        data: userRepo.rows,
      },
    });
  } catch (error) {
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [PATCH] 44 : 管理者修改註冊用戶權限
async function patch_userPurview(req, res, next) {
  try {
    const { user_ids } = req.body;
    // DB 與 authorizeRoles 使用 'admin' / 'User'；API 接受小寫 'user'，寫入前正規化
    const role = req.body.role === 'user' ? 'User' : req.body.role;

    const updatePromises = user_ids.map((user_id) =>
      pool.query('UPDATE public."user" SET role = $1 WHERE user_id = $2', [role, user_id])
    );
    const results = await Promise.all(updatePromises);

    const userRepo = await pool.query(
      'SELECT user_id, name, email FROM public."user" WHERE user_id = ANY($1)',
      [user_ids]
    );

    resStatus({
      res,
      status: 200,
      message: '權限修改成功',
      dbdata: userRepo.rows,
    });
  } catch (error) {
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [GET] 45 : 管理者查找使用者資料
async function get_userSearch(req, res, next) {
  try {
    const { user_id } = req.params;
    const Repo = await pool.query(
      'SELECT user_id, name, email FROM public."user" WHERE user_id = $1 ORDER BY created_at DESC',
      [user_id]
    );

    resStatus({
      res: res,
      status: 200,
      message: '查詢成功',
      dbdata: {
        data: Repo.rows,
      },
    });
  } catch (error) {
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [POST] 53 : 管理者新增異動通知
async function post_Changeinfo(req, res, next) {
  try {
    const { tour_ids, message } = req.body;

    const insertPromises = tour_ids.map((tour_id) => pool.query(
        'INSERT INTO public."notification" (tour_id, type, change_desc) VALUES ($1, $2, $3)',
        [tour_id, "異動", message]
      )
    );
    await Promise.all(insertPromises);

    resStatus({
      res: res,
      status: 200,
      message: '新增成功',
    });
  } catch (error) {
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [GET] 54 : 管理者查看異動通知
async function get_Changeinfo(req, res, next) {
  try {
    const { status, country, region, create_date, keyword, page = 1, limit = 10 } = req.query;

    const conditions = [];
    const values = [];
    let index = 1;
    if (status) {
      conditions.push(`"上下架狀態" = $${index++}`);
      values.push(status);
    }
    if (country) {
      conditions.push(`"所屬國家" = $${index++}`);
      values.push(country);
    }
    if (region) {
      conditions.push(`"所屬地區" = $${index++}`);
      values.push(region);
    }
    if (create_date) {
      conditions.push(`"建立時間" = $${index++}`);
      values.push(create_date);
    }
    if (keyword) {
      conditions.push(`("旅遊名稱" ILIKE $${index} OR "旅遊描述" ILIKE $${index})`);
      values.push(`%${keyword}%`);
      index++;
    }

    // 分頁設定
    const offset = (Number(page) - 1) * Number(limit);
    values.push(limit);
    values.push(offset);

    const whereSQL = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const select = '旅遊編號, 上下架狀態, 通知狀態, 旅遊名稱, 旅遊描述, 所屬國家, 所屬地區, 建立時間, 價錢, "旅遊代表圖 Url"';
  
    const query = `
      SELECT ${select} FROM public."tour_base"
      ${whereSQL}
      ORDER BY "建立時間" DESC
      LIMIT $${index++}
      OFFSET $${index}
    `;
    const repo = await pool.query(query, values);

    resStatus({
      res: res,
      status: 200,
      message: '查詢成功',
      dbdata: repo.rows,
    });
  } catch (error) {
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [PATCH] 55 : 管理者修改異動通知
async function patch_Changeinfo(req, res, next){
  try{
    const { tour_ids, message } = req.body;
    const updatePromises = tour_ids.map((tour_id) => pool.query(
        'UPDATE public."notification" SET change_desc = $1 WHERE tour_id = $2',
        [message, tour_id]
      )
    );
    await Promise.all(updatePromises);

    resStatus({
      res: res,
      status: 200,
      message: '更新成功',
    });
  } catch (error) {
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [DELETE] 56 : 管理者刪除異動通知
async function delete_Changeinfo(req, res, next){
  try {
    const { tour_ids } = req.body;

    const deletePromises = tour_ids.map((tour_id) =>
      pool.query('DELETE FROM public."notification" WHERE tour_id = $1', [tour_id])
    );
    await Promise.all(deletePromises);

    resStatus({
      res: res,
      status: 200,
      message: '刪除成功',
    });
  } catch (error) {
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [GET] 編號 68 : 管理者查看使用者的優惠卷清單
async function get_user_couponList(req, res, next) {
  const { user_id } = req.params;

  try {
    const result = await pool.query(`select * from public."user_couponList" where user_id = $1`, [
      user_id,
    ]);

    if (result.rowCount > 0) {
      resStatus({
        res,
        status: 200,
        message: '查詢成功',
        dbdata: result.rows,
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

// [DELETE] 編號 69 : 管理者刪除優惠卷綁定
async function delete_user_couponAssign(req, res, next) {
  const { user_id } = req.params;
  const { coupon_id } = req.body;

  try {
    const result = await pool.query(
      `delete from public."user_coupon" where user_id = $1 and coupon_id = $2`,
      [user_id, coupon_id]
    );

    if (result.rowCount > 0) {
      resStatus({
        res,
        status: 200,
        message: '解除綁定成功',
      });
    } else {
      resStatus({
        res,
        status: 200,
        message: '解除綁定失敗',
      });
    }
  } catch (error) {
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [POST] 管理者退款
async function post_refundOrder(req, res, next) {
  const { order_id } = req.params;
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const result = await refundOrder(client, order_id);
    await client.query('COMMIT');
    resStatus({
      res,
      status: 200,
      message: '退款成功',
      dbdata: { order_id, payment_status: ORDER_STATUS.REFUNDED, ...result },
    });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (error instanceof TradeError) {
      return resStatus({ res, status: error.status, message: error.message });
    }
    console.error('❌ 退款時錯誤:', error);
    next(error);
  } finally {
    client?.release();
  }
}

module.exports = {
  post_refundOrder,
  get_userinfo,
  get_userDetailinfo,
  patch_userPurview,
  get_userSearch,
  post_Changeinfo,
  get_Changeinfo,
  patch_Changeinfo,
  delete_Changeinfo,
  get_user_couponList,
  delete_user_couponAssign,
};
