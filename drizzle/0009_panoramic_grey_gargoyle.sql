ALTER TABLE "problems" ALTER COLUMN "difficulty" SET DATA TYPE integer;--> statement-breakpoint
ALTER TABLE "problems" ALTER COLUMN "difficulty" SET DEFAULT 1;--> statement-breakpoint
ALTER TABLE "problems" ALTER COLUMN "difficulty" SET NOT NULL;