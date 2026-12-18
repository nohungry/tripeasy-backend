const resStatus = require('../../utils/resStatus.js');
const service_Validator = require('../../utils/Validator/service_Validator.js');
const { userMessage } = require('../../utils/Validator/joiMessage.js');

// 驗證通過後把轉換過的值（trim）寫回 req，controller 只讀這些值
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

// [POST] 會員送出客服問題
const postTicket = check(service_Validator.createTicketSchema, 'body');

// [GET] 後台客服單列表
const getAdminTickets = check(service_Validator.ticketListSchema, 'query');

// [GET] 後台客服單明細
const getAdminTicket = check(service_Validator.ticketIdSchema, 'params');

module.exports = { postTicket, getAdminTickets, getAdminTicket };
