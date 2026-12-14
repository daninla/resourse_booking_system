-- EXPLAIN ANALYZE of the hot queries on the seed data.
--   docker compose exec -T db psql -U booking -d booking < docs/explain.sql
-- The statements are the ones the API sends (Prisma output / raw SQL), with literal parameters.
\pset pager off
SELECT id AS user_id FROM users WHERE email = 'user01@example.com' \gset
SELECT id AS resource_id FROM resources WHERE name = 'Переговорна «Говерла»' \gset

\echo '=== 1. My bookings, upcoming (GET /bookings/me): index (user_id, start_at, id) ==='
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
SELECT * FROM bookings
 WHERE user_id = :'user_id' AND end_at > now() AND start_at >= now() - interval '4 hours'
 ORDER BY start_at, id
 LIMIT 21;

\echo '=== 2. My bookings, past, page 2 (keyset after a cursor, not OFFSET) ==='
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
SELECT * FROM bookings
 WHERE user_id = :'user_id' AND end_at <= now()
   AND (start_at < now() - interval '60 days' OR (start_at = now() - interval '60 days' AND id < 'ffffffff-ffff-ffff-ffff-ffffffffffff'))
 ORDER BY start_at DESC, id DESC
 LIMIT 21;

\echo '=== 3. Availability of one resource for one day: partial GiST index of the exclusion constraint ==='
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
SELECT id, user_id, start_at, end_at FROM bookings
 WHERE resource_id = :'resource_id' AND status = 'ACTIVE'
   AND tstzrange(start_at, end_at, '[)') && tstzrange(date_trunc('day', now() - interval '10 days') + interval '6 hours',
                                                      date_trunc('day', now() - interval '10 days') + interval '18 hours', '[)')
 ORDER BY start_at;

\echo '=== 4. Admin: bookings of one resource in a period (GET /bookings?resourceId&from&to) ==='
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
SELECT * FROM bookings
 WHERE resource_id = :'resource_id' AND start_at < now()
   AND end_at > now() - interval '30 days' AND start_at >= now() - interval '30 days' - interval '4 hours'
 ORDER BY start_at, id
 LIMIT 21;

\echo '=== 5. Utilization report for the last 30 days (GET /reports/utilization) ==='
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
WITH period AS (
  SELECT now() - interval '30 days' AS p_from, now() AS p_to
),
work_windows AS (
  SELECT r.id AS resource_id,
         GREATEST((d.day + r.work_start) AT TIME ZONE r.timezone, p.p_from) AS w_start,
         LEAST((d.day + r.work_end) AT TIME ZONE r.timezone, p.p_to)       AS w_end
    FROM resources r
   CROSS JOIN period p
   CROSS JOIN LATERAL generate_series((p.p_from AT TIME ZONE r.timezone)::date::timestamp,
                                      (p.p_to   AT TIME ZONE r.timezone)::date::timestamp,
                                      interval '1 day') AS d(day)
),
available AS (
  SELECT resource_id, SUM(GREATEST(EXTRACT(EPOCH FROM w_end - w_start), 0)) / 3600 AS hours
    FROM work_windows GROUP BY resource_id
),
booked AS (
  SELECT b.resource_id, COUNT(*) AS bookings_count,
         SUM(EXTRACT(EPOCH FROM LEAST(b.end_at, p.p_to) - GREATEST(b.start_at, p.p_from))) / 3600 AS hours
    FROM bookings b CROSS JOIN period p
   WHERE b.status = 'ACTIVE' AND b.start_at < p.p_to AND b.end_at > p.p_from
     AND b.start_at >= p.p_from - make_interval(mins => 240)
   GROUP BY b.resource_id
),
stats AS (
  SELECT r.id, r.name, r.type,
         COALESCE(bk.bookings_count, 0) AS bookings_count,
         COALESCE(bk.hours, 0) AS booked_hours,
         CASE WHEN COALESCE(av.hours, 0) > 0 THEN COALESCE(bk.hours, 0) * 100 / av.hours ELSE 0 END AS utilization
    FROM resources r
    LEFT JOIN available av ON av.resource_id = r.id
    LEFT JOIN booked bk ON bk.resource_id = r.id
)
SELECT *, RANK() OVER (PARTITION BY type ORDER BY utilization DESC) AS rank_in_type
  FROM stats ORDER BY type, rank_in_type, name;
