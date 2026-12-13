import { relations } from 'drizzle-orm'
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar
} from 'drizzle-orm/pg-core'

// ==================== 类型定义 ====================

export type UserRole = 'student' | 'teacher' | 'admin'

export type ProblemStatus = 'draft' | 'pending' | 'approved' | 'rejected'

export type SubmissionStatus =
  | 'pending'
  | 'judging'
  | 'accepted'
  | 'wrong_answer'
  | 'compile_error'
  | 'time_limit_exceeded'
  | 'memory_limit_exceeded'
  | 'runtime_error'
  | 'partial'

export interface JudgeResult {
  caseId: number
  status: string
  timeMs: number
  memoryKb: number
  isSample?: boolean
  input?: string
  expected?: string
  actual?: string
  detail?: string
}

// ==================== 用户与班级 ====================

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    username: varchar('username', { length: 50 }).notNull(),
    passwordHash: varchar('password_hash', { length: 255 }).notNull(),
    role: varchar('role', { length: 20 }).notNull().default('student'),
    name: varchar('name', { length: 100 }).notNull().default(''),
    email: varchar('email', { length: 255 }).notNull().default(''),
    classId: integer('class_id').references(() => classes.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [uniqueIndex('users_username_idx').on(t.username)]
)

// teacherId 不设置 DB 级外键，避免与 users 表产生循环引用（关系查询仍通过 relations 提供）
export const classes = pgTable('classes', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 100 }).notNull(),
  teacherId: integer('teacher_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
})

export const classMembers = pgTable(
  'class_members',
  {
    id: serial('id').primaryKey(),
    classId: integer('class_id')
      .notNull()
      .references(() => classes.id, { onDelete: 'cascade' }),
    studentId: integer('student_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' })
  },
  (t) => [
    uniqueIndex('class_members_class_student_idx').on(t.classId, t.studentId),
    index('class_members_student_idx').on(t.studentId)
  ]
)

// ==================== 题库 ====================

export const problems = pgTable(
  'problems',
  {
    id: serial('id').primaryKey(),
    title: varchar('title', { length: 255 }).notNull(),
    description: text('description').notNull().default(''),
    inputDesc: text('input_desc').notNull().default(''),
    outputDesc: text('output_desc').notNull().default(''),
    sampleInput: text('sample_input').notNull().default(''),
    sampleOutput: text('sample_output').notNull().default(''),
    hint: text('hint').notNull().default(''),
    difficulty: integer('difficulty').notNull().default(1),
    tags: text('tags').array().notNull().default([]),
    timeLimit: integer('time_limit').notNull().default(1000),
    memoryLimit: integer('memory_limit').notNull().default(256),
    isPublic: boolean('is_public').notNull().default(false),
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    lgPid: varchar('lg_pid', { length: 50 }).notNull().default('')
  },
  (t) => [index('problems_title_idx').on(t.title), index('problems_status_idx').on(t.status)]
)

export const testCases = pgTable(
  'test_cases',
  {
    id: serial('id').primaryKey(),
    problemId: integer('problem_id')
      .notNull()
      .references(() => problems.id, { onDelete: 'cascade' }),
    input: text('input').notNull().default(''),
    expectedOutput: text('expected_output').notNull().default(''),
    isSample: boolean('is_sample').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0)
  },
  (t) => [
    index('test_cases_problem_idx').on(t.problemId),
    index('test_cases_problem_sample_idx').on(t.problemId, t.isSample)
  ]
)

export const submissions = pgTable(
  'submissions',
  {
    id: serial('id').primaryKey(),
    problemId: integer('problem_id')
      .notNull()
      .references(() => problems.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    assignmentId: integer('assignment_id').references(() => assignments.id, {
      onDelete: 'set null'
    }),
    contestId: integer('contest_id').references(() => contests.id, {
      onDelete: 'set null'
    }),
    language: varchar('language', { length: 20 }).notNull().default('cpp'),
    code: text('code').notNull(),
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    score: integer('score').notNull().default(0),
    timeUsed: integer('time_used').notNull().default(0),
    memoryUsed: integer('memory_used').notNull().default(0),
    judgeDetail: jsonb('judge_detail').$type<JudgeResult[]>().default([]),
    judgeSource: varchar('judge_source', { length: 20 }).notNull().default('local'),
    lgRequestId: varchar('lg_request_id', { length: 100 }).notNull().default(''),
    judgingStartedAt: timestamp('judging_started_at', { withTimezone: true }),
    judgeAttempts: integer('judge_attempts').notNull().default(0),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('submissions_problem_idx').on(t.problemId),
    index('submissions_user_idx').on(t.userId),
    index('submissions_status_idx').on(t.status),
    index('submissions_assignment_idx').on(t.assignmentId),
    index('submissions_contest_idx').on(t.contestId),
    index('submissions_submitted_at_idx').on(t.submittedAt),
    index('submissions_judging_idx').on(t.status, t.judgingStartedAt)
  ]
)

// 学生收藏 / 错题标记（kind: favorite | wrong）
export const favorites = pgTable(
  'favorites',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    problemId: integer('problem_id')
      .notNull()
      .references(() => problems.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 20 }).notNull().default('favorite'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [uniqueIndex('favorites_user_problem_kind_idx').on(t.userId, t.problemId, t.kind)]
)

// 题解（社区）
export const solutions = pgTable(
  'solutions',
  {
    id: serial('id').primaryKey(),
    problemId: integer('problem_id')
      .notNull()
      .references(() => problems.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    content: text('content').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('solutions_problem_idx').on(t.problemId)]
)

// 题解评论
export const solutionComments = pgTable(
  'solution_comments',
  {
    id: serial('id').primaryKey(),
    solutionId: integer('solution_id')
      .notNull()
      .references(() => solutions.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    content: text('content').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('solution_comments_solution_idx').on(t.solutionId)]
)

// 题解点赞
export const solutionLikes = pgTable(
  'solution_likes',
  {
    id: serial('id').primaryKey(),
    solutionId: integer('solution_id')
      .notNull()
      .references(() => solutions.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [uniqueIndex('solution_likes_solution_user_idx').on(t.solutionId, t.userId)]
)

// 操作日志（审计）
export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  username: varchar('username', { length: 100 }).notNull().default(''),
  action: varchar('action', { length: 100 }).notNull().default(''),
  detail: text('detail').notNull().default(''),
  ip: varchar('ip', { length: 64 }).notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
})

// 预定义题目标签（管理端 CRUD，题目编辑时从预定义标签选择）
export const problemTags = pgTable(
  'problem_tags',
  {
    id: serial('id').primaryKey(),
    name: varchar('name', { length: 50 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [uniqueIndex('problem_tags_name_idx').on(t.name)]
)

// 站内通知
export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 255 }).notNull(),
    content: text('content').notNull().default(''),
    type: varchar('type', { length: 50 }).notNull().default('info'),
    read: boolean('read').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('notifications_user_read_idx').on(t.userId, t.read)]
)

// 题组模板（教师将多题组合保存，建作业/比赛时一键套用）
export const problemTemplates = pgTable('problem_templates', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 100 }).notNull(),
  description: text('description').notNull().default(''),
  problemIds: jsonb('problem_ids').$type<number[]>().notNull().default([]),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
})

// ==================== 教学 ====================

export const courses = pgTable('courses', {
  id: serial('id').primaryKey(),
  title: varchar('title', { length: 255 }).notNull(),
  description: text('description').notNull().default(''),
  teacherId: integer('teacher_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
})

export const courseLessons = pgTable(
  'course_lessons',
  {
    id: serial('id').primaryKey(),
    courseId: integer('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 255 }).notNull(),
    summary: text('summary').notNull().default(''),
    content: text('content').notNull().default(''),
    attachmentUrl: varchar('attachment_url', { length: 500 }).notNull().default(''),
    pptUrl: varchar('ppt_url', { length: 500 }).notNull().default(''),
    sortOrder: integer('sort_order').notNull().default(0)
  },
  (t) => [index('course_lessons_course_idx').on(t.courseId)]
)

// 课时课后练习（关联系统题目）
export const courseLessonProblems = pgTable(
  'course_lesson_problems',
  {
    id: serial('id').primaryKey(),
    lessonId: integer('lesson_id')
      .notNull()
      .references(() => courseLessons.id, { onDelete: 'cascade' }),
    problemId: integer('problem_id')
      .notNull()
      .references(() => problems.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').notNull().default(0)
  },
  (t) => [
    uniqueIndex('course_lesson_problems_lesson_problem_idx').on(t.lessonId, t.problemId),
    index('course_lesson_problems_problem_idx').on(t.problemId)
  ]
)

// 课时学习进度（学生标记已学完）
export const lessonProgress = pgTable(
  'lesson_progress',
  {
    id: serial('id').primaryKey(),
    lessonId: integer('lesson_id')
      .notNull()
      .references(() => courseLessons.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    completedAt: timestamp('completed_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('lesson_progress_lesson_user_idx').on(t.lessonId, t.userId),
    index('lesson_progress_user_idx').on(t.userId)
  ]
)

export const courseEnrollments = pgTable(
  'course_enrollments',
  {
    id: serial('id').primaryKey(),
    courseId: integer('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    studentId: integer('student_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' })
  },
  (t) => [uniqueIndex('course_enrollments_course_student_idx').on(t.courseId, t.studentId)]
)

// 班级分配的课程（管理端创建班级时分配课程，学生按班级学习）
export const classCourses = pgTable(
  'class_courses',
  {
    id: serial('id').primaryKey(),
    classId: integer('class_id')
      .notNull()
      .references(() => classes.id, { onDelete: 'cascade' }),
    courseId: integer('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' })
  },
  (t) => [
    uniqueIndex('class_courses_class_course_idx').on(t.classId, t.courseId),
    index('class_courses_course_idx').on(t.courseId)
  ]
)

export const assignments = pgTable(
  'assignments',
  {
    id: serial('id').primaryKey(),
    title: varchar('title', { length: 255 }).notNull(),
    description: text('description').notNull().default(''),
    courseId: integer('course_id').references(() => courses.id, { onDelete: 'set null' }),
    classId: integer('class_id').references(() => classes.id, { onDelete: 'set null' }),
    teacherId: integer('teacher_id').references(() => users.id, { onDelete: 'set null' }),
    startTime: timestamp('start_time', { withTimezone: true }).notNull(),
    endTime: timestamp('end_time', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('assignments_window_idx').on(t.startTime, t.endTime)]
)

export const assignmentProblems = pgTable(
  'assignment_problems',
  {
    id: serial('id').primaryKey(),
    assignmentId: integer('assignment_id')
      .notNull()
      .references(() => assignments.id, { onDelete: 'cascade' }),
    problemId: integer('problem_id')
      .notNull()
      .references(() => problems.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').notNull().default(0)
  },
  (t) => [uniqueIndex('assignment_problems_assignment_problem_idx').on(t.assignmentId, t.problemId)]
)

// ==================== 竞赛 ====================

export const contests = pgTable(
  'contests',
  {
    id: serial('id').primaryKey(),
    title: varchar('title', { length: 255 }).notNull(),
    description: text('description').notNull().default(''),
    startTime: timestamp('start_time', { withTimezone: true }).notNull(),
    endTime: timestamp('end_time', { withTimezone: true }).notNull(),
    isPublic: boolean('is_public').notNull().default(false),
    classId: integer('class_id').references(() => classes.id, { onDelete: 'set null' }),
    createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('contests_window_idx').on(t.startTime, t.endTime)]
)

export const contestProblems = pgTable(
  'contest_problems',
  {
    id: serial('id').primaryKey(),
    contestId: integer('contest_id')
      .notNull()
      .references(() => contests.id, { onDelete: 'cascade' }),
    problemId: integer('problem_id')
      .notNull()
      .references(() => problems.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').notNull().default(0),
    score: integer('score').notNull().default(100)
  },
  (t) => [uniqueIndex('contest_problems_contest_problem_idx').on(t.contestId, t.problemId)]
)

export const contestParticipants = pgTable(
  'contest_participants',
  {
    id: serial('id').primaryKey(),
    contestId: integer('contest_id')
      .notNull()
      .references(() => contests.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' })
  },
  (t) => [uniqueIndex('contest_participants_contest_user_idx').on(t.contestId, t.userId)]
)

// 比赛分发目标：班级（一个比赛可同时分发给多个班级）
export const contestClasses = pgTable(
  'contest_classes',
  {
    id: serial('id').primaryKey(),
    contestId: integer('contest_id')
      .notNull()
      .references(() => contests.id, { onDelete: 'cascade' }),
    classId: integer('class_id')
      .notNull()
      .references(() => classes.id, { onDelete: 'cascade' })
  },
  (t) => [
    uniqueIndex('contest_classes_contest_class_idx').on(t.contestId, t.classId),
    index('contest_classes_class_idx').on(t.classId)
  ]
)

// 比赛分发目标：单独学生
export const contestUsers = pgTable(
  'contest_users',
  {
    id: serial('id').primaryKey(),
    contestId: integer('contest_id')
      .notNull()
      .references(() => contests.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' })
  },
  (t) => [
    uniqueIndex('contest_users_contest_user_idx').on(t.contestId, t.userId),
    index('contest_users_user_idx').on(t.userId)
  ]
)

// 作业分发目标：班级（一个作业可同时分发给多个班级）
export const assignmentClasses = pgTable(
  'assignment_classes',
  {
    id: serial('id').primaryKey(),
    assignmentId: integer('assignment_id')
      .notNull()
      .references(() => assignments.id, { onDelete: 'cascade' }),
    classId: integer('class_id')
      .notNull()
      .references(() => classes.id, { onDelete: 'cascade' })
  },
  (t) => [
    uniqueIndex('assignment_classes_assignment_class_idx').on(t.assignmentId, t.classId),
    index('assignment_classes_class_idx').on(t.classId)
  ]
)

// 作业分发目标：单独学生
export const assignmentUsers = pgTable(
  'assignment_users',
  {
    id: serial('id').primaryKey(),
    assignmentId: integer('assignment_id')
      .notNull()
      .references(() => assignments.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' })
  },
  (t) => [
    uniqueIndex('assignment_users_assignment_user_idx').on(t.assignmentId, t.userId),
    index('assignment_users_user_idx').on(t.userId)
  ]
)

// ==================== 系统配置 ====================

export const settings = pgTable('settings', {
  key: varchar('key', { length: 100 }).primaryKey(),
  value: text('value').notNull().default('')
})

// ==================== 关系 ====================

export const usersRelations = relations(users, ({ one, many }) => ({
  class: one(classes, { fields: [users.classId], references: [classes.id] }),
  createdProblems: many(problems),
  submissions: many(submissions),
  taughtCourses: many(courses),
  taughtAssignments: many(assignments),
  createdContests: many(contests),
  favorites: many(favorites),
  notifications: many(notifications),
  lessonProgress: many(lessonProgress),
  auditLogs: many(auditLogs)
}))

export const classesRelations = relations(classes, ({ one, many }) => ({
  teacher: one(users, { fields: [classes.teacherId], references: [users.id] }),
  members: many(classMembers),
  assignments: many(assignments),
  courses: many(classCourses)
}))

export const classMembersRelations = relations(classMembers, ({ one }) => ({
  class: one(classes, { fields: [classMembers.classId], references: [classes.id] }),
  student: one(users, { fields: [classMembers.studentId], references: [users.id] })
}))

export const problemsRelations = relations(problems, ({ one, many }) => ({
  creator: one(users, { fields: [problems.createdBy], references: [users.id] }),
  testCases: many(testCases),
  submissions: many(submissions),
  courseLessons: many(courseLessonProblems),
  favorites: many(favorites)
}))

export const testCasesRelations = relations(testCases, ({ one }) => ({
  problem: one(problems, { fields: [testCases.problemId], references: [problems.id] })
}))

export const submissionsRelations = relations(submissions, ({ one }) => ({
  problem: one(problems, { fields: [submissions.problemId], references: [problems.id] }),
  user: one(users, { fields: [submissions.userId], references: [users.id] }),
  assignment: one(assignments, {
    fields: [submissions.assignmentId],
    references: [assignments.id]
  }),
  contest: one(contests, {
    fields: [submissions.contestId],
    references: [contests.id]
  })
}))

export const coursesRelations = relations(courses, ({ one, many }) => ({
  teacher: one(users, { fields: [courses.teacherId], references: [users.id] }),
  lessons: many(courseLessons),
  enrollments: many(courseEnrollments),
  assignments: many(assignments),
  classes: many(classCourses)
}))

export const courseLessonsRelations = relations(courseLessons, ({ one, many }) => ({
  course: one(courses, { fields: [courseLessons.courseId], references: [courses.id] }),
  problems: many(courseLessonProblems),
  progress: many(lessonProgress)
}))

export const courseLessonProblemsRelations = relations(courseLessonProblems, ({ one }) => ({
  lesson: one(courseLessons, {
    fields: [courseLessonProblems.lessonId],
    references: [courseLessons.id]
  }),
  problem: one(problems, {
    fields: [courseLessonProblems.problemId],
    references: [problems.id]
  })
}))

export const courseEnrollmentsRelations = relations(courseEnrollments, ({ one }) => ({
  course: one(courses, { fields: [courseEnrollments.courseId], references: [courses.id] }),
  student: one(users, { fields: [courseEnrollments.studentId], references: [users.id] })
}))

export const classCoursesRelations = relations(classCourses, ({ one }) => ({
  class: one(classes, { fields: [classCourses.classId], references: [classes.id] }),
  course: one(courses, { fields: [classCourses.courseId], references: [courses.id] })
}))

export const assignmentsRelations = relations(assignments, ({ one, many }) => ({
  course: one(courses, { fields: [assignments.courseId], references: [courses.id] }),
  class: one(classes, { fields: [assignments.classId], references: [classes.id] }),
  teacher: one(users, { fields: [assignments.teacherId], references: [users.id] }),
  problems: many(assignmentProblems),
  classTargets: many(assignmentClasses),
  userTargets: many(assignmentUsers)
}))

export const assignmentProblemsRelations = relations(assignmentProblems, ({ one }) => ({
  assignment: one(assignments, {
    fields: [assignmentProblems.assignmentId],
    references: [assignments.id]
  }),
  problem: one(problems, { fields: [assignmentProblems.problemId], references: [problems.id] })
}))

export const contestsRelations = relations(contests, ({ one, many }) => ({
  creator: one(users, { fields: [contests.createdBy], references: [users.id] }),
  problems: many(contestProblems),
  participants: many(contestParticipants),
  classTargets: many(contestClasses),
  userTargets: many(contestUsers)
}))

export const contestProblemsRelations = relations(contestProblems, ({ one }) => ({
  contest: one(contests, { fields: [contestProblems.contestId], references: [contests.id] }),
  problem: one(problems, { fields: [contestProblems.problemId], references: [problems.id] })
}))

export const contestParticipantsRelations = relations(contestParticipants, ({ one }) => ({
  contest: one(contests, { fields: [contestParticipants.contestId], references: [contests.id] }),
  user: one(users, { fields: [contestParticipants.userId], references: [users.id] })
}))

export const assignmentClassesRelations = relations(assignmentClasses, ({ one }) => ({
  assignment: one(assignments, {
    fields: [assignmentClasses.assignmentId],
    references: [assignments.id]
  }),
  class: one(classes, { fields: [assignmentClasses.classId], references: [classes.id] })
}))

export const assignmentUsersRelations = relations(assignmentUsers, ({ one }) => ({
  assignment: one(assignments, {
    fields: [assignmentUsers.assignmentId],
    references: [assignments.id]
  }),
  user: one(users, { fields: [assignmentUsers.userId], references: [users.id] })
}))

export const contestClassesRelations = relations(contestClasses, ({ one }) => ({
  contest: one(contests, { fields: [contestClasses.contestId], references: [contests.id] }),
  class: one(classes, { fields: [contestClasses.classId], references: [classes.id] })
}))

export const contestUsersRelations = relations(contestUsers, ({ one }) => ({
  contest: one(contests, { fields: [contestUsers.contestId], references: [contests.id] }),
  user: one(users, { fields: [contestUsers.userId], references: [users.id] })
}))

export const favoritesRelations = relations(favorites, ({ one }) => ({
  user: one(users, { fields: [favorites.userId], references: [users.id] }),
  problem: one(problems, { fields: [favorites.problemId], references: [problems.id] })
}))

export const notificationsRelations = relations(notifications, ({ one }) => ({
  user: one(users, { fields: [notifications.userId], references: [users.id] })
}))

export const auditLogsRelations = relations(auditLogs, ({ one }) => ({
  user: one(users, { fields: [auditLogs.userId], references: [users.id] })
}))

export const lessonProgressRelations = relations(lessonProgress, ({ one }) => ({
  lesson: one(courseLessons, {
    fields: [lessonProgress.lessonId],
    references: [courseLessons.id]
  }),
  user: one(users, { fields: [lessonProgress.userId], references: [users.id] })
}))

// ==================== 类型导出 ====================

export type User = typeof users.$inferSelect
export type NewUser = typeof users.$inferInsert
export type Problem = typeof problems.$inferSelect
export type NewProblem = typeof problems.$inferInsert
export type Submission = typeof submissions.$inferSelect
export type NewSubmission = typeof submissions.$inferInsert
