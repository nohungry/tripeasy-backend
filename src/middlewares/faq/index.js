const resStatus = require('../../utils/resStatus.js');
const faq_Validator = require('../../utils/Validator/faq_Validator.js');
const { userMessage } = require('../../utils/Validator/joiMessage.js');

// 驗證通過後把轉換過的值（trim、UUID 小寫、布林）寫回 req，controller 只讀這些值
function check(schema, source) {
  return (req, res, next) => {
    const { error, value } = schema.validate(req[source]);
    // [HTTP 400] 資料錯誤
    if (error) {
      resStatus({ res, status: 400, message: userMessage(error) });
      return;
    }
    req[source] = value;
    next();
  };
}

const checkId = check(faq_Validator.faqIdSchema, 'params');

// [POST] 管理者新增常見問題
const postFaq = check(faq_Validator.createFaqSchema, 'body');

// [PATCH] 管理者重排某分類的常見問題
const patchFaqOrder = check(faq_Validator.reorderFaqSchema, 'body');

// [PATCH] 管理者部分更新常見問題（先驗編號，再驗內容）
const patchFaq = [checkId, check(faq_Validator.updateFaqSchema, 'body')];

// [DELETE] 管理者刪除常見問題
const deleteFaq = checkId;

module.exports = { postFaq, patchFaqOrder, patchFaq, deleteFaq };
