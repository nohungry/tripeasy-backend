const Joi = require('joi');
const { ROLES } = require('../permissions');
const { pagingSchema, NO_CONTROL_CHARS, MULTILINE_TEXT, tourId, TOUR_REQUIRED, TOUR_FORMAT } = require('./paging_Validator');

const supportedLanguages = ['zh-TW', 'en-US'];
// 僅 userPurview（PATCH /members/roles）接受五種角色值與小寫 'user'（utils/roles.js 的 changeRoles 寫入前正規化成 'User'）；
// 列表篩選 userinfoSchema 只收 ROLES
const supportedRoles = [...ROLES, 'user'];
const supportedStatuses = ['','1', '2'];

// UUID 驗證
const UUIDField = Joi.string()
  .guid({ version: ['uuidv4', 'uuidv5'] })
  .required()
  .messages({
    'string.guid': 'ID 格式不正確，需為 UUID 格式',
    'any.required': 'ID 為必填欄位',
    'string.empty': 'ID 不可為空',
  });

// 不為空值的字串
const nonEmptyString = Joi.string().min(1).required().messages({
  'string.base': '欄位必須為字串',
  'string.empty': '欄位不得為空',
  'any.required': '欄位為必填欄位',
});
// 字串驗證
const stringField = Joi.string().allow(null, '').messages({
  'string.base': '欄位必須為字串',
});

// 語言驗證
const langSchema = Joi.string().valid(...supportedLanguages).required().messages({
    'any.required': '語系為必填欄位',
    'any.only': '語系僅支援 zh-TW 或 en-US',
    'string.empty': '語系不得為空',
  });

// 分頁驗證
const limitSchema = Joi.number().integer().min(1).required().messages({
  'number.base': 'limit 必須為數字',
  'number.min': 'limit 必須為正整數',
  'any.required': 'limit 為必填欄位',
});
const pageSchema = Joi.number().integer().min(1).required().messages({
  'number.base': 'page 必須為數字',
  'number.min': 'page 必須為正整數',
  'any.required': 'page 為必填欄位',
});

// 42
const userinfoSchema = pagingSchema.keys({
  keyword: Joi.string().trim().max(100).allow('').pattern(NO_CONTROL_CHARS).messages({
    'string.base': '「關鍵字」必須為字串',
    'string.max': '「關鍵字」最長 100 字',
    'string.pattern.base': '「關鍵字」含有不允許的字元',
  }),
  role: Joi.string().valid(...ROLES).messages({
    'any.only': '「角色」不是系統提供的選項',
    'string.base': '「角色」不是系統提供的選項',
    'string.empty': '「角色」不是系統提供的選項',
  }),
});

// 43
const userDetailinfoSchema = Joi.object({
  lang: langSchema,
  user_id: UUIDField,
});

// 44：只收標準 8-4-4-4-12（大小寫皆可），轉小寫，讓「不能改自己」的比對不被大小寫、大括號、無連字號繞過
const purviewUserIdField = Joi.string()
  .guid({ version: ['uuidv4', 'uuidv5'] })
  .pattern(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
  .lowercase()
  .required()
  .messages({
    'string.guid': '「使用者」必須是標準格式的 UUID',
    'string.pattern.base': '「使用者」必須是標準格式的 UUID',
    'any.required': '「使用者」為必填欄位',
    'string.empty': '「使用者」不可為空',
  });

const userPurviewSchema = Joi.object({
  user_ids: Joi.array().items(purviewUserIdField).min(1).required().messages({
    'array.base': '「使用者」必須為 UUID 陣列',
    'array.min': '「使用者」至少需包含一個 UUID',
    'any.required': '「使用者」為必填欄位',
  }),
  role: Joi.string()
    .valid(...supportedRoles)
    .required()
    .messages({
      'any.required': '「角色」為必填欄位',
      'any.only': '「角色」不是系統提供的選項',
      'string.empty': '「角色」不可為空',
    }),
});

// 45
const userSearchSchema = Joi.object({
  user_id: UUIDField,
});

// 異動通知：tour_ids 只收 1–50 個標準 UUID 的陣列（單一字串不收）；超過 50 個沒有指定訊息，走 userMessage 的通用訊息
const changeTourIds = Joi.array().items(tourId).min(1).max(50).required().messages({
  'array.base': TOUR_FORMAT,
  'array.min': TOUR_REQUIRED,
  'array.includesRequiredUnknowns': TOUR_REQUIRED,
  'any.required': TOUR_REQUIRED,
});

const MESSAGE_REQUIRED = '請填寫「異動內容」';
// 先 trim 再驗證與儲存（只去頭尾空白，中間的換行與 tab 原樣保留）
const changeMessage = Joi.string().trim().min(1).max(1000).pattern(MULTILINE_TEXT).required().messages({
  'any.required': MESSAGE_REQUIRED,
  'string.base': MESSAGE_REQUIRED,
  'string.empty': MESSAGE_REQUIRED,
  'string.min': MESSAGE_REQUIRED,
  'string.max': '「異動內容」最長 1000 字',
  'string.pattern.base': '「異動內容」含有不允許的字元',
});

const postChangeinfo = Joi.object({
  tour_ids: changeTourIds,
  message: changeMessage,
});

const getChangeinfo = pagingSchema.keys({
  status: Joi.string().valid('1', '2').messages({
    'any.only': '「上下架狀態」只能是 1 或 2',
    'string.base': '「上下架狀態」只能是 1 或 2',
    'string.empty': '「上下架狀態」只能是 1 或 2',
  }),
  keyword: Joi.string().trim().max(100).allow('').pattern(NO_CONTROL_CHARS).messages({
    'string.base': '「關鍵字」必須為字串',
    'string.max': '「關鍵字」最長 100 字',
    'string.pattern.base': '「關鍵字」含有不允許的字元',
  }),
  country: Joi.string().allow('').pattern(NO_CONTROL_CHARS).messages({
    'string.base': '「國家」必須是文字',
    'string.pattern.base': '「國家」含有不允許的字元',
  }),
  region: Joi.string().allow('').pattern(NO_CONTROL_CHARS).messages({
    'string.base': '「地區」必須是文字',
    'string.pattern.base': '「地區」含有不允許的字元',
  }),
  has_change: Joi.boolean().messages({
    'boolean.base': '「是否有異動」只能是 true 或 false',
  }),
});

const patchChangeinfo = Joi.object({
  tour_ids: changeTourIds,
  message: changeMessage,
});

const deleteChangeinfo = Joi.object({
  tour_ids: changeTourIds,
});

// 退款
const refundOrderSchema = Joi.object({
  order_id: Joi.string().guid({ version: ['uuidv4'] }).required().messages({
    'string.guid': 'order_id 格式不正確，需為 UUID 格式',
    'any.required': 'order_id 為必填欄位',
    'string.empty': 'order_id 不可為空',
  }),
});

module.exports = {
    refundOrderSchema,
    userinfoSchema,
    userDetailinfoSchema,
    userPurviewSchema,
    userSearchSchema,    
    postChangeinfo,
    getChangeinfo,
    patchChangeinfo,
    deleteChangeinfo
};
