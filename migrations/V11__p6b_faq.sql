-- P6b：FAQ 資料表與初始資料（P6b spec §6）
-- answer 是純文字：後端不做 HTML 過濾，前端一律以文字插值顯示，不得以 HTML 渲染。
CREATE TABLE public.faq (
  faq_id       UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  category     VARCHAR(50)  NOT NULL,
  question     VARCHAR(200) NOT NULL,
  answer       TEXT         NOT NULL,
  sort_order   INT          NOT NULL,
  is_published BOOLEAN      NOT NULL DEFAULT true,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 與 V2__tripeasy_trigger.sql:82-85 同一寫法
create trigger trigger_set_updated_at_faq before
update
    on
    public.faq for each row execute function set_updated_at();

-- 初始 7 筆：取自舊版 serviceSetting.vue 寫死的常見問題（分類字串逐字、題目與答案去掉 `Q : `、`A : ` 前綴；「提出問題」分類不搬）
INSERT INTO public.faq (category, question, answer, sort_order, is_published) VALUES
  ('🧭 行程安排相關', '出發前會提供完整的每日行程表嗎？', '是的，完整的每日行程時間表將在出發前7天透過電子郵件提供，包含集合時間、交通安排、景點順序與自由活動時段，讓您提早做好準備。', 1, true),
  ('🧭 行程安排相關', '行程中可以脫隊或自行調整安排嗎？', '行程大多為團體活動，建議全程參與。但若您有特殊需求，可於出發前聯繫客服協助備註，我們會視情況提供可行的彈性安排。', 2, true),
  ('✈️ 交通與接送', '是否提供機票與接送服務？', '大部分行程提供機票與當地接送服務，詳情請參考各商品頁說明。若需加購機票或單程接送，可聯繫客服為您安排。', 1, true),
  ('✈️ 交通與接送', '需要準備什麼證件或旅遊文件？', '參團旅客需備妥有效護照（效期6個月以上），部分目的地可能需簽證。我們將在出發前提供準備清單，確保您順利出行。', 2, true),
  ('💳 報名與付款', '報名付款方式有哪些？是否支援分期？', '我們提供信用卡、轉帳等多種付款方式，部分方案支援分期付款，詳情請洽客服。', 1, true),
  ('💳 報名與付款', '報名後可以取消或更改日期嗎？', '依據商品規定可能產生手續費，請提前聯絡客服協助處理更改或取消。', 2, true),
  ('🛡 旅遊安全與保險', '有沒有提供旅遊保險？需另外加購嗎？', '行程包含基本旅責險，建議旅客視需求加購個人旅遊平安保險或海外醫療險。我們也可代為加保，歡迎出發前洽詢。', 1, true);
