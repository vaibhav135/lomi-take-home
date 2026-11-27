# Lomi review

PDFs go in, Claude extracts structured values, and a person reviews every value against the exact passage it came from. When a revised PDF arrives, reviews whose evidence did not change carry over; only what changed comes back.

## Run it

```sh
cp .env.example .env          # then put your key in it: ANTHROPIC_API_KEY=sk-ant-...
docker compose up             # (or docker-compose up)
```

Open **http://localhost:8080**. The API is also on http://localhost:3000.

`docker compose up` starts Postgres and Redis, applies migrations, seeds version 1 of the three sample documents, then starts the API, the worker and the UI. The worker picks up the seeded documents and extracts them; the list updates on its own. Without an API key the extractions fail visibly with the reason; add the key and press **Retry extraction**.

**What to click first**

1. Open the **invoice**. Values to review are on the left, each beside its quote; the document text on the right has every quote highlighted. Approve them (or correct one).
2. Click **Upload new version** and pick `fixtures/documents/invoice-001.v2.pdf`. When it finishes, exactly **two values** (due date and total) are back for review, each showing its previous value and review. The other three are carried over.
3. Open the **market report**: _Median household income_ is a gap with the model's reason, not a guess.
4. On the invoice after step 2, the changed values show the old and new quote as a word diff, and the header shows the model and tokens each extraction used. Uploading the same file again is recognised ("Same file as version 2") instead of extracted twice.
5. For harder cases, upload anything from [`fixtures/extra/`](fixtures/extra/README.md): two-page documents, revisions that shift all the text, written-out dates, ambiguous quotes, a scanned PDF with no text layer, a text file named `.pdf`.

**Local development**: `pnpm install`, then `docker compose up -d migrate` (starts Postgres, migrates and seeds), `docker compose up -d redis`, then `pnpm dev`: UI on http://localhost:5173, API on 127.0.0.1:3000, everything in watch mode. `pnpm test` needs Postgres and Redis running.

## How it fits together

```mermaid
flowchart LR
  UI[web<br/>React + nginx] -->|/api| API[api<br/>Fastify]
  API -->|1. commit version + queued run| PG[(Postgres<br/>system of record)]
  API -->|2. enqueue jobId = runId| R[(Redis<br/>BullMQ)]
  R --> W[worker]
  W -->|claim, parse, commit values| PG
  W -->|extract| LLM[Claude Haiku 5.5]
  W -->|reconciler: rebuild queue from Postgres| R
```

**Redis coordinates; Postgres remembers.** Everything a user can see (documents, versions, parsed text, extracted values, reviews, run status, errors, the prompt and raw LLM response of every run) is in Postgres. Redis only holds "work on run X" messages, and the worker can rebuild them from Postgres at any time.

## Monorepo

pnpm workspaces + Turborepo. `turbo.json` runs `build`, `typecheck`, `test` and `lint` (Biome) for every package; libraries build before their dependents (`^build`), and results are cached.

| Package                               | What it is                                                                                           | Why it is separate                                                                                          |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `packages/domain`                     | Pure logic: quote validation, canonical formats, input normalising, carry-over decision, field specs | The rules most likely to break, testable without any infrastructure (80 tests)                              |
| `packages/db`                         | Drizzle schema, SQL migrations, seed, derived review status                                          | One owner for the schema and its constraints                                                                |
| `packages/extraction`                 | PDF parsing (unpdf), prompt, Anthropic client, error classification, a fake extractor                | The only code that knows about the LLM provider                                                             |
| `packages/jobs`                       | Queue name, job shape, retry policy                                                                  | Shared by api and worker; keeps BullMQ out of the web app                                                   |
| `packages/contracts`                  | zod request/response schemas                                                                         | Shared by api (validation, including responses) and web (types); a test fails if they drift from the domain |
| `apps/api`, `apps/worker`, `apps/web` | The three deployables                                                                                | Separate processes: an upload can never wait on the LLM, and the worker can be killed or scaled alone       |

## API

| Endpoint                                                  | What it does                                                                                                                                                                                                                                                                     |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /documents`                                         | Upload a PDF (`multipart/form-data`: `type`, `file`, optional `title`). **202** with the queued document; **200** with the existing document if the same file was already uploaded as that type. **400** for an unknown type or a file that is not a PDF (checked by its bytes). |
| `POST /documents/:id/versions`                            | Upload a new version. **202** queued; **200** if it is the same file as the current version (nothing to extract); **409** `extraction_in_progress` while another version is queued or extracting, with `activeVersion` and a `cancelUrl`.                                        |
| `GET /documents/:id`                                      | Current version: run status (`queued`, `extracting`, `extracted`, `failed`, `cancelled`), error, model and tokens, parsed text, and every value with its quote, spans, review, status, carry-over reason and the previous version's value, quote and review.                     |
| `GET /documents/:id/versions/:n`                          | The same for any earlier version: nothing is deleted.                                                                                                                                                                                                                            |
| `POST /values/:id/review`                                 | `{ "action": "approve" }` or `{ "action": "correct", "value": "…", "note": "…" }`. The value must be in the field's canonical format (**400** otherwise); only the current version can be reviewed (**409**).                                                                    |
| `GET /documents/:id/progress`                             | Counts of pending / approved / corrected / carried_over for the current version, with its status.                                                                                                                                                                                |
| `GET /documents`                                          | Every document with its current version, status and progress (the UI's list).                                                                                                                                                                                                    |
| `POST /documents/:id/retry`, `POST /documents/:id/cancel` | Retry a failed or cancelled run (a new run, **202**); cancel an active one (idempotent).                                                                                                                                                                                         |
| `GET /health`, `GET /health/queue`                        | Liveness (used by the compose healthcheck); queue health from Postgres (runs by status, age of the oldest queued run, throughput, tokens) and from Redis (BullMQ counts), which still answers when Redis is down.                                                                |

Errors are always `{ "error": "<code>", "message": "…" }`. Requests **and responses** are validated against the zod schemas in `packages/contracts`, so the API cannot drift from what the UI expects.

## Review UI

React (Vite) with TanStack Query, Tailwind and shadcn/ui, in Catppuccin Latte or Mocha (follows the system, with a toggle). Built for "what needs me?" in a few seconds: the document list is sorted failed → to review → in progress → done; on a document, values that need review come first, in document order, and settled ones below. Each value sits beside its quote, and the full text on the right has every quote highlighted (yellow to review, green settled; clicking a value scrolls to its passage). Values back for review after a new version show why ("Changed since v1"), the previous value and review, and a word diff of the old and new quote. Filters (to review, reviewed, gaps, changed) live in the URL. Corrections accept what people type and preview the stored value; every action confirms or explains its failure in a toast.

## Schema

```
documents          id, type, title
document_versions  id, document_id, version_no, file_sha256, pdf (bytea), parsed_text, parser
                   UNIQUE (document_id, version_no)
extraction_runs    id, version_id, document_id, status, attempts_made, error, model, prompt, raw_response,
                   input_tokens, output_tokens, timestamps
                   PARTIAL UNIQUE (document_id) WHERE status IN ('queued','extracting')
extracted_values   id, version_id, run_id, field, field_type, value (null = gap), gap_reason,
                   evidence_quote, evidence_spans (jsonb), previous_value_id, carry_over_reason
                   UNIQUE (version_id, field);  CHECK a gap always has a reason
reviews            id (identity), value_id, action (approve | correct), corrected_value, note,
                   source (human | carried_over), carried_from_review_id
                   CHECK a correction always has a value
```

- **Versions are immutable.** A new PDF is a new version; its parsed text is written once and evidence offsets always point into that version's own text, including after a newer version exists. Nothing is ever deleted.
- **Values belong to a version, reviews to a value.** `previous_value_id` links a value to the same field in the previous extracted version, which is what the UI shows beside a changed value.
- **A correction lives beside the value, never over it.** The LLM's value stays as extracted; the review holds the correction. What the reviewer sees is `corrected ?? extracted`.
- **Reviews are append-only** and the latest one is the current one (identity id, so no timestamp ties). **Review status is derived, never stored**: no review → pending; human approve → approved; correct → corrected; carried over → carried over. A stored status column could drift from the reviews after a partial failure; a derived one cannot.
- **Postgres enforces the invariants**, not the application: one active run per document (the partial unique index turns two simultaneous uploads into one 202 and one 409), no duplicate field per version (re-running an extraction can never duplicate values), gaps have reasons, corrections have values, a run's document matches its version (composite foreign key).

## Extraction, and how Postgres and Redis stay consistent

**Upload**: store the PDF, then one transaction inserts the version and a `queued` run; only after commit is the job enqueued (`jobId = runId`) and the API answers `202`. If Redis is down or slow (enqueue gives up after 2s), the upload still succeeds: the run is committed as queued and the reconciler enqueues it.

**Worker**, per job:

1. **Claim**: a conditional `UPDATE … SET status='extracting' WHERE status IN ('queued','extracting')`. Cancelled or finished runs are never claimed.
2. Parse the PDF once per version (unpdf; a PDF without a text layer fails permanently).
3. Call Claude with **structured outputs**; store the prompt and raw response immediately.
4. **Validate** every value (next section), then plan carry-over against the latest _extracted_ earlier version.
5. **One transaction** locks the run, checks it is still `extracting`, inserts values (`ON CONFLICT DO NOTHING`) and carried reviews, and marks the run `extracted`. If the run was cancelled meanwhile, or another worker already finished it, the result is discarded.

**Failures are states.** BullMQ owns retries (3 attempts, exponential backoff) and crash recovery (stalled-job detection). Errors are classified: rate limits, overload, timeouts and network errors are retryable; bad requests, auth, missing credits, refusals, unreadable PDFs are permanent and fail at once. On the final attempt, the worker writes `failed` and the reason to Postgres _before_ telling BullMQ, so the UI shows "Extraction failed: credit balance is too low…" with a Retry button. Retry creates a new run (every attempt keeps its own prompt, response and error).

**The reconciler** (in the worker, at startup and every 30s) makes Redis agree with Postgres for every `queued`/`extracting` run:

| Redis has…                                               | Meaning                                                        | Action                                                        |
| -------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------- |
| no job                                                   | `FLUSHALL`, lost enqueue, fresh seed                           | back to `queued`, enqueue again (idempotent: `jobId = runId`) |
| a finished (completed/failed) job, Postgres still active | the job died without our code running (e.g. stalled out twice) | mark the run `failed`, retryable                              |
| a waiting/active/delayed job                             | BullMQ is handling it                                          | nothing                                                       |

It is a plain interval, not a BullMQ repeatable job, because repeatable jobs live in Redis and would be wiped by the flush they are meant to repair.

**Verified against the running stack** (fresh volumes): upload answers `202` in ~120ms; a new version during extraction gets `409`; a worker SIGKILLed mid-extraction comes back and the run completes (~70s: BullMQ waits for the job lock to expire, then its next stall check; both are tunable); `FLUSHALL` mid-extraction followed by restarting the whole stack ends with the run extracted and every earlier review intact.

## Evidence, gaps and "unchanged"

**Hallucination defence.** The model must quote the passage each value comes from, copied verbatim from the parsed text. Code then checks the quote is really there. Matching ignores whitespace runs, case and typographic dashes/quotes (things an LLM "tidies"), but never merges words: a missing space between `MA-2 6` would create `MA-26`. A quote that is not found makes the value a **gap** with the failed quote in its reason; it is never kept. A quote found more than once is kept with every occurrence highlighted and left for the reviewer to judge. Values must also be in canonical form (`YYYY-MM-DD`, money with exactly two decimals, percent points); anything else becomes a gap that names what the model returned. A field the model cannot find is a gap with the model's reason.

**What "unchanged" means.** For each field, a review carries over only if **all** of these hold, otherwise the value is pending with a reason the UI shows:

1. the previous version's value was reviewed (otherwise there is nothing to carry);
2. neither version is a gap;
3. the extracted values are equal (the LLM's values, never the corrected ones: a correction carries, it is not compared);
4. each quote appears exactly once in its own version;
5. the passages the quotes cover are identical after whitespace normalisation.

It compares **content, never position**, so inserted paragraphs or reflowed text elsewhere cannot cause a false change. It compares the **passages in the original text**, not the model's quote strings, so the model writing a quote differently twice does not matter. And it fails safe: a false "changed" costs the reviewer a few seconds, a false "unchanged" would carry an approval onto evidence no one read, so every doubt is pending. The sample invoice's v2 also mentions its original issue date in a new sentence ("supersedes the version issued on 2025-09-14"); a quote of just `2025-09-14` would match there too, which rule 4 turns into "ambiguous", never "carried".

## Decisions the brief left open

| Question                                         | Choice                                                                    | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------ | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Correction: replace or annotate?                 | **Annotate.** Reviews hold the corrected value; the extracted value stays | Keeps the LLM's output auditable, and carry-over compares what the model extracted, not what people typed                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| New version while the previous one is extracting | **Reject with 409**, naming the active version, with a **Cancel** action  | Explicit over implicit: the reviewer decides, nothing is silently thrown away. Enforced by Postgres, so concurrent uploads cannot both start. At sustained queue backlog this would be worth revisiting (auto-supersede)                                                                                                                                                                                                                                                                                                                                          |
| Polling, streaming or refresh?                   | **Polling every 2s, only while something is queued or extracting**        | Status changes a few times per document over seconds, there is one reviewer, and polling needs no reconnect logic after a restart. SSE would add moving parts for nothing                                                                                                                                                                                                                                                                                                                                                                                         |
| Store parsed text or re-parse?                   | **Store it, once per version**                                            | Evidence offsets and the review UI for version N must keep working after N+1; re-parsing would tie old reviews to the parser version of the day                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Where to keep PDFs                               | **`bytea` in Postgres**                                                   | One page each; one transaction covers file + version + run, and there is no second store to keep in sync. At scale: object storage (below)                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Who retries                                      | **BullMQ** (attempts, backoff, stall recovery); SDK retries off           | One owner for retries. Postgres records outcomes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| LLM and model                                    | **Claude Haiku 5.5**, `effort: low`, structured outputs                   | [`scripts/model-eval.mjs`](scripts/model-eval.mjs) ran Haiku 5.5, Sonnet 5.5 and Opus 5.5 on every fixture three times, graded with the worker's own checks: all scored 63/63 fields; Haiku costs $0.00033 per document, 1/20th of Sonnet. Override with `LLM_MODEL`                                                                                                                                                                                                                                                                                              |
| Output schema                                    | `{found, value, evidence, gap_reason}` per field, **no nullable types**   | Structured outputs allows at most 16 union-typed parameters per schema; three nullable strings per field broke every 6-field market report. Found by the model evaluation, not by unit tests                                                                                                                                                                                                                                                                                                                                                                      |
| Correction input                                 | **Lenient input, strict storage**                                         | Reviewers type `123`, `$1,985` or `4.2%`; the form shows "Will be saved as $123.00" and sends the canonical form. The API contract stays strict; more than two decimals is rejected, never rounded                                                                                                                                                                                                                                                                                                                                                                |
| ORM                                              | **Drizzle** (the team uses Prisma)                                        | The invariants that matter here are database features: a partial unique index, CHECK constraints, a composite foreign key, and queries with `LATERAL` and `FILTER`. Drizzle expresses them in the schema or as plain SQL, and its migrations are readable `.sql` files ([`packages/db/drizzle`](packages/db/drizzle)). Prisma would handle the foreign key, but CHECK constraints and partial indexes typically end up as hand-edited SQL in its migrations, and these queries as `$queryRaw`; Prisma would be the right call to match a team's existing codebase |
| PDF parser                                       | **unpdf** (pdf.js)                                                        | Compared with pdf-parse, mupdf.js and poppler on the fixtures: all fast enough; unpdf's output (one line per row, whitespace collapsed) is the easiest for the model to quote verbatim, adds no page markers, has no native dependency, and is MIT (mupdf is AGPL). The parser version is stored with each version's text                                                                                                                                                                                                                                         |
| The same file uploaded again                     | **200 with what we already have**                                         | Same bytes as the current version (or as an existing document of that type) means nothing to extract; checked before the 409 so a double-clicked upload is not an error. Two simultaneous uploads of the same new file can still both be created                                                                                                                                                                                                                                                                                                                  |
| BullMQ's new Postgres backend                    | **Not used**                                                              | Tempting (it would make `FLUSHALL` irrelevant), but the brief asks for a Redis-backed queue, and the reconciler answers the flush question directly                                                                                                                                                                                                                                                                                                                                                                                                               |

## Tests

228 tests, plus one live test against the real API (`RUN_LIVE_LLM=1 pnpm --filter @lomi/extraction exec vitest run live`). Database and queue tests run against real Postgres and Redis (one test database per package, because turbo runs package suites in parallel).

- **domain (80)**: quote location across line breaks and typographic quotes, hallucinated and ambiguous quotes, canonical formats, input normalising, every carry-over rule, and the brief's acceptance test on the real parsed text of both invoice versions (exactly `due_date` and `total_amount` pending), including the `2025-09-14` trap.
- **db (20)**: every constraint Postgres must enforce, derived review status, idempotent seed.
- **worker (18)**: claim/commit ownership, token usage recorded, duplicate runs, cancel mid-run, retry then succeed, fail after the last attempt, permanent failure, `FLUSHALL` recovery, stalled-job recovery, carry-over end to end.
- **api (38)**: uploads (instant, not-a-PDF, queue down, the same file again), 409 including two simultaneous uploads, review rules, retry/cancel, version history, `/health/queue` (including Redis down).
- **extraction (33)**, **web (34)**, **jobs (3)**, **contracts (2)**: error classification, PDF edge cases, the request we send to Claude, display formatting, the evidence word diff, filters, highlighting, theme toggle.
- **End to end**: [`scripts/check-extra-fixtures.mjs`](scripts/check-extra-fixtures.mjs) runs the 12 harder fixtures through parse → Claude → validation against [`expected.json`](fixtures/extra/expected.json).

## Cut for time, and what I would do next

- **No authentication or users.** Reviews have no reviewer identity yet; that comes first in a real deployment.
- **What happens once everything is reviewed.** Today "fully reviewed" is a count (0 pending), not a state: the document shows "All reviewed" and moves to Done, and nothing is handed on. Next, in order of value: an **export** of the final values (`GET /documents/:id/export`, JSON or CSV of each field's correction-or-extracted value with who reviewed it and when); an **event or webhook** when a document becomes fully reviewed, written in the same transaction as the last review so the event and the data cannot disagree; and an explicit **sign-off** by a named reviewer that locks edits until someone re-opens it (needs authentication first).
- **The original PDF next to its text.** The document pane shows the parsed text (exactly what the model read and what quotes are checked against), so layout, tables and images are not visible. The PDF bytes are stored per version; an "Open original PDF" link (`GET /documents/:id/versions/:n/pdf`) is the small step. Drawing the highlights on the rendered page (pdf.js text layer, mapping character offsets to page positions) is the larger one.
- **Archiving documents** uploaded by mistake or twice: hidden from the list behind an "Archived" filter but kept in Postgres with every version and review, so it can be undone. A hard delete only for documents that have no reviews, since reviewed work is an audit trail.
- **A hint for "same value, new wording"** from the LLM: shown to the reviewer, never allowed to carry a review on its own.
- **Quote repair retry**: when a quote is not found, ask the model once more to copy that passage exactly, then run the **same** code check on the new quote. The model gets a second chance to quote correctly, but code still decides: a quote that is still not in the text stays a gap, and a second LLM call can never override the check. It costs one extra call per failed quote (about $0.0003). Deferred because no quote has failed yet on any fixture (63/63 fields across three models, and all 12 harder fixtures); it matters for messier input such as OCR output, hyphenation or multi-column layouts.
- **Aborting the LLM call on cancel** (today a cancelled run's result is discarded when it arrives, so the call is still paid for). **Two simultaneous uploads of the same new file** can still create two documents (re-uploads one after the other, and new versions, are recognised).
- **Not deployed.** It runs locally with `docker compose up`. The same images would map onto a managed setup, for example Cloud Run (api, worker, web) with Cloud SQL Postgres, Memorystore Redis and Secret Manager for the API key, defined in Terraform; the worker consumes a queue rather than serving requests, so it needs CPU always allocated and at least one instance (or a plain container service on ECS/GKE).
- **OCR** for scanned PDFs (today they fail clearly, by design).
- **Smaller images** (`turbo prune` / `pnpm deploy` per service; the app image is ~300 MB), **CI** (GitHub Actions with Postgres and Redis services), browser end-to-end tests.

## At 10,000 documents

Measured on the fixtures: about **2,100 input and 300 output tokens per document**, about **5 s** per extraction, **$0.00033** per document with Haiku 5.5. 10,000 documents cost about **$3.30**.

- **The LLM is not the bottleneck at first, the worker is.** One worker at concurrency 5 does about 60 documents a minute, so 10,000 take about 3 hours. Workers are stateless: run more of them. Anthropic's limits for Haiku 5.5 (Start tier: 4,000 requests, 2M input and 400k output tokens per minute) allow about **950 documents a minute**, bound by input tokens, so roughly 15 workers before the API limit binds. Higher tiers move it to about 2,400 (Build) and 4,700 (Scale).
- **Pace the queue.** The API enforces limits as a token bucket and has ramp limits on sudden spikes, so a bulk import should go through BullMQ's limiter rather than burst (not configured today: one line on the worker, `limiter: { max, duration }`, sized from the tier). Bulk backfills that nobody is waiting for belong on the **Message Batches API**: half the price and no ramp limits.
- **Watch the age of the oldest queued run**, not queue length: it is what reviewers feel, and it comes from Postgres, so it survives a flush. `GET /health/queue` already reports it, with runs by status, throughput, tokens used in the last 24h and BullMQ's own counts for comparison; at scale, export it as a metric, alert on it and scale workers from it.
- **Move PDFs to object storage** (S3/GCS), keeping the key and sha256 in Postgres; `bytea` would bloat the database and its backups.
- **The list endpoint and UI need pagination**, and the list should be one aggregate query instead of one query per document. If review dashboards get slow, cache progress in the same transaction as the review insert, or as a materialised view; the reviews stay the source of truth.
- **The reconciler** checks every active run each pass; with thousands in flight it should batch its Redis lookups and run on one leader (an advisory lock), or the interval should grow.
- **Rejecting a new version during extraction** gets worse with backlog (the window where uploads are refused grows), so at that point I would switch to auto-supersede for queued runs.
- The schema already holds: every hot query is covered by an index (`(document_id, version_no)`, `(version_id, field)`, `(value_id, id desc)`, run status, the one-active-run index).

## Working notes

[`task.md`](task.md) is the running task list with every decision as it was made; the session logs are linked from the submission.
