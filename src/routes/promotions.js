const express = require('express');
const router = express.Router();
const controller = require('../controllers/promotion');

// middleware 的內容
const auth = require('../middlewares/auth');
const requirePermission = require('../middlewares/requirePermission');
const mw = require('../middlewares/promotion/index');

// [GET] 編號 57 : 管理者查看促銷清單
router.get('/', auth, requirePermission('promotion:read'), mw.getPromotions, controller.get_admin_promotion);

// [GET] 管理者挑選行程（含下架與目前促銷狀態）
router.get('/tours', auth, requirePermission('promotion:read'), mw.getPromotionTours, controller.get_admin_promotionTours);

// [POST] 編號 58 : 管理者新增/修改促銷內容
router.post('/upsert', auth, requirePermission('promotion:write'), mw.postPromotions, controller.post_admin_promotion);

// [DETELE] 編號 59 : 管理者刪除促銷內容
router.delete(
  '/',
  auth,
  requirePermission('promotion:write'),
  mw.deletetPromotions,
  controller.delete_admin_promotion
);

module.exports = router;
