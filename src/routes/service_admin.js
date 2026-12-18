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

module.exports = router;
