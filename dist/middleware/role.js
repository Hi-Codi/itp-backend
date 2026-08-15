import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
export function requireRole(...roles) {
    return createMiddleware(async (c, next) => {
        const role = c.get('role');
        if (!roles.includes(role)) {
            throw new HTTPException(403, { message: '无权限访问' });
        }
        await next();
    });
}
