# Lomi take-home: task tracker

Deadline: **Sat 28 Nov 2026, 23:59 UTC**. Brief: https://github.com/Lomi-Labs/take-home-assignment

Workflow per task: proposal → failing test (red) → minimum implementation (green) → tick the box.

---

## Decisions (locked)

| Area                       | Decision                                                                                                                                                                                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stack                      | pnpm workspaces + Turborepo, Node, Fastify, Drizzle + Postgres, BullMQ + Redis, Vite + React + TanStack Query + Tailwind v4 + shadcn/ui, Anthropic SDK, unpdf, Vitest, Biome                                                                                  |
| Source of truth            | Postgres. Redis only carries "work on run X" messages and can be rebuilt from Postgres                                                                                                                                                                        |
| PDF storage                | `bytea` in Postgres (S3 + key/sha256 at 10k docs)                                                                                                                                                                                                             |
| Upload                     | store PDF → tx{version + run(queued)} → enqueue(jobId = runId) → 202                                                                                                                                                                                          |
| Run lifecycle              | claim (`queued→extracting`, conditional UPDATE) → heartbeat 10s → parse → LLM → validate → one-tx commit with ownership check → `extracted`; errors → `failed` (+ error, raw response)                                                                        |
| Reconciler                 | In the worker process, on startup + `setInterval` 30s (not a BullMQ repeatable job, since that lives in Redis). Stale heartbeat → `queued` (attempt < 3) or `failed`; `queued` → re-enqueue (jobId dedup)                                                     |
| Quote validation           | Automatic in the worker: quote must appear verbatim (whitespace-normalised) in this version's parsed text, else gap                                                                                                                                           |
| Values                     | Evidence kept verbatim; value normalised by the LLM per field-type rules, then format-checked in code (bad format → gap)                                                                                                                                      |
| New version mid-extraction | `409` (with active version + cancel URL) + `POST /documents/:id/cancel`. `failed`/`cancelled` runs don't block. Versions are immutable                                                                                                                        |
| Corrections                | Stored beside the value (annotation); reviews append-only, latest = current                                                                                                                                                                                   |
| Carry-over                 | Carry only if: v1 has a review AND normalised values equal AND evidence identical (normalised). Else pending + v1 value/review + word diff of evidence + category (code). Compare LLM value vs LLM value. Previous = latest extracted version. Gaps → pending |
| UI updates                 | Poll only while something is `queued`/`extracting`                                                                                                                                                                                                            |
| Scaling hooks              | Token usage per run, BullMQ limiter, cached system prompt, `GET /health/queue`                                                                                                                                                                                |

---

## Open decisions — resolve before the task they block

| Decision                                                                    | Blocks | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Internal packages: compiled (`tsc` → `dist`) vs just-in-time (export `.ts`) | C0     | Defaulted to **compiled** to start; revisit if painful                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Model: Sonnet vs Haiku (measure on fixtures)                                | C3     | Open                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Retry ownership                                                             | C4     | **Proposed, not confirmed:** BullMQ owns retries (`attempts` + backoff, `UnrecoverableError` for permanent errors) and crash recovery (stalled-job detection), so no heartbeat or attempt counter of our own. Postgres owns outcomes: the processor writes `failed` to Postgres before rethrowing on the final attempt. The reconciler only covers flushes: runs `queued`/`extracting` in Postgres whose job is missing from Redis get re-enqueued. Caveat: a flush resets BullMQ's attempt count. If confirmed, update the Run lifecycle / Reconciler rows above |
| Auth: none (README cut)?                                                    | C5     | Open                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

---

# CORE — required by the brief. A submission = all of this.

### C0. Scaffold

- [x] Root: `package.json`, `pnpm-workspace.yaml`, `turbo.json` (build / test / lint / typecheck), `biome.json`, `tsconfig.base.json`
- [x] Package skeletons: `apps/{api,worker,web}`, `packages/{db,domain,extraction,contracts}`
- [x] `docker-compose.yml` with postgres + redis (app services come in C7)
- [x] `pnpm turbo build test lint typecheck` passes on empty packages

### C1. `packages/domain` (pure, TDD, highest risk)

- [x] Text normalisation (whitespace, line breaks, dashes/quotes)
- [x] Evidence validation: quote → `{start, end}` in parsed text, or gap reason (fixture: quote spanning a line break)
- [x] Value format checks per field type (string, date, money, number, percent); bad format → gap
- [ ] Carry-over decision per field → `carried | pending(category)`
- [ ] **Fixture test:** invoice v1 → v2 gives exactly `due_date` + `total_amount` pending

### C2. `packages/db`

- [ ] Drizzle schema: documents, document_versions, extraction_runs, extracted_values, reviews (+ unique / partial unique indexes)
- [ ] Migrations
- [ ] Idempotent seed: v1 of each fixture document + queued run

### C3. `packages/extraction`

- [ ] unpdf parse → text
- [ ] Prompt builder (field spec + normalisation rules)
- [ ] Anthropic client with structured output (tool use); returns values + raw response
- [ ] Fake LLM client for tests

### C4. `apps/worker`

- [ ] Claim / heartbeat / process / one-tx commit with ownership check
- [ ] Carry-over applied in the commit tx
- [ ] Failure → `failed` (+ error, raw response)
- [ ] Reconciler (startup + interval)
- [ ] Integration tests (real PG + Redis, fake LLM): same run twice, stale heartbeat recovery, FLUSHALL → reconcile, cancel mid-run

### C5. `apps/api` + `packages/contracts`

- [ ] `POST /documents`, `POST /documents/:id/versions` (409 rule), `GET /documents`, `GET /documents/:id`
- [ ] `POST /values/:id/review`, `GET /documents/:id/progress`
- [ ] `POST /documents/:id/retry`, `POST /documents/:id/cancel`
- [ ] API tests for the key paths

### C6. `apps/web`

- [ ] Document list: status, current version, progress; conditional polling
- [ ] Detail: value beside its quote, approve/correct (value + optional note), gaps visible with reasons
- [ ] Carry-over view: carried vs pending distinguishable, previous value + review shown beside changed values
- [ ] Upload / new version / cancel / retry

### C7. Docker compose (full)

- [ ] `migrate` one-shot (migrate + seed), `api`, `worker`, `web`; healthchecks + depends_on
- [ ] Manual check: restart mid-extraction, `FLUSHALL` + restart, v2 upload while extracting

### C8. Deliverables

- [ ] README: run + first clicks, layout, schema, Redis/PG consistency, open decisions, cuts, 10k-doc scaling
- [ ] Architecture diagram (physical view + the "Postgres rebuilds Redis" rule)
- [ ] Session logs → public gist

---

# EXTENSIONS — make the system better. Independent; cut from the bottom up.

### Reviewer experience

- [ ] E1. Word diff of v1/v2 evidence on pending values
- [ ] E2. Highlight the quote inside the full document text
- [ ] E3. LLM hint for "value same, wording differs" (pending only, never skips review)

### Robustness / ops

- [ ] E4. Same-sha256 upload returns the existing version (idempotent upload)
- [ ] E5. `GET /health/queue` (waiting, active, failed, oldest queued age, throughput)
- [ ] E6. AbortController on cancelled in-flight LLM calls
- [ ] E14. Quote repair retry: when a quote is not found, re-ask the LLM once to copy it exactly, then re-run the same deterministic check (code still decides)

### Cost / scale

- [ ] E7. Token usage stored per run (feeds README numbers)
- [ ] E8. Cached system prompt
- [ ] E9. BullMQ limiter (pacing)
- [ ] E10. Message Batches API lane for bulk/non-urgent work (README only, most likely)

### Delivery

- [ ] E11. Walkthrough video (bonus, "counts for a lot")
- [ ] E12. Deploy + live link
- [ ] E13. README scaling numbers verified against Anthropic's current rate-limits page
