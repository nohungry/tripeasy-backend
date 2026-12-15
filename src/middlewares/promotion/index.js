const resStatus = require('../../utils/resStatus.js');
const { userMessage } = require('../../utils/Validator/joiMessage');

// 資料驗證相關模組
const promotion_Validator = require('../../utils/Validator/promotion_Validator.js');

// 驗證通過後以轉型後的值取代原值（page／limit 預設值、keyword trim、uuid 轉小寫）
function validateWith(schema, source) {
  return function (req, res, next) {
    const { error, value } = schema.validate(req[source]);

    // [HTTP 400] 資料錯誤
    if (error) {
      resStatus({ res: res, status: 400, message: userMessage(error) });
      return;
    }

    req[source] = value;
    next();
  };
}

// [GET] 編號 57 : 管理者查看促銷清單
const getPromotions = validateWith(promotion_Validator.queryPromotionSchema, 'query');

// [GET] 管理者挑選行程（含下架、含目前促銷狀態）
const getPromotionTours = validateWith(promotion_Validator.promotionToursSchema, 'query');

// [POST] 編號 58 : 管理者新增/修改促銷內容（行程是否存在由 controller 在交易內鎖定時判斷）
const postPromotions = validateWith(promotion_Validator.createPromotionSchema, 'body');

// [DETELE] 編號 59 : 管理者刪除促銷內容（同上）
const deletetPromotions = validateWith(promotion_Validator.deletePromotionSchema, 'body');

module.exports = {
  getPromotions,
  getPromotionTours,
  postPromotions,
  deletetPromotions,
};
