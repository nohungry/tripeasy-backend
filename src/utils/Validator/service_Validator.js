const Joi = require('joi');
const { NO_CONTROL_CHARS, MULTILINE_TEXT } = require('./paging_Validator');

// 先 trim 再驗證與儲存（只去頭尾空白）；主旨是單行文字，問題內容是多行文字（純文字，後端不做 HTML 過濾，前端不得以 HTML 渲染）
const text = (label, max, pattern) => {
  const required = `請填寫「${label}」`;
  return Joi.string()
    .trim()
    .min(1)
    .max(max)
    .pattern(pattern)
    .messages({
      'string.base': required,
      'string.empty': required,
      'string.min': required,
      'string.max': `「${label}」最長 ${max} 字`,
      'string.pattern.base': `「${label}」含有不允許的字元`,
      'any.required': required,
    });
};

// 會員送出問題：主旨與內容必填；其他欄位（狀態、擁有者、回覆）一律不接受（Joi 預設拒絕多餘欄位）
const createTicketSchema = Joi.object({
  subject: text('主旨', 100, NO_CONTROL_CHARS).required(),
  message: text('問題內容', 2000, MULTILINE_TEXT).required(),
});

module.exports = { createTicketSchema };
