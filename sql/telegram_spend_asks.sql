-- "Which category?" asks sent on Telegram with category buttons
-- (lib/spends/telegram-ask.ts, taps handled by /api/telegram/webhook).
create table if not exists telegram_spend_asks (
  id bigserial primary key,
  txn_key text not null,
  merchant text not null,
  amount numeric not null,
  txn_at timestamptz,
  time_known boolean not null default true,
  mode text,
  suggested text,
  chat_id text not null,
  message_id bigint,
  status text not null default 'open',      -- open | saved
  category text,                            -- what you picked
  prev_rule text,                           -- the merchant's rule before the pick (for Undo); null = none
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists telegram_spend_asks_merchant on telegram_spend_asks (lower(merchant), status);
alter table telegram_spend_asks enable row level security;
