const resStatus = require('../utils/resStatus');
const { pool } = require('../config/database');

const NOT_FOUND = '查無此常見問題';
const MISMATCH = '排序清單與目前資料不符，請重新整理';
const COLUMNS = 'faq_id, category, question, answer, sort_order, is_published, created_at, updated_at';

// 交易內的錯誤路徑一律先 ROLLBACK；連線已斷時交由 release 處理
async function rollbackQuietly(client) {
  if (!client) return;
  try {
    await client.query('ROLLBACK');
  } catch (_) {
    /* 連線已斷 */
  }
}

// [GET] 公開：已發佈的常見問題（只有四個欄位；每個分類連續、分類內依 sort_order）
async function get_faq(req, res, next) {
  try {
    const { rows } = await pool.query(
      `SELECT faq_id, category, question, answer FROM public."faq" WHERE is_published ORDER BY category, sort_order, created_at, faq_id`
    );
    resStatus({ res, status: 200, message: '查詢成功', dbdata: rows });
  } catch (error) {
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [GET] 管理者：全部常見問題（含未發佈與排序、時間欄位）
async function get_admin_faq(req, res, next) {
  try {
    const { rows } = await pool.query(
      `SELECT ${COLUMNS} FROM public."faq" ORDER BY category, sort_order, created_at, faq_id`
    );
    resStatus({ res, status: 200, message: '查詢成功', dbdata: rows });
  } catch (error) {
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [POST] 管理者新增：sort_order 為該分類現有最大值 + 1（並發新增可能算出相同值，見 docs/lock-order.md N4）
async function post_admin_faq(req, res, next) {
  const { category, question, answer, is_published } = req.body;
  try {
    const { rows } = await pool.query(
      `INSERT INTO public."faq" (category, question, answer, sort_order, is_published)
       VALUES ($1::varchar, $2, $3, (SELECT COALESCE(MAX(sort_order) FILTER (WHERE category = $1::varchar), 0) + 1 FROM public."faq"), $4)
       RETURNING ${COLUMNS}`,
      [category, question, answer, is_published]
    );
    resStatus({ res, status: 201, message: '新增成功', dbdata: rows[0] });
  } catch (error) {
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [PATCH] 管理者部分更新：只更新有送的欄位；category 改變時 sort_order 改為新分類的最大值 + 1
async function patch_admin_faq(req, res, next) {
  const { faq_id } = req.params;
  const { category, question, answer, is_published } = req.body;
  try {
    const sets = [];
    const params = [];
    const add = (column, value) => {
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    };
    if (question !== undefined) add('question', question);
    if (answer !== undefined) add('answer', answer);
    if (is_published !== undefined) add('is_published', is_published);
    if (category !== undefined) {
      params.push(category);
      const n = params.length;
      sets.push(`category = $${n}::varchar`);
      sets.push(
        `sort_order = CASE WHEN f.category = $${n}::varchar THEN f.sort_order ELSE (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM public."faq" WHERE category = $${n}::varchar) END`
      );
    }
    params.push(faq_id);
    const { rows } = await pool.query(
      `UPDATE public."faq" AS f SET ${sets.join(', ')} WHERE f.faq_id = $${params.length} RETURNING ${COLUMNS}`,
      params
    );
    // [HTTP 404] 查無此常見問題
    if (rows.length === 0) {
      resStatus({ res, status: 404, message: NOT_FOUND });
      return;
    }
    resStatus({ res, status: 200, message: '更新成功', dbdata: rows[0] });
  } catch (error) {
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [DELETE] 管理者刪除
async function delete_admin_faq(req, res, next) {
  const { faq_id } = req.params;
  try {
    const result = await pool.query(`DELETE FROM public."faq" WHERE faq_id = $1`, [faq_id]);
    // [HTTP 404] 查無此常見問題
    if (result.rowCount === 0) {
      resStatus({ res, status: 404, message: NOT_FOUND });
      return;
    }
    resStatus({ res, status: 200, message: '刪除成功' });
  } catch (error) {
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [PATCH] 管理者重排某分類：交易內依 faq_id 遞增對該分類全部列 FOR UPDATE（docs/lock-order.md N4），
// faq_ids 有重複、或集合不等於鎖到的集合 → ROLLBACK、409；否則依陣列順序寫 sort_order = 1..n
async function patch_admin_faqOrder(req, res, next) {
  const { category, faq_ids } = req.body;
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');

    const locked = await client.query(
      `SELECT faq_id FROM public."faq" WHERE category = $1 ORDER BY faq_id FOR UPDATE`,
      [category]
    );
    const lockedIds = new Set(locked.rows.map((row) => row.faq_id));
    const sent = new Set(faq_ids);
    // [HTTP 409] 有重複、少了、多了（含別的分類或不存在的編號）
    if (sent.size !== faq_ids.length || sent.size !== lockedIds.size || faq_ids.some((id) => !lockedIds.has(id))) {
      await rollbackQuietly(client);
      resStatus({ res, status: 409, message: MISMATCH });
      return;
    }

    await client.query(
      `UPDATE public."faq" AS f SET sort_order = v.ord::int
       FROM unnest($1::uuid[]) WITH ORDINALITY AS v(faq_id, ord)
       WHERE f.faq_id = v.faq_id`,
      [faq_ids]
    );
    await client.query('COMMIT');
    resStatus({ res, status: 200, message: '排序已更新' });
  } catch (error) {
    await rollbackQuietly(client);
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  } finally {
    if (client) client.release();
  }
}

module.exports = {
  get_faq,
  get_admin_faq,
  post_admin_faq,
  patch_admin_faq,
  delete_admin_faq,
  patch_admin_faqOrder,
};
