CREATE TYPE "public"."account_picker" AS ENUM('expense', 'income', 'transfer_from', 'transfer_to', 'payment_from');--> statement-breakpoint
CREATE TABLE "account_pickers" (
	"account_id" uuid NOT NULL,
	"picker" "account_picker" NOT NULL,
	CONSTRAINT "account_pickers_account_id_picker_pk" PRIMARY KEY("account_id","picker")
);
--> statement-breakpoint
ALTER TABLE "account_pickers" ADD CONSTRAINT "account_pickers_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Hand-written backfill. Existing accounts get the ticks a new account
-- of their type gets (`defaultPickers` in
-- apps/server/src/lib/account-pickers.ts): checking/savings everywhere,
-- credit cards everywhere but transfer_to, loans nowhere.
INSERT INTO "account_pickers" ("account_id", "picker")
SELECT a."id", p."picker"
FROM "accounts" a
CROSS JOIN unnest(enum_range(NULL::"account_picker")) AS p("picker")
WHERE a."deleted_at" IS NULL
  AND (
    a."type" = 'checking_savings'
    OR (a."type" = 'credit_card' AND p."picker" <> 'transfer_to')
  );