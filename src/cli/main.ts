import { Command } from 'commander'

import { auditListCommand } from './commands/audit.js'
import {
  backupCreateCommand,
  backupListCommand,
  backupPruneCommand,
  backupRestoreCommand,
  backupVerifyCommand
} from './commands/backup.js'
import {
  classesAddStudentsCommand,
  classesCreateCommand,
  classesDeleteCommand,
  classesListCommand,
  classesRemoveStudentsCommand,
  classesRenameCommand,
  classesSetCoursesCommand,
  classesShowCommand
} from './commands/classes.js'
import {
  configAiStatusCommand,
  configGetCommand,
  configLgStatusCommand,
  configListCommand,
  configSetCommand,
  configUnsetCommand
} from './commands/config.js'
import { dbMigrateCommand, dbSeedCommand, dbSizesCommand, dbStatusCommand } from './commands/db.js'
import { doctorCommand } from './commands/doctor.js'
import {
  judgeHeartbeatCommand,
  judgeImageCommand,
  judgeLanguagesCommand,
  judgeQueueCommand,
  judgeStatusCommand,
  judgeStuckCommand
} from './commands/judge.js'
import {
  problemsExportCommand,
  problemsListCommand,
  problemsPublishCommand,
  problemsRestoreCommand,
  problemsShowCommand,
  problemsStatsCommand,
  problemsUnpublishCommand,
  problemsValidateCommand
} from './commands/problems.js'
import {
  submissionsDeleteCommand,
  submissionsListCommand,
  submissionsRequeueCommand,
  submissionsRequeueStuckCommand,
  submissionsShowCommand,
  submissionsStatsCommand
} from './commands/submissions.js'
import { createContext, type CliContext } from './context.js'
import { CliError } from './lib/errors.js'
import { parseDuration, parseId, parseIntList, parseRole } from './lib/parse.js'
import {
  usersCreateCommand,
  usersDeleteCommand,
  usersListCommand,
  usersResetPasswordCommand,
  usersSetClassCommand,
  usersSetRoleCommand,
  usersShowCommand
} from './commands/users.js'

const program = new Command()

program
  .name('hicodi')
  .description('嗨扣迪 ITP 运维与调试 CLI')
  .version('1.0.0')
  .option('--json', 'JSON 输出')
  .option('--apply', '执行写操作（默认 dry-run）')
  .option('--yes', '跳过交互确认（非交互环境必须）')
  .option('--verbose', '输出详细过程')
  .option('--env-file <path>', '指定 .env 文件')
  .option('--database-url <url>', '覆盖 DATABASE_URL')
  .showHelpAfterError()

async function withCtx(fn: (ctx: CliContext) => Promise<void>): Promise<void> {
  const ctx = await createContext(program.opts())
  try {
    await fn(ctx)
  } finally {
    await ctx.close()
  }
}

program
  .command('doctor')
  .description('系统巡检：数据库、迁移、队列、心跳、磁盘、配置')
  .action(() => withCtx(doctorCommand))

const db = program.command('db').description('数据库维护')
db.command('status').description('数据库与迁移状态').action(() => withCtx(dbStatusCommand))
db.command('migrate').description('执行迁移（需 --apply）').action(() => withCtx(dbMigrateCommand))
db.command('seed').description('执行种子脚本（需 --apply）').action(() => withCtx(dbSeedCommand))
db.command('sizes').description('查看表大小').action(() => withCtx(dbSizesCommand))

const users = program.command('users').description('用户运维')
users
  .command('list')
  .option('--role <role>')
  .option('--keyword <keyword>')
  .option('--class-id <id>')
  .option('--limit <n>', '返回数量', '50')
  .action((options) =>
    withCtx((ctx) =>
      usersListCommand(ctx, {
        role: options.role,
        keyword: options.keyword,
        classId: options.classId ? parseId(options.classId, '班级 ID') : undefined,
        limit: Number(options.limit)
      })
    )
  )
users.command('show <ref>').description('查看用户').action((ref) => withCtx((ctx) => usersShowCommand(ctx, ref)))
users
  .command('create')
  .requiredOption('--username <username>')
  .requiredOption('--role <role>')
  .option('--password <password>')
  .option('--name <name>')
  .option('--email <email>')
  .option('--class-id <id>')
  .action((options) =>
    withCtx((ctx) =>
      usersCreateCommand(ctx, {
        username: options.username,
        password: options.password,
        role: parseRole(options.role),
        name: options.name,
        email: options.email,
        classId: options.classId ? parseId(options.classId, '班级 ID') : null
      })
    )
  )
users
  .command('reset-password <ref>')
  .option('--password <password>')
  .action((ref, options) =>
    withCtx((ctx) => usersResetPasswordCommand(ctx, ref, options.password))
  )
users
  .command('set-role <ref> <role>')
  .action((ref, role) => withCtx((ctx) => usersSetRoleCommand(ctx, ref, parseRole(role))))
users
  .command('set-class <ref> <classRef>')
  .action((ref, classRef) => withCtx((ctx) => usersSetClassCommand(ctx, ref, classRef)))
users.command('delete <ref>').action((ref) => withCtx((ctx) => usersDeleteCommand(ctx, ref)))

const classes = program.command('classes').description('班级运维')
classes.command('list').action(() => withCtx(classesListCommand))
classes.command('show <ref>').action((ref) => withCtx((ctx) => classesShowCommand(ctx, ref)))
classes
  .command('create')
  .requiredOption('--name <name>')
  .option('--teacher <ref>')
  .option('--course-ids <ids>')
  .action((options) =>
    withCtx((ctx) =>
      classesCreateCommand(ctx, {
        name: options.name,
        teacher: options.teacher,
        courseIds: parseIntList(options.courseIds, '课程 ID')
      })
    )
  )
classes
  .command('rename <ref> <newName>')
  .action((ref, newName) => withCtx((ctx) => classesRenameCommand(ctx, ref, newName)))
classes
  .command('add-students <ref> <students...>')
  .action((ref, students) => withCtx((ctx) => classesAddStudentsCommand(ctx, ref, students)))
classes
  .command('remove-students <ref> <students...>')
  .action((ref, students) => withCtx((ctx) => classesRemoveStudentsCommand(ctx, ref, students)))
classes
  .command('set-courses <ref>')
  .requiredOption('--course-ids <ids>')
  .action((ref, options) =>
    withCtx((ctx) => classesSetCoursesCommand(ctx, ref, options.courseIds))
  )
classes.command('delete <ref>').action((ref) => withCtx((ctx) => classesDeleteCommand(ctx, ref)))

const problems = program.command('problems').description('题目运维')
problems
  .command('list')
  .option('--status <status>')
  .option('--keyword <keyword>')
  .option('--created-by <ref>')
  .option('--public', '只看公开题目')
  .option('--limit <n>', '返回数量', '50')
  .action((options) =>
    withCtx((ctx) =>
      problemsListCommand(ctx, {
        status: options.status,
        keyword: options.keyword,
        createdBy: options.createdBy,
        publicOnly: Boolean(options.public),
        limit: Number(options.limit)
      })
    )
  )
problems.command('show <id>').action((id) => withCtx((ctx) => problemsShowCommand(ctx, parseId(id, '题目 ID'))))
problems
  .command('validate')
  .option('--id <id>')
  .option('--all', '检查全部未删除题目')
  .option('--strict', '警告也视为失败')
  .action((options) =>
    withCtx((ctx) =>
      problemsValidateCommand(ctx, {
        id: options.id ? parseId(options.id, '题目 ID') : undefined,
        strict: Boolean(options.strict)
      })
    )
  )
problems
  .command('publish <ids...>')
  .action((ids) => withCtx((ctx) => problemsPublishCommand(ctx, ids.map((id: string) => parseId(id, '题目 ID')))))
problems
  .command('unpublish <ids...>')
  .action((ids) => withCtx((ctx) => problemsUnpublishCommand(ctx, ids.map((id: string) => parseId(id, '题目 ID')))))
problems
  .command('restore <ids...>')
  .action((ids) => withCtx((ctx) => problemsRestoreCommand(ctx, ids.map((id: string) => parseId(id, '题目 ID')))))
problems
  .command('export <ids...>')
  .requiredOption('--out <file>')
  .option('--include-tests', '包含隐藏测试数据')
  .action((ids, options) =>
    withCtx((ctx) =>
      problemsExportCommand(ctx, {
        ids: ids.map((id: string) => parseId(id, '题目 ID')),
        out: options.out,
        includeTests: Boolean(options.includeTests)
      })
    )
  )
problems.command('stats').action(() => withCtx(problemsStatsCommand))

const submissions = program.command('submissions').description('提交与重判')
submissions
  .command('list')
  .option('--status <status>')
  .option('--user <username>')
  .option('--problem <id>')
  .option('--source <source>')
  .option('--limit <n>', '返回数量', '50')
  .action((options) =>
    withCtx((ctx) =>
      submissionsListCommand(ctx, {
        status: options.status,
        user: options.user,
        problem: options.problem ? parseId(options.problem, '题目 ID') : undefined,
        source: options.source,
        limit: Number(options.limit)
      })
    )
  )
submissions
  .command('show <id>')
  .option('--code', '显示源代码')
  .action((id, options) =>
    withCtx((ctx) => submissionsShowCommand(ctx, parseId(id, '提交 ID'), { code: Boolean(options.code) }))
  )
submissions
  .command('stats')
  .option('--days <n>', '统计天数', '7')
  .action((options) => withCtx((ctx) => submissionsStatsCommand(ctx, { days: Number(options.days) })))
submissions
  .command('requeue <ids...>')
  .option('--include-luogu', '同时处理洛谷提交（仅提示，不重置）')
  .action((ids, options) =>
    withCtx((ctx) =>
      submissionsRequeueCommand(
        ctx,
        ids.map((id: string) => parseId(id, '提交 ID')),
        { includeLuogu: Boolean(options.includeLuogu) }
      )
    )
  )
submissions
  .command('requeue-stuck')
  .option('--older-than <duration>', '超过该时长视为卡住', '10m')
  .action((options) =>
    withCtx((ctx) => submissionsRequeueStuckCommand(ctx, parseDuration(options.olderThan)))
  )
submissions
  .command('delete <ids...>')
  .action((ids) => withCtx((ctx) => submissionsDeleteCommand(ctx, ids.map((id: string) => parseId(id, '提交 ID')))))

const judge = program.command('judge').description('判题服务诊断')
judge.command('status').action(() => withCtx(judgeStatusCommand))
judge
  .command('queue')
  .option('--limit <n>', '返回数量', '50')
  .action((options) => withCtx((ctx) => judgeQueueCommand(ctx, Number(options.limit))))
judge
  .command('stuck')
  .option('--older-than <duration>', '超过该时长视为卡住', '10m')
  .action((options) => withCtx((ctx) => judgeStuckCommand(ctx, parseDuration(options.olderThan))))
judge
  .command('image')
  .option('--image <name>', '镜像名', 'hicodi-judge')
  .action((options) => withCtx((ctx) => judgeImageCommand(ctx, options.image)))
judge.command('languages').action(() => withCtx(judgeLanguagesCommand))
judge.command('heartbeat').action(() => withCtx(judgeHeartbeatCommand))

const backup = program.command('backup').description('备份与恢复')
backup
  .command('create')
  .option('--no-encrypt', '生成明文备份（不推荐）')
  .action((options) =>
    withCtx((ctx) => backupCreateCommand(ctx, { encrypt: options.encrypt }))
  )
backup.command('list').action(() => withCtx(backupListCommand))
backup.command('verify <name>').action((name) => withCtx((ctx) => backupVerifyCommand(ctx, name)))
backup
  .command('restore <name>')
  .option('--target-db <url>')
  .action((name, options) =>
    withCtx((ctx) => backupRestoreCommand(ctx, name, { targetDb: options.targetDb }))
  )
backup
  .command('prune')
  .option('--keep <n>', '保留数量', '7')
  .action((options) => withCtx((ctx) => backupPruneCommand(ctx, Number(options.keep))))

const configCmd = program.command('config').description('系统配置')
configCmd.command('list').action(() => withCtx(configListCommand))
configCmd.command('get <key>').action((key) => withCtx((ctx) => configGetCommand(ctx, key)))
configCmd
  .command('set <key> [value]')
  .option('--stdin', '从标准输入读取值')
  .action((key, value, options) =>
    withCtx((ctx) => configSetCommand(ctx, key, value, { stdin: Boolean(options.stdin) }))
  )
configCmd.command('unset <key>').action((key) => withCtx((ctx) => configUnsetCommand(ctx, key)))
configCmd.command('ai').action(() => withCtx(configAiStatusCommand))
configCmd.command('lg').action(() => withCtx(configLgStatusCommand))

const audit = program.command('audit').description('审计日志')
audit
  .command('list')
  .option('--user <username>')
  .option('--action <action>')
  .option('--since <time>')
  .option('--limit <n>', '返回数量', '50')
  .action((options) =>
    withCtx((ctx) =>
      auditListCommand(ctx, {
        user: options.user,
        action: options.action,
        since: options.since,
        limit: Number(options.limit)
      })
    )
  )

function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error)
  if (error.message) return error.message
  const code = (error as { code?: string }).code
  if (code === 'ECONNREFUSED') {
    return '无法连接数据库，请检查 DATABASE_URL 与 PostgreSQL 是否已启动'
  }
  const nested = (error as { errors?: { message?: string }[] }).errors
  if (nested?.length) {
    return nested.map((item) => item.message).filter(Boolean).join('; ') || '数据库连接失败'
  }
  return error.name || '未知错误'
}

program.parseAsync(process.argv).catch((error) => {
  if (error instanceof CliError) {
    console.error(`✖ ${error.message}`)
    process.exitCode = error.exitCode
    return
  }
  console.error(`✖ ${describeError(error)}`)
  if (program.opts().verbose && error instanceof Error) {
    console.error(error.stack)
  }
  process.exitCode = 1
})
