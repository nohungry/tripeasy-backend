const Joi = require('joi');
const { NO_CONTROL_CHARS, MULTILINE_TEXT, standardUuid } = require('./paging_Validator');

const ID_FORMAT = '「常見問題」編號格式不正確';
const FAQ_IDS_REQUIRED = '請提供要排序的常見問題';
const NO_FIELD = '請至少填寫一個欄位進行更新';
const PUBLISHED_INVALID = '「是否發佈」必須是 true 或 false';

// 先 trim 再驗證與儲存（只去頭尾空白）；分類與問題是單行文字，答案是多行文字（純文字，後端不做 HTML 過濾，前端不得以 HTML 渲染）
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

const category = text('分類', 50, NO_CONTROL_CHARS);
const question = text('問題', 200, NO_CONTROL_CHARS);
const answer = text('答案', 2000, MULTILINE_TEXT);
const isPublished = Joi.boolean().messages({
  'boolean.base': PUBLISHED_INVALID,
  'any.required': PUBLISHED_INVALID,
});

// 新增：分類、問題、答案必填；沒送 is_published 預設發佈
const createFaqSchema = Joi.object({
  category: category.required(),
  question: question.required(),
  answer: answer.required(),
  is_published: isPublished.default(true),
});

// 部分更新：欄位皆選填（不帶預設值，沒送就不改），至少一個
const updateFaqSchema = Joi.object({
  category,
  question,
  answer,
  is_published: isPublished,
})
  .or('category', 'question', 'answer', 'is_published')
  .messages({ 'object.missing': NO_FIELD });

const faqIdSchema = Joi.object({
  faq_id: standardUuid(ID_FORMAT).required().messages({ 'any.required': ID_FORMAT }),
});

// 重排：faq_ids 不加 .unique()（重複要進 controller，與鎖到的集合一起判斷後回 409）；上限 200
const reorderFaqSchema = Joi.object({
  category: category.required(),
  faq_ids: Joi.array()
    .items(standardUuid(ID_FORMAT))
    .min(1)
    .max(200)
    .required()
    .messages({
      'any.required': FAQ_IDS_REQUIRED,
      'array.min': FAQ_IDS_REQUIRED,
      'array.base': ID_FORMAT,
      'array.includes': ID_FORMAT,
    }),
});

module.exports = { createFaqSchema, updateFaqSchema, faqIdSchema, reorderFaqSchema };
