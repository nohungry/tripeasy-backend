const Joi = require('joi');
const { pagingSchema, NO_CONTROL_CHARS } = require('./paging_Validator');
const { strictDate } = require('../dateRules');

const TOUR_REQUIRED = '請選擇至少一個行程';
const TOUR_FORMAT = '「行程」編號格式不正確';
const MAX_TOURS = 50;

// Joi 的 uuid() 也接受括號、冒號、無連字號等寫法，PG 的 uuid 不收（22P02 → 500），所以再限定標準 8-4-4-4-12
const tourId = Joi.string()
  .uuid({ version: 'uuidv4' })
  .pattern(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
  .lowercase()
  .messages({
    'string.base': TOUR_FORMAT,
    'string.empty': TOUR_FORMAT,
    'string.guid': TOUR_FORMAT,
    'string.pattern.base': TOUR_FORMAT,
  });

// 單一 UUID 或 1–50 個 UUID 的陣列。用 conditional 而不是 try，才分得出「空陣列」與「格式錯」。
// 超過 50 個沒有指定訊息，走 userMessage 的通用訊息。
const tourIds = Joi.alternatives()
  .conditional(Joi.array(), {
    then: Joi.array().items(tourId).min(1).max(MAX_TOURS).messages({
      'array.min': TOUR_REQUIRED,
      'array.includesRequiredUnknowns': TOUR_REQUIRED,
    }),
    otherwise: tourId,
  })
  .required()
  .messages({ 'any.required': TOUR_REQUIRED });

const PERCENT_MESSAGE = '「折扣百分比」必須是 1 到 99 的整數';
const discountPercent = Joi.number().integer().min(1).max(99).required().messages({
  'any.required': PERCENT_MESSAGE,
  'number.base': PERCENT_MESSAGE,
  'number.integer': PERCENT_MESSAGE,
  'number.min': PERCENT_MESSAGE,
  'number.max': PERCENT_MESSAGE,
  'number.unsafe': PERCENT_MESSAGE,
  'number.infinity': PERCENT_MESSAGE,
});

const endDate = strictDate('結束日期')
  .custom((value, helpers) => {
    const start = helpers.state.ancestors[0]?.start_date;
    // 兩個都是 YYYY-MM-DD，字串比較即日期比較；開始日期本身不合法時，由它自己的規則回報
    if (typeof start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(start) && value < start) {
      return helpers.error('date.order');
    }
    return value;
  })
  .messages({ 'date.order': '「結束日期」不可早於「開始日期」' });

const createPromotionSchema = Joi.object({
  tour_ids: tourIds,
  discount_percent: discountPercent,
  start_date: strictDate('開始日期'),
  end_date: endDate,
});

const deletePromotionSchema = Joi.object({
  tour_ids: tourIds,
});

const keywordRule = Joi.string().trim().max(100).allow('').pattern(NO_CONTROL_CHARS).messages({
  'string.base': '「關鍵字」必須為字串',
  'string.max': '「關鍵字」最長 100 字',
  'string.pattern.base': '「關鍵字」含有不允許的字元',
});

const queryPromotionSchema = pagingSchema.keys({
  keyword: keywordRule,
  country: Joi.string().allow('').pattern(NO_CONTROL_CHARS).messages({
    'string.base': '「國家」必須是文字',
    'string.pattern.base': '「國家」含有不允許的字元',
  }),
  region: Joi.string().allow('').pattern(NO_CONTROL_CHARS).messages({
    'string.base': '「地區」必須是文字',
    'string.pattern.base': '「地區」含有不允許的字元',
  }),
  create_date: strictDate('建立日期').optional(),
});

const promotionToursSchema = pagingSchema.keys({
  keyword: keywordRule,
});

module.exports = {
  queryPromotionSchema,
  createPromotionSchema,
  deletePromotionSchema,
  promotionToursSchema,
};
