// P6a 換角色。呼叫端負責 BEGIN／COMMIT／ROLLBACK（同 utils/trade.js 慣例）。
const { TradeError } = require('./trade');

// 一趟依 user_id 遞增順序鎖住「所有 admin 列 ∪ 目標列」（FOR NO KEY UPDATE：不與 FK 檢查的 KEY SHARE 互卡），
// 鎖後明確確認操作者那一列存在且 role = 'admin'，再只 UPDATE 已鎖的列。
// 操作者不能改自己，所以結束時至少保留操作者本人，admin 歸零在結構上不可能（沒有 409 分支）。
async function changeRoles(client, operatorId, userIds, role) {
  const nextRole = role === 'user' ? 'User' : role;

  if (userIds.includes(operatorId)) throw new TradeError(400, '不能修改自己的角色');

  // ORDER BY user_id 不可移除：無環論證靠它（見 docs/lock-order.md §12）。test_target_is_locked_in_same_ordered_pass 在 ctid 前提成立時（較大 id 的 admin 實體位置在目標之前）拿掉它必紅
  const locked = await client.query(
    `SELECT user_id, role FROM public."user"
     WHERE role = 'admin' OR user_id = ANY($1::uuid[])
     ORDER BY user_id FOR NO KEY UPDATE`,
    [userIds]
  );
  const operator = locked.rows.find((row) => row.user_id === operatorId);
  // role 比對是不可達的防禦性檢查（操作者在結果中只可能是 admin；目標已被自我檢查擋下）
  if (!operator || operator.role !== 'admin') {
    throw new TradeError(403, '您沒有權限進行此操作');
  }

  const updated = await client.query(
    `UPDATE public."user" SET role = $1, updated_at = now()
     WHERE user_id = ANY($2::uuid[]) RETURNING user_id, name, email, role`,
    [nextRole, userIds]
  );
  return updated.rows;
}

module.exports = { changeRoles };
