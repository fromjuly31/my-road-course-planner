create schema my_road_live_private;
revoke all on schema my_road_live_private from public;

create table my_road_live_private.rooms (
  join_key text primary key,
  teacher_hash bytea not null,
  definition jsonb not null,
  presentation_order uuid[] not null default '{}'
);

create table my_road_live_private.students (
  id uuid primary key default gen_random_uuid(),
  room_key text not null references my_road_live_private.rooms(join_key) on delete cascade,
  access_hash bytea not null,
  nickname text not null default '',
  draft jsonb not null default '{}',
  submission jsonb,
  draft_version integer not null default 0,
  version integer not null default 0,
  present boolean not null default false,
  joined_at timestamptz not null default now(),
  submitted_at timestamptz,
  unique (room_key, access_hash)
);

create unique index my_road_live_nickname
  on my_road_live_private.students (room_key, lower(nickname)) where nickname <> '';
alter table my_road_live_private.rooms enable row level security;
alter table my_road_live_private.students enable row level security;
revoke all on all tables in schema my_road_live_private from public, anon, authenticated;

create function my_road_live_private.dispatch(op text, room_key text, access_key text, body jsonb)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  room my_road_live_private.rooms%rowtype;
  learner my_road_live_private.students%rowtype;
  secret_hash bytea;
  room_data jsonb;
  draft_data jsonb;
  submitted boolean;
  notify_room boolean := false;
  draw_count integer;
begin
  if room_key is null or room_key !~ '^[0-9a-f]{32}$'
     or access_key is null or access_key !~ '^[0-9a-f]{32}$'
     or op is null or op not in ('create', 'teacher', 'join', 'student', 'name', 'save', 'draw', 'close')
     or body is null or octet_length(body::text) > 350000 then
    raise exception 'invalid_request';
  end if;

  secret_hash := sha256(convert_to(access_key, 'UTF8'));
  if op not in ('teacher', 'student') then
    perform pg_advisory_xact_lock(hashtextextended(room_key, 0));
  end if;

  if op = 'create' then
    if coalesce(length(trim(body->>'title')), 0) not between 1 and 100
       or coalesce(body->>'mode', '') not in ('free', 'mission')
       or jsonb_typeof(body->'curriculum') is distinct from 'object' then
      raise exception 'invalid_request';
    end if;
    insert into my_road_live_private.rooms (join_key, teacher_hash, definition)
    values (room_key, secret_hash, jsonb_build_object(
      'title', body->>'title', 'mode', body->>'mode', 'curriculum', body->'curriculum',
      'mission', coalesce(body->'mission', '{}'::jsonb),
      'allow_presentation', coalesce(body->'allow_presentation' = 'true'::jsonb, false),
      'allow_reflection', coalesce(body->'allow_reflection' = 'true'::jsonb, false)
    )) on conflict (join_key) do nothing;
  end if;

  select r.* into room from my_road_live_private.rooms r where r.join_key = dispatch.room_key;
  if not found then
    if op = 'close' then return 'true'::jsonb; end if;
    return null;
  end if;

  room_data := room.definition || jsonb_build_object(
    'id', room.join_key, 'join_key', room.join_key, 'status', 'active'
  );

  if op in ('create', 'teacher', 'draw', 'close') then
    if room.teacher_hash <> secret_hash then raise exception 'teacher_required'; end if;
    if op = 'close' then
      delete from my_road_live_private.rooms r where r.join_key = dispatch.room_key;
      perform realtime.send('{}'::jsonb, 'changed', 'my-road:' || room_key, false);
      return 'true'::jsonb;
    end if;
    if op = 'draw' then
      if room.definition->'allow_presentation' <> 'true'::jsonb
         or coalesce(body->>'count', '') !~ '^[1-9][0-9]{0,3}$' then
        raise exception 'invalid_count';
      end if;
      draw_count := (body->>'count')::integer;
      select coalesce(array_agg(candidate.id order by candidate.sample), '{}'::uuid[])
        into room.presentation_order
        from (
          select s.id, random() as sample from my_road_live_private.students s
          where s.room_key = dispatch.room_key and s.present and s.submission is not null
          order by sample limit draw_count
        ) candidate;
      if cardinality(room.presentation_order) <> draw_count then raise exception 'invalid_count'; end if;
      update my_road_live_private.rooms r
      set presentation_order = room.presentation_order where r.join_key = dispatch.room_key;
      perform realtime.send('{}'::jsonb, 'changed', 'my-road:' || room_key, false);
    end if;
    return jsonb_build_object(
      'room', room_data || jsonb_build_object('presentation_order', room.presentation_order),
      'students', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', s.id, 'activity_id', s.room_key, 'nickname', s.nickname,
          'submission', s.submission, 'version', s.version, 'present', s.present, 'submitted_at', s.submitted_at
        ) order by s.joined_at, s.id)
        from my_road_live_private.students s where s.room_key = dispatch.room_key
      ), '[]'::jsonb)
    );
  end if;

  if op = 'join' then
    insert into my_road_live_private.students (room_key, access_hash) values (room_key, secret_hash)
    on conflict do nothing;
    notify_room := found;
  end if;
  select s.* into learner from my_road_live_private.students s
  where s.room_key = dispatch.room_key and s.access_hash = secret_hash;
  if not found then raise exception 'student_required'; end if;

  if op = 'name' then
    if coalesce(length(trim(body->>'nickname')), 0) not between 2 and 20 then raise exception 'invalid_nickname'; end if;
    begin
      update my_road_live_private.students s set nickname = trim(body->>'nickname')
      where s.id = learner.id returning s.* into learner;
    exception when unique_violation then
      raise exception 'nickname_taken';
    end;
    notify_room := true;
  end if;

  if op = 'save' then
    if learner.nickname = '' then raise exception 'invalid_nickname'; end if;
    if coalesce(body->>'revision', '') <> learner.draft_version::text then raise exception 'stale_draft'; end if;
    draft_data := body->'draft';
    if jsonb_typeof(draft_data) is distinct from 'object'
       or jsonb_typeof(draft_data->'picks') is distinct from 'array'
       or jsonb_typeof(draft_data->'completed') is distinct from 'array'
       or jsonb_typeof(draft_data->'requiredReviewed') is distinct from 'array' then
      raise exception 'invalid_response';
    end if;
    if jsonb_array_length(draft_data->'picks') <> 6
       or exists (select 1 from jsonb_array_elements(draft_data->'picks') elem where jsonb_typeof(elem) <> 'object')
       or exists (select 1 from jsonb_array_elements(draft_data->'picks') elem
                  cross join lateral jsonb_each(elem) as choices(group_id, picked) where jsonb_typeof(picked) <> 'array') then
      raise exception 'invalid_response';
    end if;
    submitted := coalesce(body->'submit' = 'true'::jsonb, false);
    if submitted and (draft_data->'verified' is distinct from 'true'::jsonb
       or not (draft_data->'completed' @> '[0,1,2,3,4,5]'::jsonb)) then
      raise exception 'invalid_response';
    end if;
    draft_data := draft_data || jsonb_build_object(
      'career', left(coalesce(draft_data->>'career',''),80),
      'university', left(coalesce(draft_data->>'university',''),100),
      'department', left(coalesce(draft_data->>'department',''),100),
      'reason', left(coalesce(draft_data->>'reason',''),400),
      'reflection', case when room.definition->'allow_reflection' = 'true'::jsonb then
        left(coalesce(draft_data->>'reflection',''),200) else '' end,
      'present', coalesce(room.definition->'allow_presentation' = 'true'::jsonb and draft_data->'present' = 'true'::jsonb, false)
    );
    update my_road_live_private.students s
    set draft = draft_data, draft_version = s.draft_version + 1,
        submission = case when submitted then draft_data else s.submission end,
        version = s.version + case when submitted then 1 else 0 end,
        present = case when submitted then (draft_data->>'present')::boolean else s.present end,
        submitted_at = case when submitted then now() else s.submitted_at end
    where s.id = learner.id returning s.* into learner;
    if submitted and not learner.present and learner.id = any(room.presentation_order) then
      room.presentation_order := array_remove(room.presentation_order, learner.id);
      update my_road_live_private.rooms r
      set presentation_order = room.presentation_order where r.join_key = dispatch.room_key;
    end if;
    notify_room := submitted;
  end if;

  if notify_room then perform realtime.send('{}'::jsonb, 'changed', 'my-road:' || room_key, false); end if;
  return jsonb_build_object(
    'room', case when op = 'join' then room_data else null end,
    'student', (to_jsonb(learner) - 'access_hash' - 'room_key') || jsonb_build_object(
      'activity_id', room.join_key, 'presentation_rank', coalesce(array_position(room.presentation_order, learner.id), 0)
    )
  );
end;
$$;

create function public.my_road_live(p_op text, p_room text, p_access text, p_body jsonb default '{}')
returns jsonb
language sql security invoker
set search_path = ''
as $$
  select my_road_live_private.dispatch(p_op, p_room, p_access, p_body);
$$;

revoke all on function my_road_live_private.dispatch(text,text,text,jsonb) from public;
revoke all on function public.my_road_live(text,text,text,jsonb) from public;
grant usage on schema my_road_live_private to anon, authenticated;
grant execute on function my_road_live_private.dispatch(text,text,text,jsonb) to anon, authenticated;
grant execute on function public.my_road_live(text,text,text,jsonb) to anon, authenticated;
