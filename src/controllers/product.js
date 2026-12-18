const resStatus = require('../utils/resStatus');
const { pool } = require('../config/database');
const preferenceMap = require('../utils/preferenceMap');
const { v4: uuidv4 } = require('uuid');
const { hasPurchased, hasReviewed } = require('../utils/purchase');
const { escapeLike } = require('../utils/sqlText');
// === 新增：Firebase 上傳輔助函數 ===
const { uploadProductImages } = require('../utils/firebaseUpload');
const storage = require('../utils/storage');

function buildDynamicTourSQL(query) {
  const {
    type,
    item,
    tag,
    country,
    region,
    min_price,
    max_price,
    start_date,
    end_date,
    keyword,
    duration,
    lang,
  } = query;

  const whereClauses = [];
  const params = [];
  let index = 2; // PostgreSQL parameter index e.g. $1, $2, ...

  // 以下每一個條件都會動態 push 進 WHERE 子句與 params
  if (type) {
    whereClauses.push(`"大分類" = $${index++}`);
    params.push(type);
  }

  if (item) {
    whereClauses.push(`"小分類" = $${index++}`);
    params.push(item);
  }

  if (tag) {
    const tagId = preferenceMap[tag]; // 中文 ➝ 數字
    if (tagId) {
      whereClauses.push(`$${index++} = ANY (ARRAY["偏好分類1", "偏好分類2", "偏好分類3"])`);
      params.push(tagId);
    }
  }

  if (country) {
    whereClauses.push(`"所屬國家" ILIKE $${index++}`);
    params.push(`%${country}%`);
  }

  if (region) {
    whereClauses.push(`"所屬地區" ILIKE $${index++}`);
    params.push(`%${region}%`);
  }

  if (min_price) {
    whereClauses.push(`"價錢" >= $${index++}`);
    params.push(min_price);
  }

  if (max_price) {
    whereClauses.push(`"價錢" <= $${index++}`);
    params.push(max_price);
  }

  if (start_date) {
    whereClauses.push(`"旅遊開始日期" >= $${index++}`);
    params.push(start_date);
  }

  if (end_date) {
    // end_date 含當天：行程結束時間為 23:59:59 也要查得到
    whereClauses.push(`"旅遊結束日期" < ($${index++}::date + 1)`);
    params.push(end_date);
  }

  if (duration !== undefined && duration !== '') {
    whereClauses.push(`"旅遊天數" = $${index++}`);
    params.push(Number(duration));
  }

  if (keyword) {
    whereClauses.push(`("旅遊名稱" ILIKE $${index} OR "旅遊標語" ILIKE $${index + 1})`);
    params.push(`%${keyword}%`, `%${keyword}%`);
    index += 2;
  }

  // 合併 WHERE 子句
  const whereSQL = whereClauses.length > 0 ? 'WHERE ' + whereClauses.join(' AND ') : '';

  return {
    whereSQL,
    params,
  };
}

// [GET] 編號 22 : 使用者查詢旅遊項目
async function get_tourData(req, res, next) {
  const { id } = req.user || {};
  const { whereSQL, params } = buildDynamicTourSQL(req.query);
  
  // 組完整查詢語句（加入排序、分頁）
  const offset = (req.query.page - 1) * req.query.limit;
  const limit = req.query.limit;
  const sortFieldMap = {
    price: '"價錢"',
    date: '"旅遊開始日期"',
  };
  const sortBy = sortFieldMap[req.query.sort_by] || '"旅遊開始日期"';
  const order = req.query.order.toUpperCase(); // ASC or DESC

  try {
    const sql = `
      SELECT *
      FROM (
        SELECT * FROM public."tour_travel"($1::uuid)
      ) AS sub
      ${whereSQL}
      ORDER BY ${sortBy} ${order}, "旅遊編號" ASC
      LIMIT $${params.length + 2} OFFSET $${params.length + 3}
    `;

    const finalParams = [id, ...params, limit, offset];
    const result = await pool.query(sql, finalParams);

    const reverseMap = Object.fromEntries(
      Object.entries(preferenceMap).map(([k, v]) => [v, k])
    );

    const mappedRows = result.rows.map(row => {
      const tags = [
        reverseMap[row['偏好分類1']],
        reverseMap[row['偏好分類2']],
        reverseMap[row['偏好分類3']],
      ].filter(Boolean);

      // 排除原始偏好分類欄位
      const {
        ['偏好分類1']: _p1,
        ['偏好分類2']: _p2,
        ['偏好分類3']: _p3,
        ...rest
      } = row;

      return {
        ...rest,
        tags,
      };
    });

    if (result.rowCount > 0) {
      return resStatus({
        res,
        status: 200,
        message: '查詢成功',
        dbdata : mappedRows
      });
    } else {
      return resStatus({
        res,
        status: 200,
        message: '查無此旅遊項目',
      });
    }
  } catch (error) {
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [GET] 編號 23 : 使用者查看旅遊項目詳細資料
async function get_tourDetails(req, res, next) {
  const { id } = req.user || {};
  const { tour_id } = req.params;
  const { lang } = req.query;

  try {
    const tourRepo = await pool.query(
      `SELECT type, item
       FROM public."tour" t
       WHERE t.tour_id = $1 and status = 1`,
      [tour_id]
    );

    if (tourRepo.rowCount === 0) {
      return resStatus({ res, status: 404, message: '查無此旅遊項目' });
    }

    const type = tourRepo.rows[0]?.type;
    const item = tourRepo.rows[0]?.item;

    let sql = '';
    let params = [tour_id, id];

    // 決定查詢的 table 名稱
    let detailTable = '';
    if (type === 'tourgroup' && item === 'travel') {
      detailTable = 'public.tour_tour_detail';
    } else if (type === 'backpacker') {
      if (item === 'spot') detailTable = 'public.tour_tour_detail';
      if (item === 'hotel') detailTable = 'public.tour_hotel';
      if (item === 'food') detailTable = 'public.tour_restaurant';
    }

    // 組 where 條件
    sql = `SELECT * FROM ${detailTable}($2) WHERE 旅遊編號 = $1`;
    const tourDetailsRepo = await pool.query(sql, params);

    if (tourDetailsRepo.rowCount === 0) {
      return resStatus({ res, status: 404, message: '查無此旅遊項目' });
    }

    const reverseMap = Object.fromEntries(
      Object.entries(preferenceMap).map(([label, id]) => [id, label])
    );
    const preferences = [
      reverseMap[tourDetailsRepo.rows[0]["偏好設定分類 1"]],
      reverseMap[tourDetailsRepo.rows[0]["偏好設定分類 2"]],
      reverseMap[tourDetailsRepo.rows[0]["偏好設定分類 3"]],
    ].filter(Boolean); // 避免 null 或 undefined


    if (tourDetailsRepo.rowCount > 0) {
      if (item === 'food') {
        return resStatus({
          res,
          status: 200,
          message: '查詢成功',
          dbdata: {
            tour_id: tourDetailsRepo.rows[0].旅遊編號,
            title: tourDetailsRepo.rows[0].旅遊名稱,
            title_slogan: tourDetailsRepo.rows[0].旅遊標語,
            type: tourDetailsRepo.rows[0].大分類,
            item: tourDetailsRepo.rows[0].小分類,
            image_url: tourDetailsRepo.rows[0]['旅遊代表圖 Url'],
            image_spot: [
              {
                description: tourDetailsRepo.rows[0]['旅遊圖1 描述'],
                image_url: tourDetailsRepo.rows[0]['旅遊圖1 Url'],
              },
              {
                description: tourDetailsRepo.rows[0]['旅遊圖2 描述'],
                image_url: tourDetailsRepo.rows[0]['旅遊圖2 Url'],
              },
              {
                description: tourDetailsRepo.rows[0]['旅遊圖3 描述'],
                image_url: tourDetailsRepo.rows[0]['旅遊圖3 Url'],
              },
              {
                description: tourDetailsRepo.rows[0]['旅遊圖4 描述'],
                image_url: tourDetailsRepo.rows[0]['旅遊圖4 Url'],
              },
              {
                description: tourDetailsRepo.rows[0]['旅遊圖5 描述'],
                image_url: tourDetailsRepo.rows[0]['旅遊圖5 Url'],
              },
              {
                description: tourDetailsRepo.rows[0]['旅遊圖6 描述'],
                image_url: tourDetailsRepo.rows[0]['旅遊圖6 Url'],
              },
            ],
            price: tourDetailsRepo.rows[0].價錢,
            date_start: tourDetailsRepo.rows[0].旅遊開始日期,
            date_end: tourDetailsRepo.rows[0].旅遊結束日期,
            feature: {
              about: {
                people: tourDetailsRepo.rows[0].餐廳人員限制,
                description: tourDetailsRepo.rows[0].官網介紹,
                web_url: tourDetailsRepo.rows[0]['官網 url'],
              },
              menu: tourDetailsRepo.rows
                .filter((row) => row.菜單名稱 !== null)
                .map((row) => ({
                name: row.菜單名稱,
                description: row.菜單描述,
                price: row.菜單價錢,
              })),
              opening: tourDetailsRepo.rows
                .filter((row) => row.營業星期 !== null)
                .map((row) => ({
                week: row.營業星期,
                time: row.營業時間,
              })),
            },
            location: {
              country: tourDetailsRepo.rows[0].所屬國家,
              region: tourDetailsRepo.rows[0].所屬地區,
              address: tourDetailsRepo.rows[0].地址,
              google_map: tourDetailsRepo.rows[0]['Google Map Url'],
            },
            description: tourDetailsRepo.rows[0].旅遊描述,
            tags: preferences,
            is_favorited: tourDetailsRepo.rows[0].收藏狀態,
            favorite_id: tourDetailsRepo.rows[0].收藏編號 ?? null,
            emergency_notice: tourDetailsRepo.rows[0].異動通知內容,
            promotion: {
              is_promoted: tourDetailsRepo.rows[0].促銷價錢 ? true : false,
              promo_price: tourDetailsRepo.rows[0].促銷價錢,
              tag: tourDetailsRepo.rows[0].通知狀態,
              start_at: tourDetailsRepo.rows[0].促銷開始日期,
              end_at: tourDetailsRepo.rows[0].促銷結束日期,
            },
          },
        });
      } else if (item === 'spot' || item === 'travel') {
        return resStatus({
          res,
          status: 200,
          message: '查詢成功',
          dbdata: {
            tour_id: tourDetailsRepo.rows[0].旅遊編號,
            title: tourDetailsRepo.rows[0].旅遊名稱,
            title_slogan: tourDetailsRepo.rows[0].旅遊標語,
            type: tourDetailsRepo.rows[0].大分類,
            item: tourDetailsRepo.rows[0].小分類,
            image_url: tourDetailsRepo.rows[0]['旅遊代表圖 Url'],
            image_spot: [
              {
                description: tourDetailsRepo.rows[0]['旅遊圖1 描述'],
                image_url: tourDetailsRepo.rows[0]['旅遊圖1 Url'],
              },
              {
                description: tourDetailsRepo.rows[0]['旅遊圖2 描述'],
                image_url: tourDetailsRepo.rows[0]['旅遊圖2 Url'],
              },
              {
                description: tourDetailsRepo.rows[0]['旅遊圖3 描述'],
                image_url: tourDetailsRepo.rows[0]['旅遊圖3 Url'],
              },
              {
                description: tourDetailsRepo.rows[0]['旅遊圖4 描述'],
                image_url: tourDetailsRepo.rows[0]['旅遊圖4 Url'],
              },
              {
                description: tourDetailsRepo.rows[0]['旅遊圖5 描述'],
                image_url: tourDetailsRepo.rows[0]['旅遊圖5 Url'],
              },
              {
                description: tourDetailsRepo.rows[0]['旅遊圖6 描述'],
                image_url: tourDetailsRepo.rows[0]['旅遊圖6 Url'],
              },
            ],
            price: tourDetailsRepo.rows[0].價錢,
            date_start: tourDetailsRepo.rows[0].旅遊開始日期,
            date_end: tourDetailsRepo.rows[0].旅遊結束日期,
            feature: [
              {
                description: tourDetailsRepo.rows[0]['特色圖1 描述'],
                image_url: tourDetailsRepo.rows[0]['特色圖1 url'],
              },
              {
                description: tourDetailsRepo.rows[0]['特色圖2 描述'],
                image_url: tourDetailsRepo.rows[0]['特色圖2 url'],
              },
              {
                description: tourDetailsRepo.rows[0]['特色圖3 描述'],
                image_url: tourDetailsRepo.rows[0]['特色圖3 url'],
              },
            ],
            itinerary: tourDetailsRepo.rows[0].行程規劃,
            location: {
              country: tourDetailsRepo.rows[0].所屬國家,
              region: tourDetailsRepo.rows[0].所屬地區,
              address: tourDetailsRepo.rows[0].地址,
              google_map: tourDetailsRepo.rows[0]['Google Map Url'],
            },
            description: tourDetailsRepo.rows[0].旅遊描述,
            tags: preferences,
            is_favorited: tourDetailsRepo.rows[0].收藏狀態,
            favorite_id: tourDetailsRepo.rows[0].收藏編號 ?? null,
            emergency_notice: tourDetailsRepo.rows[0].異動通知內容,
            promotion: {
              is_promoted: tourDetailsRepo.rows[0].促銷價錢 ? true : false,
              promo_price: tourDetailsRepo.rows[0].促銷價錢,
              tag: tourDetailsRepo.rows[0].通知狀態,
              start_at: tourDetailsRepo.rows[0].促銷開始日期,
              end_at: tourDetailsRepo.rows[0].促銷結束日期,
            },
          },
        });
      } else if (item === 'hotel') {
        return resStatus({
          res,
          status: 200,
          message: '查詢成功',
          dbdata: {
            tour_id: tourDetailsRepo.rows[0].旅遊編號,
            title: tourDetailsRepo.rows[0].旅遊名稱,
            title_slogan: tourDetailsRepo.rows[0].旅遊標語,
            type: tourDetailsRepo.rows[0].大分類,
            item: tourDetailsRepo.rows[0].小分類,
            image_url: tourDetailsRepo.rows[0]['旅遊代表圖 Url'],
            image_spot: [
              {
                description: tourDetailsRepo.rows[0]['旅遊圖1 描述'],
                image_url: tourDetailsRepo.rows[0]['旅遊圖1 Url'],
              },
              {
                description: tourDetailsRepo.rows[0]['旅遊圖2 描述'],
                image_url: tourDetailsRepo.rows[0]['旅遊圖2 Url'],
              },
              {
                description: tourDetailsRepo.rows[0]['旅遊圖3 描述'],
                image_url: tourDetailsRepo.rows[0]['旅遊圖3 Url'],
              },
              {
                description: tourDetailsRepo.rows[0]['旅遊圖4 描述'],
                image_url: tourDetailsRepo.rows[0]['旅遊圖4 Url'],
              },
              {
                description: tourDetailsRepo.rows[0]['旅遊圖5 描述'],
                image_url: tourDetailsRepo.rows[0]['旅遊圖5 Url'],
              },
              {
                description: tourDetailsRepo.rows[0]['旅遊圖6 描述'],
                image_url: tourDetailsRepo.rows[0]['旅遊圖6 Url'],
              },
            ],
            price: tourDetailsRepo.rows[0].價錢,
            date_start: tourDetailsRepo.rows[0].旅遊開始日期,
            date_end: tourDetailsRepo.rows[0].旅遊結束日期,
            feature: {
              room: tourDetailsRepo.rows.map((row) => ({
                name: row.房型名稱,
                description: row.房型描述,
                capacity: row.房型容納人數,
                room_count: row.房型數量,
                image_url: row['房型代表圖 url'],
              })),
              service: [
                {
                  name: '基本設施與服務',
                  item: tourDetailsRepo.rows[0].基本設施與服務,
                },
                {
                  name: '餐飲相關服務',
                  item: tourDetailsRepo.rows[0].餐飲相關服務,
                },
                {
                  name: '客房與設施',
                  item: tourDetailsRepo.rows[0].客房與設施,
                },
                {
                  name: '交通與停車',
                  item: tourDetailsRepo.rows[0].交通與停車,
                },
                {
                  name: '其他便利服務',
                  item: tourDetailsRepo.rows[0].其他便利服務,
                },
              ],
            },
            location: {
              country: tourDetailsRepo.rows[0].所屬國家,
              region: tourDetailsRepo.rows[0].所屬地區,
              address: tourDetailsRepo.rows[0].地址,
              google_map: tourDetailsRepo.rows[0]['Google Map Url'],
            },
            description: tourDetailsRepo.rows[0].旅遊描述,
            tags: preferences,
            is_favorited: tourDetailsRepo.rows[0].收藏狀態,
            favorite_id: tourDetailsRepo.rows[0].收藏編號 ?? null,
            emergency_notice: tourDetailsRepo.rows[0].異動通知內容,
            promotion: {
              is_promoted: tourDetailsRepo.rows[0].促銷價錢 ? true : false,
              promo_price: tourDetailsRepo.rows[0].促銷價錢,
              tag: tourDetailsRepo.rows[0].通知狀態,
              start_at: tourDetailsRepo.rows[0].促銷開始日期,
              end_at: tourDetailsRepo.rows[0].促銷結束日期,
            },
          },
        });
      }
    } else {
      return resStatus({
        res,
        status: 200,
        message: '查無此旅遊項目',
      });
    }
  } catch (error) {
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [GET] 編號 24 : 使用者查看細項資料好評分數、評論
async function get_tourReview(req, res, next) {
  const { tour_id } = req.params;
  const { page, limit, lang } = req.query;

  try {
    const avgRatingRepo = await pool.query(
      `SELECT AVG(r.rating) AS average_rating
       FROM public."review" r
       WHERE r.tour_id = $1`,
      [tour_id]
    );

    let avgRating = avgRatingRepo.rows[0]?.average_rating ?? 0;

    const reviewsRepo = await pool.query(
      `SELECT r.*,
            u.名稱,
            u."個人照片 Url",
            u.旅遊等級,
            u.旅遊等級名稱,
            u."旅遊徽章 Url"
       FROM public."review" r
       inner JOIN public."user_user_level" u ON r.user_id = u.使用者編號
       WHERE r.tour_id = $1
       ORDER BY r.created_at DESC
       LIMIT $2 OFFSET $3`,
      [tour_id, limit, (page - 1) * limit]
    );

    if (reviewsRepo.rowCount > 0) {
      return resStatus({
        res,
        status: 200,
        message: '查詢成功',
        dbdata: {
          average_rating: Math.round(parseFloat(avgRating) * 10) / 10,
          reviews: reviewsRepo.rows.map((row) => ({
            review_id: row.review_id,
            name: row.名稱,
            avatar: row['個人照片 Url'],
            level: {
              name: row.旅遊等級名稱,
              level: row.旅遊等級,
              badge_icon: row['旅遊徽章 Url'],
            },
            review_type: row.type,
            rating: Number(row.rating),
            content: row.content,
            create_date: row.created_at,
          })),
        },
      });
    } else {
      return resStatus({
        res,
        status: 200,
        message: '暫無此旅遊項目評論',
      });
    }
  } catch (error) {
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [GET] 編號 25 : 使用者查看細項資料隱藏玩法
async function get_tourHiddenPlay(req, res, next) {
  const { tour_id } = req.params;
  const { page, limit, lang } = req.query;

  try {
    const hiddenPlayRepo = await pool.query(
      `SELECT r.*,
            u.名稱,
            u."個人照片 Url",
            u.旅遊等級,
            u.旅遊等級名稱,
            u."旅遊徽章 Url"
       FROM public."hidden_play" r
       inner JOIN public."user_user_level" u ON r.user_id = u.使用者編號
       WHERE r.tour_id = $1
       ORDER BY r.created_at DESC
       LIMIT $2 OFFSET $3`,
      [tour_id, limit, (page - 1) * limit]
    );

    if (hiddenPlayRepo.rowCount > 0) {
      return resStatus({
        res,
        status: 200,
        message: '查詢成功',
        dbdata: hiddenPlayRepo.rows.map((row) => ({
          shares_id: row.hidden_play_id,
          name: row.名稱,
          avatar: row['個人照片 Url'],
          level: {
            name: row.旅遊等級名稱,
            level: row.旅遊等級,
            badge_icon: row['旅遊徽章 Url'],
          },
          title: row.title,
          content: row.content,
          url: row.share_url,
          create_date: row.created_at,
        })),
      });
    } else {
      return resStatus({
        res,
        status: 200,
        message: '暫無此旅遊項目額外分享內容',
      });
    }
  } catch (error) {
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// === 更新：[POST] 編號 46 : 管理者新增旅遊項目 (包含Firebase圖片上傳) ===
async function post_admin_product(req, res, next) {
  const {
    // Tour 欄位
    product_name, product_price, product_description, product_type, product_item,
    product_status, product_slogan, product_days, product_country, product_region,
    product_address, product_google_map_url, product_calendar_url,
    product_preference1, product_preference2, product_preference3, product_notice,
    product_img1_desc, product_img2_desc, product_img3_desc, product_img4_desc, 
    product_img5_desc, product_img6_desc, product_start_date, product_end_date,
    // 相關實體的巢狀物件
    product_detail, product_restaurant, product_hotel,
  } = req.body;

  const tour_id = uuidv4(); // 產生唯一的 tour_id
  const client = await pool.connect();
  const createdData = {};

  try {
    await client.query('BEGIN');

    // === 新增：步驟 1 - 上傳所有圖片到 Firebase Storage ===
    console.log('🔄 開始上傳產品圖片到 Firebase Storage...');
    const imageUrls = await uploadProductImages(req.files, product_name);
    console.log('✅ 所有圖片上傳完成:', Object.keys(imageUrls));

    // === 更新：步驟 2 - 新增到 "tour" 資料表 (使用Firebase圖片URL) ===
    const tourQuery = `
      INSERT INTO public."tour" (
        tour_id, type, item, status, title, slogan, tour_start_date, tour_end_date,
        days, price, country, region, address, google_map_url, calendar_url,
        preference1, preference2, preference3, notice, description, cover_image,
        img1, img1_desc, img2, img2_desc, img3, img3_desc, img4, img4_desc,
        img5, img5_desc, img6, img6_desc
      ) 
      VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
        $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32, $33
      )
      RETURNING *
    `;
    const tourValues = [
      tour_id, product_type, product_item, product_status, product_name, product_slogan,
      product_start_date || null, product_end_date || null, product_days, product_price,
      product_country, product_region, product_address, product_google_map_url,
      product_calendar_url, product_preference1, product_preference2, product_preference3,
      product_notice || null, product_description, 
      // === 使用 Firebase 上傳的圖片 URL ===
      imageUrls.product_cover_image, imageUrls.product_img1, product_img1_desc, 
      imageUrls.product_img2, product_img2_desc, imageUrls.product_img3, product_img3_desc,
      imageUrls.product_img4, product_img4_desc, imageUrls.product_img5, product_img5_desc, 
      imageUrls.product_img6, product_img6_desc,
    ];
    const tourResult = await client.query(tourQuery, tourValues);
    createdData.tour = tourResult.rows[0];
    console.log('✅ 旅遊項目基本資料新增完成');

    // === 保持原有：步驟 3 - 條件性新增到 "tour_detail" ===
    if (product_detail && Object.keys(product_detail).length > 0) {
      const { feature_img1, feature_desc1, feature_img2, feature_desc2, feature_img3, feature_desc3, itinerary } = product_detail;
      const detailQuery = `
        INSERT INTO public."tour_detail" (
          tour_id, feature_img1, feature_desc1, feature_img2, feature_desc2,
          feature_img3, feature_desc3, itinerary
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING *
      `;
      // 從 imageUrls 物件中取得上傳後的圖片網址
      const detailValues = [
        tour_id, 
        imageUrls.feature_img1, // 使用上傳後的 URL
        feature_desc1, 
        imageUrls.feature_img2, // 使用上傳後的 URL
        feature_desc2, 
        imageUrls.feature_img3, // 使用上傳後的 URL
        feature_desc3, 
        itinerary,
      ];
      const detailResult = await client.query(detailQuery, detailValues);
      createdData.tour_detail = detailResult.rows[0];
      console.log('✅ 旅遊詳細資訊新增完成');
    }

    // === 保持原有：步驟 4 - 條件性新增到 "restaurant" 及其相關資料表 ===
    if (product_item === 'food' && product_restaurant && Object.keys(product_restaurant).length > 0) {
      const { reservation_limit, website_info, website_url, business_hours_list, menu_items } = product_restaurant;
      const restaurantQuery = `
        INSERT INTO public."restaurant" (tour_id, reservation_limit, website_info, website_url)
        VALUES ($1, $2, $3, $4)
        RETURNING restaurant_id, tour_id
      `;
      const restaurantValues = [tour_id, reservation_limit, website_info, website_url];
      const restaurantResult = await client.query(restaurantQuery, restaurantValues);
      const restaurant_id = restaurantResult.rows[0].restaurant_id;
      createdData.restaurant = restaurantResult.rows[0];
      createdData.restaurant.business_hours = [];
      createdData.restaurant.menu = [];

      // 新增到 "restaurant_business"
      if (business_hours_list && business_hours_list.length > 0) {
        for (const bizHour of business_hours_list) {
          const bizQuery = `
            INSERT INTO public."restaurant_business" (restaurant_id, week, business_hours)
            VALUES ($1, $2, $3)
            RETURNING *
          `;
          const bizValues = [restaurant_id, bizHour.week, bizHour.business_hours];
          const bizResult = await client.query(bizQuery, bizValues);
          createdData.restaurant.business_hours.push(bizResult.rows[0]);
        }
        console.log(`✅ 餐廳營業時間新增完成 (${business_hours_list.length} 筆)`);
      }

      // 新增到 "restaurant_menu"
      if (menu_items && menu_items.length > 0) {
        for (const menuItem of menu_items) {
          const menuQuery = `
            INSERT INTO public."restaurant_menu" (restaurant_id, name, price, description)
            VALUES ($1, $2, $3, $4)
            RETURNING *
          `;
          const menuValues = [restaurant_id, menuItem.name, menuItem.price, menuItem.description || null];
          const menuResult = await client.query(menuQuery, menuValues);
          createdData.restaurant.menu.push(menuResult.rows[0]);
        }
        console.log(`✅ 餐廳菜單項目新增完成 (${menu_items.length} 筆)`);
      }
      console.log('✅ 餐廳資訊新增完成');
    }

    // === 保持原有：步驟 5 - 條件性新增到 "hotel" 和 "hotel_room" ===
    if (product_item === 'hotel' && product_hotel && Object.keys(product_hotel).length > 0) {
      const { facility_desc, food_desc, room_desc, leisure_desc, traffic_desc, other_desc, rooms } = product_hotel;
      const hotelQuery = `
        INSERT INTO public."hotel" (
          tour_id, facility_desc, food_desc, room_desc, leisure_desc, traffic_desc, other_desc
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING hotel_id, tour_id
      `;
      const hotelValues = [
        tour_id, facility_desc || null, food_desc || null, room_desc || null,
        leisure_desc || null, traffic_desc || null, other_desc || null,
      ];
      const hotelResult = await client.query(hotelQuery, hotelValues);
      const hotel_id = hotelResult.rows[0].hotel_id;
      createdData.hotel = hotelResult.rows[0];
      createdData.hotel.rooms = [];

      if (rooms && rooms.length > 0) {
        for (const room of rooms) {
          const roomQuery = `
            INSERT INTO public."hotel_room" (
              hotel_id, title, capacity, room_count, image, image_desc
            )
            VALUES ($1, $2, $3, $4, $5, $6)
            RETURNING *
          `;
          const roomValues = [hotel_id, room.title, room.capacity, room.room_count, room.image, room.image_desc];
          const roomResult = await client.query(roomQuery, roomValues);
          createdData.hotel.rooms.push(roomResult.rows[0]);
        }
        console.log(`✅ 飯店房間資訊新增完成 (${rooms.length} 筆)`);
      }
      console.log('✅ 飯店資訊新增完成');
    }

    await client.query('COMMIT');
    console.log('✅ 所有資料庫操作完成，交易已提交');

    // === 更新：回傳結果包含圖片URL ===
    resStatus({
      res,
      status: 201,
      message: '旅遊項目及其相關資料新增成功',
      dbdata: {
        ...createdData,
        tour_id: tour_id,
        product_name: product_name,
        image_urls: imageUrls, // 新增：回傳所有圖片URL
      },
    });

  } catch (error) {
    await client.query('ROLLBACK');
    console.log('❌ 資料庫交易已回滾');
    
    // === 新增：Firebase 錯誤處理 ===
    if (error.message && error.message.includes('Firebase')) {
      console.error('❌ Firebase 上傳錯誤:', error);
      return resStatus({
        res: res,
        status: 500,
        message: '圖片上傳失敗，請檢查圖片格式和網路連線',
      });
    }
    
    console.error('新增旅遊項目及相關資料錯誤:', error);
    // 將錯誤傳遞給集中的錯誤處理中間件
    next(error);
  } finally {
    client.release();
    console.log('🔄 資料庫連線已釋放');
  }
}

//[POST] 46 : 管理者新增旅遊項目
/*
async function post_Touradd(req, res, next) {
  try {
    const { tour_product, travel, food, hotel } = req.body;

    const tourConditions = [];
    const valuesIndex = [];
    const values = [];
    let index = 1;

    tourConditions.push(`"status"`);
    valuesIndex.push(`$${index++}`);
    values.push(1);
    if (tour_product.item) {
      tourConditions.push(`"item"`);
      valuesIndex.push(`$${index++}`);
      values.push(tour_product.item);
    }
    if (tour_product.type) {
      tourConditions.push(`"type"`);
      valuesIndex.push(`$${index++}`);
      values.push(tour_product.type);
    }
    if (tour_product.title) {
      tourConditions.push(`"title"`);
      valuesIndex.push(`$${index++}`);
      values.push(tour_product.title);
    }
    if (tour_product.subtitle) {
      tourConditions.push(`"slogan"`);
      valuesIndex.push(`$${index++}`);
      values.push(tour_product.subtitle);
    }
    if (tour_product.start_date) {
      tourConditions.push(`"tour_start_date"`);
      valuesIndex.push(`$${index++}`);
      values.push(tour_product.start_date);
    }
    if (tour_product.end_date) {
      tourConditions.push(`"tour_end_date"`);
      valuesIndex.push(`$${index++}`);
      values.push(tour_product.end_date);
    }
    if (tour_product.duration) {
      tourConditions.push(`"days"`);
      valuesIndex.push(`$${index++}`);
      values.push(tour_product.duration);
    }
    if (tour_product.price) {
      tourConditions.push(`"price"`);
      valuesIndex.push(`$${index++}`);
      values.push(tour_product.price);
    }
    if (tour_product.location.country) {
      tourConditions.push(`"country"`);
      valuesIndex.push(`$${index++}`);
      values.push(tour_product.location.country);
    }
    if (tour_product.location.region) {
      tourConditions.push(`"region"`);
      valuesIndex.push(`$${index++}`);
      values.push(tour_product.location.region);
    }
    if (tour_product.address) {
      tourConditions.push(`"address"`);
      valuesIndex.push(`$${index++}`);
      values.push(tour_product.address);
    }
    if (tour_product.map_url) {
      tourConditions.push(`"google_map_url"`);
      valuesIndex.push(`$${index++}`);
      values.push(tour_product.map_url);
    }
    if (tour_product.calendar_url) {
      tourConditions.push(`"calendar_url"`);
      valuesIndex.push(`$${index++}`);
      values.push(tour_product.calendar_url);
    }
    if (tour_product.tags.length > 0) {
      const tags = tour_product.tags.slice(0, 3); // 只取前三個標籤
      for (let i = 0; i < 3; i++) {
        if (tags[i]) {
          tourConditions.push(`"preference${i + 1}"`);
          valuesIndex.push(`$${index++}`);
          values.push(tags[i]);
        } else {
          console.log('缺少標籤 ${i + 1}');
        }
      }
    }
    if (tour_product.important_notice) {
      tourConditions.push(`"notice"`);
      valuesIndex.push(`$${index++}`);
      values.push(tour_product.important_notice);
    }
    if (tour_product.description) {
      tourConditions.push(`"description"`);
      valuesIndex.push(`$${index++}`);
      values.push(tour_product.description);
    }
    if (tour_product.cover_img_url) {
      tourConditions.push(`"cover_image"`);
      valuesIndex.push(`$${index++}`);
      values.push(tour_product.cover_img_url);
    }
    if (tour_product.scenic_images.length > 0){
      for (let i = 0; i < 6; i++) {
        if (tour_product.scenic_images[i]) {
          tourConditions.push(`"img${i + 1}"`);
          valuesIndex.push(`$${index++}`);
          values.push(tour_product.scenic_images[i].img_url);
        } else {
          console.log('缺少景點圖片 ${i + 1}');
        }
      }
    }
    if (tour_product.scenic_images.length > 0){
      for (let i = 0; i < 6; i++) {
        if (tour_product.scenic_images[i]) {
          tourConditions.push(`"img${i + 1}_desc"`);
          valuesIndex.push(`$${index++}`);
          values.push(tour_product.scenic_images[i].description);
        } else {
          console.log('缺少景點圖片 ${i + 1}');
        }
      }
    }

    const valuesSQL = tourConditions.length ? `(${tourConditions.join(', ')})` : '';
    const indexSQL = valuesIndex.length ? `(${valuesIndex.join(', ')})` : '';
    const tourInsert = `
      INSERT INTO public."tour" ${valuesSQL} 
      VALUES ${indexSQL} RETURNING "tour_id"`;

    const repo = await pool.query(tourInsert, values);
    const tour_id = repo.rows[0].tour_id;

    if(tour_product && travel){
      console.log('travel:');

      const travelInsert = `
        INSERT INTO public."tour_detail"
        (tour_id, feature_img1, feature_desc1, feature_img2, feature_desc2, feature_img3, feature_desc3, itinerary)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`;
      const travelValues = [ 
        tour_id,
        travel.features[0].img_url, travel.features[0].description, 
        travel.features[1].img_url, travel.features[1].description, 
        travel.features[2].img_url, travel.features[2].description, 
        travel.itinerary ];

      await pool.query(travelInsert, travelValues);
    }
    if(tour_product && food){
      console.log('food');

      const foodInsert = `
        INSERT INTO public."restaurant"
        (tour_id, reservation_limit, website_info, website_url)
        VALUES ($1, $2, $3, $4) RETURNING "restaurant_id"`;
      const foodValues = [ 
        tour_id,
        food.max_people_per_day, food.description, food.link_url
        ];
      const foodInsertRepo = await pool.query(foodInsert, foodValues);
      const restaurant_id = foodInsertRepo.rows[0].restaurant_id;
      if(foodInsertRepo.rowCount === 0) {
        return resStatus({
          message: '新增旅遊項目失敗，請檢查輸入資料是否正確',
        });
      }

      const times = Object.entries(food.open_times).flatMap(([day, times]) =>
        times.map(time => ({ day, time }))
      );
      const businessInsert = `
        INSERT INTO public."restaurant_business" 
        (restaurant_id, week, business_hours)
        VALUES ($1, $2, $3)`;
      const businessRepo = times.map( (time) => { 
        pool.query(
        businessInsert,
        [restaurant_id, time.day, time.time]
      )});
      await Promise.all(businessRepo);
    }
    if(tour_product && hotel){
      console.log('HHhotel:');

      const hotelInsert = `
        INSERT INTO public."hotel"
        (tour_id, facility_desc, food_desc, room_desc, leisure_desc, traffic_desc, other_desc)
        VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING "hotel_id"`;
      const hotelValues = [ 
        tour_id,
        (hotel.services.basic || []).join(', '),
        (hotel.services.dining || []).join(', '),
        (hotel.services.room || []).join(', '),
        (hotel.services.leisure || []).join(', '),
        (hotel.services.transport || []).join(', '),
        (hotel.services.others || []).join(', ')
        ];
      const hotelInsertRepo = await pool.query(hotelInsert, hotelValues);
      const hotel_id = hotelInsertRepo.rows[0].hotel_id;

      const hotelRoomInsert = `
        INSERT INTO public."hotel_room"
        (hotel_id, title, capacity, room_count, image, image_desc)
        VALUES ($1, $2, $3, $4, $5, $6)`;
      const hotelRoomInsertRepo = hotel.rooms.map( (room) => { pool.query(
        hotelRoomInsert,
        [hotel_id, room.name, room.quantity, room.capacity, room.image_url, room.description]
      )});
      await Promise.all(hotelRoomInsertRepo);
    }

    resStatus({
      res: res,
      status: 200,
      message: '新增成功',
    });
  } catch (error) {
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}*/

// [GET] 47 : 管理者查看刊登的旅遊項目
async function get_tourSearch(req, res, next) {
  try {
    const { status, country, region, create_date, keyword, page, limit } = req.query;
    const conditions = [];
    const values = [];
    let index = 1;
    if (status) {
      conditions.push(`"上下架狀態" = $${index++}`);
      values.push(status);
    }
    if (country) {
      conditions.push(`"所屬國家" = $${index++}`);
      values.push(country);
    }
    if (region) {
      conditions.push(`"所屬地區" = $${index++}`);
      values.push(region);
    }
    if (create_date) {
      // 以台北日曆日比對（GC16）；$n::date 為 YYYY-MM-DD
      conditions.push(`("建立時間" AT TIME ZONE 'Asia/Taipei')::date = $${index++}::date`);
      values.push(create_date);
    }
    if (keyword) {
      conditions.push(`("旅遊名稱" ILIKE $${index} ESCAPE '\\' OR "旅遊描述" ILIKE $${index} ESCAPE '\\')`);
      values.push(`%${escapeLike(keyword)}%`);
      index++;
    }

    const whereSQL = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const select = '旅遊編號, 上下架狀態, 旅遊名稱, 旅遊描述, 所屬國家, 所屬地區, 建立時間, 價錢, "旅遊代表圖 Url"';
    const limitIdx = index++;
    const offsetIdx = index++;
    values.push(limit, (page - 1) * limit);

    // 資料與總數同一個查詢；LATERAL 讓超出最後一頁時仍有 total（共用約定的列表 SQL 形狀）
    const { rows } = await pool.query(
      `WITH filtered AS (
         SELECT ${select} FROM public."tour_base" ${whereSQL}
       )
       SELECT p.*, t.total
       FROM (SELECT count(*)::int AS total FROM filtered) t
       LEFT JOIN LATERAL (
         SELECT * FROM filtered ORDER BY "建立時間" DESC, "旅遊編號" LIMIT $${limitIdx} OFFSET $${offsetIdx}
       ) p ON TRUE
       ORDER BY p."建立時間" DESC, p."旅遊編號"`,
      values
    );

    resStatus({
      res: res,
      status: 200,
      message: '查詢成功',
      dbdata: {
        data: rows.filter((r) => r['旅遊編號'] !== null).map(({ total, ...row }) => row),
        total: rows[0].total,
      },
    });
  } catch (error) {
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [GET] 48 : 管理者查看旅遊項目詳細內容
async function get_tourDetail(req, res, next) {
  try {
    const Repo = {};
    const { tour_id } = req.params;

    const tourDetailsRepo = await pool.query(
      'SELECT * from public."tour" WHERE "tour_id" = $1',
      [tour_id]
    );
    Repo.tour_product = tourDetailsRepo.rows[0] || null;

//travel
    const travelRepo = await pool.query(
      'SELECT * FROM public."tour_detail" WHERE "tour_id" = $1',  
      [tour_id]
    );
    if( travelRepo.rows.length > 0) {
       Repo.travel = {
        features: [
          {
            img_url: travelRepo.rows[0].feature_img1,
            description: travelRepo.rows[0].feature_desc1
          },
          {
            img_url: travelRepo.rows[0].feature_img2,
            description: travelRepo.rows[0].feature_desc2
          },
          {
            img_url: travelRepo.rows[0].feature_img3,
            description: travelRepo.rows[0].feature_desc3
          }
        ],
        itinerary: travelRepo.rows[0].itinerary || ''
       };
    }

//restaurant
    const restaurantRepo = await pool.query(
      'SELECT * FROM public."restaurant" WHERE "tour_id" = $1',  
      [tour_id]
    );
    if( restaurantRepo.rows.length > 0) {
      Repo.food = {
        max_people_per_day: restaurantRepo.rows[0].reservation_limit,
        description: restaurantRepo.rows[0].website_info,
        link_url: restaurantRepo.rows[0].website_url,
        open_times: {},
        menu: []
      }

      const restaurant_id = restaurantRepo.rows[0].restaurant_id;
      const businessRepo = await pool.query(
        'SELECT * FROM public."restaurant_business" WHERE "restaurant_id" = $1 ORDER BY week, business_hours',
        [restaurant_id]
      );
      businessRepo.rows.forEach(row => {
        const day = row.week;         
        const time = row.business_hours;

        if (!Repo.food.open_times[day]) {
          Repo.food.open_times[day] = [];
        }

        Repo.food.open_times[day].push(time);
      });

      const menuRepo = await pool.query(
        `SELECT restaurant_menu_id, name, price, description FROM public."restaurant_menu"
         WHERE "restaurant_id" = $1 ORDER BY created_at, restaurant_menu_id`,
        [restaurant_id]
      );
      Repo.food.menu = menuRepo.rows;
    }

//hotel
    const hotelSQL = 'hotel_id, facility_desc, food_desc, room_desc, leisure_desc, traffic_desc, other_desc';
    const hotelRepo = await pool.query(
      `SELECT ${hotelSQL} FROM public."hotel" WHERE "tour_id" = $1`,  
      [tour_id]
    );
    if( hotelRepo.rows.length > 0) {
      Repo.hotel = {
        services: {
          facility_desc: hotelRepo.rows[0].facility_desc,
          food_desc: hotelRepo.rows[0].food_desc,
          room_desc: hotelRepo.rows[0].room_desc,
          leisure_desc: hotelRepo.rows[0].leisure_desc,
          traffic_desc: hotelRepo.rows[0].traffic_desc,
          other_desc: hotelRepo.rows[0].other_desc
        },
        rooms: []
      };

      const hotel_id = hotelRepo.rows[0].hotel_id;
      const hotelroomSQL = 'hotel_room_id, title, capacity, room_count, image, image_desc';
      const hotelroomRepo = await pool.query(
      `SELECT ${hotelroomSQL} FROM public."hotel_room" WHERE "hotel_id" = $1 ORDER BY created_at, hotel_room_id`,
      [hotel_id]);
      Repo.hotel.rooms = hotelroomRepo.rows;
    }

    resStatus({
      res: res,
      status: 200,
      message: '查詢成功',
      dbdata: Repo      
    });
  } catch (error) {
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  }
}

// [PATCH] 49 : 管理者修改旅遊項目細項內容（單一交易，欄位名同 POST /add；上下架只走 PATCH /status）
const SUB_OBJECT_OF_ITEM = {
  travel: 'product_detail',
  spot: 'product_detail',
  food: 'product_restaurant',
  hotel: 'product_hotel',
};
const SUB_OBJECTS = ['product_detail', 'product_restaurant', 'product_hotel'];

async function patch_tourInfo(req, res, next) {
  const { tour_id } = req.params;
  const body = req.body;
  let client;
  let began = false;
  const finish = async (status, message) => {
    await client.query('ROLLBACK');
    began = false;
    resStatus({ res, status, message });
  };
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    began = true;

    // 取鎖順序：tour 最先（見 docs/lock-order.md §15），之後才碰子表與 hotel_room
    const current = await client.query('SELECT type, item FROM public."tour" WHERE tour_id = $1 FOR UPDATE', [tour_id]);
    if (current.rowCount === 0) {
      return await finish(404, '查無此項目');
    }
    const { type, item } = current.rows[0];
    if (body.product_type !== type || body.product_item !== item) {
      return await finish(400, '「大分類」與「小分類」不可修改');
    }
    const allowedSub = SUB_OBJECT_OF_ITEM[item];
    if (SUB_OBJECTS.some((key) => body[key] !== undefined && key !== allowedSub)) {
      return await finish(400, '「小分類」與填寫的內容不符');
    }

    // 不動 status（上下架只走 PATCH /status）
    await client.query(
      `UPDATE public."tour" SET
         title = $2, slogan = $3, tour_start_date = $4, tour_end_date = $5, days = $6, price = $7,
         country = $8, region = $9, address = $10, google_map_url = $11, calendar_url = $12,
         preference1 = $13, preference2 = $14, preference3 = $15, notice = $16, description = $17,
         cover_image = $18, img1 = $19, img1_desc = $20, img2 = $21, img2_desc = $22, img3 = $23, img3_desc = $24,
         img4 = $25, img4_desc = $26, img5 = $27, img5_desc = $28, img6 = $29, img6_desc = $30
       WHERE tour_id = $1`,
      [
        tour_id, body.product_name, body.product_slogan, body.product_start_date || null, body.product_end_date || null,
        body.product_days, body.product_price, body.product_country, body.product_region, body.product_address,
        body.product_google_map_url, body.product_calendar_url, body.product_preference1, body.product_preference2,
        body.product_preference3, body.product_notice || null, body.product_description, body.product_cover_image,
        body.product_img1, body.product_img1_desc, body.product_img2, body.product_img2_desc,
        body.product_img3, body.product_img3_desc, body.product_img4, body.product_img4_desc,
        body.product_img5, body.product_img5_desc, body.product_img6, body.product_img6_desc,
      ]
    );

    // 已持有 tour 的 FOR UPDATE：同一交易內依 tour 的新價錢重算該行程「促銷」列的促銷價（公式同 controllers/promotion.js 的 upsert）；
    // 沒有促銷列就不動，也不新增列
    await client.query(
      `UPDATE public."notification" n
       SET promo_price = round(t.price::numeric * (100 - n.discount::int) / 100.0)
       FROM public."tour" t
       WHERE n.tour_id = t.tour_id AND t.tour_id = $1 AND n.type = '促銷'
         AND n.promo_price IS DISTINCT FROM round(t.price::numeric * (100 - n.discount::int) / 100.0)`,
      [tour_id]
    );

    const sub = body[allowedSub];
    if (sub !== undefined && (item === 'travel' || item === 'spot')) {
      const updated = await client.query(
        `UPDATE public."tour_detail" SET feature_img1 = $2, feature_desc1 = $3, feature_img2 = $4, feature_desc2 = $5,
           feature_img3 = $6, feature_desc3 = $7, itinerary = $8 WHERE tour_id = $1 RETURNING tour_id`,
        [tour_id, sub.feature_img1, sub.feature_desc1, sub.feature_img2, sub.feature_desc2,
          sub.feature_img3, sub.feature_desc3, sub.itinerary]
      );
      if (updated.rowCount === 0) {
        return await finish(404, '查無此項目');
      }
    }

    if (sub !== undefined && item === 'food') {
      const updated = await client.query(
        `UPDATE public."restaurant" SET reservation_limit = $2, website_info = $3, website_url = $4
         WHERE tour_id = $1 RETURNING restaurant_id`,
        [tour_id, sub.reservation_limit, sub.website_info, sub.website_url]
      );
      if (updated.rowCount === 0) {
        return await finish(404, '查無此項目');
      }
      const restaurant_id = updated.rows[0].restaurant_id;
      // 營業時間與菜單：整份取代。依送入順序逐筆 INSERT，created_at 用 clock_timestamp()
      // （now() 在同一交易內恆等，GET 詳情的 created_at 排序會失去順序）
      await client.query('DELETE FROM public."restaurant_business" WHERE restaurant_id = $1', [restaurant_id]);
      for (const slot of sub.business_hours_list) {
        await client.query(
          `INSERT INTO public."restaurant_business" (restaurant_id, week, business_hours, created_at)
           VALUES ($1, $2, $3, clock_timestamp())`,
          [restaurant_id, slot.week, slot.business_hours]
        );
      }
      await client.query('DELETE FROM public."restaurant_menu" WHERE restaurant_id = $1', [restaurant_id]);
      for (const menu of sub.menu_items) {
        await client.query(
          `INSERT INTO public."restaurant_menu" (restaurant_id, name, price, description, created_at)
           VALUES ($1, $2, $3, $4, clock_timestamp())`,
          [restaurant_id, menu.name, menu.price, menu.description || null]
        );
      }
    }

    if (sub !== undefined && item === 'hotel') {
      const updated = await client.query(
        `UPDATE public."hotel" SET facility_desc = $2, food_desc = $3, room_desc = $4,
           leisure_desc = $5, traffic_desc = $6, other_desc = $7 WHERE tour_id = $1 RETURNING hotel_id`,
        [tour_id, sub.facility_desc || null, sub.food_desc || null, sub.room_desc || null,
          sub.leisure_desc || null, sub.traffic_desc || null, sub.other_desc || null]
      );
      if (updated.rowCount === 0) {
        return await finish(404, '查無此項目');
      }
      const hotel_id = updated.rows[0].hotel_id;
      // 房型：帶 hotel_room_id 的依編號更新（不可改名，cart_item／order_item 以文字對應 title 計算空房），
      // 不帶的新增；不刪除房型。新增的房型不可與同飯店既有房型同名，同一次請求內也不可彼此同名
      // （hotel_booking 依 title 合併計算空房，同名會讓兩個房型的訂房數混在一起）。
      // 這個檢查只讀不鎖：已持有該 tour 的 FOR UPDATE，對這間飯店的 hotel_room 做 INSERT 的只有編輯，
      // 且都先取同一把 tour 鎖，所以檢查到插入之間沒有別的寫入者；新增商品建立的是新飯店，刪除只會減少房型
      // （docs/lock-order.md §15 例外 3）
      const takenTitles = new Set();
      if ((sub.rooms || []).some((room) => !room.hotel_room_id)) {
        const existingTitles = await client.query('SELECT title FROM public."hotel_room" WHERE hotel_id = $1', [hotel_id]);
        existingTitles.rows.forEach((row) => takenTitles.add(row.title));
      }
      for (const room of sub.rooms || []) {
        if (room.hotel_room_id) {
          const existing = await client.query(
            'SELECT title FROM public."hotel_room" WHERE hotel_room_id = $1 AND hotel_id = $2 FOR UPDATE',
            [room.hotel_room_id, hotel_id]
          );
          if (existing.rowCount === 0) {
            return await finish(404, '查無此房型');
          }
          if (existing.rows[0].title !== room.title) {
            return await finish(400, '既有房型的名稱不可修改');
          }
          await client.query(
            `UPDATE public."hotel_room" SET capacity = $3, room_count = $4, image = $5, image_desc = $6
             WHERE hotel_room_id = $1 AND hotel_id = $2`,
            [room.hotel_room_id, hotel_id, room.capacity, room.room_count, room.image, room.image_desc]
          );
        } else {
          if (takenTitles.has(room.title)) {
            return await finish(400, '房型名稱不可重複');
          }
          takenTitles.add(room.title);
          await client.query(
            `INSERT INTO public."hotel_room" (hotel_id, title, capacity, room_count, image, image_desc, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp())`,
            [hotel_id, room.title, room.capacity, room.room_count, room.image, room.image_desc]
          );
        }
      }
    }

    await client.query('COMMIT');
    began = false;
    resStatus({ res, status: 200, message: '更新成功' });
  } catch (error) {
    if (began) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('❌ ROLLBACK 失敗:', rollbackError);
      }
    }
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  } finally {
    client?.release();
  }
}

// [PATCH] 50 : 管理者上架刊登旅遊項目
async function patch_tourStatus(req, res, next){
  let client;
  try{
    const { tour_ids, tour_status } = req.body;
    const ids = [...new Set(tour_ids)];

    client = await pool.connect();
    await client.query('BEGIN');
    // FOR UPDATE（依原計畫）：與子表 FK 檢查的 FOR KEY SHARE 互斥、只會排隊；
    // 與刪除、編輯路徑都 ORDER BY tour_id 取鎖（docs/lock-order.md §15）
    const locked = await client.query(
      'SELECT tour_id FROM public."tour" WHERE tour_id = ANY($1) ORDER BY tour_id FOR UPDATE',
      [ids]
    );
    if (locked.rowCount < ids.length) {
      // middleware 檢查之後、鎖定之前有行程被刪除
      await client.query('ROLLBACK');
      return resStatus({ res, status: 404, message: '查無此項目' });
    }
    await client.query(
      'UPDATE public."tour" SET status = $2, updated_at = now() WHERE tour_id = ANY($1)',
      [ids, tour_status]
    );
    await client.query('COMMIT');

    resStatus({
      res: res,
      status: 200,
      message: tour_status === '1' ? '上架成功' : '下架成功',
    });
  } catch (error) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch (_) { /* 連線已斷，交由 release 處理 */ }
    }
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  } finally {
    if (client) client.release();
  }
}

// 引用 tour 就擋下刪除的表（依此順序列出 reasons）；其餘子表與 favorite、notification 在同一個交易內一起刪
const DELETE_BLOCKING_TABLES = ['order_item', 'cart_item', 'review', 'hidden_play'];
const DELETE_BLOCKED_MESSAGE = '行程已被訂單、購物車、評論或秘境分享引用，請改用下架';

// [DELETE] 51 : 管理者刪除旅遊項目
// 單一交易：依 tour_id 鎖住全部 tour → 檢查引用 → 刪子資料與 tour。整批全部刪掉或全部不動（docs/lock-order.md §15）
async function delete_tourProduct(req, res, next) {
  let client;
  try {
    const { tour_ids } = req.body;
    const ids = [...new Set(tour_ids)];

    client = await pool.connect();
    await client.query('BEGIN');
    const locked = await client.query(
      'SELECT tour_id FROM public."tour" WHERE tour_id = ANY($1) ORDER BY tour_id FOR UPDATE',
      [ids]
    );
    if (locked.rowCount < ids.length) {
      // middleware 檢查之後、鎖定之前有行程被刪除
      await client.query('ROLLBACK');
      return resStatus({ res, status: 404, message: '查無此項目' });
    }

    // 已鎖住 tour：之後新的 cart_item 等子表 INSERT 會在 FK 檢查上排隊，這裡查到的引用就是最終結果
    const reasons = new Map(locked.rows.map((row) => [row.tour_id, []]));
    for (const table of DELETE_BLOCKING_TABLES) {
      const hit = await client.query(
        `SELECT DISTINCT tour_id FROM public."${table}" WHERE tour_id = ANY($1)`,
        [ids]
      );
      for (const row of hit.rows) reasons.get(row.tour_id).push(table);
    }
    const blocked = [...reasons].filter(([, list]) => list.length > 0).map(([tour_id, list]) => ({ tour_id, reasons: list }));
    if (blocked.length > 0) {
      await client.query('ROLLBACK');
      return resStatus({ res, status: 409, message: DELETE_BLOCKED_MESSAGE, dbdata: { blocked } });
    }

    const byTour = 'tour_id = ANY($1)';
    const restaurants = 'SELECT restaurant_id FROM public."restaurant" WHERE tour_id = ANY($1)';
    const hotels = 'SELECT hotel_id FROM public."hotel" WHERE tour_id = ANY($1)';
    const statements = [
      `DELETE FROM public."favorite" WHERE ${byTour}`,
      `DELETE FROM public."notification" WHERE ${byTour}`,
      `DELETE FROM public."tour_detail" WHERE ${byTour}`,
      `DELETE FROM public."restaurant_business" WHERE restaurant_id IN (${restaurants})`,
      `DELETE FROM public."restaurant_menu" WHERE restaurant_id IN (${restaurants})`,
      `DELETE FROM public."restaurant" WHERE ${byTour}`,
      `DELETE FROM public."hotel_room" WHERE hotel_id IN (${hotels})`,
      `DELETE FROM public."hotel" WHERE ${byTour}`,
      `DELETE FROM public."tour" WHERE ${byTour}`,
    ];
    for (const statement of statements) {
      await client.query(statement, [ids]);
    }
    await client.query('COMMIT');

    resStatus({
      res: res,
      status: 200,
      message: '刪除成功',
    });
  } catch (error) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch (_) { /* 連線已斷，交由 release 處理 */ }
    }
    // 防禦：鎖住 tour 之後不該再撞外鍵；萬一撞到，視為被引用
    if (error.code === '23503') {
      console.error('刪除商品撞到外鍵（防禦分支）:', error.constraint);
      return resStatus({ res, status: 409, message: DELETE_BLOCKED_MESSAGE });
    }
    // [HTTP 500] 伺服器異常
    console.error('❌ 伺服器內部錯誤:', error);
    next(error);
  } finally {
    if (client) client.release();
  }
}

// [GET] 購買資格查詢
async function get_tourEligibility(req, res, next) {
  try {
    const userId = req.user.id;
    const tourId = req.tour.tour_id;
    return resStatus({
      res,
      status: 200,
      message: '查詢成功',
      dbdata: {
        can_write: await hasPurchased(userId, tourId),
        has_reviewed: await hasReviewed(userId, tourId),
      },
    });
  } catch (error) {
    next(error);
  }
}

// [POST] 寫評論（middleware 已確認購買過、尚未評論）
async function post_tourReview(req, res, next) {
  const { rating, content } = req.body;
  try {
    const result = await pool.query(
      `INSERT INTO public."review" (user_id, tour_id, type, rating, content)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING review_id, type, rating, content, created_at`,
      [req.user.id, req.tour.tour_id, req.tour.item, rating, content]
    );
    const row = result.rows[0];
    return resStatus({
      res,
      status: 201,
      message: '評論成功',
      dbdata: {
        review_id: row.review_id,
        review_type: row.type,
        rating: Number(row.rating),
        content: row.content,
        create_date: row.created_at,
      },
    });
  } catch (error) {
    // 併發時 middleware 的 hasReviewed 可能同時通過，最後由 DB 唯一索引擋下
    if (error.code === '23505' && error.constraint === 'review_user_tour_key') {
      return resStatus({ res, status: 409, message: '你已評論過此行程' });
    }
    next(error);
  }
}

// [POST] 分享隱藏玩法（middleware 已確認購買過；不檢查重複）
async function post_tourHiddenShare(req, res, next) {
  const { title, content, url } = req.body;
  try {
    const result = await pool.query(
      `INSERT INTO public."hidden_play" (user_id, tour_id, title, content, share_url)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING hidden_play_id, title, content, share_url, created_at`,
      [req.user.id, req.tour.tour_id, title, content, url ?? null]
    );
    const row = result.rows[0];
    return resStatus({
      res,
      status: 201,
      message: '分享成功',
      dbdata: {
        shares_id: row.hidden_play_id,
        title: row.title,
        content: row.content,
        url: row.share_url,
        create_date: row.created_at,
      },
    });
  } catch (error) {
    next(error);
  }
}

// 儲存 key 的最後一段（檔名）以 UTF-8 計不超過 255 bytes（一般檔案系統的單一檔名上限）
const MAX_STORED_NAME_BYTES = 255;
const DEFAULT_UPLOAD_NAME = 'image';
const MAX_EXT_BYTES = 16;

// 清理 originalname：還原 UTF-8、取 basename、去掉 / \ 與控制字元，空字串給預設名稱
function cleanUploadName(originalname) {
  let name = String(originalname || '');
  // multer 1.4.5 不帶 defParamCharset，busboy 以 latin1 解碼 filename；瀏覽器送的是 UTF-8 bytes，這裡還原
  if (/^[\u0000-\u00ff]*$/.test(name)) {
    const decoded = Buffer.from(name, 'latin1').toString('utf8');
    if (!decoded.includes('\ufffd')) name = decoded;
  }
  // 控制字元要在還原 UTF-8 之後才處理：UTF-8 的後續位元組落在 0x80-0xbf，先清會把它們吃掉
  // 去掉 C0、DEL、C1（\u0080-\u009f）與雙向控制字元（\u202a-\u202e、\u2066-\u2069）
  name = name.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '');
  name = name.split(/[\\/]+/).filter(Boolean).pop() || '';
  return name === '' || name === '.' || name === '..' ? DEFAULT_UPLOAD_NAME : name;
}

// 名稱太長時截斷主體（以字元為單位，不會切斷多位元組字元）並保留副檔名；
// 選擇截斷而不是回 400，是因為檔名不是使用者能控制的輸入（相機或下載的檔名），拒絕會讓合法的圖片上傳不了
function fitUploadName(name, prefix) {
  const max = MAX_STORED_NAME_BYTES - Buffer.byteLength(prefix);
  if (Buffer.byteLength(name) <= max) return name;
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 && Buffer.byteLength(name.slice(dot)) <= MAX_EXT_BYTES ? name.slice(dot) : '';
  const body = ext ? name.slice(0, dot) : name;
  // 逐個 code point 累加 UTF-8 bytes，超過上限就停止：O(n)
  const budget = max - Buffer.byteLength(ext);
  let used = 0;
  let end = 0;
  for (const ch of body) {
    const bytes = Buffer.byteLength(ch);
    if (used + bytes > budget) break;
    used += bytes;
    end += ch.length;
  }
  return (body.slice(0, end) || DEFAULT_UPLOAD_NAME) + ext;
}

// [POST] 管理者上傳商品圖片：依上傳順序逐張存入儲存空間，回傳網址（順序同上傳順序）
// key 為 products/images/<ISO 時間>-<本次請求的序號>-<清理後的原檔名>；序號避免同一毫秒內的同名檔互相覆蓋
async function post_productImages(req, res, next) {
  const dbdata = [];
  try {
    for (const [i, file] of req.files.entries()) {
      const prefix = `${new Date().toISOString()}-${i}-`;
      const key = `products/images/${prefix}${fitUploadName(cleanUploadName(file.originalname), prefix)}`;
      dbdata.push({ url: await storage.upload(file.buffer, key, file.mimetype) });
    }
    return resStatus({ res, status: 201, message: '上傳成功', dbdata });
  } catch (error) {
    console.error('商品圖片上傳失敗:', error);
    // 中途失敗：回收已寫入的檔案；回收失敗只記 log，不蓋掉原本的錯誤
    for (const { url } of dbdata) {
      try {
        if ((await storage.remove(url)) === false) console.error('回收已上傳的圖片失敗（找不到檔案）:', url);
      } catch (removeError) {
        console.error('回收已上傳的圖片失敗:', url, removeError);
      }
    }
    next(error);
  }
}

module.exports = {
  get_tourEligibility,
  post_tourReview,
  post_tourHiddenShare,
  get_tourData,
  get_tourDetails,
  get_tourReview,
  get_tourHiddenPlay,
  post_admin_product,
  post_productImages,
  // post_Touradd,
  get_tourSearch,
  get_tourDetail,
  patch_tourInfo,
  patch_tourStatus,
  delete_tourProduct, 
};
