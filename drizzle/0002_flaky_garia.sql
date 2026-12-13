CREATE TABLE "course_lesson_problems" (
	"id" serial PRIMARY KEY NOT NULL,
	"lesson_id" integer NOT NULL,
	"problem_id" integer NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "course_lessons" ADD COLUMN "summary" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "course_lessons" ADD COLUMN "attachment_url" varchar(500) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "course_lesson_problems" ADD CONSTRAINT "course_lesson_problems_lesson_id_course_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."course_lessons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_lesson_problems" ADD CONSTRAINT "course_lesson_problems_problem_id_problems_id_fk" FOREIGN KEY ("problem_id") REFERENCES "public"."problems"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "course_lesson_problems_lesson_problem_idx" ON "course_lesson_problems" USING btree ("lesson_id","problem_id");