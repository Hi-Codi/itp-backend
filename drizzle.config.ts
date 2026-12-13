import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgres://hicodi:hicodi123@localhost:5432/hicodi_itp'
  },
  strict: true,
  verbose: true
})
