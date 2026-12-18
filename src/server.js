const express = require('express');
// Express 4 不會接住 async handler 的 rejection；這個套件把它導到既有的 error handler
require('express-async-errors');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const path = require('path');
const { connectDB } = require('./config/database');

// 載入路由
const healthRouter = require('./routes/health');
const userinfoRouter = require('./routes/userinfo');
const userprofileRouter = require('./routes/userProfile');
const collectionRouter = require('./routes/collection');
const automationRouter = require('./routes/automation');
const purchasesRouter = require('./routes/purchases');
const ordersRouter = require('./routes/orders');
const pointsRouter = require('./routes/points');
const productRouter = require('./routes/product');
const productAdminRouter = require('./routes/product_admin');
const homeRouter = require('./routes/home');
const cartRouter = require('./routes/cart');
const discountsRouter = require('./routes/discounts');
const checkoutRouter = require('./routes/checkout');
const adminRouter = require('./routes/admin');
const promotionRouter = require('./routes/promotions');
const couponRouter = require('./routes/coupons');
const faqRouter = require('./routes/faq');
const faqAdminRouter = require('./routes/faq_admin');
const serviceRouter = require('./routes/service');
const serviceAdminRouter = require('./routes/service_admin');
const schedulerRouter = require('./routes/scheduler');
const otherRouter = require('./routes/other');
const newebpayRouter = require('./routes/newebpay');

const app = express();
const PORT = process.env.PORT || 3000;
const version = 'v1';

// ─── 允許前端存取 cookie ─────────────────────────────────────

const allowedOrigins = [
  'http://localhost:5500',
  'http://127.0.0.1:5500',
  process.env.FRONTEND_PATH,
];
// 藍新的 notify（伺服器對伺服器）與 return（瀏覽器從藍新網域表單 POST）本來就是跨來源，
// 兩者都靠 TradeSha 驗簽，且 return 只做導向；只有這兩個路徑略過來源白名單，其餘路由不變。
const GATEWAY_CALLBACK_PATHS = [
  `/api/${version}/user/newebpay/notify`,
  `/api/${version}/user/newebpay/return`,
];
const originWhitelist = cors({
  origin: function (origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error('不允許的來源'));
    }
  },
  credentials: process.env.CORS_CREDENTIALS !== 'false',
});
app.use((req, res, next) => {
  if (req.method === 'POST' && GATEWAY_CALLBACK_PATHS.includes(req.path)) return next();
  return originWhitelist(req, res, next);
});

// ─── Middleware ─────────────────────────────────────
app.use(cookieParser());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(
  '/uploads',
  express.static(require('./utils/storage/local').UPLOAD_DIR, {
    // 上傳檔一律當成被動內容：禁止 MIME 嗅探，並以 CSP sandbox 阻止 HTML/SVG 執行 script
    setHeaders: (res) => {
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Content-Security-Policy', "default-src 'none'; sandbox");
    },
  })
);

// ─── 路由設定 ───────────────────────────────────────
app.get('/', (req, res) => {
  res.send('伺服器運行中');
});

// 健康檢查
app.use(`/api/${version}`, healthRouter);

// 編號 01~09 : 登入註冊驗證
app.use(`/api/${version}/auth/userinfo`, userinfoRouter);

// 編號 10~13 : 個人基本資料
app.use(`/api/${version}/user/userinfo`, userprofileRouter);

// 編號 14~16 : 自動化通知
app.use(`/api/${version}/user/automation`, automationRouter);

// 編號 17~19 : 個人收藏
app.use(`/api/${version}/user/collection`, collectionRouter);

// 編號 20~21 : 個人訂單項目
app.use(`/api/${version}/user/purchases`, purchasesRouter);
app.use(`/api/${version}/user/orders`, ordersRouter);
app.use(`/api/${version}/user/points`, pointsRouter);

// 編號 22~25 : 查詢功能
app.use(`/api/${version}/user/product/search`, productRouter);

// 編號 26~27 : 首頁查詢項目
app.use(`/api/${version}/user/home/search`, homeRouter);

// 編號 28~31 : 購物車
app.use(`/api/${version}/user/trade/cart`, cartRouter);

// 編號 32~33 : 購物 ( 優惠卷 )
app.use(`/api/${version}/user/trade/discounts`, discountsRouter);

// 編號 34~36、89 : 購物功能
app.use(`/api/${version}/user/checkout`, checkoutRouter);

// 編輯 37~41 : 金流處理
app.use(`/api/${version}/user/newebpay`, newebpayRouter);

// 編號 42~45、68~69 : 用戶基本資料、優惠卷
app.use(`/api/${version}/admin`, adminRouter);

// 編號 46 : 管理者新增旅遊項目
app.use(`/api/${version}/admin/product`, productAdminRouter);

// 編號 57~59 : 促銷管理
app.use(`/api/${version}/admin/promotions`, promotionRouter);

// 編號 40、52、60 : 自動化排程
app.use(`/api/${version}/web/scheduler`, schedulerRouter);

// 編號 61~67 : 優惠卷
app.use(`/api/${version}/admin/coupons`, couponRouter);

// 常見問題：公開列表、後台管理
app.use(`/api/${version}/faq`, faqRouter);
app.use(`/api/${version}/admin/faq`, faqAdminRouter);

// 客服：會員送出問題
app.use(`/api/${version}/user/service`, serviceRouter);
app.use(`/api/${version}/admin/service`, serviceAdminRouter);

// 編號 70~71 : 其他
app.use(`/api/${version}/web/filter`, otherRouter);

// ─── 404 處理 ───────────────────────────────────────
app.use((req, res, next) => {
  res.status(404).json({
    status: 'false',
    message: '找不到此網站',
  });
});

// ─── 500 錯誤處理 ──────────────────────────────────
app.use((err, req, res, next) => {
  console.error('❌ 系統錯誤:', err);
  if (err.status) {
    res.status(err.status).json({
      status: 'failed',
      message: err.message || '伺服器內部錯誤',
    });
    return;
  }
  res.status(500).json({
    status: 'error',
    message: '伺服器錯誤',
  });
});

// ─── 伺服器啟動 ───────────────────────────────────
const startServer = async () => {
  try {
    await connectDB();
    app.listen(PORT, () => {
      console.log(`伺服器已啟動，正在監聽埠號 ${PORT}`);
    });
  } catch (error) {
    console.error('伺服器啟動失敗:', error);
    process.exit(1);
  }
};

startServer();
