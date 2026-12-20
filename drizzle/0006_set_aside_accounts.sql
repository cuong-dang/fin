ALTER TYPE "public"."account_type" ADD VALUE 'set_aside';--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "set_aside_amount_per_period" bigint;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "set_aside_frequency" "recurring_frequency";--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "set_aside_goal" bigint;