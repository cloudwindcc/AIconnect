import { authenticate, authRequired, reply, sameOrigin, verified } from './_gate.js';
import { sessionToken } from './_sessions.js';

const accountRoutes = new Set(['/api/circles', '/api/workspace', '/api/analysis', '/api/scan-business-card']);

export async function onRequest(context) {
  const { request, env, data, next } = context;
  if (!sameOrigin(request)) return reply({ error: '不接受跨站请求' }, 403);
  const path = new URL(request.url).pathname;
  if (path === '/api/inquiry' || path === '/api/account') return next();
  const actor = await authenticate(request, env);
  if (!actor) return authRequired();
  if ((actor.startsWith('user:') || sessionToken(request)) && !accountRoutes.has(path))
    return reply({ error: '此账号无权访问该接口' }, 403);
  data[verified] = actor;
  return next();
}
