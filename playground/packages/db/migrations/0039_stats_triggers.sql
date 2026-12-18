-- stats_triggers: the triggers of the declared rollups, written by lw stats triggers.
-- stats-trigger analytics-events 729153c2320e "analytics_events"
create or replace function stats_mark_analytics_events_ins() returns trigger language plpgsql set search_path from current as $stats$
begin
  insert into "stats_marks" ("source", "hour", "until")
  select distinct 'analytics-events', stats_h.hour, now()
  from stats_new n
  cross join lateral (values (date_trunc('hour', n."at" at time zone 'UTC') at time zone 'UTC')) as stats_h(hour)
  where true and stats_h.hour < (date_trunc('hour', now() at time zone 'UTC') at time zone 'UTC') - interval '1 hours';
  return null;
end
$stats$;
--> statement-breakpoint
drop trigger if exists stats_mark_analytics_events_ins on "analytics_events";
--> statement-breakpoint
create trigger stats_mark_analytics_events_ins after insert on "analytics_events" referencing new table as stats_new for each statement execute function stats_mark_analytics_events_ins();
--> statement-breakpoint
create or replace function stats_mark_analytics_events_upd() returns trigger language plpgsql set search_path from current as $stats$
begin
  insert into "stats_marks" ("source", "hour", "until")
  select distinct 'analytics-events', stats_h.hour, now()
  from stats_old o full join stats_new n on o."id" = n."id" and o."at" = n."at"
  cross join lateral (values (date_trunc('hour', o."at" at time zone 'UTC') at time zone 'UTC'), (date_trunc('hour', n."at" at time zone 'UTC') at time zone 'UTC')) as stats_h(hour)
  where row(o."tenant_id", o."name", o."at") is distinct from row(n."tenant_id", n."name", n."at") and stats_h.hour < (date_trunc('hour', now() at time zone 'UTC') at time zone 'UTC') - interval '1 hours';
  return null;
end
$stats$;
--> statement-breakpoint
drop trigger if exists stats_mark_analytics_events_upd on "analytics_events";
--> statement-breakpoint
create trigger stats_mark_analytics_events_upd after update on "analytics_events" referencing old table as stats_old new table as stats_new for each statement execute function stats_mark_analytics_events_upd();
--> statement-breakpoint
create or replace function stats_mark_analytics_events_del() returns trigger language plpgsql set search_path from current as $stats$
begin
  insert into "stats_marks" ("source", "hour", "until")
  select distinct 'analytics-events', stats_h.hour, now()
  from stats_old o
  cross join lateral (values (date_trunc('hour', o."at" at time zone 'UTC') at time zone 'UTC')) as stats_h(hour)
  where true and stats_h.hour < (date_trunc('hour', now() at time zone 'UTC') at time zone 'UTC') - interval '1 hours';
  return null;
end
$stats$;
--> statement-breakpoint
drop trigger if exists stats_mark_analytics_events_del on "analytics_events";
--> statement-breakpoint
create trigger stats_mark_analytics_events_del after delete on "analytics_events" referencing old table as stats_old for each statement execute function stats_mark_analytics_events_del();
--> statement-breakpoint
comment on function stats_mark_analytics_events_ins() is 'stats:analytics-events:729153c2320e';
--> statement-breakpoint
comment on function stats_mark_analytics_events_upd() is 'stats:analytics-events:729153c2320e';
--> statement-breakpoint
comment on function stats_mark_analytics_events_del() is 'stats:analytics-events:729153c2320e';
