# Lomi take-home: task tracker

Deadline: **Sat 28 Nov 2026, 23:59 UTC**. Brief: https://github.com/Lomi-Labs/take-home-assignment

Workflow per task: proposal → failing test (red) → minimum implementation (green) → tick the box.

---

## Decisions (locked)

| Area                        | Decision                                                                                                                                                                                                                                                                                                                                                                |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stack                       | pnpm workspaces + Turborepo, Node, Fastify, Drizzle + Postgres, BullMQ + Redis, Vite + React + TanStack Query + Tailwind v4 + shadcn/ui, Anthropic SDK, unpdf, Vitest, Biome                                                                                                                                                                                            |
| Source of truth             | Postgres. Redis only carries "work on run X" messages and can be rebuilt from Postgres                                                                                                                                                                                                                                                                                  |
| PDF storage                 | `bytea` in Postgres (S3 + key/sha256 at 10k docs)                                                                                                                                                                                                                                                                                                                       |
| Upload                      | store PDF → tx{version + run(queued)} → enqueue(jobId = runId) → 202                                                                                                                                                                                                                                                                                                    |
| Run lifecycle               | claim (`queued→extracting`, conditional UPDATE) → parse → LLM → validate → one-tx commit with ownership check → `extracted`. BullMQ owns retries (`attempts` + backoff, `UnrecoverableError` for permanent errors) and crash recovery (stalled-job detection). On the final failure the processor writes `failed` (+ error, raw response) to Postgres before rethrowing |
| Reconciler                  | In the worker process, on startup + `setInterval` 30s (not a BullMQ repeatable job, since that lives in Redis). Runs `queued`/`extracting` in Postgres whose job is missing from Redis are re-enqueued (jobId = runId). Caveat: a flush resets BullMQ attempt counts                                                                                                    |
| Quote validation            | Automatic in the worker: quote must appear verbatim (whitespace-normalised) in this version's parsed text, else gap                                                                                                                                                                                                                                                     |
| Values                      | Evidence kept verbatim; value normalised by the LLM per field-type rules, then format-checked in code (bad format → gap)                                                                                                                                                                                                                                                |
| New version mid-extraction  | `409` (with active version + cancel URL) + `POST /documents/:id/cancel`. `failed`/`cancelled` runs don't block. Versions are immutable                                                                                                                                                                                                                                  |
| Corrections                 | Stored beside the value (annotation); reviews append-only, latest = current                                                                                                                                                                                                                                                                                             |
| Value status                | Derived from the latest review (none → pending, approve+human → approved, correct → corrected, source=carried_over → carried over); never stored, so it cannot drift. Cache later only in the same tx or as a materialised view                                                                                                                                         |
| One active run per document | Enforced by Postgres: partial unique index on `extraction_runs(document_id) WHERE status IN (queued, extracting)`; the violation becomes the 409                                                                                                                                                                                                                        |
| Carry-over                  | Carry only if: v1 has a review AND normalised values equal AND evidence identical (normalised). Else pending + v1 value/review + word diff of evidence + category (code). Compare LLM value vs LLM value. Previous = latest extracted version. Gaps → pending                                                                                                           |
| UI updates                  | Poll only while something is `queued`/`extracting`                                                                                                                                                                                                                                                                                                                      |
| Scaling hooks               | Token usage per run, BullMQ limiter, cached system prompt, `GET /health/queue`                                                                                                                                                                                                                                                                                          |

---

## Open decisions — resolve before the task they block

| Decision                                                                    | Blocks | Status                                                 |
| --------------------------------------------------------------------------- | ------ | ------------------------------------------------------ |
| Internal packages: compiled (`tsc` → `dist`) vs just-in-time (export `.ts`) | C0     | Defaulted to **compiled** to start; revisit if painful |
| Model: Sonnet vs Haiku (measure on fixtures)                                | C3     | Open                                                   |
| Auth: none (README cut)?                                                    | C5     | Open                                                   |

---

## LLM verification (unblocked 2026-11-27)

- [x] Model comparison: `scripts/model-eval.mjs` (results in `scripts/model-eval.report.json`). 4 fixtures x 3 runs x 3 models, graded with the worker's own checks: **0 issues on 63/63 fields for every model**, including the `median_household_income` gap
  - Haiku 5.5: $0.00033/doc, p50 5.0s · Sonnet 5.5: $0.0067/doc, p50 2.7s · Opus 5.5: $0.0133/doc, p50 3.5s
- [x] Default model confirmed: **`claude-haiku-5-5`** (same accuracy, 1/20th of Sonnet's cost); override with `LLM_MODEL`
- [x] Found and fixed: structured outputs allows 16 union-typed params; the nullable schema broke at 6 fields (market report). Now union-free
- [x] Live test passes: `RUN_LIVE_LLM=1 pnpm --filter @lomi/extraction exec vitest run live` (1,785 in / 279 out tokens, 2.3s)
- [x] End-to-end check through docker-compose: fresh volumes → seeded and extracted; kill worker mid-run, FLUSHALL + restart, v2 during extraction (409), carry-over on the Halvorsen invoice (only total_amount pending)

---

## Cleanup

- [x] Drop the unused `lomi_test` database (replaced by per-package test databases)
- [x] Delete merged local branches (history kept by --no-ff merges)
- [x] Audit declared dependencies: none unused (`ioredis` is a BullMQ peer in `jobs` and `worker`)
- [ ] Before submitting: re-audit dependencies, drop unused test databases, delete merged branches again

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
- [x] Carry-over decision per field → `carried | pending(category)`
- [x] **Fixture test:** invoice v1 → v2 gives exactly `due_date` + `total_amount` pending

### C2. `packages/db`

- [x] Drizzle schema: documents, document_versions, extraction_runs, extracted_values, reviews (+ unique / partial unique indexes)
- [x] Migrations
- [x] Idempotent seed: v1 of each fixture document + queued run

### C3. `packages/extraction`

- [x] unpdf parse → text
- [x] Prompt builder (field spec + normalisation rules)
- [x] Anthropic client with structured output (tool use); returns values + raw response
- [x] Fake LLM client for tests

### C4. `apps/worker`

- [x] Claim / heartbeat / process / one-tx commit with ownership check
- [x] Carry-over applied in the commit tx
- [x] Failure → `failed` (+ error, raw response)
- [x] Reconciler (startup + interval)
- [x] Integration tests (real PG + Redis, fake LLM): same run twice, stale heartbeat recovery, FLUSHALL → reconcile, cancel mid-run

### C5. `apps/api` + `packages/contracts`

- [x] `POST /documents`, `POST /documents/:id/versions` (409 rule), `GET /documents`, `GET /documents/:id`
- [x] `POST /values/:id/review`, `GET /documents/:id/progress`
- [x] `POST /documents/:id/retry`, `POST /documents/:id/cancel`
- [x] API tests for the key paths

### C6. `apps/web`

- [x] Document list: status, current version, progress; conditional polling
- [x] Detail: value beside its quote, approve/correct (value + optional note), gaps visible with reasons
- [x] Carry-over view: carried vs pending distinguishable, previous value + review shown beside changed values
- [x] Upload / new version / cancel / retry

### C7. Docker compose (full)

- [x] `migrate` one-shot (migrate + seed), `api`, `worker`, `web`; healthchecks + depends_on
- [x] Manual check: restart mid-extraction, `FLUSHALL` + restart, v2 upload while extracting

### C8. Deliverables

- [x] README: run + first clicks, layout, schema, Redis/PG consistency, open decisions, cuts, 10k-doc scaling
- [x] Architecture diagram (physical view + the "Postgres rebuilds Redis" rule)
- [ ] Session logs → public gist

---

# EXTENSIONS — make the system better. Independent; cut from the bottom up.

### Reviewer experience

- [x] E1. Word diff of v1/v2 evidence on values back for review (value or wording changed)
- [x] E2. Highlight the quote inside the full document text (document pane; click a value to scroll to its passage)
- [ ] E3. LLM hint for "value same, wording differs" (pending only, never skips review)

### Robustness / ops

- [x] E4. Same-sha256 upload returns the existing version or document (200), UI says so
- [x] E5. `GET /health/queue` (Postgres runs by status, oldest queued age, throughput, tokens; Redis counts, degrades gracefully)
- [ ] E6. AbortController on cancelled in-flight LLM calls
- [ ] E14 (deferred, in README next steps: no quote has failed on any fixture so far). Quote repair retry: when a quote is not found, re-ask the LLM once to copy it exactly, then re-run the same deterministic check (code still decides)

### Cost / scale

- [x] E7. Token usage stored per run (columns input_tokens / output_tokens, shown on the review page)
- [ ] E8. Cached system prompt — note: the system prompt is ~250 tokens, below the minimum cacheable prefix, so caching only pays off once instructions grow
- [ ] E9. BullMQ limiter (pacing)
- [ ] E10. Message Batches API lane for bulk/non-urgent work (README only, most likely)

### Done but not planned

- [x] Toasts for every API action and for extraction finishing (Sonner, Catppuccin-styled)
- [x] Filters with counts on the list and review pages, kept in the URL
- [x] Lenient correction input (123, $1,985, 4.2%) with a "will be saved as" preview; API stays strict
- [x] Catppuccin Latte/Mocha theme with a light/dark toggle
- [x] `pnpm dev` runs the whole stack in watch mode
- [x] Model comparison script (`scripts/model-eval.mjs`)
- [x] 12 harder fictional fixtures + end-to-end checker (`fixtures/extra/`, `scripts/check-extra-fixtures.mjs`)

### Delivery

- [ ] E11. Walkthrough video (bonus, "counts for a lot")
- [ ] E12. Deploy + live link
- [x] E13. README scaling numbers verified against Anthropic's current rate-limits page (Haiku 5.5 tiers, token bucket, ramp limits, Batches)
