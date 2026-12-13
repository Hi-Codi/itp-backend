# ===== 构建阶段 =====
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN corepack enable && pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

# ===== 运行阶段（保留 drizzle-kit 以便启动时自动执行迁移）=====
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/drizzle.config.ts ./
COPY --from=build /app/tsconfig.json ./
RUN apk add --no-cache postgresql-client tzdata && mkdir -p /app/uploads /app/backups
EXPOSE 3000
# 启动前先执行数据库迁移，再启动服务
CMD ["sh", "-c", "pnpm db:migrate && node dist/index.js"]
