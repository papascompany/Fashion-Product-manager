-- ═══════════════════════════════════════════════════════════════════════════
-- 025 — 무료 가입 크레딧 3 → 4 (오너 결정 2026-12-29)
--
-- 스튜디오 1회 = 텍스트 1 + 썸네일 4장 3 = 4크레딧이라, 3크레딧으로는
-- 첫 생성에서 썸네일이 나오지 않았다.
--
-- 앱의 PLAN_CREDITS.free (src/lib/plan-settings-shared.ts) 와 같은 값이어야 한다.
-- 신규 가입자에게만 적용한다. 기존 사용자의 잔액은 바꾸지 않는다.
-- 롤백: 이 파일의 4 를 3 으로 바꿔 다시 실행.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

-- 운영 함수가 레포의 004 와 다르면 덮어쓰지 않고 중단한다.
do $$
begin
  if pg_get_functiondef('public.handle_new_user()'::regprocedure)
     !~ 'values \(new\.id, ''free'', [34]\)' then
    raise exception 'handle_new_user() 정의가 예상과 다릅니다. 적용을 중단합니다.';
  end if;
end;
$$;

alter table public.user_profiles alter column credits_left set default 4;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.user_profiles (id, plan, credits_left)
  values (new.id, 'free', 4)
  on conflict (id) do nothing;
  return new;
end;
$$;

commit;

-- ─── 상태 확인 — 두 값 모두 true 여야 한다 ──────────────────────────────────
select
  (select column_default = '4' from information_schema.columns
    where table_schema = 'public' and table_name = 'user_profiles'
      and column_name = 'credits_left') as default_is_4,
  position('''free'', 4' in pg_get_functiondef('public.handle_new_user()'::regprocedure)) > 0
    as trigger_grants_4;
