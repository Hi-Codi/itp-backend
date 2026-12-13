ALTER TABLE "problems" ALTER COLUMN "difficulty" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "problems" ALTER COLUMN "difficulty" SET DATA TYPE integer USING (
  CASE
    WHEN "difficulty" ~ '^[0-9]+$' THEN "difficulty"::integer
    WHEN lower("difficulty") = 'easy' THEN 3
    WHEN lower("difficulty") = 'medium' THEN 6
    WHEN lower("difficulty") = 'hard' THEN 9
    ELSE 1
  END
);--> statement-breakpoint
ALTER TABLE "problems" ALTER COLUMN "difficulty" SET DEFAULT 1;--> statement-breakpoint
ALTER TABLE "problems" ALTER COLUMN "difficulty" SET NOT NULL;
