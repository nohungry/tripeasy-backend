const Joi = require('joi');
const { pagingSchema, MULTILINE_TEXT } = require('./paging_Validator');

const COUPON_ID_REQUIRED = '請選擇至少一張優惠券';
const COUPON_ID_FORMAT = '「優惠券」編號格式不正確';
const USER_ID_REQUIRED = '請選擇至少一位會員';
const USER_ID_FORMAT = '「會員」編號格式不正確';
const CODE_REQUIRED = '請填寫「優惠券代碼」';
const CODE_FORMAT = '「優惠券代碼」必須是 6 碼大寫英數組合';
const AMOUNT_REQUIRED = '請填寫「折抵金額」';
const AMOUNT_INVALID = '「折抵金額」必須大於 0';
const END_DATE_REQUIRED = '請填寫「到期日」';
const END_DATE_INVALID = '「到期日」必須是合法日期';
const DESC_REQUIRED = '請填寫「優惠券說明」';

const idItem = (format) =>
  Joi.string()
    .uuid({ version: 'uuidv4' })
    .messages({
      'string.base': format,
      'string.empty': format,
      'string.guid': format,
    });

// 單一 id 或 id 陣列：缺或空陣列 → required；元素格式錯 → format
const idList = (required, format) =>
  Joi.alternatives()
    .try(idItem(format), Joi.array().items(idItem(format)).min(1))
    .messages({
      'alternatives.match': format,
      'alternatives.types': format,
      'any.required': required,
      'array.min': required,
      'array.base': format,
      'array.includes': format,
    });

const baseSchema = Joi.object({
  coupon_ids: idList(COUPON_ID_REQUIRED, COUPON_ID_FORMAT),

  user_ids: idList(USER_ID_REQUIRED, USER_ID_FORMAT),

  user_id: Joi.string().uuid({ version: 'uuidv4' }).messages({
    'string.base': USER_ID_FORMAT,
    'string.empty': USER_ID_FORMAT,
    'string.guid': USER_ID_FORMAT,
    'any.required': USER_ID_FORMAT,
  }),

  // 代碼固定 6 碼大寫英數（V10 之後 DB 唯一）
  coupon: Joi.string()
    .pattern(/^[A-Z0-9]{6}$/)
    .messages({
      'string.base': CODE_FORMAT,
      'string.pattern.base': CODE_FORMAT,
      'string.empty': CODE_REQUIRED,
      'any.required': CODE_REQUIRED,
    }),

  end_date: Joi.date().iso().messages({
    'date.base': END_DATE_INVALID,
    'date.format': END_DATE_INVALID,
    'any.required': END_DATE_REQUIRED,
  }),

  discount_amount: Joi.number().greater(0).messages({
    'number.base': AMOUNT_INVALID,
    'number.greater': AMOUNT_INVALID,
    'number.unsafe': AMOUNT_INVALID,
    'number.infinity': AMOUNT_INVALID,
    'any.required': AMOUNT_REQUIRED,
  }),

  // 先 trim 再驗證與儲存（只去頭尾空白）；多行文字
  description: Joi.string().trim().min(1).max(500).pattern(MULTILINE_TEXT).messages({
    'string.base': DESC_REQUIRED,
    'string.empty': DESC_REQUIRED,
    'string.min': DESC_REQUIRED,
    'string.max': '「優惠券說明」最長 500 字',
    'string.pattern.base': '「優惠券說明」含有不允許的字元',
    'any.required': DESC_REQUIRED,
  }),

  coupon_id: Joi.string().uuid({ version: 'uuidv4' }).messages({
    'string.base': COUPON_ID_FORMAT,
    'string.empty': COUPON_ID_FORMAT,
    'string.guid': COUPON_ID_FORMAT,
    'any.required': COUPON_ID_FORMAT,
  }),
});

const createCouponSchema = baseSchema.fork(
  ['coupon', 'end_date', 'discount_amount', 'description'],
  (field) => field.required()
);
// 精確比對代碼；分頁與語言沿用 pagingSchema
const queryCouponSchema = pagingSchema.keys({
  coupon: baseSchema.extract('coupon'),
});
const getCouponDetailSchema = baseSchema.fork(['coupon_id'], (field) => field.required());
const updateCouponSchema = baseSchema
  .fork(['coupon', 'end_date', 'discount_amount', 'description'], (field) => field.optional())
  .or('coupon', 'end_date', 'discount_amount', 'description')
  .messages({
    'object.missing': '請至少填寫一個欄位進行更新',
  });
const updateCouponExpirySchema = baseSchema.fork(['coupon_ids', 'end_date'], (field) =>
  field.required()
);
const deleteCouponSchema = baseSchema.fork(['coupon_ids'], (field) => field.required());
const postCouponAssignSchema = baseSchema.fork(['coupon', 'user_ids'], (field) => field.required());
const getuserCouponSchema = baseSchema.fork(['user_id'], (field) => field.required());
const deleteuserCouponSchema = baseSchema.fork(['coupon_id'], (field) => field.required());

module.exports = {
  createCouponSchema,
  queryCouponSchema,
  getCouponDetailSchema,
  updateCouponSchema,
  updateCouponExpirySchema,
  deleteCouponSchema,
  postCouponAssignSchema,
  getuserCouponSchema,
  deleteuserCouponSchema,
};
