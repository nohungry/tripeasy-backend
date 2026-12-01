// P6a 換角色。呼叫端負責 BEGIN／COMMIT／ROLLBACK（同 utils/trade.js 慣例）。
const { TradeError } = require('./trade');

// 先鎖住所有 admin 列（ORDER BY user_id，兩個換角色請求以同一順序取鎖），
// 確認操作者在鎖內仍是 admin，再更新目標。操作者不能改自己，所以結束時至少保留操作者本人，
// admin 歸零在結構上不可能（沒有 409 分支）。
async function changeRoles(client, operatorId, userIds, role) {
  const nextRole = role === 'user' ? 'User' : role;

  if (userIds.includes(operatorId)) throw new TradeError(400, '不能修改自己的角色');

  const admins = await client.query(
    `SELECT user_id FROM public."user" WHERE role = 'admin' ORDER BY user_id FOR UPDATE`
  );
  if (!admins.rows.some((row) => row.user_id === operatorId)) {
    throw new TradeError(403, '您沒有權限進行此操作');
  }

  const updated = await client.query(
    `UPDATE public."user" SET role = $1, updated_at = now()
     WHERE user_id = ANY($2) RETURNING user_id, name, email, role`,
    [nextRole, userIds]
  );
  return updated.rows;
}

module.exports = { changeRoles };
