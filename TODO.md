# TODO

Deferred work. Line numbers are as of when each item was written;
prefer the named functions if they've drifted.

## Input errors surface as 500 "Internal error" or a bare "Validation failed"

From the 2026-12 code review.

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

## Account pickers

### Ticks per person

Settings › Account pickers ticks are shared across the workspace
(`account_pickers` has no `user_id`). Per person is more correct: two
people sharing a workspace use different cards. It'd add `user_id` to
the table's key, and a new member would start with nothing ticked.

### Transfers between currencies

Refused (`apps/server/src/lib/transactions-write.ts:105`), and "Show
all accounts" still offers them. A transfer carries one amount, so
without the check $100.00 into a EUR account would arrive as €100.00,
and into a JPY account as ¥10,000. Allowing it needs a second amount,
for what arrived, in the form and the server, plus a decision on which
currency a loan payment's lines are in. The refusal is a plain `Error`,
so for now the user sees "Internal error" (see the first section).

### Loan payouts count as cash in

Transfers out of a loan are allowed now (a personal loan paying into
checking), and the cash-flow Net chart counts one as money in
(`handleNet` in `apps/server/src/lib/analytics.ts`, see its TODO). It's
debt, not income: decide whether to leave it out.

## Settings pages still report errors themselves

Everywhere else, a failed change alerts its message from one place, the
default `onError` in `apps/web/src/main.tsx`. For the settings pages'
own PR:

- Ten mutations have the same `onError: (e) => alert(e.message)`, which
  can just go: four in `apps/web/src/routes/settings-accounts.tsx`,
  three in `apps/web/src/features/settings/`, and three in
  `apps/web/src/features/budgets/` (`add-budget-form.tsx` and
  `budget-row.tsx`).
- `apps/web/src/routes/settings-account-pickers.tsx` shows its error
  above Save and has no `onError`, so a failed save there shows both
  ways until its `Alert` goes.
