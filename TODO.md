# TODO

Deferred items from the 2026-12 code review. Line numbers are as of
that review; prefer the named functions if they've drifted.

## Input errors surface as 500 "Internal error" or a bare "Validation failed"

To be fixed in its own commit.

### Server: user-input checks throw plain `Error` → 500

The error handler (`apps/server/src/lib/error-handler.ts:64-65`) maps
anything that isn't Zod or a known PG constraint to
`{ error: "Internal error" }` with status `err.statusCode ?? 500`. These
user-input checks are all plain `Error`s, so the user sees "Internal
error":

- `apps/server/src/lib/transactions-write.ts` — lines 40, 49 (lines),
  92 (amount ≤ 0), 94 (same account twice), 97 (loan as source),
  107 (destination missing), 109 (FX transfer), 119 / 125 / 129
  (transfer lines).
- `apps/server/src/lib/loans-write.ts` — lines 54, 118.
- `apps/server/src/routes/bills.ts` — lines 258, 272.
- `apps/server/src/lib/categories-resolve.ts:12-15` — worded as an
  invariant, but a line with neither a category nor a new category name
  reaches it straight from the UI.

Other 500s:

- Impossible dates (`2026-02-30`) pass `DATE_RE`
  (`packages/schemas/src/common.ts:4-5`) and fail in Postgres. Zod v4's
  `z.iso.date()` checks the calendar.
- A non-UUID `X-Workspace-Id` header goes straight into the
  `workspace_members` lookup (`apps/server/src/plugins/auth.ts:106-117`)
  and Postgres rejects the uuid cast.
- `MONEY_RE` (`common.ts:8`) has no length cap, and `parseMoney`
  (`apps/server/src/lib/money.ts:16`) will return values past
  2^63−1, which overflow the `bigint` column.
- Fastify's own 4xx errors (malformed JSON body, etc.) keep their status
  code but lose their message — the body always says "Internal error".

### Client: "Validation failed" with no detail

The server's Zod 400 includes `issues` (`error-handler.ts:45`), but
`api()` keeps only `data.error` (`apps/web/src/lib/api.ts:60-64`).

### Why bad input gets past the forms

Likely the source of the "Validation failed" reports.

- Mantine `Select` renders `readOnly` unless `searchable`
  (`@mantine/core` 9.1.1, `esm/components/Select/Select.mjs:129`).
  Browsers skip constraint validation on read-only inputs, so `required`
  never blocks submit:
  - `AccountSelect` (`apps/web/src/components/account-select.tsx:74-81`)
    is deliberately non-searchable, so its `required` has no effect.
  - `PickOrCreate` (`apps/web/src/components/pick-or-create.tsx:44-46`)
    puts `required` on `Input.Wrapper` only (the asterisk); the `Select`
    itself isn't required at all.
  - `MoneyField` is `readOnly` on touch devices
    (`apps/web/src/components/money-field.tsx:183-184`).
  - Net effect: an empty account or amount → Zod 400 "Validation
    failed"; no category → the `resolveCategory` 500.
- Options the form offers that the server rejects:
  - The Transfer tab offers non-archived loans as sources
    (`apps/web/src/features/transactions/transaction-form.tsx:240`).
  - Transfer destinations aren't filtered to the source's currency
    (`transaction-form.tsx:244-246`).
  - `MONEY_RE` accepts zero and negatives, so those reach the "must be
    positive" throws.

### Proposed approach

1. An `HttpError(status, message)` class. User-input checks throw it;
   the error handler sends its status and message. Plain `Error` stays
   for genuine invariants (still 500).
2. In the error handler, pass `err.message` through for Fastify errors
   with `statusCode < 500`.
3. Carry Zod `issues` on `ApiError` and show the first one (path +
   message), or map issues onto form fields.
4. Explicit submit-time checks for required selects and amounts, since
   native `required` can't be relied on with these inputs.
5. Make the form's account filters match the server rules (no loan
   sources on Transfer; destinations in the source's currency).
6. Tighten schemas: `z.iso.date()` for `dateString`, a UUID check on the
   workspace header, a digit cap on `MONEY_RE` (positive-only where the
   server requires it).
7. Route tests asserting the 4xx status and message for each case —
   `buildTestApp` / `authHeaders` in `apps/server/src/test/http.ts` make
   these cheap.

## Pending refunds are counted in analytics, budgets and net worth

For review — needs a product decision before changing.

### What happens

A refund is attributed to its original's date:
`COALESCE(original.date, refund.date)`. For a _pending_ refund
(`date IS NULL`) the COALESCE still yields the original's date, so the
refund counts as though it had cleared. Every other pending row drops
out because its NULL date fails the range filter; pending refunds are
the one exception.

- Cash-flow and category-tag analytics: `effectiveDateExpr`,
  `apps/server/src/lib/analytics.ts:145`.
- Net worth: `analytics.ts:1190` (`COALESCE(orig.date, t.date) AS date`).
  The `IS NOT NULL` guard at `:1201` doesn't drop them, since the
  COALESCE is non-null.
- Budgets: `effectiveDate` at `apps/server/src/routes/budgets.ts:353`,
  filtered at `:381`. The docblock at `:329-330` says pending rows fall
  out via the BETWEEN — true except for refunds.

Visible symptom: net worth disagrees with the sidebar, whose
`presentBalance` only sums legs that have a date
(`apps/server/src/routes/accounts.ts:451`).

Reachable from the UI via the "Pending — refund hasn't cleared yet"
checkbox (`apps/web/src/routes/transaction-refund.tsx:187`).

### Related edge case

A posted refund of a _pending_ original falls back to the refund's own
date, then jumps to the original's date once the original posts. The UI
only offers Refund on posted expenses
(`apps/web/src/routes/transaction-edit.tsx:130`), but the server doesn't
check (`apps/server/src/routes/transactions.ts:247-262`).

### Options

- **(a) Don't count pending refunds until they clear:**
  `CASE WHEN t.date IS NULL THEN NULL ELSE COALESCE(orig.date, t.date) END`.
  Apply it in all three places — ideally as one shared expression, since
  budgets re-declares its own copy today. Matches the sidebar and the
  "pending hasn't happened yet" rule used everywhere else.
- **(b) Keep counting them** (a pending refund is money you expect back)
  and document it. Net worth keeps disagreeing with the sidebar, and the
  budgets docblock needs correcting.
- Either way: decide whether the server should reject refunds of
  pending originals (422), matching the UI.

### Also worth deciding: net-worth backdating

Net worth books a refund's cash on the original's date to avoid a
dip-and-rebound. That rewrites history: a past month's net worth no
longer matches what the accounts actually held at month-end. Cash flow
and budgets arguably want the original's date; net worth arguably wants
the refund's own date.

### Tests to add (whichever option)

- A pending refund of a posted expense, asserted in `outTop` /
  `outExpenses`, a budget cycle, and net worth.
- Current-period net worth matches the summed `presentBalance` of the
  included accounts while a pending refund exists.
- Processing the pending refund (`POST /api/transactions/:id/process`)
  moves it into the original's period.
- A refund of a pending original: 422 if enforced, otherwise the
  expected effective date.
