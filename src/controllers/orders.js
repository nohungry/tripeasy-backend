const resStatus = require('../utils/resStatus');
const { pool } = require('../config/database');
const {
  TradeError,
  ORDER_STATUS,
  cancelOrder,
  computePayable,
  orderTimeoutMinutes,
  tradeLimitSeconds,
} = require('../utils/trade');
const { paymentResultLabel } = require('../utils/orderStatus');
const { orderColumns, baseFields, orderItems, orderPayments } = require('../utils/orderRead');

// [GET] 我的訂單列表
async function get_orders(req, res, next) {
  try {
    const { id } = req.user;
    const { page, limit } = req.query;
    const params = [orderTimeoutMinutes(), tradeLimitSeconds()];

    // 資料與 total 同一語句（共用約定的列表 SQL 形狀）：翻過最後一頁時 LATERAL 為空，LEFT JOIN 仍留下 total 那一列
    const list = await pool.query(
      `WITH filtered AS (
         SELECT o.order_id, o.created_at, o.payment_status
         FROM public."orders" o WHERE o.user_id = $3
       )
       SELECT p.*, t.total
       FROM (SELECT count(*)::int AS total FROM filtered) t
       LEFT JOIN LATERAL (
         SELECT ${orderColumns('f')},
           (SELECT COUNT(*)::int FROM public."order_item" oi WHERE oi.order_id = f.order_id) AS item_count,
           first.title, first.cover_image
         FROM filtered f
         LEFT JOIN LATERAL (
           SELECT t.title, t.cover_image
           FROM public."order_item" oi JOIN public."tour" t ON t.tour_id = oi.tour_id
           WHERE oi.order_id = f.order_id
           ORDER BY oi.created_at, oi.order_item_id LIMIT 1
         ) first ON TRUE
         ORDER BY f.created_at DESC, f.order_id
         LIMIT $4 OFFSET $5
       ) p ON TRUE
       ORDER BY p.created_at DESC, p.order_id`,
      [...params, id, limit, (page - 1) * limit]
    );

    const data = [];
    for (const row of list.rows.filter((r) => r.order_id !== null)) {
      const money = await computePayable(pool, row.order_id);
      data.push({
        ...baseFields(row),
        ...money,
        item_count: row.item_count,
        first_item: row.title === null ? null : { title: row.title, cover_image: row.cover_image },
      });
    }

    resStatus({
      res,
      status: 200,
      message: '查詢成功',
      dbdata: { data, total: list.rows[0].total },
    });
  } catch (error) {
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [GET] 我的訂單明細
async function get_order(req, res, next) {
  try {
    const { id } = req.user;
    const { order_id } = req.params;
    const params = [orderTimeoutMinutes(), tradeLimitSeconds()];

    // 擁有者條件寫在 SQL；查無（含他人的訂單）一律 404
    const orderRepo = await pool.query(
      `SELECT ${orderColumns('o')}, o.address, o.phone, o.payment_type
       FROM public."orders" o WHERE o.order_id = $3 AND o.user_id = $4`,
      [...params, order_id, id]
    );
    if (orderRepo.rowCount === 0) {
      return resStatus({ res, status: 404, message: '查無此訂單項目' });
    }
    const row = orderRepo.rows[0];

    const items = await orderItems(pool, order_id);
    const payments = await orderPayments(pool, order_id);
    const money = await computePayable(pool, order_id);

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
          created_at: p.created_at,
          result_time: p.result_time,
          result: paymentResultLabel(p),
        })),
      },
    });
  } catch (error) {
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [POST] 取消我的待付款訂單（限本人）
async function post_cancelOrder(req, res, next) {
  const { order_id } = req.params;
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const result = await cancelOrder(client, order_id, req.user.id);
    // 逾時分支已把訂單轉為 4，必須 COMMIT 才會保留
    await client.query('COMMIT');
    if (result.expired) {
      return resStatus({ res, status: 409, message: '訂單已逾時' });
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

module.exports = { get_orders, get_order, post_cancelOrder };
