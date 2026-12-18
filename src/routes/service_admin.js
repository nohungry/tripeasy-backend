const express = require('express');
const router = express.Router();
const controller = require('../controllers/service');

// middleware 的內容
const auth = require('../middlewares/auth');
const requirePermission = require('../middlewares/requirePermission');
const mw = require('../middlewares/service/index');

// [GET] 後台客服單列表
router.get('/tickets', auth, requirePermission('service:reply'), mw.getAdminTickets, controller.get_adminTickets);

// [GET] 後台客服單明細
router.get('/tickets/:ticket_id', auth, requirePermission('service:reply'), mw.getAdminTicket, controller.get_adminTicket);

// [POST] 後台回覆客服單（交易 COMMIT 之後才寄信，回應在寄信之後送出）
router.post(
  '/tickets/:ticket_id/reply',
  auth,
  requirePermission('service:reply'),
  mw.replyTicketId,
  mw.replyTicketBody,
  controller.post_reply
);

// [POST] 後台重寄寄送失敗的回覆
router.post('/tickets/:ticket_id/resend', auth, requirePermission('service:reply'), mw.resendTicket, controller.post_resend);

module.exports = router;
