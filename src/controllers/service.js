const resStatus = require('../utils/resStatus');
const { pool } = require('../config/database');

// 待回覆（status = 0）的客服單上限；第 6 筆起 429
const PENDING_LIMIT = 5;

// 交易內的錯誤路徑一律先 ROLLBACK；連線已斷時交由 release 處理
async function rollbackQuietly(client) {
  if (!client) return;
  try {
    await client.query('ROLLBACK');
  } catch (_) {
    /* 連線已斷 */
  }
}

// [POST] 會員送出客服問題：交易內先鎖該會員自己的 user 列（FOR NO KEY UPDATE，與結帳 controllers/checkout.js 同模式，只會排隊），
// 再計算待回覆筆數、未達上限才 INSERT（docs/lock-order.md N5）
async function post_ticket(req, res, next) {
  const { id } = req.user;
  const { subject, message } = req.body;
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');

    const locked = await client.query('SELECT user_id FROM public."user" WHERE user_id = $1 FOR NO KEY UPDATE', [id]);
    // [HTTP 401] auth 通過後、取得鎖之前會員被刪除：鎖到 0 列，往下 INSERT 會觸發 23503（500），所以先擋下，訊息同 utils/authToken.js 會員不存在時
    if (locked.rowCount === 0) {
      await rollbackQuietly(client);
      resStatus({ res, status: 401, message: '無效的 token' });
      return;
    }

    const pending = await client.query(
      'SELECT count(*)::int AS n FROM public."service_ticket" WHERE user_id = $1 AND status = 0',
      [id]
    );
    // [HTTP 429] 待回覆已達上限
    if (pending.rows[0].n >= PENDING_LIMIT) {
      await rollbackQuietly(client);
      // utils/resStatus 沒有 429 的 case（會回空物件），所以這裡直接回應，格式同 400
      res.status(429).json({ status: 'failed', message: `待回覆的問題已達 ${PENDING_LIMIT} 筆，請等客服回覆後再送出` });
      return;
    }

    const inserted = await client.query(
      'INSERT INTO public."service_ticket" (user_id, subject, message) VALUES ($1, $2, $3) RETURNING ticket_id',
      [id, subject, message]
    );
    await client.query('COMMIT');
    resStatus({
      res,
      status: 201,
      message: '已送出，客服會以 Email 回覆您',
      dbdata: { ticket_id: inserted.rows[0].ticket_id },
    });
  } catch (error) {
    await rollbackQuietly(client);
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  } finally {
    if (client) client.release();
  }
}

// ---- 後台（service:reply）：客服單列表與明細（P6b Task 15）----
const { escapeLike } = require('../utils/sqlText');

// [GET] 後台客服單列表：status 篩選、keyword 比對主旨或會員 Email、新到舊（ticket_id 為 tie-break）
async function get_adminTickets(req, res, next) {
  try {
    const { page, limit, keyword, status } = req.query;
    const kw = keyword ? `%${escapeLike(keyword)}%` : null;

    const { rows } = await pool.query(
      `WITH filtered AS (
         SELECT s.ticket_id, s.subject, s.status, s.mail_status, s.created_at, s.replied_at,
                u.name AS member_name, u.email AS member_email
         FROM public."service_ticket" s
         JOIN public."user" u ON u.user_id = s.user_id
         WHERE ($1::text IS NULL OR s.subject ILIKE $1 ESCAPE '\\' OR u.email ILIKE $1 ESCAPE '\\')
           AND ($2::smallint IS NULL OR s.status = $2)
       )
       SELECT p.*, t.total
       FROM (SELECT count(*)::int AS total FROM filtered) t
       LEFT JOIN LATERAL (
         SELECT * FROM filtered ORDER BY created_at DESC, ticket_id LIMIT $3 OFFSET $4
       ) p ON TRUE
       ORDER BY p.created_at DESC, p.ticket_id`,
      [kw, status ?? null, limit, (page - 1) * limit]
    );

    resStatus({
      res,
      status: 200,
      message: '查詢成功',
      dbdata: {
        data: rows
          .filter((r) => r.ticket_id !== null)
          .map((r) => ({
            ticket_id: r.ticket_id,
            subject: r.subject,
            status: r.status,
            mail_status: r.mail_status,
            created_at: r.created_at,
            replied_at: r.replied_at,
            member: { name: r.member_name, email: r.member_email },
          })),
        total: rows[0].total,
      },
    });
  } catch (error) {
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [GET] 後台客服單明細（含會員與回覆者）
async function get_adminTicket(req, res, next) {
  try {
    const { rows } = await pool.query(
      `SELECT s.ticket_id, s.subject, s.message, s.status, s.reply, s.replied_at, s.mail_status, s.created_at,
              u.user_id AS member_id, u.name AS member_name, u.email AS member_email,
              r.user_id AS replier_id, r.name AS replier_name
       FROM public."service_ticket" s
       JOIN public."user" u ON u.user_id = s.user_id
       LEFT JOIN public."user" r ON r.user_id = s.replied_by
       WHERE s.ticket_id = $1`,
      [req.params.ticket_id]
    );
    // [HTTP 404] 查無此客服單
    if (rows.length === 0) {
      resStatus({ res, status: 404, message: '查無此客服單' });
      return;
    }
    const r = rows[0];
    resStatus({
      res,
      status: 200,
      message: '查詢成功',
      dbdata: {
        ticket_id: r.ticket_id,
        subject: r.subject,
        message: r.message,
        status: r.status,
        reply: r.reply,
        replied_at: r.replied_at,
        replied_by: r.replier_id ? { user_id: r.replier_id, name: r.replier_name } : null,
        mail_status: r.mail_status,
        created_at: r.created_at,
        member: { user_id: r.member_id, name: r.member_name, email: r.member_email },
      },
    });
  } catch (error) {
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// ---- 後台（service:reply）：回覆與重寄（P6b Task 16）----
const { replyTicket, resendReply } = require('../utils/serviceTicket');
const { TradeError } = require('../utils/trade');

// 回應一律在寄信完成之後才送出（寄信失敗是 200 + mail_status 'failed'，不是 500）
async function respondWith(res, next, run, message) {
  try {
    const dbdata = await run();
    resStatus({ res, status: 200, message, dbdata });
  } catch (error) {
    if (error instanceof TradeError) {
      resStatus({ res, status: error.status, message: error.message });
      return;
    }
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [POST] 回覆客服單
function post_reply(req, res, next) {
  return respondWith(res, next, () => replyTicket(req.params.ticket_id, req.user.id, req.body.reply), '回覆成功');
}

// [POST] 重寄寄送失敗的回覆
function post_resend(req, res, next) {
  return respondWith(res, next, () => resendReply(req.params.ticket_id), '重寄完成');
}

module.exports = { post_ticket, get_adminTickets, get_adminTicket, post_reply, post_resend };
