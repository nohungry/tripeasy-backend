const Joi = require('joi');
const { strictDate } = require('../dateRules');
const { pagingSchema, NO_CONTROL_CHARS } = require('./paging_Validator');

// ============ 用於「查詢」功能的常數與驗證模型 (必須保留) ============
const supportedLanguages = ['zh-TW', 'en-US'];
const supportedType = ['tourgroup', 'backpacker'];
const supportedStatuses = ['','1', '2'];
const itemOptions = {
  tourgroup: ['travel'],
  backpacker: ['hotel', 'food', 'spot'],
};
const supportedTags = [
  '探索冒險',
  '放鬆療癒',
  '文化體驗',
  '美食探索',
  '都市感官',
  '自然療癒',
  '親子家庭',
  '拍照打卡',
  '懶人輕鬆',
  '特殊主題',
];

const queryschema = Joi.object({
  type: Joi.string()
    .valid(...supportedType)
    .optional()
    .messages({
      'any.only': `「大分類」僅能為 ${supportedType.join('、')}`,
      'string.base': '「大分類」必須是字串',
    }),
  item: Joi.string().optional().messages({
    'string.base': '「小分類」必須是字串',
    'string.empty': '「小分類」不可為空',
  }),
  tag: Joi.string()
    .valid(...supportedTags)
    .optional()
    .messages({
      'string.base': '「標籤」必須是字串',
      'any.only': `「標籤」僅能為 ${supportedTags.join('、')}`,
    }),
  country: Joi.string().optional().messages({
    'string.base': '「國家」必須是字串',
    'string.empty': '「國家」不可為空',
  }),
  region: Joi.string().optional().messages({
    'string.base': '「地區」必須是字串',
    'string.empty': '「地區」不可為空',
  }),
  min_price: Joi.number().optional().messages({
    'number.base': '「最低價格」必須是數字',
    'number.unsafe': '「最低價格」數值超出範圍',
  }),
  max_price: Joi.number().optional().messages({
    'number.base': '「最高價格」必須是數字',
    'number.unsafe': '「最高價格」數值超出範圍',
  }),
  start_date: strictDate('出發日期').optional(),
  end_date: strictDate('結束日期').optional(),
  keyword: Joi.string().optional().messages({
    'string.base': '「關鍵字」必須是字串',
    'string.empty': '「關鍵字」不可為空',
  }),
  duration: Joi.number().integer().optional().messages({
    'number.base': '「天數」必須是數字',
    'number.integer': '「天數」必須是整數',
    'number.unsafe': '「天數」數值超出範圍',
  }),
  page: Joi.number().integer().min(1).default(1).required().messages({
    'any.required': '請輸入「頁數」',
    'number.base': '「頁數」必須是數字',
    'number.min': '「頁數」必須大於等於 1',
    'number.integer': '「頁數」必須是整數',
    'number.unsafe': '「頁數」數值超出範圍',
  }),
  limit: Joi.number().integer().min(1).default(10).required().messages({
    'any.required': '請輸入「每頁筆數」',
    'number.base': '「每頁筆數」必須是數字',
    'number.min': '「每頁筆數」必須大於等於 1',
    'number.integer': '「每頁筆數」必須是整數',
    'number.unsafe': '「每頁筆數」數值超出範圍',
  }),
  sort_by: Joi.string().valid('price', 'date').default('date').required().messages({
    'any.required': '請輸入「排序欄位」',
    'string.base': '「排序欄位」必須是字串',
    'any.only': '「排序欄位」僅能為 price 或 date',
  }),
  order: Joi.string().valid('asc', 'desc').default('asc').required().messages({
    'any.required': '請輸入「排序方向」',
    'string.base': '「排序方向」必須是字串',
    'any.only': '「排序方向」僅能為 asc 或 desc',
  }),
  lang: Joi.string()
    .valid(...supportedLanguages)
    .default('zh-TW')
    .required()
    .messages({
      'any.required': '請輸入「語言」',
      'string.base': '「語言」必須是字串',
      'any.only': `「語言」僅能為 ${supportedLanguages.join('、')}`,
    }),
}).custom((value, helpers) => {
  const { type, item, start_date, end_date, min_price, max_price, duration } = value;
  if (type && item) {
    const validItems = itemOptions[type];
    if (!validItems || !validItems.includes(item)) {
      return helpers.message(
        `當「大分類」為「${type}」時，「小分類」僅能為：${validItems ? validItems.join('、') : '（無可選項）'}`
      );
    }
  }
  if (start_date && end_date && new Date(start_date) > new Date(end_date)) {
    return helpers.message('「出發日期」不可晚於「結束日期」');
  }
  if (typeof min_price === 'number' && typeof max_price === 'number' && min_price > max_price) {
    return helpers.message('「最低價格」不可大於「最高價格」');
  }
  if (start_date && end_date && typeof duration === 'number') {
    const startUTC = Date.parse(start_date);
    const endUTC = Date.parse(end_date);
    const days = Math.floor((endUTC - startUTC) / (1000 * 60 * 60 * 24)) + 1;
    if (duration > days) {
      return helpers.message(
        `「天數」不可大於出發日期到結束日期涵蓋的天數（目前區間共 ${days} 天）`
      );
    }
  }
  return value;
});

// ============ 其他基本驗證模型 (必須保留) ============
const baseSchema = Joi.object({
  page: Joi.number().integer().min(1).default(1).messages({
    'number.base': '「page」必須是數字',
    'number.integer': '「page」必須是整數',
    'number.min': '「page」至少是 1',
    'any.required': '「page」為必填欄位',
  }),
  limit: Joi.number().integer().min(1).default(4).messages({
    'number.base': '「limit」必須是數字',
    'number.integer': '「limit」必須是整數',
    'number.min': '「limit」至少是 1',
    'any.required': '「limit」為必填欄位',
  }),
  lang: Joi.string()
    .valid(...supportedLanguages)
    .default('zh-TW')
    .messages({
      'any.only': `「lang」僅支援：${supportedLanguages.join('、')}`,
      'string.base': '「lang」必須是文字',
      'any.required': '「lang」為必填欄位',
    }),
});

const tourIDSchema = Joi.object({
  tour_id: Joi.string().uuid({ version: 'uuidv4' }).required().messages({
    'string.base': '「tour_id」必須是文字',
    'string.guid': '「tour_id」必須是有效的 UUID 格式',
    'any.required': '「tour_id」為必填欄位',
  }),
});

const detailsSchema = baseSchema.fork(['lang'], (field) => field.required());
const reviewSchema = baseSchema.fork(['page', 'limit', 'lang'], (field) => field.required());
const hiddenPlaySchema = baseSchema.fork(['page', 'limit', 'lang'], (field) => field.required());

// UUID 驗證
const UUIDField = Joi.string().guid({ version: ['uuidv4', 'uuidv5'] }).required().messages({
    'string.guid': 'ID 格式不正確，需為 UUID 格式',
    'any.required': 'ID 為必填欄位',
    'string.empty': 'ID 不可為空',
  });

// ============ 用於「新增」功能的巢狀驗證模型 ============

// 字串長度上限：依 V1__tripeasy_sql.sql 的欄位長度（新增與編輯共用同一份）
//   tour：country／region VARCHAR(100)（:79-80）、google_map_url／calendar_url VARCHAR(255)（:82-83）
//   tour_detail.feature_desc1~3 VARCHAR(255)（:112-116）、restaurant.website_url VARCHAR(255)（:131）
//   restaurant_menu.name VARCHAR(255)（:157）、hotel_room.image_desc VARCHAR(255)（:194）
//   hotel_room.title 是 VARCHAR(255)（:190），但 cart_item／order_item.room_type 是 VARCHAR(100)（:260、:298），
//   房型名稱超過 100 字加入購物車會 500，所以房型名稱上限用 100
const MAX_LEN_100 = 100;
const MAX_LEN_255 = 255;
// 整數上限：INTEGER 2147483647、SMALLINT 32767（tour.price／days、restaurant.reservation_limit、hotel_room.capacity／room_count；
// preference1~3 是 SMALLINT）。超出會在寫入時 500，所以新增與編輯都在驗證階段擋下
const MAX_INT = 2147483647;
const MAX_SMALLINT = 32767;

// 原始的 tourDetailSchema (包含圖片 URL 驗證) - 給未來其他 API 使用
const tourDetailSchemaWithUrls = Joi.object({
  feature_img1: Joi.string().uri().required().messages({ 
    'string.uri': '「feature_img1」連結格式不正確', 
    'any.required': '請提供「feature_img1」', 
    'string.empty': '「feature_img1」不可為空' 
  }),
  feature_desc1: Joi.string().required().max(MAX_LEN_255).messages({ 
    'any.required': '請提供「feature_desc1」', 
    'string.empty': '「feature_desc1」不可為空', 
    'string.max': '「特色說明一」超過長度上限' 
  }),
  feature_img2: Joi.string().uri().required().messages({ 
    'string.uri': '「feature_img2」連結格式不正確', 
    'any.required': '請提供「feature_img2」', 
    'string.empty': '「feature_img2」不可為空' 
  }),
  feature_desc2: Joi.string().required().max(MAX_LEN_255).messages({ 
    'any.required': '請提供「feature_desc2」', 
    'string.empty': '「feature_desc2」不可為空', 
    'string.max': '「特色說明二」超過長度上限' 
  }),
  feature_img3: Joi.string().uri().required().messages({ 
    'string.uri': '「feature_img3」連結格式不正確', 
    'any.required': '請提供「feature_img3」', 
    'string.empty': '「feature_img3」不可為空' 
  }),
  feature_desc3: Joi.string().required().max(MAX_LEN_255).messages({ 
    'any.required': '請提供「feature_desc3」', 
    'string.empty': '「feature_desc3」不可為空', 
    'string.max': '「特色說明三」超過長度上限' 
  }),
  itinerary: Joi.string().required().messages({ 
    'any.required': '請提供「itinerary」', 
    'string.empty': '「itinerary」不可為空' 
  }),
});

// Firebase 上傳用的 tourDetailSchema (不含圖片 URL 驗證) - 給 No.46 使用
const tourDetailSchema = Joi.object({
  feature_desc1: Joi.string().required().max(MAX_LEN_255).messages({ 
    'any.required': '請提供「feature_desc1」', 
    'string.empty': '「feature_desc1」不可為空', 
    'string.max': '「特色說明一」超過長度上限' 
  }),
  feature_desc2: Joi.string().required().max(MAX_LEN_255).messages({ 
    'any.required': '請提供「feature_desc2」', 
    'string.empty': '「feature_desc2」不可為空', 
    'string.max': '「特色說明二」超過長度上限' 
  }),
  feature_desc3: Joi.string().required().max(MAX_LEN_255).messages({ 
    'any.required': '請提供「feature_desc3」', 
    'string.empty': '「feature_desc3」不可為空', 
    'string.max': '「特色說明三」超過長度上限' 
  }),
  itinerary: Joi.string().required().messages({ 
    'any.required': '請提供「itinerary」', 
    'string.empty': '「itinerary」不可為空' 
  }),
});

// 營業時間（新增與編輯共用）：week 為完整英文名；business_hours 為一段或多段補零的 HH:MM~HH:MM，多段以「, 」串接，
// 00:00 可當結束時間（跨午夜）。補零之後同一天內的文字排序等於時間順序（GET 詳情依 week, business_hours 排序）。
const WEEK_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const HOUR_SLOT = '(?:[01]\\d|2[0-3]):[0-5]\\d~(?:[01]\\d|2[0-3]):[0-5]\\d';
const BUSINESS_HOURS_PATTERN = new RegExp(`^${HOUR_SLOT}(?:, ${HOUR_SLOT})*$`);
const BUSINESS_HOURS_MESSAGE = '「營業時間」格式需為補零的 HH:MM~HH:MM，多段請以逗號加空白串接，例如 11:00~14:00, 17:00~21:00';
const restaurantBusinessSchema = Joi.object({
  week: Joi.string().required().valid(...WEEK_NAMES).messages({
    'any.required': '請提供「星期」',
    'string.empty': '「星期」不可為空',
    'string.base': '「星期」必須是文字',
    'any.only': '「星期」必須是 Monday 到 Sunday 的英文全名',
  }),
  business_hours: Joi.string().required().pattern(BUSINESS_HOURS_PATTERN).messages({
    'any.required': '請提供「營業時間」',
    'string.empty': BUSINESS_HOURS_MESSAGE,
    'string.base': '「營業時間」必須是文字',
    'string.pattern.base': BUSINESS_HOURS_MESSAGE,
  }),
}).messages({ 'object.unknown': '不支援的欄位', 'object.base': '營業時間資料格式不正確' });

const restaurantMenuSchema = Joi.object({
  name: Joi.string().required().max(MAX_LEN_255).messages({ 
    'any.required': '請提供「name」', 
    'string.empty': '「name」不可為空', 
    'string.max': '「菜名」超過長度上限' 
  }),
  price: Joi.number().min(0).required().messages({ 
    'number.base': '「price」必須是數字', 
    'number.min': '「price」不可為負數', 
    'any.required': '請提供「price」' 
  }),
  description: Joi.string().optional().allow('', null),
});

const restaurantSchema = Joi.object({
  reservation_limit: Joi.number().integer().min(0).max(MAX_INT).required().messages({ 
    'number.max': '「每日預約上限」超過上限', 
    'number.base': '「reservation_limit」必須是數字', 
    'number.integer': '「reservation_limit」必須是整數', 
    'number.min': '「reservation_limit」不可為負數', 
    'any.required': '請提供「reservation_limit」' 
  }),
  website_info: Joi.string().required().messages({ 
    'any.required': '請提供「website_info」', 
    'string.empty': '「website_info」不可為空' 
  }),
  website_url: Joi.string().uri().required().max(MAX_LEN_255).messages({ 
    'string.uri': '「website_url」連結格式不正確', 
    'any.required': '請提供「website_url」', 
    'string.empty': '「website_url」不可為空', 
    'string.max': '「餐廳網址」超過長度上限' 
  }),
  business_hours_list: Joi.array().items(restaurantBusinessSchema).optional().min(0).messages({ 
    'array.base': '「business_hours_list」必須是陣列格式' 
  }),
  menu_items: Joi.array().items(restaurantMenuSchema).optional().min(0).messages({ 
    'array.base': '「menu_items」必須是陣列格式' 
  }),
});

const hotelRoomSchema = Joi.object({
  title: Joi.string().required().max(MAX_LEN_100).messages({ 
    'any.required': '請提供「title」', 
    'string.empty': '「title」不可為空', 
    'string.max': '「房型名稱」超過長度上限' 
  }),
  capacity: Joi.number().integer().min(1).max(MAX_INT).required().messages({ 
    'number.max': '「可住人數」超過上限', 
    'number.base': '「capacity」必須是數字', 
    'number.integer': '「capacity」必須是整數', 
    'number.min': '「capacity」至少為 1', 
    'any.required': '請提供「capacity」' 
  }),
  room_count: Joi.number().integer().min(1).max(MAX_INT).required().messages({ 
    'number.max': '「房間數」超過上限', 
    'number.base': '「room_count」必須是數字', 
    'number.integer': '「room_count」必須是整數', 
    'number.min': '「room_count」至少為 1', 
    'any.required': '請提供「room_count」' 
  }),
  image: Joi.string().uri().required().messages({ 
    'string.uri': '「image」連結格式不正確', 
    'any.required': '請提供「image」', 
    'string.empty': '「image」不可為空' 
  }),
  image_desc: Joi.string().required().max(MAX_LEN_255).messages({ 
    'any.required': '請提供「image_desc」', 
    'string.empty': '「image_desc」不可為空', 
    'string.max': '「房型圖片說明」超過長度上限' 
  }),
});

const hotelSchema = Joi.object({
  facility_desc: Joi.string().optional().allow('', null),
  food_desc: Joi.string().optional().allow('', null),
  room_desc: Joi.string().optional().allow('', null),
  leisure_desc: Joi.string().optional().allow('', null),
  traffic_desc: Joi.string().optional().allow('', null),
  other_desc: Joi.string().optional().allow('', null),
  rooms: Joi.array().items(hotelRoomSchema).optional().min(0).messages({ 
    'array.base': '「rooms」必須是陣列格式' 
  }),
});

// ============ 用於「新增」功能的驗證模型 ============

const commonProductFields = {
  product_name: Joi.string().required().max(255).messages({ 
    'string.empty': '「product_name」不可為空', 
    'string.max': '「product_name」最多 255 個字元', 
    'any.required': '請提供「product_name」' 
  }),
  product_price: Joi.number().integer().required().min(0).max(MAX_INT).messages({ 
    'number.max': '「價格」超過上限', 
    'number.base': '「product_price」必須是數字', 
    'number.integer': '「價格」必須是整數', 
    'number.min': '「product_price」不可為負數', 
    'any.required': '請提供「product_price」' 
  }),
  product_description: Joi.string().required().messages({ 
    'string.empty': '「product_description」不可為空', 
    'any.required': '請提供「product_description」' 
  }),
  product_type: Joi.string().required().valid('tourgroup', 'backpacker').messages({ 
    'string.empty': '「product_type」不可為空', 
    'any.only': '「product_type」僅能為 tourgroup 或 backpacker', 
    'any.required': '請提供「product_type」' 
  }),
  product_item: Joi.string().required().valid('travel', 'food', 'spot', 'hotel').messages({ 
    'string.empty': '「product_item」不可為空', 
    'any.only': '「product_item」僅能為 travel、food、spot 或 hotel', 
    'any.required': '請提供「product_item」' 
  }),
  product_status: Joi.number().integer().required().valid(1, 2).messages({ 
    'number.base': '「product_status」必須是數字', 
    'number.integer': '「product_status」必須是整數', 
    'any.only': '「product_status」僅能為 1 或 2', 
    'any.required': '請提供「product_status」' 
  }),
  product_slogan: Joi.string().required().max(255).messages({ 
    'string.empty': '「product_slogan」不可為空', 
    'string.max': '「product_slogan」最多 255 個字元', 
    'any.required': '請提供「product_slogan」' 
  }),
  product_days: Joi.number().integer().required().min(1).max(MAX_INT).messages({ 
    'number.max': '「天數」超過上限', 
    'number.base': '「product_days」必須是數字', 
    'number.integer': '「product_days」必須是整數', 
    'number.min': '「product_days」必須大於 0', 
    'any.required': '請提供「product_days」' 
  }),
  product_country: Joi.string().required().max(MAX_LEN_100).messages({ 
    'string.empty': '「product_country」不可為空', 
    'string.max': '「國家」超過長度上限', 
    'any.required': '請提供「product_country」' 
  }),
  product_region: Joi.string().required().max(MAX_LEN_100).messages({ 
    'string.empty': '「product_region」不可為空', 
    'string.max': '「地區」超過長度上限', 
    'any.required': '請提供「product_region」' 
  }),
  product_address: Joi.string().required().messages({ 
    'string.empty': '「product_address」不可為空', 
    'any.required': '請提供「product_address」' 
  }),
  product_google_map_url: Joi.string().required().uri().max(MAX_LEN_255).messages({ 
    'string.empty': '「product_google_map_url」不可為空', 
    'string.uri': '「product_google_map_url」連結格式不正確', 
    'string.max': '「地圖連結」超過長度上限', 
    'any.required': '請提供「product_google_map_url」' 
  }),
  product_calendar_url: Joi.string().required().uri().max(MAX_LEN_255).messages({ 
    'string.empty': '「product_calendar_url」不可為空', 
    'string.uri': '「product_calendar_url」連結格式不正確', 
    'string.max': '「行事曆連結」超過長度上限', 
    'any.required': '請提供「product_calendar_url」' 
  }),
  product_preference1: Joi.number().integer().required().min(1).max(MAX_SMALLINT).messages({ 
    'number.min': '「偏好一」不可小於允許的最小值', 
    'number.max': '「偏好一」超過上限', 
    'number.base': '「product_preference1」必須是數字', 
    'number.integer': '「product_preference1」必須是整數', 
    'any.required': '請提供「product_preference1」' 
  }),
  product_preference2: Joi.number().integer().required().min(1).max(MAX_SMALLINT).messages({ 
    'number.min': '「偏好二」不可小於允許的最小值', 
    'number.max': '「偏好二」超過上限', 
    'number.base': '「product_preference2」必須是數字', 
    'number.integer': '「product_preference2」必須是整數', 
    'any.required': '請提供「product_preference2」' 
  }),
  product_preference3: Joi.number().integer().required().min(1).max(MAX_SMALLINT).messages({ 
    'number.min': '「偏好三」不可小於允許的最小值', 
    'number.max': '「偏好三」超過上限', 
    'number.base': '「product_preference3」必須是數字', 
    'number.integer': '「product_preference3」必須是整數', 
    'any.required': '請提供「product_preference3」' 
  }),
  product_notice: Joi.string().optional().allow('', null),
  product_start_date: Joi.date().iso().optional().allow(null).messages({ 
    'date.format': '「product_start_date」格式錯誤，需為 ISO 格式' 
  }),
  product_end_date: Joi.date().iso().optional().allow(null)
    .when('product_start_date', { 
      is: Joi.date().iso().required(), 
      then: Joi.date().iso().greater(Joi.ref('product_start_date')), 
      otherwise: Joi.optional() 
    })
    .messages({ 
      'date.format': '「product_end_date」格式錯誤，需為 ISO 格式', 
      'date.greater': '「product_end_date」必須晚於「product_start_date」' 
    }),
};

const imageDescFields = {
  product_img1_desc: Joi.string().required().max(255).messages({ 
    'string.empty': '「product_img1_desc」不可為空', 
    'string.max': '「product_img1_desc」最多 255 個字元', 
    'any.required': '請提供「product_img1_desc」' 
  }),
  product_img2_desc: Joi.string().required().max(255).messages({ 
    'string.empty': '「product_img2_desc」不可為空', 
    'string.max': '「product_img2_desc」最多 255 個字元', 
    'any.required': '請提供「product_img2_desc」' 
  }),
  product_img3_desc: Joi.string().required().max(255).messages({ 
    'string.empty': '「product_img3_desc」不可為空', 
    'string.max': '「product_img3_desc」最多 255 個字元', 
    'any.required': '請提供「product_img3_desc」' 
  }),
  product_img4_desc: Joi.string().required().max(255).messages({ 
    'string.empty': '「product_img4_desc」不可為空', 
    'string.max': '「product_img4_desc」最多 255 個字元', 
    'any.required': '請提供「product_img4_desc」' 
  }),
  product_img5_desc: Joi.string().required().max(255).messages({ 
    'string.empty': '「product_img5_desc」不可為空', 
    'string.max': '「product_img5_desc」最多 255 個字元', 
    'any.required': '請提供「product_img5_desc」' 
  }),
  product_img6_desc: Joi.string().required().max(255).messages({ 
    'string.empty': '「product_img6_desc」不可為空', 
    'string.max': '「product_img6_desc」最多 255 個字元', 
    'any.required': '請提供「product_img6_desc」' 
  }),
};

// 原始版本 (包含圖片 URL 驗證) - 未來其他 API 可能使用
const createProductSchema = Joi.object({
  ...commonProductFields,
  product_cover_image: Joi.string().required().uri().messages({ 
    'string.empty': '「product_cover_image」不可為空', 
    'string.uri': '「product_cover_image」連結格式不正確', 
    'any.required': '請提供「product_cover_image」' 
  }),
  product_img1: Joi.string().required().uri().messages({ 
    'string.empty': '「product_img1」不可為空', 
    'string.uri': '「product_img1」連結格式不正確', 
    'any.required': '請提供「product_img1」' 
  }),
  product_img2: Joi.string().required().uri().messages({ 
    'string.empty': '「product_img2」不可為空', 
    'string.uri': '「product_img2」連結格式不正確', 
    'any.required': '請提供「product_img2」' 
  }),
  product_img3: Joi.string().required().uri().messages({ 
    'string.empty': '「product_img3」不可為空', 
    'string.uri': '「product_img3」連結格式不正確', 
    'any.required': '請提供「product_img3」' 
  }),
  product_img4: Joi.string().required().uri().messages({ 
    'string.empty': '「product_img4」不可為空', 
    'string.uri': '「product_img4」連結格式不正確', 
    'any.required': '請提供「product_img4」' 
  }),
  product_img5: Joi.string().required().uri().messages({ 
    'string.empty': '「product_img5」不可為空', 
    'string.uri': '「product_img5」連結格式不正確', 
    'any.required': '請提供「product_img5」' 
  }),
  product_img6: Joi.string().required().uri().messages({ 
    'string.empty': '「product_img6」不可為空', 
    'string.uri': '「product_img6」連結格式不正確', 
    'any.required': '請提供「product_img6」' 
  }),
  ...imageDescFields,
  // 使用包含 URL 驗證的版本
  product_detail: tourDetailSchemaWithUrls.optional(),
  product_restaurant: restaurantSchema.optional(),
  product_hotel: hotelSchema.optional(),
});

// 新增：給 No.46 Firebase 上傳使用的驗證模型 (不含圖片 URL 驗證)
const createProductSchemaWithoutImageUrls = Joi.object({
  ...commonProductFields,
  ...imageDescFields,
  // 使用不含 URL 驗證的版本（特色圖片會透過檔案上傳）
  product_detail: tourDetailSchema.optional(),
  product_restaurant: restaurantSchema.optional(),
  product_hotel: hotelSchema.optional(),
});

// ============ 用於「編輯」功能的驗證模型（No.49） ============
// 欄位名同新增（扁平 product_* 加 product_detail／product_restaurant／product_hotel），圖片為網址，不收 product_status
// （出現就 400；上下架只走 PATCH /status）。所有訊息以中文欄位名稱表達，不含參數名（GC11）。
const UPDATE_LABELS = {
  product_name: '商品名稱', product_price: '價格', product_description: '商品描述', product_type: '大分類',
  product_item: '小分類', product_slogan: '標語', product_days: '天數', product_country: '國家',
  product_region: '地區', product_address: '地址', product_google_map_url: '地圖連結',
  product_calendar_url: '行事曆連結', product_preference1: '偏好一', product_preference2: '偏好二',
  product_preference3: '偏好三', product_notice: '注意事項', product_start_date: '開始日期',
  product_end_date: '結束日期', product_cover_image: '封面圖片',
  product_img1: '圖片一', product_img2: '圖片二', product_img3: '圖片三',
  product_img4: '圖片四', product_img5: '圖片五', product_img6: '圖片六',
  product_img1_desc: '圖片一說明', product_img2_desc: '圖片二說明', product_img3_desc: '圖片三說明',
  product_img4_desc: '圖片四說明', product_img5_desc: '圖片五說明', product_img6_desc: '圖片六說明',
};
const labelMessages = (label) => ({
  'any.required': `請提供「${label}」`,
  'any.only': `「${label}」不是系統提供的選項`,
  'string.base': `「${label}」必須是文字`,
  'string.empty': `「${label}」不可為空`,
  'string.max': `「${label}」超過長度上限`,
  'string.uri': `「${label}」連結格式不正確`,
  'string.guid': `「${label}」格式不正確`,
  'number.base': `「${label}」必須是數字`,
  'number.integer': `「${label}」必須是整數`,
  'number.min': `「${label}」不可小於允許的最小值`,
  'number.max': `「${label}」超過上限`,
  'date.base': `「${label}」日期格式不正確`,
  'date.format': `「${label}」日期格式不正確`,
  'date.greater': `「${label}」必須晚於開始日期`,
  'array.base': `「${label}」必須是清單`,
});
const labelled = (field, label) => field.messages(labelMessages(label));
const NO_UNKNOWN = { 'object.unknown': '不支援的欄位', 'object.base': '資料格式不正確' };

const updateCommonFields = Object.fromEntries(
  Object.entries(commonProductFields)
    .filter(([key]) => key !== 'product_status')
    .map(([key, field]) => [key, labelled(field, UPDATE_LABELS[key])])
);
// seed 的 food／hotel／spot 行程 days 為 0（POST 要求 >= 1）；編輯要能原封不動存回，所以這三類編輯允許 0
// travel 仍要至少 1 天；POST 維持所有類別至少 1（編輯與新增的天數規則不對稱，spec §13 第 15 點）
updateCommonFields.product_days = labelled(
  Joi.number().integer().required().max(MAX_INT).when('product_item', {
    is: 'travel',
    then: Joi.number().min(1),
    otherwise: Joi.number().min(0),
  }),
  UPDATE_LABELS.product_days
);
const updateImageFields = Object.fromEntries(
  [
    'product_cover_image', 'product_img1', 'product_img2', 'product_img3', 'product_img4', 'product_img5', 'product_img6',
  ].map((key) => [key, labelled(Joi.string().required().uri(), UPDATE_LABELS[key])])
);
const updateImageDescFields = Object.fromEntries(
  Object.entries(imageDescFields).map(([key, field]) => [key, labelled(field, UPDATE_LABELS[key])])
);

const updateDetailSchema = Joi.object({
  feature_img1: labelled(Joi.string().uri().required(), '特色圖片一'),
  feature_desc1: labelled(Joi.string().required().max(MAX_LEN_255), '特色說明一'),
  feature_img2: labelled(Joi.string().uri().required(), '特色圖片二'),
  feature_desc2: labelled(Joi.string().required().max(MAX_LEN_255), '特色說明二'),
  feature_img3: labelled(Joi.string().uri().required(), '特色圖片三'),
  feature_desc3: labelled(Joi.string().required().max(MAX_LEN_255), '特色說明三'),
  itinerary: labelled(Joi.string().required(), '行程簡介'),
}).messages(NO_UNKNOWN);

const updateMenuItemSchema = Joi.object({
  name: labelled(Joi.string().required().max(MAX_LEN_255), '菜名'),
  price: labelled(Joi.number().min(0).required(), '菜價'),
  description: labelled(Joi.string().optional().allow('', null), '菜單說明'),
}).messages(NO_UNKNOWN);

// 營業時間與菜單是「整份取代」，所以兩個清單在編輯時必填（沒帶不代表保留，避免誤清空）
const updateRestaurantSchema = Joi.object({
  reservation_limit: labelled(Joi.number().integer().min(0).max(MAX_INT).required(), '每日預約上限'),
  website_info: labelled(Joi.string().required(), '餐廳介紹'),
  website_url: labelled(Joi.string().uri().required().max(MAX_LEN_255), '餐廳網址'),
  business_hours_list: labelled(Joi.array().items(restaurantBusinessSchema).required(), '營業時間清單'),
  menu_items: labelled(Joi.array().items(updateMenuItemSchema).required(), '菜單'),
}).messages(NO_UNKNOWN);

const updateRoomSchema = Joi.object({
  hotel_room_id: labelled(Joi.string().guid().optional(), '房型編號'),
  title: labelled(Joi.string().required().max(MAX_LEN_100), '房型名稱'),
  capacity: labelled(Joi.number().integer().min(1).max(MAX_INT).required(), '可住人數'),
  room_count: labelled(Joi.number().integer().min(0).max(MAX_INT).required(), '房間數'),
  image: labelled(Joi.string().uri().required(), '房型圖片'),
  image_desc: labelled(Joi.string().required().max(MAX_LEN_255), '房型圖片說明'),
}).messages(NO_UNKNOWN);

const updateHotelSchema = Joi.object({
  facility_desc: labelled(Joi.string().optional().allow('', null), '設施說明'),
  food_desc: labelled(Joi.string().optional().allow('', null), '餐飲說明'),
  room_desc: labelled(Joi.string().optional().allow('', null), '客房說明'),
  leisure_desc: labelled(Joi.string().optional().allow('', null), '休閒說明'),
  traffic_desc: labelled(Joi.string().optional().allow('', null), '交通說明'),
  other_desc: labelled(Joi.string().optional().allow('', null), '其他說明'),
  rooms: labelled(Joi.array().items(updateRoomSchema).optional(), '房型清單'),
}).messages(NO_UNKNOWN);

const updateProductSchema = Joi.object({
  ...updateCommonFields,
  ...updateImageFields,
  ...updateImageDescFields,
  product_detail: updateDetailSchema.optional(),
  product_restaurant: updateRestaurantSchema.optional(),
  product_hotel: updateHotelSchema.optional(),
}).messages(NO_UNKNOWN);

//47
// 後台商品列表：篩選皆選填；status 空字串代表不篩選；分頁預設 limit 10（維持舊行為）、上限 50
const STATUS_MESSAGE = '「上下架狀態」不是系統提供的選項';
const getTourSearch = pagingSchema
  .fork('limit', (schema) => schema.default(10))
  .keys({
    status: Joi.string().valid(...supportedStatuses).optional().messages({
      'any.only': STATUS_MESSAGE,
      'string.base': STATUS_MESSAGE,
    }),
    country: Joi.string().allow('').optional().pattern(NO_CONTROL_CHARS).messages({
      'string.base': '「國家」必須是文字',
      'string.pattern.base': '「國家」含有不允許的字元',
    }),
    region: Joi.string().allow('').optional().pattern(NO_CONTROL_CHARS).messages({
      'string.base': '「地區」必須是文字',
      'string.pattern.base': '「地區」含有不允許的字元',
    }),
    create_date: strictDate('建立日期').optional(),
    keyword: Joi.string().trim().max(100).allow('').optional().pattern(NO_CONTROL_CHARS).messages({
      'string.base': '「關鍵字」必須是文字',
      'string.max': '「關鍵字」最長 100 字',
      'string.pattern.base': '「關鍵字」含有不允許的字元',
    }),
  });

//48
const getAdmin_tourDetail = Joi.object({
  tour_id: UUIDField  
});

//50
const patchTourProduct = Joi.object({
  tour_ids: Joi.array().items(UUIDField).min(1).required().messages({
    'array.base': 'tour_ids 必須為 UUID 陣列',
    'array.min': 'tour_ids 至少需包含一個 UUID',
    'any.required': 'tour_ids 為必填欄位',
  }),
  // 列表篩選的 supportedStatuses 含空字串（代表不篩選）；上下架不可以，否則空字串通過驗證後寫入 SMALLINT 會 500
  tour_status: Joi.string().valid('1', '2').required().messages({
    'any.required': '「上下架狀態」為必填欄位',
    'any.only': '「上下架狀態」僅支援 1 或 2',
    'string.base': '「上下架狀態」僅支援 1 或 2',
    'string.empty': '「上下架狀態」僅支援 1 或 2',
  }),
});

//51
const delete_tourProduct = Joi.object({
  tour_ids:  Joi.array().items(UUIDField).min(1).required().messages({
      'array.base': '「行程」必須為 UUID 陣列',
      'array.min': '「行程」至少需包含一個 UUID',
      'array.includesRequiredUnknowns': '「行程」至少需包含一個 UUID',
      'any.required': '「行程」為必填欄位',
  })
})

// 寫評論的 body（P3 spec §5.3）
const RATING_MESSAGE = '「rating」必須是 1 到 5 的整數';
const reviewBodySchema = Joi.object({
  rating: Joi.number().integer().min(1).max(5).strict().required().messages({
    'number.base': RATING_MESSAGE,
    'number.integer': RATING_MESSAGE,
    'number.min': RATING_MESSAGE,
    'number.max': RATING_MESSAGE,
    'any.required': '請輸入「rating」',
  }),
  content: Joi.string().trim().min(1).max(500).required().messages({
    'string.base': '「content」必須是文字',
    'string.empty': '「content」不得為空白',
    'string.min': '「content」不得為空白',
    'string.max': '「content」不可超過 500 字',
    'any.required': '請輸入「content」',
  }),
}).messages({
  'object.unknown': '不支援的欄位「{#key}」',
});

// 分享隱藏玩法的 body（P3 spec §5.3）
const URL_MESSAGE = '「url」必須是 http 或 https 網址';
const hiddenShareBodySchema = Joi.object({
  title: Joi.string().trim().min(1).max(50).required().messages({
    'string.base': '「title」必須是文字',
    'string.empty': '「title」不得為空白',
    'string.min': '「title」不得為空白',
    'string.max': '「title」不可超過 50 字',
    'any.required': '請輸入「title」',
  }),
  content: Joi.string().trim().min(1).max(1000).required().messages({
    'string.base': '「content」必須是文字',
    'string.empty': '「content」不得為空白',
    'string.min': '「content」不得為空白',
    'string.max': '「content」不可超過 1000 字',
    'any.required': '請輸入「content」',
  }),
  url: Joi.string().trim().uri({ scheme: ['http', 'https'] }).max(255).optional().messages({
    'string.base': URL_MESSAGE,
    'string.empty': URL_MESSAGE,
    'string.uri': URL_MESSAGE,
    'string.uriCustomScheme': URL_MESSAGE,
    'string.max': '「url」不可超過 255 字',
  }),
}).messages({
  'object.unknown': '不支援的欄位「{#key}」',
});

module.exports = {
  // 查詢與詳情用
  tourIDSchema,
  reviewBodySchema,
  hiddenShareBodySchema,
  queryschema,
  detailsSchema,
  reviewSchema,
  hiddenPlaySchema,
  getTourSearch,
  getAdmin_tourDetail,
  patchTourProduct,
  updateProductSchema,                    // 編輯用（No.49）：欄位同新增，圖片為網址，不收 product_status
  delete_tourProduct,
  // 新增用
  createProductSchema,                    // 原始版本（當需要直接傳遞 URL 時使用）
  createProductSchemaWithoutImageUrls,    // Firebase 檔案上傳流程使用（No.46）
};
