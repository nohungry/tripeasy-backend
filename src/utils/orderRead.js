const { orderDeadlineSql, paymentInProgressSql } = require('./trade');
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

module.exports = { orderColumns, baseFields };
