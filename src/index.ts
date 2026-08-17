import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { logger } from 'hono/logger'

import { config } from './config.js'
import { errorHandler } from './middleware/error.js'
import { aiRoutes } from './routes/ai.js'
import { assignmentRoutes } from './routes/assignments.js'
import { authRoutes } from './routes/auth.js'
import { classRoutes } from './routes/classes.js'
import { contestRoutes } from './routes/contests.js'
import { courseRoutes } from './routes/courses.js'
import { problemRoutes } from './routes/problems.js'
import { lgRoutes } from './routes/lg.js'
import { settingRoutes } from './routes/settings.js'
import { solutionRoutes } from './routes/solutions.js'
import { statsRoutes } from './routes/stats.js'
import { tagRoutes } from './routes/tags.js'
import { templateRoutes } from './routes/templates.js'
import { submissionRoutes } from './routes/submissions.js'
import { notificationRoutes } from './routes/notifications.js'
import { uploadRoutes } from './routes/upload.js'
import { userRoutes } from './routes/users.js'
import { scheduleBackup } from './services/backup.js'

const app = new Hono()

app.use('*', logger())
app.use(
  '/api/*',
  cors({
    origin: ['http://localhost:9009', 'http://127.0.0.1:9009'],
    credentials: true
  })
)

app.get('/', (c) => c.text('HiCodi ITP API'))

// 系统健康检查
app.get('/api/health', (c) =>
  c.json({ code: 0, data: { ok: true, time: new Date().toISOString() } })
)

// 上传文件静态服务
app.use('/uploads/*', serveStatic({ root: './' }))

app.route('/api/auth', authRoutes)
app.route('/api/ai', aiRoutes)
app.route('/api/upload', uploadRoutes)
app.route('/api/users', userRoutes)
app.route('/api/problems', problemRoutes)
app.route('/api/notifications', notificationRoutes)
app.route('/api/tags', tagRoutes)
app.route('/api/templates', templateRoutes)
app.route('/api/submissions', submissionRoutes)
app.route('/api/courses', courseRoutes)
app.route('/api/assignments', assignmentRoutes)
app.route('/api/contests', contestRoutes)
app.route('/api/classes', classRoutes)
app.route('/api/stats', statsRoutes)
app.route('/api/lg', lgRoutes)
app.route('/api/settings', settingRoutes)
app.route('/api/solutions', solutionRoutes)

app.notFound((c) => c.json({ code: 404, message: '接口不存在' }, 404))
app.onError(errorHandler)

// 自动定时备份（每小时检查，距上次备份 >= 24h 触发，保留最近 7 份）
scheduleBackup()

serve(
  {
    fetch: app.fetch,
    port: config.port
  },
  (info) => {
    console.log(`Server is running on http://localhost:${info.port}`)
  }
)
