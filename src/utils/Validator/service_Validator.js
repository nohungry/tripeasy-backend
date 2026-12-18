const Joi = require('joi');
const { NO_CONTROL_CHARS, MULTILINE_TEXT, pagingSchema, standardUuid } = require('./paging_Validator');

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

// 後台列表：status 只接受 0（待回覆）、1（已回覆）；keyword 規則同會員列表（單行、不含控制字元、最長 100）
const STATUS_MESSAGE = '「狀態」只能是 0 或 1';
const ticketListSchema = pagingSchema.keys({
  status: Joi.number().integer().valid(0, 1).messages({
    'number.base': STATUS_MESSAGE,
    'number.integer': STATUS_MESSAGE,
    'number.unsafe': STATUS_MESSAGE,
    'any.only': STATUS_MESSAGE,
  }),
  keyword: Joi.string().trim().max(100).allow('').pattern(NO_CONTROL_CHARS).messages({
    'string.base': '「關鍵字」必須為字串',
    'string.max': '「關鍵字」最長 100 字',
    'string.pattern.base': '「關鍵字」含有不允許的字元',
  }),
});

// 後台明細：ticket_id 為標準格式 UUIDv4（轉小寫）
const TICKET_ID_FORMAT = '「客服單」編號格式不正確';
const ticketIdSchema = Joi.object({
  ticket_id: standardUuid(TICKET_ID_FORMAT).required().messages({ 'any.required': TICKET_ID_FORMAT }),
});

// 後台回覆：只接受 reply（多行文字，先 trim，最長 2000 字）；狀態、回覆者、寄送狀態一律由後端決定
const replyTicketSchema = Joi.object({
  reply: text('回覆內容', 2000, MULTILINE_TEXT).required(),
});

module.exports = { createTicketSchema, ticketListSchema, ticketIdSchema, replyTicketSchema };
