# ===== 构建阶段 =====
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# 固定 pnpm 主版本，避免 corepack 在无 packageManager 字段时行为不一致
RUN npm install -g pnpm@12 && pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

# ===== 运行阶段（保留 drizzle-kit 以便启动时自动执行迁移）=====
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# drizzle.config.ts 中 schema 指向 src，保留源码以便 drizzle-kit 正常加载配置
COPY --from=build /app/src ./src
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/drizzle.config.ts ./
COPY --from=build /app/tsconfig.json ./
# postgresql-client 提供 pg_dump/psql（备份与排查）；tzdata 让 TZ 生效
RUN apk add --no-cache postgresql-client tzdata && mkdir -p /app/uploads /app/backups
EXPOSE 3000
# 启动前先执行数据库迁移，再启动服务。
# 直接调用 drizzle-kit 可执行文件，避免运行镜像依赖 pnpm/corepack。
CMD ["sh", "-c", "node node_modules/drizzle-kit/bin.cjs migrate && node dist/index.js"]
