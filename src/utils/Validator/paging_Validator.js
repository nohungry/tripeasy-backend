const Joi = require('joi');
const { commonSchema } = require('./cart_Validator');

// 分頁：page 預設 1、limit 預設 4（上限 50）、lang 預設 zh-TW；訊息沿用 cart 的 commonSchema
const pagingSchema = commonSchema.fork('limit', (schema) =>
  schema.max(50).messages({ 'number.max': '「每頁筆數」不可超過 50' })
);

// 搜尋關鍵字不得含控制字元（\u0000-\u001f、\u007f）：NUL 會讓 PostgreSQL 回 22021（500）
const NO_CONTROL_CHARS = /^[^\u0000-\u001f\u007f]*$/;

// 多行文字（異動內容、FAQ 答案等）：允許 \t、\n、\r，其餘控制字元（\u0000-\u0008、\u000b、\u000c、\u000e-\u001f、\u007f）一律拒絕
const MULTILINE_TEXT = /^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/;

const TOUR_REQUIRED = '請選擇至少一個行程';
const TOUR_FORMAT = '「行程」編號格式不正確';

// Joi 的 uuid() 也接受括號、中括號、冒號、大括號、無連字號等寫法：括號、中括號、冒號 PG 不收（22P02 → 500）；
// 大括號與無連字號 PG 會收並解析成同一個 UUID：行程不存在回 404 而不是 400；行程存在則不被擋、照常寫入，但與去重（字串比對）不一致。所以再限定標準 8-4-4-4-12；轉小寫
const standardUuid = (message) =>
  Joi.string()
    .uuid({ version: 'uuidv4' })
    .pattern(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
    .lowercase()
    .messages({
      'string.base': message,
      'string.empty': message,
      'string.guid': message,
      'string.pattern.base': message,
    });

const tourId = standardUuid(TOUR_FORMAT);

module.exports = { pagingSchema, NO_CONTROL_CHARS, MULTILINE_TEXT, standardUuid, tourId, TOUR_REQUIRED, TOUR_FORMAT };
