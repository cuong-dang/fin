# To review

The rest of the 2026-12 code review: findings not yet fixed or
triaged. Numbering follows the original review (#6–#10, A–I). Line
numbers are as of 2026-12-11.

Already handled elsewhere, so not repeated here:

- **Fixed in PR #6** — #1 account-group delete guard, #2 the same new
  tag on several lines, #5 bill-refund bucket, #11 float parsing in
  `parseMoney`, float math in the `MoneyField` calculator, route-local
  Zod schemas, stale `AGENTS.md`.
- **Deferred to [TODO.md](TODO.md)** — #3 input errors surfacing as
  500s (including impossible dates, a non-UUID workspace header,
  Fastify's 4xx messages and amount overflow) and #4 pending refunds
  (including the net-worth backdating question).

## Bugs — medium

### #6 Category and subcategory ids from the request aren't validated

`resolveCategory` (`apps/server/src/lib/categories-resolve.ts:23-42`)
uses `categoryId` / `subcategoryId` as sent. Nothing checks the
workspace, the kind (income vs expense), soft-deletion, or that the
subcategory belongs to the category. `newSubcategoryName` with another
workspace's `categoryId` would even create a subcategory there. Hard to
exploit (random UUIDs), but it breaks the "verify ownership on every
mutation" rule.

Fix: look both ids up (`findOwned` for the category, checking `kind`;
`findOwnedParent` for the subcategory under that category) and 4xx
otherwise. Design item C would make this harder to get wrong.

### #7 Past charges of a deleted bill can't be edited

The edit form re-sends the charge's existing `billId`, and the lookup
(`apps/server/src/routes/transactions.ts:357-363`) skips soft-deleted
bills, so saving returns 404 "Bill not found".

Fix: on PATCH, accept an unchanged `billId` even when the bill is
deleted; only require an active bill when the link changes.

### #8 The edit page can wipe in-progress edits

`FullEdit`, `RefundView` and `AdjustmentEdit` are defined inside
`TransactionEditRoute` (`apps/web/src/routes/transaction-edit.tsx:110`,
`:180`, `:217`), so each render creates new component types. Any parent
re-render with new query data remounts the form and resets it. That
happens at least once when you arrive from an account-filtered list:
the cached copy used as `initialData` (`:45`) has `balanceAfter`, and
the refetched one doesn't.

Fix: move the three components to module level and pass what they
need as props.

### #9 Budget roll-ups can mix currencies

The parent roll-up finds each subcategory budget's snapshot by
`subcategoryId` instead of the budget's id
(`apps/server/src/routes/budgets.ts:205-207`). With two budgets on one
subcategory in different currencies (which the schema allows), one
currency's roll-up adds up the other's numbers.

Fix: match on `s.id === r.id`.

### #10 A missing date silently makes a transaction pending

`pending: false` with no `date` is stored as pending
(`apps/server/src/routes/transactions.ts:257`, `:377`) instead of
returning 400, contrary to the dates rule in `AGENTS.md`. The web
client always sends a date; a future mobile client wouldn't be
protected.

Fix: refine `transactionBody` so `date` is required unless `pending`.

## Bugs — low

- **A cross-day drag released outside a drop zone, or cancelled with
  Esc, leaves the row under the wrong day.** `onDragOver` moves the row
  into the target day's list as you drag
  (`apps/web/src/features/transactions/transactions-list.tsx:106`), but
  `onDragEnd` returns early when there's no drop target (`:137`), and
  there's no `onDragCancel`. Fix: snapshot the list on drag start and
  restore it on cancel or no target.
- **Account PATCH without `excludeFromNetWorth` resets it to false**
  (`apps/server/src/routes/accounts.ts:267`: `?? false` on an optional
  field). Fix: leave the column alone when the field is absent.
- **The tag picker's `?kind=` filter checks transaction type, not
  category kind** (`apps/server/src/routes/tags.ts:56`), so tags used
  only on refunds or loan-interest lines are missing from the expense
  chart's picker. Fix: join through the line's category and filter on
  `categories.kind`.
- **Budgets on deleted categories still show in the snapshot.**
  Deleting a category only soft-deletes the category
  (`apps/server/src/routes/categories.ts:95-110`), and the snapshot
  query only filters the budget's own `deleted_at`
  (`apps/server/src/routes/budgets.ts:150`). Fix: filter on the
  category and subcategory too, or soft-delete their budgets with them.
- **Split-line order isn't guaranteed.** Lines have no position column
  and are fetched without `ORDER BY`
  (`apps/server/src/lib/transactions-read.ts:40-49`), so a split can
  come back in a different order. Fix: add a `position` column and
  order by it.
- **The calculator's history line shows right operands rounded, but
  folds them as typed.** `100 × 1.0825 +` shows `(100 × 1.08) +` next
  to a result of 108.25; under JPY, `1000 × 1.1 +` shows `(1000 × 1) +`
  and 1100. The math is right, since a multiplier keeps its typed
  precision. The display rounds it anyway (`roundedOperand`,
  `apps/web/src/components/money-calculator/engine.ts:164`, used at
  `:258`), which only fits the first operand, the one rounded into the
  running result. Fix: show right operands as typed.
- **Line totals and the loan "Principal" summary are float sums with
  two decimals hard-coded** (`apps/web/src/components/line-editor.tsx:119-123`,
  `apps/web/src/features/transactions/transaction-form.tsx:458-467`).
  Display only, but a JPY split shows "500.00" and a BHD one loses its
  third decimal. Fix: sum in bigint and format with the currency's
  decimals.
- **Budget amounts use a plain `TextInput`, not `MoneyField`**
  (`apps/web/src/features/budgets/add-budget-form.tsx:58`,
  `budget-row.tsx:68`), so they get no calculator or format hint,
  against the money rule in `AGENTS.md`.
- **Leftover ` */`** after the bill-edit route in
  `apps/web/src/app.tsx:59`.

## Design improvements

- **A. Define the refund rules once.** The refund sign flip, the join
  to the original transaction and the effective date are repeated
  across `apps/server/src/lib/analytics.ts` and the budgets code, which
  keeps its own copy (`apps/server/src/routes/budgets.ts:342`). Bugs #4
  and #5 were those copies drifting apart; PR #6 shared the bill rule
  inside `analytics.ts` only. One SQL view of posted legs and lines,
  exposing effective date, signed amount and effective bill, would let
  #4 be fixed in one place and remove a lot of repeated SQL.
- **B. Make pending a status, not `date IS NULL`.** Using the date as
  the pending flag loses the real date: processing a pending
  transaction stamps the client's "today". It also ties day ordering to
  pending status (`transactions_sort_key_matches_date`) and caused #4.
  A `status` column with a required `date` is simpler, but it's a real
  migration.
- **C. Put `workspace_id` directly on accounts and subcategories.**
  Ownership is traced through account groups and categories today
  (`findOwnedParent`), which is how #1 and #6 slipped through.
  Composite foreign keys would then let Postgres keep references inside
  one workspace.
- **D. Enforce more rules in the database.** Only two checks exist
  (`transactions_sort_key_matches_date` and `budgets_target_xor`,
  `apps/server/src/db/schema.ts:311`, `:552`). Candidates:
  `(type = 'refund') = (refunded_transaction_id IS NOT NULL)`, line
  `amount > 0`, a credit limit only on cards, `loan_id` only on loans.
  A trigger or a periodic check could cover legs and lines balancing.
- **E. Route tests across the API.** Route tests now exist for account
  groups, accounts, bills, budgets and transactions (helpers in
  `apps/server/src/test/http.ts`), but only for a handful of cases.
  Categories, tags, analytics and auth have none. Typed errors are part
  of #3 in `TODO.md`.
- **F. Harden auth.**
  - Identify users by Google's account id (`sub`) and require a
    verified email. Today sign-in keys on the email alone
    (`apps/server/src/routes/auth.ts:19-29`, upsert at `:94`).
  - Redirect to sign-in on 401. `apps/web/src/lib/api.ts` clears the
    token and throws, but nothing in the app redirects.
  - Handle a stale workspace id: the sign-in callback reuses a leftover
    id even when a different user signs in
    (`apps/web/src/routes/auth-callback.tsx:42`).
- **G. Deletion rules.** Deleting an account soft-deletes it even when
  it has transactions (`apps/server/src/routes/accounts.ts:363`). Net
  worth then drops it from history
  (`apps/server/src/lib/analytics.ts:1198`), and the other side of its
  transfers is stranded. Block deleting accounts that have transactions
  and point users to archive instead. Also consider capping refunds at
  the original amount; nothing enforces that today.
- **H. Cheap performance wins.**
  - The budget snapshot and history run one sequential query per
    budget or cycle (`apps/server/src/routes/budgets.ts:154-157`,
    `:258-259`; history allows up to 60 cycles).
  - Re-numbering the day order runs one UPDATE per row
    (`apps/server/src/lib/transactions-order.ts:74-76`, `:190-192`).
  - The analytics routes validate group and tag ids one query at a
    time (`apps/server/src/routes/analytics.ts:64`, `:119`).
- **I. Ops.**
  - Deploys never run migrations. The README now documents the manual
    step; automating it would stop code from shipping ahead of its
    schema.
  - `pnpm db:seed` wipes the first user's workspace on whatever
    database `.env.local` points to (`apps/server/scripts/seed.ts:5`,
    `:24`), with no guard against a production URL.

## Product decisions

- **Dragging a transaction onto another day changes its date.** A 4px
  drag edits financial data
  (`apps/web/src/features/transactions/transactions-list.tsx:124`). Is
  that intended?
- **Extra decimals: round or reject?** `parseMoney` now rounds digits
  past the currency's decimals half away from zero (`"1.005"` USD →
  $1.01), and so does the calculator. Rejecting them with a 400 is
  stricter, but needs the typed errors from #3 in `TODO.md` first.
- **Refunds in net worth** — see "Also worth deciding: net-worth
  backdating" in `TODO.md`.

## Suggested order

1. One-liners: #9, #10, the `excludeFromNetWorth` reset and the
   leftover ` */`.
2. #7 and #8 (small, user-visible), then #6.
3. A before tackling #4 in `TODO.md`: with one shared definition, the
   pending-refund fix lands in one place.
4. Decide whether B or C is worth a migration.
