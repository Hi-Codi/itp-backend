ALTER TABLE "problems" ADD COLUMN "lg_pid" varchar(50) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "judge_source" varchar(20) DEFAULT 'local' NOT NULL;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "lg_request_id" varchar(100) DEFAULT '' NOT NULL;