const express = require('express');
const router = express.Router();
const controller = require('../controllers/faq');

// middleware 的內容
const auth = require('../middlewares/auth');
const requirePermission = require('../middlewares/requirePermission');
const mw = require('../middlewares/faq/index');

// [GET] 管理者查看全部常見問題（含未發佈）
router.get('/', auth, requirePermission('faq:write'), controller.get_admin_faq);

// [POST] 管理者新增常見問題
router.post('/', auth, requirePermission('faq:write'), mw.postFaq, controller.post_admin_faq);

// [PATCH] 管理者重排某分類（必須在 '/:faq_id' 之前宣告，否則 order 會被當成編號）
router.patch('/order', auth, requirePermission('faq:write'), mw.patchFaqOrder, controller.patch_admin_faqOrder);

// [PATCH] 管理者部分更新常見問題
router.patch('/:faq_id', auth, requirePermission('faq:write'), mw.patchFaq, controller.patch_admin_faq);

// [DELETE] 管理者刪除常見問題
router.delete('/:faq_id', auth, requirePermission('faq:write'), mw.deleteFaq, controller.delete_admin_faq);

module.exports = router;
