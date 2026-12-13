CREATE INDEX "assignment_classes_class_idx" ON "assignment_classes" USING btree ("class_id");--> statement-breakpoint
CREATE INDEX "assignment_users_user_idx" ON "assignment_users" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "assignments_window_idx" ON "assignments" USING btree ("start_time","end_time");--> statement-breakpoint
CREATE INDEX "class_courses_course_idx" ON "class_courses" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "class_members_student_idx" ON "class_members" USING btree ("student_id");--> statement-breakpoint
CREATE INDEX "contest_classes_class_idx" ON "contest_classes" USING btree ("class_id");--> statement-breakpoint
CREATE INDEX "contest_users_user_idx" ON "contest_users" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "contests_window_idx" ON "contests" USING btree ("start_time","end_time");--> statement-breakpoint
CREATE INDEX "course_lesson_problems_problem_idx" ON "course_lesson_problems" USING btree ("problem_id");--> statement-breakpoint
CREATE INDEX "course_lessons_course_idx" ON "course_lessons" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "lesson_progress_user_idx" ON "lesson_progress" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "submissions_assignment_idx" ON "submissions" USING btree ("assignment_id");--> statement-breakpoint
CREATE INDEX "submissions_contest_idx" ON "submissions" USING btree ("contest_id");--> statement-breakpoint
CREATE INDEX "submissions_submitted_at_idx" ON "submissions" USING btree ("submitted_at");--> statement-breakpoint
CREATE INDEX "test_cases_problem_sample_idx" ON "test_cases" USING btree ("problem_id","is_sample");