const { commonSchema } = require('./cart_Validator');

// 分頁：page 預設 1、limit 預設 4（上限 50）、lang 預設 zh-TW；訊息沿用 cart 的 commonSchema
const pagingSchema = commonSchema.fork('limit', (schema) =>
  schema.max(50).messages({ 'number.max': '「每頁筆數」不可超過 50' })
);

// 搜尋關鍵字不得含控制字元（\u0000-\u001f、\u007f）：NUL 會讓 PostgreSQL 回 22021（500）
const NO_CONTROL_CHARS = /^[^\u0000-\u001f\u007f]*$/;

module.exports = { pagingSchema, NO_CONTROL_CHARS };
