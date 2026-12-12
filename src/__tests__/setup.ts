import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, beforeEach } from 'vitest'

import { db, pool } from '../db/client.js'

const TABLES = [
  'audit_logs',
  'notifications',
  'favorites',
  'solution_comments',
  'solution_likes',
  'solutions',
  'submissions',
  'test_cases',
  'assignment_users',
  'assignment_classes',
  'assignment_problems',
  'contest_users',
  'contest_classes',
  'contest_problems',
  'contest_participants',
  'lesson_progress',
  'course_lesson_problems',
  'course_lessons',
  'class_courses',
  'course_enrollments',
  'assignments',
  'contests',
  'courses',
  'problem_templates',
  'problem_tags',
  'problems',
  'class_members',
  'classes',
  'users',
  'settings'
]

beforeAll(async () => {
  const databaseUrl = process.env.DATABASE_URL ?? ''
  if (!databaseUrl.includes('_test')) {
    throw new Error(
      '测试必须使用独立的测试数据库，DATABASE_URL 中应包含 "_test"，当前值：' + databaseUrl
    )
  }
  await migrate(db, { migrationsFolder: './drizzle' })
})

beforeEach(async () => {
  await db.execute(sql.raw(`TRUNCATE TABLE ${TABLES.join(', ')} RESTART IDENTITY CASCADE`))
})

afterAll(async () => {
  await pool.end()
})
