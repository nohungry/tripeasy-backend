// 客服單回覆與重寄（P6b Task 16）。
// 交易只包「鎖單、檢查、寫入」，COMMIT 之後才寄信（交易內不做網路 I/O），寄完再單獨寫 mail_status。
// 鎖順序與等待情形見 docs/lock-order.md N6、N7。
const { pool } = require('../config/database');
const mailer = require('./mailer');
const { TradeError } = require('./trade');
const { textToHtml } = require('./html');

// 只鎖 service_ticket 這一列（FOR UPDATE OF s 不鎖 user）；email 與名稱取目前的值
const LOCK_TICKET_SQL = `SELECT s.status, s.subject, s.message, s.reply, s.mail_status, u.email, u.name
       FROM public."service_ticket" s
       JOIN public."user" u ON u.user_id = s.user_id
       WHERE s.ticket_id = $1
       FOR UPDATE OF s`;

async function rollbackQuietly(client) {
  try {
    await client.query('ROLLBACK');
  } catch (_) {
    /* 連線已斷 */
  }
}

// 信件內容：每個欄位都經 textToHtml（先跳脫、再把換行轉 <br>）
function replyMailHtml({ memberName, subject, message, reply }) {
  return (
    `<p>${textToHtml(memberName)} 您好，</p>` +
    `<p>以下是您在 TripEasy 提出的問題與客服的回覆。</p>` +
    `<hr>` +
    `<p>您的問題：${textToHtml(subject)}</p>` +
    `<div>${textToHtml(message)}</div>` +
    `<hr>` +
    `<p>客服回覆：</p>` +
    `<div>${textToHtml(reply)}</div>`
  );
}

// 寄信（已在交易之外）並寫入 mail_status；寄信例外記錄後記為 failed，不往外丟
async function deliver(ticketId, { email, name, subject, message, reply }) {
  let mailStatus;
  try {
    await mailer.send({
      to: email,
      subject: `TripEasy 客服回覆：${subject}`,
      html: replyMailHtml({ memberName: name, subject, message, reply }),
    });
    mailStatus = 'sent';
  } catch (error) {
    console.error(`❌ 客服回覆寄信失敗（ticket ${ticketId}）：`, error.code || '', error.message);
    mailStatus = 'failed';
  }
  await pool.query('UPDATE public."service_ticket" SET mail_status = $2 WHERE ticket_id = $1', [ticketId, mailStatus]);
  return mailStatus;
}

// 回覆：鎖單 → 已回覆 409 → 寫入回覆 → COMMIT → 寄信 → 寫 mail_status
async function replyTicket(ticketId, operatorId, reply) {
  const client = await pool.connect();
  let row;
  try {
    await client.query('BEGIN');
    const found = await client.query(LOCK_TICKET_SQL, [ticketId]);
    // [HTTP 404] 查無此客服單
    if (found.rowCount === 0) throw new TradeError(404, '查無此客服單');
    row = found.rows[0];
    // [HTTP 409] 已回覆（含並行的另一個回覆先取得鎖）
    if (row.status !== 0) throw new TradeError(409, '此問題已回覆');
    await client.query(
      `UPDATE public."service_ticket"
       SET reply = $2, status = 1, replied_by = $3, replied_at = now()
       WHERE ticket_id = $1`,
      [ticketId, reply, operatorId]
    );
    await client.query('COMMIT');
  } catch (error) {
    await rollbackQuietly(client);
    // auth 通過後、UPDATE 之前工作人員被刪除：replied_by 的 FK 失敗（23503），訊息同 auth 會員不存在時
    if (error.code === '23503') throw new TradeError(401, '無效的 token');
    throw error;
  } finally {
    client.release();
  }
  const mailStatus = await deliver(ticketId, { ...row, reply });
  return { ticket_id: ticketId, status: 1, mail_status: mailStatus };
}

// 重寄：鎖單 → 只有 mail_status = 'failed' 可重寄 → 佔位 mail_status = NULL（寄送中）→ COMMIT → 寄信 → 寫 mail_status。
// 佔位讓第二個重寄在取得鎖後看到 NULL 而 409，同一封失敗只會被一個請求重寄。
async function resendReply(ticketId) {
  const client = await pool.connect();
  let row;
  try {
    await client.query('BEGIN');
    const found = await client.query(LOCK_TICKET_SQL, [ticketId]);
    // [HTTP 404] 查無此客服單
    if (found.rowCount === 0) throw new TradeError(404, '查無此客服單');
    row = found.rows[0];
    // [HTTP 409] 只有寄送失敗的回覆可以重寄（NULL 是寄送中，也不可重寄）
    if (row.mail_status !== 'failed') throw new TradeError(409, '只有寄送失敗的回覆可以重寄');
    await client.query('UPDATE public."service_ticket" SET mail_status = NULL WHERE ticket_id = $1', [ticketId]);
    await client.query('COMMIT');
  } catch (error) {
    await rollbackQuietly(client);
    throw error;
  } finally {
    client.release();
  }
  const mailStatus = await deliver(ticketId, row);
  return { ticket_id: ticketId, mail_status: mailStatus };
}

module.exports = { replyTicket, resendReply, replyMailHtml };
