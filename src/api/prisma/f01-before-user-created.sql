-- Install on Supabase only after provisioning the six confirmed demo users.
-- Choose this function under Authentication > Hooks > Before User Created.
begin;
create or replace function public.unievent_before_user_created(event jsonb)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select case
    when event #>> '{user,app_metadata,provider}' = 'azure'
      and event #> '{user,app_metadata,providers}' = '["azure"]'::jsonb
      and lower(event #>> '{user,email}') ~ '^[^@[:space:]]+@(student[.])?hcmus[.]edu[.]vn$'
    then '{}'::jsonb
    else '{"error":{"http_code":403,"message":"School Microsoft login required"}}'::jsonb
  end
$$;
revoke execute on function public.unievent_before_user_created(jsonb) from public, anon, authenticated;
grant usage on schema public to supabase_auth_admin;
grant execute on function public.unievent_before_user_created(jsonb) to supabase_auth_admin;
commit;
