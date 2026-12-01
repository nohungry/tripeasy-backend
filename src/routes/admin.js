const express = require('express');
const router = express.Router();
const controller = require('../controllers/admin');

// middleware 的內容
const auth = require('../middlewares/auth');
const requirePermission = require('../middlewares/requirePermission');
const mw = require('../middlewares/admin/index');

// [GET] 42 : 管理者查看註冊用戶資料
router.get('/members', auth, requirePermission('member:read'), mw.getUserinfo, controller.get_userinfo);

// [GET] 43 : 管理者查看註冊用戶詳細資料
router.get(
  '/members/:user_id',
  auth,
  requirePermission('member:read'),
  mw.getUserDetailinfo,
  controller.get_userDetailinfo
);

// [PATCH] 44 : 管理者修改註冊用戶權限
router.patch(
  '/members/roles',
  auth,
  requirePermission('role:write'),
  mw.patchUserPurview,
  controller.patch_userPurview
);

// [GET] 45 : 管理者查找使用者資料
router.get(
  '/members/list/:user_id',
  auth,
  requirePermission('member:read'),
  mw.getUserSearch,
  controller.get_userSearch
);

// [POST] 53 : 管理者新增異動通知
router.post('/change-info', auth, requirePermission('changeinfo:write'), mw.post_Changeinfo, controller.post_Changeinfo);

// [GET] 54 : 管理者查看異動通知
router.get('/change-info', auth, requirePermission('changeinfo:read'), mw.get_Changeinfo, controller.get_Changeinfo);

// [PATCH] 55 : 管理者修改異動通知
router.patch('/change-info', auth, requirePermission('changeinfo:write'), mw.patch_Changeinfo, controller.patch_Changeinfo);

// [DELETE] 56 : 管理者刪除異動通知
router.delete('/change-info', auth, requirePermission('changeinfo:write'), mw.delete_Changeinfo, controller.delete_Changeinfo);

// [GET] 編號 68 : 管理者查看使用者的優惠卷清單
router.get(
  '/members/:user_id/coupons',
  auth,
  requirePermission('coupon:read'),
  mw.get_userCoupon,
  controller.get_user_couponList
);

// [DELETE] 編號 69 : 管理者刪除優惠卷綁定
router.delete(
  '/members/:user_id/coupons/unbind',
  auth,
  requirePermission('coupon:write'),
  mw.delete_userCoupon,
  controller.delete_user_couponAssign
);

// [GET] 管理者查看訂單列表
router.get('/orders', auth, requirePermission('order:read'), mw.getAdminOrders, controller.get_adminOrders);

// [GET] 管理者查看訂單詳情
router.get('/orders/:order_id', auth, requirePermission('order:read'), mw.getAdminOrder, controller.get_adminOrder);

// [POST] 管理者退款（R2：手動標記已退款，歸還點數與優惠券、收回回饋點數）
router.post(
  '/orders/:order_id/refund',
  auth,
  requirePermission('order:refund'),
  mw.postRefundOrder,
  controller.post_refundOrder
);

// [POST] 管理者取消待付款訂單
router.post(
  '/orders/:order_id/cancel',
  auth,
  requirePermission('order:cancel'),
  mw.postCancelOrder,
  controller.post_cancelOrder
);

module.exports = router;
