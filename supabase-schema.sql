create table if not exists public.auction_state (
  singleton boolean primary key default true check (singleton),
  version bigint not null default 0,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

insert into public.auction_state (singleton)
values (true)
on conflict (singleton) do nothing;

create table if not exists public.auction_organizers (
  email text primary key check (email = lower(email))
);

create table if not exists public.auction_scorers (
  email text primary key check (email = lower(email))
);

insert into public.auction_organizers (email)
values ('mpl-auction-organizer@example.com')
on conflict (email) do nothing;

insert into public.auction_scorers (email)
values ('mpl-auction-scorer@example.com')
on conflict (email) do nothing;

alter table public.auction_state enable row level security;
alter table public.auction_organizers enable row level security;
alter table public.auction_scorers enable row level security;

revoke all on public.auction_state from anon, authenticated;
revoke all on public.auction_organizers from anon, authenticated;
revoke all on public.auction_scorers from anon, authenticated;

create or replace function public.is_auction_organizer()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.auction_organizers
    where email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

create or replace function public.is_auction_scorer()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.auction_scorers
    where email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

create or replace function public.get_auction_role()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when public.is_auction_organizer() then 'organizer'
    when public.is_auction_scorer() then 'scorer'
    else null
  end;
$$;

create or replace function public.strip_aadhaar(value jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  result jsonb;
  public_players text;
begin
  if jsonb_typeof(value) = 'object' then
    select coalesce(
      jsonb_object_agg(
        key,
        case
          when regexp_replace(lower(key), '[^a-z]', '', 'g') in ('aadhar', 'aadhaar')
            then to_jsonb(right(regexp_replace(coalesce(item #>> '{}', ''), '[^0-9]', '', 'g'), 4))
          else public.strip_aadhaar(item)
        end
      ),
      '{}'::jsonb
    )
    into result
    from jsonb_each(value) as fields(key, item);

    if jsonb_typeof(result -> 'p') = 'string' then
      select coalesce(
        string_agg(
          split_part(line, '|', 1) || '|' ||
            right(regexp_replace(split_part(line, '|', 2), '[^0-9]', '', 'g'), 4) || '|' ||
            split_part(line, '|', 3),
          E'\n' order by line_number
        ),
        ''
      )
      into public_players
      from regexp_split_to_table(result ->> 'p', E'\n') with ordinality as players(line, line_number);

      result := jsonb_set(
        result,
        '{p}',
        to_jsonb(public_players),
        true
      );
    end if;

    return result;
  elsif jsonb_typeof(value) = 'array' then
    select coalesce(
      jsonb_agg(public.strip_aadhaar(item) order by item_number),
      '[]'::jsonb
    )
    into result
    from jsonb_array_elements(value) with ordinality as items(item, item_number);

    return result;
  end if;

  return value;
end;
$$;

create or replace function public.get_public_auction_state()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'version', version,
    'data', public.strip_aadhaar(data)
  )
  from public.auction_state
  where singleton = true;
$$;

create or replace function public.get_organizer_auction_state()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  result jsonb;
begin
  if not public.is_auction_organizer() then
    raise exception 'Organizer access required';
  end if;

  select jsonb_build_object('version', version, 'data', data)
  into result
  from public.auction_state
  where singleton = true;

  return result;
end;
$$;

create or replace function public.get_scorer_auction_state()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  result jsonb;
begin
  if not public.is_auction_scorer() then
    raise exception 'Scorer access required';
  end if;

  select jsonb_build_object(
    'version', version,
    'data', public.strip_aadhaar(data)
  )
  into result
  from public.auction_state
  where singleton = true;

  return result;
end;
$$;

create or replace function public.merge_organizer_auction_state(changes jsonb)
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  new_version bigint;
begin
  if not public.is_auction_organizer() then
    raise exception 'Organizer access required';
  end if;
  if jsonb_typeof(changes) <> 'object' then
    raise exception 'Changes must be a JSON object';
  end if;

  update public.auction_state
  set data = data || changes,
      version = version + 1,
      updated_at = now()
  where singleton = true
  returning version into new_version;

  return new_version;
end;
$$;

create or replace function public.merge_scorer_auction_state(changes jsonb)
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  new_version bigint;
begin
  if not public.is_auction_scorer() then
    raise exception 'Scorer access required';
  end if;
  if jsonb_typeof(changes) is distinct from 'object' then
    raise exception 'Changes must be a JSON object';
  end if;
  if exists (
    select 1
    from jsonb_object_keys(changes) as fields(field_name)
    where field_name not in ('fx', 'sc')
  ) then
    raise exception 'Scorers may only update match schedules and scores';
  end if;
  if changes ? 'fx' and jsonb_typeof(changes -> 'fx') is distinct from 'array' then
    raise exception 'Match schedule must be an array';
  end if;
  if changes ? 'sc' and jsonb_typeof(changes -> 'sc') is distinct from 'object' then
    raise exception 'Scores must be an object';
  end if;

  update public.auction_state
  set data = data || changes,
      version = version + 1,
      updated_at = now()
  where singleton = true
  returning version into new_version;

  return new_version;
end;
$$;

create or replace function public.submit_auction_player(
  player_name text,
  player_aadhaar text,
  player_role text
)
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  normalized_name text := btrim(coalesce(player_name, ''));
  normalized_aadhaar text;
  current_players text;
  new_version bigint;
begin
  if auth.uid() is null then
    raise exception 'Sign-in required';
  end if;
  if normalized_name = ''
     or length(normalized_name) > 80
     or position('|' in normalized_name) > 0
     or position(chr(10) in normalized_name) > 0
     or position(chr(13) in normalized_name) > 0 then
    raise exception 'Invalid player name';
  end if;
  if coalesce(player_role, '') not in ('Batsman', 'Bowler', 'All Rounder') then
    raise exception 'Invalid player type';
  end if;
  if coalesce(player_aadhaar, '') !~ '^[0-9 -]+$' then
    raise exception 'Aadhaar must contain digits only';
  end if;

  normalized_aadhaar := regexp_replace(coalesce(player_aadhaar, ''), '[ -]', '', 'g');
  if normalized_aadhaar !~ '^[0-9]{12}$' then
    raise exception 'Aadhaar must be exactly 12 digits';
  end if;

  select coalesce(data ->> 'p', '')
  into current_players
  from public.auction_state
  where singleton = true
  for update;

  if exists (
    select 1
    from regexp_split_to_table(current_players, E'\n') as lines(line)
    where split_part(line, '|', 2) = normalized_aadhaar
  ) then
    raise exception 'A player with this Aadhaar number is already on the list';
  end if;

  update public.auction_state
  set data = jsonb_set(
        data,
        '{p}',
        to_jsonb(
          case
            when current_players = '' then normalized_name || '|' || normalized_aadhaar || '|' || player_role
            else current_players || E'\n' || normalized_name || '|' || normalized_aadhaar || '|' || player_role
          end
        ),
        true
      ),
      version = version + 1,
      updated_at = now()
  where singleton = true
  returning version into new_version;

  return new_version;
end;
$$;

create or replace function public.submit_public_auction_player(
  player_name text,
  player_aadhaar text,
  player_role text
)
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  normalized_name text := btrim(coalesce(player_name, ''));
  normalized_aadhaar text;
  current_players text;
  new_version bigint;
begin
  if normalized_name = ''
     or length(normalized_name) > 80
     or position('|' in normalized_name) > 0
     or position(chr(10) in normalized_name) > 0
     or position(chr(13) in normalized_name) > 0 then
    raise exception 'Invalid player name';
  end if;
  if coalesce(player_role, '') not in ('Batsman', 'Bowler', 'All Rounder') then
    raise exception 'Invalid player type';
  end if;
  if coalesce(player_aadhaar, '') !~ '^[0-9 -]+$' then
    raise exception 'Aadhaar must contain digits only';
  end if;

  normalized_aadhaar := regexp_replace(coalesce(player_aadhaar, ''), '[ -]', '', 'g');
  if normalized_aadhaar !~ '^[0-9]{12}$' then
    raise exception 'Aadhaar must be exactly 12 digits';
  end if;

  select coalesce(data ->> 'p', '')
  into current_players
  from public.auction_state
  where singleton = true
  for update;

  if exists (
    select 1
    from regexp_split_to_table(current_players, E'\n') as lines(line)
    where split_part(line, '|', 2) = normalized_aadhaar
  ) then
    raise exception 'A player with this Aadhaar number is already on the list';
  end if;

  update public.auction_state
  set data = jsonb_set(
        data,
        '{p}',
        to_jsonb(
          case
            when current_players = '' then normalized_name || '|' || normalized_aadhaar || '|' || player_role
            else current_players || E'\n' || normalized_name || '|' || normalized_aadhaar || '|' || player_role
          end
        ),
        true
      ),
      version = version + 1,
      updated_at = now()
  where singleton = true
  returning version into new_version;

  return new_version;
end;
$$;

revoke all on function public.is_auction_organizer() from public, anon;
revoke all on function public.is_auction_scorer() from public, anon;
revoke all on function public.get_auction_role() from public, anon;
revoke all on function public.strip_aadhaar(jsonb) from public, anon, authenticated;
revoke all on function public.get_public_auction_state() from public;
revoke all on function public.get_organizer_auction_state() from public, anon;
revoke all on function public.get_scorer_auction_state() from public, anon;
revoke all on function public.merge_organizer_auction_state(jsonb) from public, anon;
revoke all on function public.merge_scorer_auction_state(jsonb) from public, anon;
revoke all on function public.submit_auction_player(text, text, text) from public, anon, authenticated;
revoke all on function public.submit_public_auction_player(text, text, text) from public;

grant execute on function public.is_auction_organizer() to authenticated;
grant execute on function public.is_auction_scorer() to authenticated;
grant execute on function public.get_auction_role() to authenticated;
grant execute on function public.get_public_auction_state() to anon, authenticated;
grant execute on function public.get_organizer_auction_state() to authenticated;
grant execute on function public.get_scorer_auction_state() to authenticated;
grant execute on function public.merge_organizer_auction_state(jsonb) to authenticated;
grant execute on function public.merge_scorer_auction_state(jsonb) to authenticated;
grant execute on function public.submit_auction_player(text, text, text) to authenticated;
grant execute on function public.submit_public_auction_player(text, text, text) to anon, authenticated;
