const { orderDeadlineSql, paymentInProgressSql, tradeLimitSeconds } = require('./trade');
const { orderStatusLabel } = require('./orderStatus');

// 訂單讀取（會員端與後台共用）：不開交易、不加鎖、不寫入、不呼叫 expireIfOverdue。
// 期限與付款進行中用 utils/trade.js 的同一段 SQL；can_continue_payment／is_overdue 在 SQL 以 now() 比對（F1）。
// 參數：$1 = 期限分鐘、$2 = 藍新交易時限秒
function orderColumns(alias) {
  const deadline = orderDeadlineSql(`${alias}.created_at`, '$1');
  const inProgress = `(${alias}.payment_status IN (-1, 0) AND ${paymentInProgressSql(`${alias}.order_id`, '$2')})`;
  return `${alias}.order_id, ${alias}.created_at, ${alias}.payment_status,
    ${deadline} AS deadline,
    ${inProgress} AS payment_in_progress,
    (${alias}.payment_status IN (-1, 0) AND NOT ${inProgress} AND now() < ${deadline}) AS can_continue_payment,
    (${alias}.payment_status IN (-1, 0) AND NOT ${inProgress} AND now() >= ${deadline}) AS is_overdue`;
}

function baseFields(row) {
  return {
    order_id: row.order_id,
    created_at: row.created_at,
    payment_status: row.payment_status,
    status_label: orderStatusLabel(row.payment_status, row.payment_in_progress),
    payment_in_progress: row.payment_in_progress,
    can_continue_payment: row.can_continue_payment,
    is_overdue: row.is_overdue,
    deadline: row.deadline,
  };
}

// 詳情的明細（會員端與後台相同）
async function orderItems(client, orderId) {
  const r = await client.query(
    `SELECT oi.order_item_id, oi.tour_id, t.title, t.cover_image, oi.quantity, oi.start_date,
            oi.end_date, oi.room_type, oi.total_price, oi.discount_price
     FROM public."order_item" oi JOIN public."tour" t ON t.tour_id = oi.tour_id
     WHERE oi.order_id = $1
     ORDER BY oi.created_at, oi.order_item_id`,
    [orderId]
  );
  return r.rows;
}

// 詳情的付款紀錄；排序（含 payment_id tie-break）只寫在這裡。
// admin = true 時多回 payment_id、payment_method（後台 5 欄）；會員端只要 3 欄所需的資料。
async function orderPayments(client, orderId, { admin = false } = {}) {
  const extra = admin ? 'p.payment_id, p.payment_method,' : '';
  const r = await client.query(
    `SELECT ${extra} p.created_at, p.result_time, p.payment_status,
            (p.result_time IS NULL AND p.created_at + make_interval(secs => $2) > now()) AS in_window
     FROM public."payment" p WHERE p.order_id = $1 ORDER BY p.created_at DESC, p.payment_id`,
    [orderId, tradeLimitSeconds()]
  );
  return r.rows;
}

module.exports = { orderColumns, baseFields, orderItems, orderPayments };
