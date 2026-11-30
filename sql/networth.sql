-- Net worth module (Nov 2026). Safe to re-run.
--
-- Most of net worth is read live from what the dashboard already tracks:
-- stocks / MF / gold (combined_snapshots, mf_holdings, gold_holdings), the
-- HDFC savings balance quoted in bank alert emails, card dues and loans from
-- the Credit page. These tables hold only what can't be read anywhere:
-- manual assets (EPF, PPF, NPS, property, vehicle…), balance corrections,
-- goals, settings, and a daily snapshot for history.

create table if not exists nw_items (
  id bigserial primary key,
  side text not null default 'asset',        -- asset | liability
  grp text not null,                          -- cash | market | retirement | physical | loans
  name text not null,
  value numeric not null default 0,           -- value on value_date
  value_date date not null default current_date,
  rate numeric not null default 0,            -- % a year: interest/appreciation (+) or depreciation (−)
  monthly_add numeric not null default 0,     -- regular contribution (EPF, PPF, NPS SIP)
  asset_class text not null default 'debt',   -- equity | debt | gold | cash | real
  liquidity text not null default 'long',     -- today | week | year | long
  linked_key text unique,                     -- replaces an automatic line (e.g. a loan balance the lender doesn't email)
  note text,
  sort int not null default 100,
  created_at timestamptz not null default now()
);

create table if not exists nw_goals (
  id bigserial primary key,
  name text not null,
  target numeric not null,
  target_date date,
  linked_keys text[] not null default '{}',   -- line keys counted towards it; '{networth}' = whole net worth
  monthly numeric not null default 0,         -- what you put towards it each month
  created_at timestamptz not null default now()
);

create table if not exists nw_settings (
  id int primary key default 1,
  target jsonb not null default '{"equity":50,"debt":30,"gold":10,"cash":10}'::jsonb,
  returns jsonb not null default '{"cautious":8,"expected":11,"strong":13}'::jsonb,
  monthly_saving numeric,                     -- null = estimate from Spends (money in − spends − EMIs)
  monthly_income numeric,                     -- null = read from bank credits
  milestone numeric not null default 10000000,
  inflation numeric not null default 5,
  constraint nw_settings_single check (id = 1)
);
insert into nw_settings (id) values (1) on conflict (id) do nothing;

-- One row a day: totals plus each line's value (and invested amount for
-- market lines), so changes can be explained later.
create table if not exists nw_snapshots (
  day date primary key,
  assets numeric not null,
  liabilities numeric not null,
  net numeric not null,
  lines jsonb not null,                       -- [{ k, v, i? }]
  reconstructed boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table nw_items enable row level security;
alter table nw_goals enable row level security;
alter table nw_settings enable row level security;
alter table nw_snapshots enable row level security;

-- ---- Running bank balance (30 Nov 2026) ------------------------------------
-- HDFC quotes the balance in only some emails, and doesn't email every credit.
-- The running balance starts from the latest confirmed figure (an email that
-- quotes "Avl Bal", or one you type in here), adds/subtracts every alert since,
-- and subtracts EMIs the Credit page knows are auto-debited without an email.
create table if not exists bank_anchors (
  id bigserial primary key,
  at timestamptz not null,
  balance numeric not null,
  source text not null default 'manual',   -- manual | statement
  estimate_was numeric,                    -- what the running balance said at that moment (shows the drift)
  note text,
  created_at timestamptz not null default now()
);
alter table bank_anchors enable row level security;
-- Scheduled debits that don't come out of this account.
alter table nw_settings add column if not exists bank_skip text[] not null default '{}';
