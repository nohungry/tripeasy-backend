const express = require('express');
const router = express.Router();
const controller = require('../controllers/faq');

// [GET] 公開：已發佈的常見問題（不掛 auth）
router.get('/', controller.get_faq);

module.exports = router;
