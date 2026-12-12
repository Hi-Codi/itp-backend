import { serve } from '@hono/node-server'

import { app } from './app.js'
import { config } from './config.js'
import { scheduleBackup } from './services/backup.js'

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
