import 'dotenv/config';
export const config = {
    port: Number(process.env.PORT ?? 3000),
    databaseUrl: process.env.DATABASE_URL ?? 'postgres://hicodi:hicodi123@localhost:5432/hicodi_itp',
    jwtSecret: process.env.JWT_SECRET ?? 'hicodi-itp-dev-secret-change-me',
    jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d'
};
