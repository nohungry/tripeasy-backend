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

module.exports = { post_ticket };
