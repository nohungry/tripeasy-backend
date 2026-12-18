const express = require('express');
const router = express.Router();
const controller = require('../controllers/service');

// middleware 的內容
const auth = require('../middlewares/auth');
const authRole = require('../middlewares/authorizeRoles');
const mw = require('../middlewares/service/index');

// [POST] 會員送出客服問題（工作人員帳號不可送出）
router.post('/tickets', auth, authRole('User'), mw.postTicket, controller.post_ticket);

module.exports = router;
