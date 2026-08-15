import { Hono } from 'hono';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { authMiddleware } from '../middleware/auth.js';
const ALLOWED_TYPES = [
    // 图片
    'image/png',
    'image/jpeg',
    'image/gif',
    'image/webp',
    'image/svg+xml',
    // 文档 / 讲义
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'text/plain',
    'text/markdown',
    'application/zip'
];
const MAX_SIZE = 20 * 1024 * 1024; // 20MB
export const uploadRoutes = new Hono();
uploadRoutes.use('*', authMiddleware);
// 图片上传：multipart/form-data 字段名 file
uploadRoutes.post('/', async (c) => {
    const body = await c.req.parseBody();
    const file = body['file'];
    if (!(file instanceof File)) {
        return c.json({ code: 400, message: '请选择要上传的文件' }, 400);
    }
    if (!ALLOWED_TYPES.includes(file.type)) {
        return c.json({ code: 400, message: '不支持的文件类型（支持图片、PDF、Word、PPT、文本、Markdown、ZIP）' }, 400);
    }
    if (file.size > MAX_SIZE) {
        return c.json({ code: 400, message: '文件不能超过 20MB' }, 400);
    }
    const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^\w]/g, '');
    const filename = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const dir = join(process.cwd(), 'uploads');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, filename), Buffer.from(await file.arrayBuffer()));
    return c.json({ code: 0, data: { url: `/uploads/${filename}`, name: file.name } });
});
