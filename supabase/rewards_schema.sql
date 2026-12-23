-- =====================================================================
-- Healing Farm — Stage 5: Real Reward Infrastructure Blueprint (Supabase)
-- =====================================================================
-- This SQL is ADDITIVE and SAFE to run in the Supabase SQL Editor.
-- It does NOT modify existing community chat tables or farm_snapshots.
--
-- IMPORTANT FINANCIAL SAFETY RULES:
-- 1. Clients can NEVER insert directly into reward_ledger or mark a
--    payout request as approved/paid.
-- 2. The pool starts with is_funded = false and pool_cents = 0.
--    Only flip is_funded = true using a server-side service role AFTER
--    real funds are held in a dedicated reward reserve account.
-- 3. Payout execution (Stripe Connect / PayPal Payouts / gift cards)
--    MUST happen inside a Supabase Edge Function with secret keys stored
--    in Supabase Vault / Edge Function secrets — NEVER in frontend JS.
-- =====================================================================

-- 1. Public read-only reward pool transparency row
create table if not exists public.reward_pool_status (
  id text primary key default 'global' check (id = 'global'),
  is_funded boolean not null default false,
  pool_cents bigint not null default 0 check (pool_cents >= 0),
  currency text not null default 'USD' check (currency = 'USD'),
  tree_value_cents integer not null default 3 check (tree_value_cents > 0),
  payout_threshold_cents integer not null default 500 check (payout_threshold_cents >= 100),
  note text not null default 'Virtual ledger active — awaiting funded reward pool.',
  updated_at timestamptz not null default now()
);

insert into public.reward_pool_status (id, is_funded, pool_cents)
values ('global', false, 0)
on conflict (id) do nothing;

alter table public.reward_pool_status enable row level security;

drop policy if exists "Public can read reward pool status" on public.reward_pool_status;
create policy "Public can read reward pool status"
  on public.reward_pool_status
  for select
  to anon, authenticated
  using (true);

-- 2. Immutable append-only reward ledger (one row per verified earned tree)
create table if not exists public.reward_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  tree_id text not null,
  amount_cents integer not null default 3 check (amount_cents = 3),
  source text not null default 'clean_interval' check (source in ('clean_interval', 'manual_adjustment')),
  earned_at timestamptz not null,
  verified_at timestamptz not null default now(),
  unique (user_id, tree_id)
);

create index if not exists reward_ledger_user_idx
  on public.reward_ledger (user_id, earned_at desc);

alter table public.reward_ledger enable row level security;

drop policy if exists "Users read own reward ledger" on public.reward_ledger;
create policy "Users read own reward ledger"
  on public.reward_ledger
  for select
  to authenticated
  using (auth.uid() = user_id);

-- No INSERT/UPDATE/DELETE policies for anon or authenticated users:
-- all ledger writes happen exclusively via SECURITY DEFINER RPC or service role.

-- 3. Payout requests table (manual review + funded-pool guard)
create table if not exists public.payout_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  amount_cents integer not null check (amount_cents >= 500),
  currency text not null default 'USD' check (currency = 'USD'),
  status text not null default 'pending_review'
    check (status in ('pending_review', 'approved', 'paid', 'declined', 'cancelled')),
  payout_reference text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);

create index if not exists payout_requests_user_idx
  on public.payout_requests (user_id, created_at desc);

alter table public.payout_requests enable row level security;

drop policy if exists "Users read own payout requests" on public.payout_requests;
create policy "Users read own payout requests"
  on public.payout_requests
  for select
  to authenticated
  using (auth.uid() = user_id);

-- Only verified email accounts may submit a request, and ONLY when pool is funded.
drop policy if exists "Verified users request payout when funded" on public.payout_requests;
create policy "Verified users request payout when funded"
  on public.payout_requests
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and status = 'pending_review'
    and payout_reference is null
    and reviewed_at is null
    and coalesce(auth.jwt() ->> 'email', '') <> ''
    and exists (
      select 1 from public.reward_pool_status p
      where p.id = 'global' and p.is_funded = true and p.pool_cents >= amount_cents
    )
  );

-- Users may cancel only their own pending request.
drop policy if exists "Users cancel own pending payout" on public.payout_requests;
create policy "Users cancel own pending payout"
  on public.payout_requests
  for update
  to authenticated
  using (auth.uid() = user_id and status = 'pending_review')
  with check (auth.uid() = user_id and status = 'cancelled');

-- 4. Server-authoritative accrual guard (example RPC)
-- Enforces at least 3 wall-clock hours between earned trees on Postgres now().
create or replace function public.server_award_tree(p_tree_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_last timestamptz;
  v_now timestamptz := now();
  v_val integer;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select tree_value_cents into v_val
  from public.reward_pool_status where id = 'global';
  if v_val is null then v_val := 3; end if;

  -- Prevent duplicate claims for the same deterministic tree_id
  if exists (select 1 from public.reward_ledger where user_id = v_uid and tree_id = p_tree_id) then
    return jsonb_build_object('ok', false, 'reason', 'already_recorded');
  end if;

  -- Enforce 3-hour minimum interval using server clock (never trust client clock)
  select max(earned_at) into v_last
  from public.reward_ledger where user_id = v_uid;

  if v_last is not null and (v_now - v_last) < interval '3 hours' then
    return jsonb_build_object('ok', false, 'reason', 'interval_not_elapsed', 'next_at', v_last + interval '3 hours');
  end if;

  insert into public.reward_ledger (user_id, tree_id, amount_cents, earned_at)
  values (v_uid, p_tree_id, v_val, v_now);

  return jsonb_build_object('ok', true, 'tree_id', p_tree_id, 'amount_cents', v_val, 'earned_at', v_now);
end;
$$;

revoke all on function public.server_award_tree(text) from public;
grant execute on function public.server_award_tree(text) to authenticated;

-- 5. Summary helper RPC for authenticated account balance
create or replace function public.get_my_reward_summary()
returns jsonb
language sql
security definer
stable
set search_path = public
as $$
  with earned as (
    select coalesce(sum(amount_cents), 0)::bigint as total_earned_cents,
           count(*)::bigint as verified_trees
    from public.reward_ledger
    where user_id = auth.uid()
  ),
  reserved as (
    select coalesce(sum(amount_cents), 0)::bigint as total_reserved_cents
    from public.payout_requests
    where user_id = auth.uid()
      and status in ('pending_review', 'approved', 'paid')
  ),
  pool as (
    select is_funded, pool_cents, payout_threshold_cents, tree_value_cents, updated_at
    from public.reward_pool_status
    where id = 'global'
  )
  select jsonb_build_object(
    'verified_trees', earned.verified_trees,
    'earned_cents', earned.total_earned_cents,
    'reserved_or_paid_cents', reserved.total_reserved_cents,
    'available_cents', greatest(0, earned.total_earned_cents - reserved.total_reserved_cents),
    'pool_is_funded', pool.is_funded,
    'pool_cents', pool.pool_cents,
    'threshold_cents', pool.payout_threshold_cents,
    'tree_value_cents', pool.tree_value_cents,
    'pool_updated_at', pool.updated_at
  )
  from earned, reserved, pool;
$$;

revoke all on function public.get_my_reward_summary() from public;
grant execute on function public.get_my_reward_summary() to authenticated;
