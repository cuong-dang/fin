# Agent guardrails

Short, enforceable conventions for this repo. Read before writing code.

## Layout

pnpm monorepo:

- `apps/server/` — Fastify 5 REST API, Node. Drizzle schema lives here
  at `src/db/schema.ts` (not a separate package).
- `apps/web/` — Vite + React 19 + React Router 7 + TanStack Query 5.
  SPA; no SSR.
- `packages/schemas/` — Zod schemas + TS types shared across server,
  web, and any future mobile client.
- `drizzle/` — generated migrations. Schema source of truth is at
  `apps/server/src/db/schema.ts`; `drizzle.config.ts` at the root
  points there.

No Next.js. No NextAuth. No Server Actions / Server Components. If you
see those terms anywhere, it's stale — delete or update.

## Migrations

Merging to main migrates production: each deploy of the server runs
`pnpm db:migrate` before it goes live (`preDeployCommand` in
`render.yaml`), and a migration that fails stops the deploy.

- The old version still serves while they run, so a migration only adds:
  a table, or a column that's nullable or has a default. Drop or rename
  one in a later PR, once nothing live uses it.
- A PR with a migration says so in its description.

## Auth

Google OAuth → server-minted JWT → bearer token. No cookies.

- Server: `@fastify/oauth2` for the Google dance, `@fastify/jwt` for
  signing. The `authenticate` decorator in
  [apps/server/src/plugins/auth.ts] verifies the token and the
  `X-Workspace-Id` header (against `workspace_members`), then attaches
  `req.auth = { userId, workspaceId, email, name }`. Protect routes by
  adding `app.addHook("preHandler", app.authenticate)` at the plugin
  level. `authenticateUser` checks the token only, for routes that run
  before a workspace is picked (`/api/auth/me`).
- Client: the JWT and the active workspace id live in `localStorage`
  via [apps/web/src/lib/auth.ts]. Every request goes through
  [apps/web/src/lib/api.ts], which adds `Authorization: Bearer <token>`
  and `X-Workspace-Id`.
- URL fragment (`#token=…`) carries the token from server redirect to
  web; never sent back to server. Don't put tokens in query strings.

## Validation

Every request body, query string and path param is a Zod schema from
`@fin/schemas`, including ones only the server parses: a future mobile
client has to match them too. Response shapes are TS types in the same
package. Routes parse with `fooBody.parse(req.body)`,
`fooQuery.parse(req.query)` and `idParam.parse(req.params)`. Don't
define schemas in the route — add to the shared package. If you feel
tempted to `z.string().min(1)` in a route, you're about to duplicate.

## Money

Signed `bigint` minor units, always. No floats touching stored amounts.

- Schema column: `bigint({ mode: "bigint" })`.
- Parse user input via `parseMoney(str, currency)` in
  [apps/server/src/lib/money.ts]. It's exact (string and bigint
  arithmetic only) and rounds digits past the currency's decimal count
  half away from zero. Input must already have passed the
  `moneyString` Zod schema; anything else throws.
- Display via `formatMoney(amount, currency)` in
  [apps/web/src/lib/money.ts] — `Intl.NumberFormat` knows every ISO
  4217 currency's decimal count.
- Money inputs use `MoneyField`
  ([apps/web/src/components/money-field.tsx]); seed their values with
  `formatMoneyPlain` (plain decimal, no symbol or grouping). Its
  calculator ([apps/web/src/components/money-calculator/engine.ts])
  is exact too: bigint-scaled decimals, rounding like `parseMoney`.
- An optional money field where blank means something of its own (no
  goal, a variable amount) passes `clearable`. On a phone its ✕ is the
  only way back to blank, since the keypad always commits a number.

## Dates

`transactions.date` is Postgres `DATE` (`mode: "string"`, "YYYY-MM-DD"),
not `timestamp`. No timezone. A transaction on April 4 stays on April 4
regardless of viewer tz.

- Nullable `date` on `transactions` = **pending**. See the pending
  transaction feature (server list query splits pending vs completed;
  `/:id/process` flips it). Pending rows count nowhere until they
  post: not in charts, budgets, net worth, running balances or account
  balances. The only figures that include them are the sidebar's
  "avail" line and a card's credit-left bar.
- "Today" for a user-initiated action = `localDateKey(new Date())` on
  the client, always sent to the server. The server never fabricates
  a date — only the client knows the user's local tz. Required fields
  in the relevant Zod schemas, 400 if missing at the route boundary.

## Transaction model

- `transactions` row → one or more `transaction_legs` (signed account
  movements) and optional `transaction_lines` (positive category
  splits, tagged many-to-many).
- Income: 1 leg (+), 1+ lines. Expense: 1 leg (−), 1+ lines. Refund:
  1 leg (+), 1+ lines on expense categories, with
  `refunded_transaction_id` pointing at the original expense —
  analytics flip its sign and date it by the original. Transfer:
  2 legs (− / +) between any two accounts that share a currency.
  Optional lines categorize part of the amount as cost, such as a loan
  payment's interest and fees; the destination leg gets the rest.
  Adjustment: 1 leg, no lines.
- A posted refund counts on its original's date everywhere — charts,
  budgets and net worth — as if the refunded part had never been
  charged; only the account register shows it on its own date. One
  definition: `effectiveDateExpr` in
  [apps/server/src/lib/effective-date.ts]. So the original must stay
  posted: only completed expenses can be refunded, and an expense with
  refunds can't go back to pending (both 422).
- Subcategories are optional. A category can go without, or gain and
  lose them at any time, and a line can have none even if its category
  has some. `resolveCategory` in
  [apps/server/src/lib/categories-resolve.ts] checks every line's, a
  bill's or loan's default ones too. Charts drill only into categories
  with subcategories, and there, as in their filters, lines with none
  go under "(No subcategory)" (`noSubcategory` in `@fin/schemas`).
- The transaction form asks before saving a line with no subcategory in
  a category that has some, unless the category's `ask_for_subcategory`
  is off: `categoriesToAsk` in
  [apps/web/src/features/transactions/categories-to-ask.ts]. Only the
  form asks; the server takes the line either way.
- Leg currency derives from the account. Line currency is stored per
  line but always matches the account today. A transfer carries one
  amount, so transfers between currencies are refused until it carries
  what arrived too.
- The server has no account-type rules: a transfer can come from a
  loan, and any account can be a card's, a loan's or a set-aside's
  default pay-from or a bill's default account.
- Full create/update goes through `insertLegsAndLines` in
  [apps/server/src/lib/transactions-write.ts]. Update rewrites rather
  than diffs — DELETE legs+lines then re-insert with the new payload.

## Account pickers

Pick accounts with `AccountSelect`
([apps/web/src/components/account-select.tsx]). The Expense, Income,
Transfer from, Transfer to and Payment from pickers pass `picker`:
they list the accounts ticked for it in Settings › Account pickers,
then "Show all accounts". Refunds use the Expense list. Payment from
is the Payment tab's source for cards, loans, set-asides and bills
alike, and the list for a card's, loan's, set-aside's or bill's
default pay-from. Only the pickers for which card, loan or set-aside
to pay go by account type, and they pass no `picker`. Any active
account can be ticked anywhere. Archived accounts are left out of
every picker except as the current value.

Ticks live in `account_pickers`, shared across the workspace. Every
tick is the user's: a new account has none. Picking an unticked account
brings up a checkbox under the picker that ticks it there. It saves at
once, apart from the form, and never comes up for an account the form
filled in. A picker with nothing ticked lists only "Show all accounts".

## Workspace scoping

Every server mutation must verify ownership. Use `findOwned(table, id,
req.auth.workspaceId)` from [apps/server/src/lib/authz.ts] before
touching a row. Returns `null` if missing or not owned — the route
should 404 or error from there. Tables without a `workspace_id`
column are owned through their parent: use `findOwnedParent` (e.g.
accounts via `account_groups`, subcategories via `categories`).

## Client patterns

- Data fetching: `useQuery` against thin endpoint helpers in
  [apps/web/src/lib/endpoints.ts]. Don't `fetch` directly.
- Mutations: `useMutation` + `qc.invalidateQueries(...)` in `onSuccess`.
  Don't add manual refetches.
- A failed mutation alerts its message from one place, the default
  `onError` in [apps/web/src/main.tsx]. Don't show the error in the
  component too, or give a mutation its own `onError`, which replaces
  the default: undo things in `onSettled`.
- Routing: React Router 7. Use `<Link to=...>`, `useNavigate`,
  `useParams`, `useSearchParams`. Never `next/link` / `next/navigation`.

## UI

Consistency and function come before looks. The web UI is Mantine 9
(`@mantine/core`) with as little of our own on top as possible.

- Use built-in Mantine components wherever they fit (AppShell,
  Container, Stack, Group, Button, TextInput, Anchor, ActionIcon,
  etc.).
- Keep customizations to a minimum. Prefer Mantine's style props
  (`p`, `px`, `gap`, `ta`, `c`, `flex`) over inline `style`. Don't add
  code only to make our own pieces match Mantine's look.
- Give each idea one shared home and reuse it everywhere the idea
  applies: a theme default in [apps/web/src/theme.ts], or a shared
  component such as `SectionHeader`, `PageShell` or `MoneyField`. For
  example, secondary information is dimmed, smaller text: `Hint`.
- Add a customization only when it has a functional or conceptual
  reason, and make the reason visible: a comment, or a small named
  component.

Conventions that follow from these:

- Text is regular weight, or Mantine's medium where it stands out,
  such as a transaction's amount: `fw={MEDIUM_WEIGHT}`, from
  `theme.ts`, since `fw` reads no theme keys. Titles keep Mantine's
  bold. Names in a list are regular: an account, a bill, a
  transaction's first line. A name that heads a group of rows, such as
  a subcategory over its budgets, is a `Heading`.
- Icons pass no `size`: `LucideProvider` in `main.tsx` makes them all
  `ICON_SIZE` (14px, from `theme.ts`).
- Amounts and balances are a `Figure`, in monospace so their digits
  line up; a secondary one is a `Hint` with `figure`. Words such as
  "Paid off" aren't figures, even where a figure would go.
- A trash can deletes saved data, always behind a confirm; that's
  `DestructiveIconButton`. A page's Danger zone deletes with its text
  version, `DestructiveButton`. An X takes something out of a form that
  isn't saved yet, such as a line, or clears a value; that's Mantine's
  gray `CloseButton`, which its inputs clear with too.

## Testing

- Server tests are `node:test` files next to the code (`*.test.ts`),
  run with `pnpm --filter @fin/server test`. They hit a throwaway
  Postgres 18 container (Testcontainers, migrations applied), so Docker
  must be running.
- Reset with `truncateAll()` in `beforeEach`; build fixtures with the
  `seed*` helpers in [apps/server/src/test/helpers.ts].
- Route tests drive the production app through `app.inject()`: use
  `buildTestApp()` and `authHeaders()` from
  [apps/server/src/test/http.ts].
- Web tests are `node:test` files too, run with
  `pnpm --filter @fin/web test` (tsx under Node, no DOM, so pure
  modules only). `tsconfig.test.json` type-checks them with Node's
  types; the main `tsconfig.json` excludes them to keep Node globals
  out of browser code.

## Invariants

When a value _should_ always be present by logical invariant, throw with
a clear message instead of silently falling back to a default. Silent
fallbacks (`?? []` on a `Map.get()` whose key was just proven to exist,
`if (!x) return` on an "impossible" branch) hide bugs — thrown errors
surface them immediately.

- Name the invariant in the error message, so future-you understands
  the expectation that was violated: `throw new Error("Invariant:
transaction ${id} has no legs")`.
- Keep defensive fallbacks at real boundaries — user input, external
  APIs, `useQuery` data that's genuinely undefined during loading.
- Non-null assertions (`x!`) are a compact form of this pattern when
  preceded by an explicit throw that establishes the invariant.

A refusal the user should see, thrown where there's no `reply` (in a
write helper), is an `HttpError(status, message)` from
[apps/server/src/lib/http-error.ts]: the error handler sends a 4xx
error's message as is. Anything else thrown becomes a 500 "Internal
error".

## Style

- Typescript strict. No `any` without a comment. No `// @ts-ignore`.
- No `use server` / `use client` directives anywhere — this is a plain
  SPA + REST backend.
- Prefer `pnpm --filter @fin/<pkg> <cmd>` over `cd` when running
  package-scoped scripts.
