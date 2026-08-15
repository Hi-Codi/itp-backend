import { sign, verify } from 'hono/jwt';
import { config } from '../config.js';
const EXPIRES_SECONDS = 7 * 24 * 3600; // 7 天
export function signToken(payload) {
    return sign({
        ...payload,
        exp: Math.floor(Date.now() / 1000) + EXPIRES_SECONDS
    }, config.jwtSecret);
}
export function verifyToken(token) {
    return verify(token, config.jwtSecret, 'HS256');
}
