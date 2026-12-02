-- SindCopilot — trocas de plano sem cobrança duplicada, cancelamento pelo próprio cliente
-- e migração automática da oferta promocional (12 meses) para o preço cheio.
-- Idempotente: pode ser executada mais de uma vez.

alter table public.users
  add column if not exists woovi_pending_plan text,
  add column if not exists woovi_pending_subscription_id text,
  add column if not exists woovi_pending_correlation_id text,
  add column if not exists woovi_pending_value_cents integer,
  add column if not exists woovi_pending_promo boolean not null default false,
  add column if not exists woovi_pending_created_at timestamptz,
  add column if not exists woovi_cancel_at_period_end boolean not null default false,
  add column if not exists woovi_canceled_at timestamptz,
  add column if not exists woovi_promo_charges_paid integer not null default 0,
  add column if not exists woovi_promo_notice_sent_at timestamptz,
  add column if not exists woovi_promo_migrated_at timestamptz;

alter table public.users drop constraint if exists users_woovi_pending_plan_check;
alter table public.users
  add constraint users_woovi_pending_plan_check
  check (woovi_pending_plan is null or woovi_pending_plan in ('starter', 'pro'));

create index if not exists users_woovi_pending_subscription_idx
  on public.users(woovi_pending_subscription_id)
  where woovi_pending_subscription_id is not null;

-- Registro auditável de cancelamentos (CDC / Decreto 11.034: cancelamento pelo mesmo canal da contratação).
create table if not exists public.billing_cancellations (
  id bigserial primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  subscription_id text,
  plan text,
  reason text,
  access_until timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists billing_cancellations_user_idx on public.billing_cancellations(user_id, created_at desc);

alter table public.billing_cancellations enable row level security;
revoke all on public.billing_cancellations from anon, authenticated;
grant all on public.billing_cancellations to service_role;
grant usage, select on sequence public.billing_cancellations_id_seq to service_role;
