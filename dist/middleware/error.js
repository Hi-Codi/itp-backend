import { HTTPException } from 'hono/http-exception';
export const errorHandler = (err, c) => {
    if (err instanceof HTTPException) {
        return c.json({ code: err.status, message: err.message }, err.status);
    }
    console.error('[error]', err);
    return c.json({ code: 500, message: '服务器内部错误' }, 500);
};
