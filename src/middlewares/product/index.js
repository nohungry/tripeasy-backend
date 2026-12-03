const resStatus = require('../../utils/resStatus.js');
const { pool } = require('../../config/database');
const multer = require('multer');

const product_Validator = require('../../utils/Validator/product_Validator.js');
const { userMessage } = require('../../utils/Validator/joiMessage.js');
const { query } = require('express');
const { hasPurchased, hasReviewed, findListedTour } = require('../../utils/purchase');

// ============= 圖片上傳相關設定 =============

// 圖片上傳限制設定
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { 
    fileSize: 5 * 1024 * 1024,  // 限制 5MB
    files: 10  // 一次最多 10 張圖片（/add 的十個欄位各一張；/images 最多 10 張）
  },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype.startsWith('image/')) {
      const err = new Error('只允許上傳圖片格式');
      err.code = 'INVALID_FILE_TYPE';
      return cb(err, false);
    }
    cb(null, true);
  },
});

// multer 1.4.5 的錯誤碼（lib/multer-error.js）：這裡只對照實際會發生的碼
// LIMIT_FILE_COUNT：busboy 的 files 上限（第 11 個檔）；欄位 maxCount 超過時是 LIMIT_UNEXPECTED_FILE
const UPLOAD_ERROR_MESSAGES = {
  LIMIT_FILE_SIZE: '圖片太大，請小於 5MB',
  LIMIT_FILE_COUNT: '一次最多上傳 10 張圖片',
  LIMIT_UNEXPECTED_FILE: '不支援的檔案欄位',
};

function uploadErrorMessage(err) {
  return UPLOAD_ERROR_MESSAGES[err.code] || '圖片上傳失敗';
}

// busboy 對「客戶端送來的 multipart 本身有問題」丟出的錯誤訊息（node_modules/busboy/lib 的 index.js、types/multipart.js）。
// 這些錯誤沒有 code，只能用訊息判定；不在清單內的錯誤一律視為非預期，走 next(err) → 500，不外洩訊息。
const MALFORMED_MULTIPART_MESSAGES = new Set([
  'Multipart: Boundary not found', // Content-Type 缺 boundary
  'Malformed content type',
  'Missing Content-Type',
  'Malformed part header',
  'Unexpected end of form', // body 被截斷
  'Unexpected end of file', // 檔案內容中途被截斷
]);

function handleUploadError(err, res, next) {
  if (err instanceof multer.MulterError) {
    return resStatus({ res, status: 400, message: uploadErrorMessage(err) });
  }
  // 自訂錯誤（圖片格式）
  if (err.code === 'INVALID_FILE_TYPE') {
    return resStatus({ res, status: 400, message: err.message });
  }
  // multipart 但不是 form-data（例如 multipart/mixed）：busboy 在建構時丟 Unsupported content type: <type>
  if (MALFORMED_MULTIPART_MESSAGES.has(err.message) || String(err.message).startsWith('Unsupported content type:')) {
    console.error('上傳資料格式不正確:', err);
    return resStatus({ res, status: 400, message: '上傳資料格式不正確' });
  }
  console.error('圖片上傳時發生未預期的錯誤:', err);
  return next(err);
}

// [POST] 編號 46 : 管理者新增旅遊項目 - 圖片上傳處理
function productImageUpload() {
  const multipleUpload = upload.fields([
    { name: 'product_cover_image', maxCount: 1 },
    { name: 'product_img1', maxCount: 1 },
    { name: 'product_img2', maxCount: 1 },
    { name: 'product_img3', maxCount: 1 },
    { name: 'product_img4', maxCount: 1 },
    { name: 'product_img5', maxCount: 1 },
    { name: 'product_img6', maxCount: 1 },
    // 新增以下三個欄位
    { name: 'feature_img1', maxCount: 1 },
    { name: 'feature_img2', maxCount: 1 },
    { name: 'feature_img3', maxCount: 1 },
  ]);

  return (req, res, next) => {
    multipleUpload(req, res, (err) => {
      if (err) {
        return handleUploadError(err, res, next);
      }

      // 檢查必要的圖片欄位
      const requiredImages = [
        'product_cover_image',
        'product_img1',
        'product_img2', 
        'product_img3',
        'product_img4',
        'product_img5',
        'product_img6',
        // 新增以下三個欄位
        'feature_img1',
        'feature_img2',
        'feature_img3',
      ];

      const missingImages = [];
      requiredImages.forEach(fieldName => {
        if (!req.files || !req.files[fieldName] || req.files[fieldName].length === 0) {
          missingImages.push(fieldName);
        }
      });

      if (missingImages.length > 0) {
        return resStatus({
          res,
          status: 400,
          message: `請提供以下圖片: ${missingImages.join(', ')}`,
        });
      }

      next();
    });
  };
}

// [POST] 管理者上傳商品圖片（欄位 images，最多 10 張）
function productImagesUpload() {
  const arrayUpload = upload.array('images', 10);

  return (req, res, next) => {
    arrayUpload(req, res, (err) => {
      if (err) {
        return handleUploadError(err, res, next);
      }
      if (!req.files || req.files.length === 0) {
        return resStatus({ res, status: 400, message: '請選擇要上傳的圖片' });
      }
      next();
    });
  };
}

// [GET] 編號 22 : 使用者查詢旅遊項目
async function get_tourData(req, res, next) {
  const { error: queryError } = product_Validator.queryschema.validate(req.query);

  // [HTTP 400] 資料錯誤
  if (queryError) {
    const message = userMessage(queryError);
    resStatus({
      res: res,
      status: 400,
      message: message,
    });
    return;
  }

  next();
}

// [GET] 編號 23 : 使用者查看旅遊項目詳細資料
async function get_tourDetail(req, res, next) {
  const { error: paramsError } = product_Validator.tourIDSchema.validate(req.params);
  const { error: queryError } = product_Validator.detailsSchema.validate(req.query);

  // [HTTP 400] 資料錯誤
  if (paramsError || queryError) {
    const message = paramsError?.details?.[0]?.message || queryError?.details?.[0]?.message || '欄位驗證錯誤'; 
    resStatus({
      res: res,
      status: 400,
      message: message,
    });
    return;
  }

  // [HTTP 404] 查無此購物車項目
  const { tour_id } = req.params;
  const tourRepo = await pool.query('SELECT * FROM public."tour" WHERE tour_id = $1', [tour_id]);
  if (tourRepo.rowCount === 0) {
    return resStatus({
      res,
      status: 404,
      message: '查無此旅遊項目',
    });
  }

  next();
}

// [GET] 編號 24 : 使用者查看細項資料好評分數、評論
async function get_tourReview(req, res, next) {
  const { error: paramsError } = product_Validator.tourIDSchema.validate(req.params);
  const { error: queryError } = product_Validator.reviewSchema.validate(req.query);

  // [HTTP 400] 資料錯誤
  if (paramsError || queryError) {
    const message =
      paramsError?.details?.[0]?.message || queryError?.details?.[0]?.message || '欄位驗證錯誤';
    resStatus({
      res: res,
      status: 400,
      message: message,
    });
    return;
  }

  // [HTTP 404] 查無此購物車項目
  const { tour_id } = req.params;
  const tourRepo = await pool.query('SELECT * FROM public."tour" WHERE tour_id = $1', [tour_id]);
  if (tourRepo.rowCount === 0) {
    return resStatus({
      res,
      status: 404,
      message: '查無此旅遊項目',
    });
  }

  next();
}

// [GET] 編號 25 : 使用者查看細項資料隱藏玩法
async function get_tourHiddenPlay(req, res, next) {
  const { error: paramsError } = product_Validator.tourIDSchema.validate(req.params);
  const { error: queryError } = product_Validator.hiddenPlaySchema.validate(req.query);

  // [HTTP 400] 資料錯誤
  if (paramsError || queryError) {
    const message =
      paramsError?.details?.[0]?.message || queryError?.details?.[0]?.message || '欄位驗證錯誤';
    resStatus({
      res: res,
      status: 400,
      message: message,
    });
    return;
  }

  // [HTTP 404] 查無此購物車項目
  const { tour_id } = req.params;
  const tourRepo = await pool.query('SELECT * FROM public."tour" WHERE tour_id = $1', [tour_id]);
  if (tourRepo.rowCount === 0) {
    return resStatus({
      res,
      status: 404,
      message: '查無此旅遊項目',
    });
  }

  next();
}

// [POST] 編號 46 : 管理者新增旅遊項目 - 資料驗證
async function post_Product(req, res, next) {
  // 在驗證前，先嘗試解析 JSON 字串
  try {
    if (req.body.product_detail) {
      req.body.product_detail = JSON.parse(req.body.product_detail);
    }
    if (req.body.product_hotel) {
      req.body.product_hotel = JSON.parse(req.body.product_hotel);
    }
    // 預留給未來可能的 product_restaurant
    if (req.body.product_restaurant) {
        req.body.product_restaurant = JSON.parse(req.body.product_restaurant);
    }
  } catch (e) {
    // 如果 JSON 格式錯誤，直接回傳 400 錯誤
    return resStatus({ res, status: 400, message: 'product_detail 或 product_hotel 的 JSON 格式不正確' });
  }

  // 現在 req.body 中的欄位是物件了，可以進行驗證
  const { error } = product_Validator.createProductSchemaWithoutImageUrls.validate(req.body);

  // [HTTP 400] 資料錯誤
  if (error) {
    // 使用我們之前加入的詳細錯誤回報
    const detailedMessage = error.details.map(d => d.message).join(', ');
    return resStatus({
      res,
      status: 400,
      message: detailedMessage || '欄位驗證錯誤',
    });
  }

  // [HTTP 409] 檢查產品名稱是否已存在
  const { product_name } = req.body;
  const { rows } = await pool.query(
    `SELECT tour_id FROM public."tour" WHERE title = $1`,
    [product_name]
  );

  if (rows.length > 0) {
    return resStatus({
      res: res,
      status: 409,
      message: `旅遊項目名稱「${product_name}」已存在`,
    });
  }

  next();
}
// X [POST] 46 : 管理者新增旅遊項目
// async function postTouradd(req, res, next) {
//   // [400] 欄位未填寫正確
//   const { error } = isValidator.postTouradd.validate(req.query, {
//     abortEarly: false,
//     stripUnknown: true
//   });
//   if (error) {
//     resStatus({
//       res: res,
//       status: 400,
//       message: '欄位未填寫正確',
//     });
//     return;
//   }

//   next();
// }
/**/
// [GET] 47 : 管理者查看刊登的旅遊項目
async function get_tourSearch(req, res, next) {
  const { error, value } = product_Validator.getTourSearch.validate(req.query, {
    abortEarly: false,
    stripUnknown: true
  });
  if (error) {
    return resStatus({ res, status: 400, message: userMessage(error) });
  }
  req.query = value;
  next();
}

// [GET] 48 : 管理者查看旅遊項目詳細內容
async function get_admin_tourDetail(req, res, next) {
// [400] 欄位未填寫正確
  const { error } = product_Validator.getAdmin_tourDetail.validate(req.params, {
    abortEarly: false,
    stripUnknown: true
  });
  if (error) {
    resStatus({
      res: res,
      status: 400,
      message: '欄位未填寫正確',
    });
    return;
  }
  
  next();
}

// [PATCH] 49 : 管理者修改旅遊項目細項內容
// 只驗證格式；行程是否存在、大小分類與子資料是否相符、房型是否屬於該飯店都在 controller 的交易內以 FOR UPDATE 確認
async function patch_admin_tourDetail(req, res, next) {
  const { error: idError } = product_Validator.getAdmin_tourDetail.validate({ tour_id: req.params.tour_id });
  if (idError) {
    return resStatus({ res, status: 400, message: userMessage(idError) });
  }

  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length === 0) {
    return resStatus({ res, status: 400, message: '欄位未填寫正確' });
  }

  // 不 stripUnknown：product_status 等不收的欄位要明確 400
  const { error, value } = product_Validator.updateProductSchema.validate(body, { abortEarly: true });
  if (error) {
    return resStatus({ res, status: 400, message: userMessage(error) });
  }
  req.body = value;
  next();
}

// [PATCH] 50 : 管理者上架刊登旅遊項目
async function patch_tourStatus(req, res, next) {
  const { tour_ids, tour_status } = req.body;

  // [400] 欄位未填寫正確
    const { error } = product_Validator.patchTourProduct.validate({ tour_ids, tour_status }, {
      abortEarly: false,
      stripUnknown: true
    });
    if (error) {
      resStatus({
        res: res,
        status: 400,
        message: '欄位未填寫正確',
      });
      return;
    }

  // [404] 查無此項目
  const dbResult = await pool.query(
    'SELECT tour_id FROM public."tour" WHERE tour_id = ANY($1)',
    [tour_ids]
  );
  const foundIds = dbResult.rows.map(row => row.tour_id);
  const fail_ids = tour_ids.filter(id => !foundIds.includes(id));
  if (fail_ids.length > 0) {
    resStatus({
      res: res,
      status: 404,
      message: '查無此項目'
    });
    return;
  }

  next();
}

// [DELETE] 51 : 管理者刪除旅遊項目
async function delete_tourProduct(req, res, next) {
  const { tour_ids } = req.body;

  // [400] 欄位未填寫正確
    const { error } = product_Validator.delete_tourProduct.validate( {tour_ids}, {
      abortEarly: false,
      stripUnknown: true
    });
    if (error) {
      resStatus({
        res: res,
        status: 400,
        message: userMessage(error),
      });
      return;
    }

  // [404] 查無此項目
  const dbResult = await pool.query(
    'SELECT tour_id FROM public."tour" WHERE tour_id = ANY($1)',
    [tour_ids]
  );
  const foundIds = dbResult.rows.map(row => row.tour_id);
  const fail_ids = tour_ids.filter(id => !foundIds.includes(id));
  if (fail_ids.length > 0) {
    resStatus({
      res: res,
      status: 404,
      message: '查無此項目'
    });
    return;
  }

  next();
}

// [GET] 購買資格查詢：400 → 404（不做購買檢查，未購買回 200 can_write: false）
async function get_tourEligibility(req, res, next) {
  try {
    const { error } = product_Validator.tourIDSchema.validate(req.params);
    if (error) {
      return resStatus({ res, status: 400, message: error.details[0].message });
    }

    const tour = await findListedTour(req.params.tour_id);
    if (!tour) {
      return resStatus({ res, status: 404, message: '查無此旅遊項目' });
    }

    req.tour = tour;
    next();
  } catch (err) {
    next(err);
  }
}

// [POST] 寫評論：400（tour_id）→ 400（body）→ 404 → 403 未購買 → 409 已評論
async function post_tourReview(req, res, next) {
  try {
    const { error: paramsError } = product_Validator.tourIDSchema.validate(req.params);
    if (paramsError) {
      return resStatus({ res, status: 400, message: paramsError.details[0].message });
    }

    const { error: bodyError, value } = product_Validator.reviewBodySchema.validate(req.body);
    if (bodyError) {
      return resStatus({ res, status: 400, message: bodyError.details[0].message });
    }
    req.body = value;

    const tour = await findListedTour(req.params.tour_id);
    if (!tour) {
      return resStatus({ res, status: 404, message: '查無此旅遊項目' });
    }

    const userId = req.user.id;
    if (!(await hasPurchased(userId, tour.tour_id))) {
      return resStatus({ res, status: 403, message: '購買過此行程的會員才能評論' });
    }
    if (await hasReviewed(userId, tour.tour_id)) {
      return resStatus({ res, status: 409, message: '你已評論過此行程' });
    }

    req.tour = tour;
    next();
  } catch (err) {
    next(err);
  }
}

// [POST] 分享隱藏玩法：400（tour_id）→ 400（body）→ 404 → 403 未購買（沒有 409）
async function post_tourHiddenShare(req, res, next) {
  try {
    const { error: paramsError } = product_Validator.tourIDSchema.validate(req.params);
    if (paramsError) {
      return resStatus({ res, status: 400, message: paramsError.details[0].message });
    }

    const { error: bodyError, value } = product_Validator.hiddenShareBodySchema.validate(req.body);
    if (bodyError) {
      return resStatus({ res, status: 400, message: bodyError.details[0].message });
    }
    req.body = value;

    const tour = await findListedTour(req.params.tour_id);
    if (!tour) {
      return resStatus({ res, status: 404, message: '查無此旅遊項目' });
    }

    if (!(await hasPurchased(req.user.id, tour.tour_id))) {
      return resStatus({ res, status: 403, message: '購買過此行程的會員才能分享隱藏玩法' });
    }

    req.tour = tour;
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = {
  get_tourEligibility,
  post_tourReview,
  post_tourHiddenShare,
  get_tourData,
  get_tourDetail,
  get_tourReview,
  get_tourHiddenPlay,
  post_Product,
  patch_admin_tourDetail,
  get_tourSearch,
  get_admin_tourDetail,
  patch_tourStatus,
  delete_tourProduct,
  productImageUpload,
  productImagesUpload,
};
