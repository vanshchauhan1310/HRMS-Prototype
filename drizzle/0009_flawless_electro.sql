ALTER TYPE "public"."entry_type" ADD VALUE 'punch_fix';--> statement-breakpoint
ALTER TABLE "entries" ADD COLUMN "punch_at" timestamp with time zone;