# Performance Diagnosis, SQL Plans & Benchmarks

Load on demand when investigating latency regressions, slow queries, memory growth, or evaluating an optimization (`0` idle tokens otherwise).

## 1. Benchmark Checklist (Measure Before Optimizing)

1. **Same machine, same dataset, paired baseline:** Run baseline and candidate back-to-back on the exact same input corpus and commit environment; never compare numbers taken on different days or machines.
2. **Separate warm-up from measurement:** Discard JIT/cache warm-up iterations, run enough samples to report `p50`, `p95`, and `p99` (never a single wall-clock reading), and record heap delta (`process.memoryUsage().heapUsed`) alongside latency.
3. **Name the bottleneck first:** Capture a profiler trace, query plan, or timer breakdown proving the touched code accounts for a material share of total latency before writing micro-optimizations.
4. **Verify semantic equivalence:** Pair every optimization with a differential or regression check confirming identical outputs, ordering, and error behavior.

## 2. Read-Only SQL Plan Inspection (`EXPLAIN ANALYZE`)

Never run `EXPLAIN ANALYZE` on a mutating query or production database without an explicit read-only rolled-back wrapper and timeout:

```sql
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
EXPLAIN (ANALYZE, BUFFERS)
SELECT ...;
ROLLBACK;
```

Inspect three high-signal defects in the plan output:

1. **Unexpected `Seq Scan` or disk spill (`Sort Method: external merge Disk` / `Batches: >1`):** Indicates a missing composite index, non-sargable predicate (wrapping an indexed column in a function), or undersized `work_mem`.
2. **Planner row-estimate error `>= 10x`:** Large divergence between `rows=` (estimated) and `actual rows=` causes wrong join orders (`Nested Loop` over thousands of rows instead of `Hash Join`); check stale `ANALYZE` statistics or correlated predicates.
3. **Buffer amplification & N+1 loops:** High `Buffers: shared hit/read` relative to returned rows, or repeated parameterized queries inside an application `for`/`map` loop; collapse into a single batched `WHERE id = ANY(:ids)` / `JOIN` with bounded page size.

## 3. Node.js & Frontend Hot-Path Traps

- **Unbounded in-memory caches:** Every process-level `Map`/`Set` cache must enforce an explicit entry ceiling or TTL eviction so long-lived servers do not leak heap.
- **Sync I/O & unbounded concurrency:** Never call `*Sync` filesystem/crypto operations on hot HTTP handlers; bound parallel outbound calls (`p-limit` or worker pool queue) so bursts do not exhaust DB connection pools or file descriptors.
- **Allocation churn in tight loops:** Hoist compiled regexes, `Intl.NumberFormat`/`DateTimeFormat` instances, and static lookup `Set`s out of per-row loops and React render bodies.
