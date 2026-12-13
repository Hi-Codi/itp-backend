ALTER TABLE "submissions" ADD COLUMN "judging_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "judge_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "submissions_judging_idx" ON "submissions" USING btree ("status","judging_started_at");