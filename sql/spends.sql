-- Spends & Budgets module (Nov 2026). Safe to re-run.
--
-- Transactions are NOT copied: the page reads cc_transactions (every HDFC
-- alert email the Gmail Apps Script already posts to /api/cards/ingest —
-- card purchases, UPI / debit-card / ATM debits, credits). From 1 Jan 2027
-- banks need not SMS spends of ₹500 or less, but must still email every
-- transaction, so this feed keeps catching the small UPI payments.
--
-- These tables only add what the email feed can't know: your categories and
-- budgets, merchant → category rules you teach it, per-transaction fixes,
-- manual cash spends / Axio history, and alert settings. Service-role only:
-- RLS on, no policies.

create table if not exists spend_categories (
  id bigserial primary key,
  name text not null unique,
  color text not null default '#a3adc2',
  budget numeric not null default 0,      -- monthly budget, ₹
  is_spend boolean not null default true, -- false = shown separately (investments, transfers, EMIs, income)
  sort int not null default 100,
  created_at timestamptz not null default now()
);

insert into spend_categories (name, color, budget, is_spend, sort) values
  ('Food & Dining',     '#f0a36b', 7000,  true, 10),
  ('Groceries',         '#4ade80', 12000, true, 20),
  ('Fuel',              '#d9b26a', 6000,  true, 30),
  ('Bills & Utilities', '#7aa2ff', 5000,  true, 40),
  ('Shopping',          '#c9a0ff', 8000,  true, 50),
  ('Transport',         '#5cc8d6', 3000,  true, 60),
  ('Entertainment',     '#ff8fb3', 2500,  true, 70),
  ('Health',            '#7ee0b5', 2000,  true, 80),
  ('Travel',            '#9bb8ff', 0,     true, 90),
  ('Cash',              '#e6c47f', 3000,  true, 100),
  ('Others',            '#a3adc2', 6000,  true, 110),
  ('Investments',       '#4ade80', 0,     false, 200),
  ('EMIs & card bills', '#7aa2ff', 0,     false, 210),
  ('Transfers',         '#8a94a8', 0,     false, 220)
on conflict (name) do nothing;

-- "Tag once, remembered": merchant text (lower-case) → category.
create table if not exists spend_rules (
  id bigserial primary key,
  pattern text not null unique,           -- lower-case merchant, exact match unless match = 'contains'
  match text not null default 'exact',    -- exact | contains
  category text not null,
  created_at timestamptz not null default now()
);

-- One-off fixes to a single transaction (any source).
create table if not exists spend_overrides (
  txn_key text primary key,               -- 'cc:<cc_transactions.external_id>' or 'm:<spend_manual.external_id>'
  category text,
  excluded boolean not null default false,
  note text,
  updated_at timestamptz not null default now()
);

-- Cash spends typed in on the page, and history imported from Axio.
create table if not exists spend_manual (
  id bigserial primary key,
  external_id text not null unique,       -- 'manual:<uuid>' | 'axio:<hash>'
  txn_at timestamptz not null,
  amount numeric not null,
  direction text not null default 'debit',-- debit | credit
  merchant text,
  category text,
  mode text not null default 'Cash',      -- Cash | UPI | Card | Bank | Axio
  note text,
  created_at timestamptz not null default now()
);
create index if not exists spend_manual_txn_at on spend_manual (txn_at desc);

create table if not exists spend_settings (
  id int primary key default 1,
  alert_rules jsonb not null default '{}'::jsonb,   -- per-rule { on, value }; missing keys use code defaults
  email_alerts boolean not null default true,
  constraint spend_settings_single check (id = 1)
);
insert into spend_settings (id) values (1) on conflict (id) do nothing;

create table if not exists spend_alert_log (
  dedupe_key text primary key,            -- e.g. 'budget100:Food & Dining:2026-11'
  title text,
  body text,
  level text,
  sent_at timestamptz not null default now()
);
create index if not exists spend_alert_log_sent on spend_alert_log (sent_at desc);

alter table spend_categories enable row level security;
alter table spend_rules enable row level security;
alter table spend_overrides enable row level security;
alter table spend_manual enable row level security;
alter table spend_settings enable row level security;
alter table spend_alert_log enable row level security;
