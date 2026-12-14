# EXPLAIN ANALYZE on the seed data

Data: the seed (`apps/api/src/scripts/seed.ts`): 21 users, 15 resources, **11 262 bookings** over 9 months
(PostgreSQL 16 in docker compose, warm cache). Reproduce:

```bash
docker compose exec -T db psql -U booking -d booking < docs/explain.sql
```

The statements are the ones the API sends, with literal parameters. Indexes in play
(`apps/api/prisma/schema.prisma`, migration `init`):

| Index | Serves |
| --- | --- |
| `bookings_user_id_start_at_id_idx (user_id, start_at, id)` | my bookings, keyset in both directions, per-user limit |
| `bookings_resource_id_start_at_id_idx (resource_id, start_at, id)` | admin list filtered by resource |
| `bookings_start_at_id_idx (start_at, id)` | admin list without filters, utilization report |
| `bookings_no_overlap` (partial GiST on `resource_id, tstzrange`, `WHERE status = 'ACTIVE'`) | the exclusion constraint **and** availability of a day |

## 1. My bookings, upcoming — `GET /bookings/me`

`end_at > now()` alone cannot use the index (it is on `start_at`), so the first version read the
user's whole history and filtered it. Since no booking is longer than 4 h, `end_at > now()` implies
`start_at >= now() - 4h`; adding that redundant condition turns the filter into an index range.

Before (filter only on `end_at`): **203 buffers, 0.52 ms**, 536 rows removed by filter

```
Limit (actual time=0.471..0.472 rows=6 loops=1)
   Buffers: shared hit=203
   ->  Sort (actual time=0.470..0.471 rows=6 loops=1)
         Sort Key: start_at, id
         Sort Method: quicksort  Memory: 26kB
         Buffers: shared hit=203
         ->  Bitmap Heap Scan on bookings (actual time=0.123..0.441 rows=6 loops=1)
               Recheck Cond: (user_id = 'c2193ca4-aaa8-4d34-9fba-906f81198e40'::uuid)
               Filter: (end_at > now())
               Rows Removed by Filter: 536
               Heap Blocks: exact=191
               Buffers: shared hit=197
               ->  Bitmap Index Scan on bookings_user_id_start_at_id_idx (actual time=0.052..0.052 rows=542 loops=1)
                     Index Cond: (user_id = 'c2193ca4-aaa8-4d34-9fba-906f81198e40'::uuid)
                     Buffers: shared hit=6
 Planning:
   Buffers: shared hit=176 dirtied=1
 Planning Time: 0.563 ms
 Execution Time: 0.515 ms
```

After: **12 buffers, 0.11 ms**, nothing removed by filter

```
Limit (actual time=0.063..0.064 rows=6 loops=1)
   Buffers: shared hit=12
   ->  Sort (actual time=0.062..0.063 rows=6 loops=1)
         Sort Key: start_at, id
         Sort Method: quicksort  Memory: 26kB
         Buffers: shared hit=12
         ->  Bitmap Heap Scan on bookings (actual time=0.028..0.039 rows=6 loops=1)
               Recheck Cond: ((user_id = 'c2193ca4-aaa8-4d34-9fba-906f81198e40'::uuid) AND (start_at >= (now() - '04:00:00'::interval)))
               Filter: (end_at > now())
               Heap Blocks: exact=4
               Buffers: shared hit=6
               ->  Bitmap Index Scan on bookings_user_id_start_at_id_idx (actual time=0.024..0.024 rows=6 loops=1)
                     Index Cond: ((user_id = 'c2193ca4-aaa8-4d34-9fba-906f81198e40'::uuid) AND (start_at >= (now() - '04:00:00'::interval)))
                     Buffers: shared hit=2
 Planning:
   Buffers: shared hit=188
 Planning Time: 0.616 ms
 Execution Time: 0.121 ms
```

## 2. My bookings, past, next page — keyset, not OFFSET

The cursor becomes `(start_at, id) < (…)`; the index is walked backwards and stops after `limit + 1`
rows, so page 100 costs the same as page 1.

```
Limit (actual time=0.143..0.162 rows=21 loops=1)
   Buffers: shared hit=128
   ->  Index Scan Backward using bookings_user_id_start_at_id_idx on bookings (actual time=0.142..0.160 rows=21 loops=1)
         Index Cond: (user_id = 'c2193ca4-aaa8-4d34-9fba-906f81198e40'::uuid)
         Filter: ((end_at <= now()) AND ((start_at < (now() - '60 days'::interval)) OR ((start_at = (now() - '60 days'::interval)) AND (id < 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))))
         Rows Removed by Filter: 115
         Buffers: shared hit=128
 Planning:
   Buffers: shared hit=18
 Planning Time: 0.140 ms
 Execution Time: 0.175 ms
```

## 3. Availability of a resource for one day — `GET /resources/:id/availability`

Uses the same `tstzrange &&` test as the exclusion constraint, so the constraint's partial GiST
index answers it; cancelled bookings are not even in that index.

```
Sort (actual time=0.048..0.049 rows=9 loops=1)
   Sort Key: start_at
   Sort Method: quicksort  Memory: 25kB
   Buffers: shared hit=5
   ->  Bitmap Heap Scan on bookings (actual time=0.034..0.036 rows=9 loops=1)
         Recheck Cond: ((resource_id = '9cf8e891-5613-41b4-87dd-65d404e29de4'::uuid) AND (tstzrange(start_at, end_at, '[)'::text) && tstzrange((date_trunc('day'::text, (now() - '10 days'::interval)) + '06:00:00'::interval), (date_trunc('day'::text, (now() - '10 days'::interval)) + '18:00:00'::interval), '[)'::text)) AND (status = 'ACTIVE'::booking_status))
         Heap Blocks: exact=1
         Buffers: shared hit=5
         ->  Bitmap Index Scan on bookings_no_overlap (actual time=0.032..0.032 rows=9 loops=1)
               Index Cond: ((resource_id = '9cf8e891-5613-41b4-87dd-65d404e29de4'::uuid) AND (tstzrange(start_at, end_at, '[)'::text) && tstzrange((date_trunc('day'::text, (now() - '10 days'::interval)) + '06:00:00'::interval), (date_trunc('day'::text, (now() - '10 days'::interval)) + '18:00:00'::interval), '[)'::text)))
               Buffers: shared hit=4
 Planning:
   Buffers: shared hit=18
 Planning Time: 0.123 ms
 Execution Time: 0.247 ms
```

## 4. Admin: bookings of one resource in a period — `GET /bookings?resourceId&from&to`

Same trick as in (1) for `from`. Before: 35 buffers, 1 272 rows removed by filter. After:

```
Limit (actual time=0.085..0.088 rows=21 loops=1)
   Buffers: shared hit=7
   ->  Sort (actual time=0.085..0.086 rows=21 loops=1)
         Sort Key: start_at, id
         Sort Method: top-N heapsort  Memory: 28kB
         Buffers: shared hit=7
         ->  Bitmap Heap Scan on bookings (actual time=0.027..0.065 rows=164 loops=1)
               Recheck Cond: ((resource_id = '9cf8e891-5613-41b4-87dd-65d404e29de4'::uuid) AND (start_at < now()) AND (start_at >= ((now() - '30 days'::interval) - '04:00:00'::interval)))
               Filter: (end_at > (now() - '30 days'::interval))
               Rows Removed by Filter: 1
               Heap Blocks: exact=4
               Buffers: shared hit=7
               ->  Bitmap Index Scan on bookings_resource_id_start_at_id_idx (actual time=0.022..0.022 rows=165 loops=1)
                     Index Cond: ((resource_id = '9cf8e891-5613-41b4-87dd-65d404e29de4'::uuid) AND (start_at < now()) AND (start_at >= ((now() - '30 days'::interval) - '04:00:00'::interval)))
                     Buffers: shared hit=3
 Planning:
   Buffers: shared hit=3
 Planning Time: 0.094 ms
 Execution Time: 0.122 ms
```

## 5. Utilization report — `GET /reports/utilization` (raw SQL, CTE + RANK)

30 days, all resources: ~2 ms. Bookings come from one range scan on `start_at`
(`start_at >= from - 4h` again makes "overlaps the period" indexable); the working-hours series is
15 resources × 31 days, with `generate_series` memoized per time zone.

```
Incremental Sort (actual time=2.009..2.013 rows=15 loops=1)
   Sort Key: r.type, (rank() OVER (?)), r.name
   Presorted Key: r.type
   Full-sort Groups: 1  Sort Method: quicksort  Average Memory: 26kB  Peak Memory: 26kB
   Buffers: shared hit=61
   CTE period
     ->  Result (actual time=0.001..0.002 rows=1 loops=1)
   ->  WindowAgg (actual time=1.947..1.961 rows=15 loops=1)
         Buffers: shared hit=50
         ->  Sort (actual time=1.941..1.945 rows=15 loops=1)
               Sort Key: r.type, (CASE WHEN (COALESCE(av.hours, '0'::numeric) > '0'::numeric) THEN ((COALESCE(bk.hours, '0'::numeric) * '100'::numeric) / av.hours) ELSE '0'::numeric END) DESC
               Sort Method: quicksort  Memory: 26kB
               Buffers: shared hit=50
               ->  Hash Left Join (actual time=1.889..1.906 rows=15 loops=1)
                     Hash Cond: (r.id = bk.resource_id)
                     Buffers: shared hit=47
                     ->  Merge Left Join (actual time=1.116..1.124 rows=15 loops=1)
                           Merge Cond: (r.id = av.resource_id)
                           Buffers: shared hit=2
                           ->  Sort (actual time=0.016..0.017 rows=15 loops=1)
                                 Sort Key: r.id
                                 Sort Method: quicksort  Memory: 26kB
                                 Buffers: shared hit=1
                                 ->  Seq Scan on resources r (actual time=0.003..0.004 rows=15 loops=1)
                                       Buffers: shared hit=1
                           ->  Sort (actual time=1.097..1.099 rows=15 loops=1)
                                 Sort Key: av.resource_id
                                 Sort Method: quicksort  Memory: 25kB
                                 Buffers: shared hit=1
                                 ->  Subquery Scan on av (actual time=1.080..1.088 rows=15 loops=1)
                                       Buffers: shared hit=1
                                       ->  HashAggregate (actual time=1.080..1.086 rows=15 loops=1)
                                             Group Key: r_1.id
                                             Batches: 1  Memory Usage: 24kB
                                             Buffers: shared hit=1
                                             ->  Nested Loop (actual time=0.197..0.701 rows=465 loops=1)
                                                   Buffers: shared hit=1
                                                   ->  CTE Scan on period p (actual time=0.002..0.003 rows=1 loops=1)
                                                   ->  Nested Loop (actual time=0.193..0.646 rows=465 loops=1)
                                                         Buffers: shared hit=1
                                                         ->  Seq Scan on resources r_1 (actual time=0.001..0.002 rows=15 loops=1)
                                                               Buffers: shared hit=1
                                                         ->  Memoize (actual time=0.035..0.039 rows=31 loops=15)
                                                               Cache Key: r_1.timezone, p.p_from, r_1.timezone, p.p_to
                                                               Cache Mode: binary
                                                               Hits: 12  Misses: 3  Evictions: 0  Overflows: 0  Memory Usage: 4kB
                                                               ->  Function Scan on generate_series d (actual time=0.174..0.176 rows=31 loops=3)
                     ->  Hash (actual time=0.759..0.759 rows=15 loops=1)
                           Buckets: 1024  Batches: 1  Memory Usage: 9kB
                           Buffers: shared hit=45
                           ->  Subquery Scan on bk (actual time=0.745..0.752 rows=15 loops=1)
                                 Buffers: shared hit=45
                                 ->  HashAggregate (actual time=0.744..0.750 rows=15 loops=1)
                                       Group Key: b.resource_id
                                       Batches: 1  Memory Usage: 24kB
                                       Buffers: shared hit=45
                                       ->  Nested Loop (actual time=0.075..0.392 rows=1044 loops=1)
                                             Buffers: shared hit=45
                                             ->  CTE Scan on period p_1 (actual time=0.000..0.000 rows=1 loops=1)
                                             ->  Bitmap Heap Scan on bookings b (actual time=0.072..0.279 rows=1044 loops=1)
                                                   Recheck Cond: ((start_at < p_1.p_to) AND (start_at >= (p_1.p_from - '04:00:00'::interval)))
                                                   Filter: ((status = 'ACTIVE'::booking_status) AND (end_at > p_1.p_from))
                                                   Rows Removed by Filter: 154
                                                   Heap Blocks: exact=35
                                                   Buffers: shared hit=45
                                                   ->  Bitmap Index Scan on bookings_start_at_id_idx (actual time=0.063..0.063 rows=1198 loops=1)
                                                         Index Cond: ((start_at < p_1.p_to) AND (start_at >= (p_1.p_from - '04:00:00'::interval)))
                                                         Buffers: shared hit=10
 Planning:
   Buffers: shared hit=71
 Planning Time: 0.723 ms
 Execution Time: 2.240 ms
```
