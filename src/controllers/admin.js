const resStatus = require('../utils/resStatus');
const { pool } = require('../config/database');
const { CONFLICT } = require('http-status-codes');
const { escapeLike } = require('../utils/sqlText');
const {
  TradeError,
  refundOrder,
  cancelOrder,
  ORDER_STATUS,
  computePayable,
  orderDeadlineSql,
  orderTimeoutMinutes,
  paymentInProgressSql,
  tradeLimitSeconds,
} = require('../utils/trade');
const { orderColumns, baseFields, orderItems, orderPayments } = require('../utils/orderRead');
const { paymentResultLabel } = require('../utils/orderStatus');
const { changeRoles } = require('../utils/roles');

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

// [PATCH] 44 : 管理者修改註冊用戶權限（單一交易；不能改自己、鎖內確認操作者仍是 admin）
async function patch_userPurview(req, res, next) {
  const { user_ids, role } = req.body;
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const rows = await changeRoles(client, req.user.id, user_ids, role);
    await client.query('COMMIT');

    resStatus({
      res,
      status: 200,
      message: '權限修改成功',
      dbdata: rows,
    });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (error instanceof TradeError) {
      return resStatus({ res, status: error.status, message: error.message });
    }
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  } finally {
    client?.release();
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

// 「notification 寫入鎖」：交易內第一句，依 tour_id 遞增對 tour 取 FOR KEY SHARE（與刪除商品的 FOR UPDATE 互斥）。
// 鎖到的列數少於 id 數 → 有行程已不存在，ROLLBACK 後回 404 並回傳 null。
async function lockChangeTours(client, res, ids) {
  const locked = await client.query(
    'SELECT tour_id FROM public."tour" WHERE tour_id = ANY($1::uuid[]) ORDER BY tour_id FOR KEY SHARE',
    [ids]
  );
  if (locked.rowCount < ids.length) {
    await client.query('ROLLBACK');
    resStatus({ res, status: 404, message: '查無此項目' });
    return null;
  }
  return locked.rows;
}

// 去重（validator 已轉小寫），再依 tour_id 遞增處理
function uniqueTourIds(tour_ids) {
  return [...new Set(tour_ids)].sort();
}

// 交易內的共用外殼：BEGIN → work(client)；work 自己負責 COMMIT，或在回 404／409 前自己 ROLLBACK 後直接 return（此時外殼什麼都不做）。
// work 丟出錯誤時：ROLLBACK（包 try/catch）→ onError 回傳 true 表示已回應（例如 23505 → 409），否則交給 next(error)；最後一律釋放連線
async function inChangeTransaction(res, next, work, onError) {
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await work(client);
  } catch (error) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch (_) { /* 連線已斷，交由 release 處理 */ }
    }
    if (onError && onError(error)) return;
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  } finally {
    if (client) client.release();
  }
}

// [POST] 53 : 管理者新增異動通知
async function post_Changeinfo(req, res, next) {
  const ids = uniqueTourIds(req.body.tour_ids);
  const { message } = req.body;

  await inChangeTransaction(
    res,
    next,
    async (client) => {
      const locked = await lockChangeTours(client, res, ids);
      if (locked === null) return;

      // [409] 這批行程已有異動通知（促銷不擋）；整批不寫
      const existing = await client.query(
        `SELECT 1 FROM public."notification" WHERE tour_id = ANY($1::uuid[]) AND type = '異動' LIMIT 1`,
        [ids]
      );
      if (existing.rowCount > 0) {
        await client.query('ROLLBACK');
        resStatus({ res, status: 409, message: '已存在異動通知' });
        return;
      }

      // 依 tour_id 遞增逐筆 INSERT（只寫 type = '異動'）
      for (const { tour_id } of locked) {
        await client.query(
          'INSERT INTO public."notification" (tour_id, type, change_desc) VALUES ($1, $2, $3)',
          [tour_id, '異動', message]
        );
      }
      await client.query('COMMIT');

      resStatus({ res, status: 200, message: '新增成功' });
    },
    (error) => {
      // 並行的另一個交易先寫入同一 (tour_id, '異動')：唯一約束 23505 → 409
      if (error && error.code === '23505') {
        resStatus({ res, status: 409, message: '已存在異動通知' });
        return true;
      }
      return false;
    }
  );
}

// [GET] 54 : 管理者查看異動通知
async function get_Changeinfo(req, res, next) {
  try {
    const { status, country, region, keyword, has_change, page, limit } = req.query;
    const kw = keyword ? `%${escapeLike(keyword)}%` : null;

    const { rows } = await pool.query(
      `WITH filtered AS (
         SELECT tb."旅遊編號", tb."上下架狀態", tb."通知狀態", tb."旅遊名稱", tb."旅遊描述", tb."所屬國家", tb."所屬地區",
                tb."建立時間", tb."價錢", tb."旅遊代表圖 Url", tb."異動通知內容"
         FROM public."tour_base" tb
         WHERE ($1::int IS NULL OR tb."上下架狀態" = $1::int)
           AND ($2::text IS NULL OR tb."所屬國家" = $2::text)
           AND ($3::text IS NULL OR tb."所屬地區" = $3::text)
           AND ($4::text IS NULL OR tb."旅遊名稱" ILIKE $4::text ESCAPE '\\' OR tb."旅遊描述" ILIKE $4::text ESCAPE '\\')
           AND ($5::boolean IS NULL OR EXISTS (
                 SELECT 1 FROM public."notification" n WHERE n.tour_id = tb."旅遊編號" AND n.type = '異動'
               ) = $5::boolean)
       )
       SELECT p.*, t.total
       FROM (SELECT count(*)::int AS total FROM filtered) t
       LEFT JOIN LATERAL (
         SELECT * FROM filtered ORDER BY "建立時間" DESC, "旅遊編號" LIMIT $6 OFFSET $7
       ) p ON TRUE
       ORDER BY p."建立時間" DESC, p."旅遊編號"`,
      [status || null, country || null, region || null, kw, has_change === undefined ? null : has_change, limit, (page - 1) * limit]
    );

    const data = rows.filter((row) => row['旅遊編號'] !== null).map(({ total, ...row }) => row);

    resStatus({
      res: res,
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

// 改／刪共用：鎖行程 → 鎖 type = '異動' 的列（少於行程數 → 404）→ 執行 apply
async function changeWriteTransaction(req, res, next, apply) {
  const ids = uniqueTourIds(req.body.tour_ids);

  await inChangeTransaction(res, next, async (client) => {
    const locked = await lockChangeTours(client, res, ids);
    if (locked === null) return;

    const rows = await client.query(
      `SELECT notification_id FROM public."notification"
       WHERE tour_id = ANY($1::uuid[]) AND type = '異動' ORDER BY tour_id FOR UPDATE`,
      [ids]
    );
    if (rows.rowCount < ids.length) {
      await client.query('ROLLBACK');
      resStatus({ res, status: 404, message: '查無此項目' });
      return;
    }

    const message = await apply(client, ids);
    await client.query('COMMIT');
    resStatus({ res, status: 200, message });
  });
}

// [PATCH] 55 : 管理者修改異動通知
async function patch_Changeinfo(req, res, next) {
  const { message } = req.body;
  await changeWriteTransaction(req, res, next, async (client, ids) => {
    await client.query(
      `UPDATE public."notification" SET change_desc = $1 WHERE tour_id = ANY($2::uuid[]) AND type = '異動'`,
      [message, ids]
    );
    return '更新成功';
  });
}

// [DELETE] 56 : 管理者刪除異動通知
async function delete_Changeinfo(req, res, next) {
  await changeWriteTransaction(req, res, next, async (client, ids) => {
    await client.query(
      `DELETE FROM public."notification" WHERE tour_id = ANY($1::uuid[]) AND type = '異動'`,
      [ids]
    );
    return '刪除成功';
  });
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

// [DELETE] 編號 69 : 管理者刪除優惠卷綁定（只限未使用、未保留；FOR UPDATE 鎖定該列後再刪，擋住併發的保留）
async function delete_user_couponAssign(req, res, next) {
  const { user_id } = req.params;
  const { coupon_id } = req.body;
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    // (user_id, coupon_id) 有唯一約束，至多一列
    const { rows } = await client.query(
      `SELECT user_coupon_id, status, order_id FROM public."user_coupon"
       WHERE user_id = $1 AND coupon_id = $2 FOR UPDATE`,
      [user_id, coupon_id]
    );
    if (rows.length === 0) {
      await client.query('ROLLBACK');
      return resStatus({ res, status: 404, message: '查無此優惠卷綁定' });
    }
    // 鎖定後才判斷：保留（status = -1）或已使用（status = 1）都不可刪
    if (rows[0].status !== 0 || rows[0].order_id !== null) {
      await client.query('ROLLBACK');
      return resStatus({ res, status: 409, message: '只能解除未使用的優惠券' });
    }
    await client.query('DELETE FROM public."user_coupon" WHERE user_coupon_id = $1', [
      rows[0].user_coupon_id,
    ]);
    await client.query('COMMIT');
    resStatus({ res, status: 200, message: '解除綁定成功' });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  } finally {
    client?.release();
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

// [POST] 管理者取消待付款訂單（userId = null：可取消任何會員的訂單）
async function post_cancelOrder(req, res, next) {
  const { order_id } = req.params;
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const result = await cancelOrder(client, order_id, null);
    // 逾時分支已把訂單轉為 4，必須 COMMIT 才會保留
    await client.query('COMMIT');
    if (result.expired) {
      return resStatus({ res, status: CONFLICT, message: '訂單已逾時' });
    }
    resStatus({
      res,
      status: 200,
      message: '訂單已取消',
      dbdata: { order_id, payment_status: ORDER_STATUS.CANCELLED },
    });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (error instanceof TradeError) {
      return resStatus({ res, status: error.status, message: error.message });
    }
    console.error('❌ 取消訂單時錯誤:', error);
    next(error);
  } finally {
    client?.release();
  }
}

// [GET] 管理者查看訂單列表（唯讀：不開交易、不呼叫 expireIfOverdue；資料與 total 同一語句）
async function get_adminOrders(req, res, next) {
  try {
    const { page, limit, payment_status, keyword, date_from, date_to } = req.query;
    // payment_status 逗號清單：數字項是原始狀態，pending／overdue 是衍生狀態；各項以 OR 合併
    const tokens = payment_status ? payment_status.split(',') : [];
    const statuses = tokens.filter((t) => t !== 'pending' && t !== 'overdue').map(Number);
    const wantPending = tokens.includes('pending');
    const wantOverdue = tokens.includes('overdue');
    const deadline = orderDeadlineSql('o.created_at', '$1');
    const inProgress = paymentInProgressSql('o.order_id', '$2');
    const kw = keyword ? escapeLike(keyword) : null;

    // $1 期限分鐘、$2 交易時限秒（orderColumns 與衍生狀態共用）、$3 數字狀態、$4 關鍵字、$5／$6 日期、$7 limit、$8 offset、
    // $9 有無狀態篩選、$10 要待付款、$11 要已逾時（衍生狀態的 SQL 與 orderColumns 的 is_overdue／can_continue_payment 同一段）
    const { rows } = await pool.query(
      `WITH filtered AS (
         SELECT o.order_id, o.created_at, o.payment_status, u.name, u.email
         FROM public."orders" o JOIN public."user" u ON u.user_id = o.user_id
         WHERE (NOT $9::boolean
                OR o.payment_status = ANY($3::int[])
                OR ($10::boolean AND o.payment_status IN (-1, 0) AND (${inProgress} OR now() < ${deadline}))
                OR ($11::boolean AND (o.payment_status = 4
                    OR (o.payment_status IN (-1, 0) AND NOT ${inProgress} AND now() >= ${deadline}))))
           AND ($4::text IS NULL
                OR o.order_id::text ILIKE $4::text || '%' ESCAPE '\\'
                OR u.email ILIKE '%' || $4::text || '%' ESCAPE '\\')
           AND ($5::date IS NULL OR (o.created_at AT TIME ZONE 'Asia/Taipei')::date >= $5::date)
           AND ($6::date IS NULL OR (o.created_at AT TIME ZONE 'Asia/Taipei')::date <= $6::date)
       )
       SELECT p.*, t.total
       FROM (SELECT count(*)::int AS total FROM filtered) t
       LEFT JOIN LATERAL (
         SELECT ${orderColumns('f')}, f.name, f.email, first.title AS first_item_title
         FROM filtered f
         LEFT JOIN LATERAL (
           SELECT tr.title
           FROM public."order_item" oi JOIN public."tour" tr ON tr.tour_id = oi.tour_id
           WHERE oi.order_id = f.order_id
           ORDER BY oi.created_at, oi.order_item_id LIMIT 1
         ) first ON TRUE
         ORDER BY f.created_at DESC, f.order_id
         LIMIT $7 OFFSET $8
       ) p ON TRUE
       ORDER BY p.created_at DESC, p.order_id`,
      [
        orderTimeoutMinutes(),
        tradeLimitSeconds(),
        statuses,
        kw,
        date_from || null,
        date_to || null,
        limit,
        (page - 1) * limit,
        tokens.length > 0,
        wantPending,
        wantOverdue,
      ]
    );

    const data = [];
    for (const row of rows.filter((r) => r.order_id !== null)) {
      const money = await computePayable(pool, row.order_id);
      const base = baseFields(row);
      data.push({
        order_id: base.order_id,
        created_at: base.created_at,
        payment_status: base.payment_status,
        status_label: base.status_label,
        payment_in_progress: base.payment_in_progress,
        is_overdue: base.is_overdue,
        deadline: base.deadline,
        payable: money.payable,
        member: { name: row.name, email: row.email },
        first_item_title: row.first_item_title,
      });
    }

    resStatus({ res, status: 200, message: '查詢成功', dbdata: { data, total: rows[0].total } });
  } catch (error) {
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [GET] 管理者查看訂單詳情（唯讀）
async function get_adminOrder(req, res, next) {
  try {
    const { order_id } = req.params;
    const params = [orderTimeoutMinutes(), tradeLimitSeconds()];

    const orderRepo = await pool.query(
      `SELECT ${orderColumns('o')}, o.address, o.phone, o.payment_type, u.user_id, u.name, u.email
       FROM public."orders" o JOIN public."user" u ON u.user_id = o.user_id
       WHERE o.order_id = $3`,
      [...params, order_id]
    );
    if (orderRepo.rowCount === 0) {
      return resStatus({ res, status: 404, message: '查無此訂單項目' });
    }
    const row = orderRepo.rows[0];

    const items = await orderItems(pool, order_id);
    const payments = await orderPayments(pool, order_id, { admin: true });
    const coupon = await pool.query(
      `SELECT c.code, c.discount, uc.status
       FROM public."user_coupon" uc JOIN public."coupon" c ON c.coupon_id = uc.coupon_id
       WHERE uc.order_id = $1 ORDER BY uc.created_at, uc.user_coupon_id LIMIT 1`,
      [order_id]
    );
    const pointRecords = await pool.query(
      `SELECT point_id, created_at, type, point
       FROM public."point_record" WHERE order_id = $1 ORDER BY created_at, point_id`,
      [order_id]
    );
    // 已使用的點數：保留（減少_確認中）與已扣（減少）；退款的 退款退回／退款收回 不計入
    const used = await pool.query(
      `SELECT COALESCE(SUM(-point) FILTER (WHERE type IN ('減少_確認中', '減少')), 0)::int AS used_point
       FROM public."point_record" WHERE order_id = $1`,
      [order_id]
    );
    const money = await computePayable(pool, order_id);

    const c = coupon.rows[0];
    resStatus({
      res,
      status: 200,
      message: '查詢成功',
      dbdata: {
        ...baseFields(row),
        shipping: { address: row.address, phone: row.phone, payment_type: row.payment_type },
        money,
        items,
        payments: payments.map((p) => ({
          payment_id: p.payment_id,
          created_at: p.created_at,
          result_time: p.result_time,
          result: paymentResultLabel(p),
          payment_method: p.payment_method,
        })),
        discount: {
          coupon: c ? { code: c.code, discount: Number(c.discount), status: c.status } : null,
          used_point: used.rows[0].used_point,
        },
        point_records: pointRecords.rows,
        member: { user_id: row.user_id, name: row.name, email: row.email },
      },
    });
  } catch (error) {
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

module.exports = {
  get_adminOrders,
  get_adminOrder,
  post_refundOrder,
  post_cancelOrder,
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
