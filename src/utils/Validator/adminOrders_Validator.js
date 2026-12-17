const Joi = require('joi');
const { pagingSchema, NO_CONTROL_CHARS } = require('./paging_Validator');
const { strictDate } = require('../dateRules');

const STATUS_MESSAGE = '「訂單狀態」不是系統提供的選項';
// 數字項是原始 payment_status；pending／overdue 是衍生狀態（逾時依期限即時判斷，見 controllers/admin.js）
const STATUS_VALUES = ['-1', '0', '1', '2', '3', '4', 'pending', 'overdue'];

// payment_status：逗號分隔，每個值都要在 STATUS_VALUES 之內（區分大小寫，不接受空白與空項）
const paymentStatusField = Joi.string()
  .custom((value, helpers) => {
    if (!value.split(',').every((v) => STATUS_VALUES.includes(v))) {
      return helpers.error('any.invalid');
    }
    return value;
  })
  .messages({
    'any.invalid': STATUS_MESSAGE,
    'string.base': STATUS_MESSAGE,
    'string.empty': STATUS_MESSAGE,
  });

// 後台訂單列表：篩選皆選填；日期起不可晚於日期迄（YYYY-MM-DD 字串可直接比大小）
const adminOrderListSchema = pagingSchema
  .keys({
    payment_status: paymentStatusField,
    keyword: Joi.string().trim().max(100).allow('').pattern(NO_CONTROL_CHARS).messages({
      'string.base': '「關鍵字」必須為字串',
      'string.max': '「關鍵字」最長 100 字',
      'string.pattern.base': '「關鍵字」含有不允許的字元',
    }),
    date_from: strictDate('建立日期起').optional(),
    date_to: strictDate('建立日期迄').optional(),
  })
  .custom((value, helpers) => {
    if (value.date_from && value.date_to && value.date_from > value.date_to) {
      return helpers.message('「建立日期起」不可晚於「建立日期迄」');
    }
    return value;
  });

module.exports = { adminOrderListSchema };
