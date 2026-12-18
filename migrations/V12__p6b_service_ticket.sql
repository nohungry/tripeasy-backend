-- P6b：客服單資料表（P6b spec §7）
-- 新表，沒有預檢。replied_at 依計畫為 TIMESTAMP（無時區），與 created_at（TIMESTAMPTZ）不一致；backend TZ=UTC，寫入一律用 now()。
-- mail_status：NULL 表示尚未寄出（未回覆，或寄信途中程序中斷）。
CREATE TABLE public.service_ticket (
  ticket_id   UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id     UUID         NOT NULL REFERENCES public."user"(user_id),
  subject     VARCHAR(100) NOT NULL,
  message     TEXT         NOT NULL,
  status      SMALLINT     NOT NULL DEFAULT 0,
  reply       TEXT         NULL,
  replied_by  UUID         NULL REFERENCES public."user"(user_id),
  replied_at  TIMESTAMP    NULL,
  mail_status VARCHAR(10)  NULL,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT service_ticket_status_check CHECK (status IN (0, 1)),
  CONSTRAINT service_ticket_mail_status_check CHECK (mail_status IN ('sent', 'failed'))
);
