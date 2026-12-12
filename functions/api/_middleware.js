import { authenticate, authRequired, reply, sameOrigin, verified } from './_gate.js';

export async function onRequest(context) {
  const { request, env, data, next } = context;
  if (!sameOrigin(request)) return reply({ error: '不接受跨站请求' }, 403);
  const path = new URL(request.url).pathname;
  if (path === '/api/inquiry') return next();
  const actor = await authenticate(request, env);
  if (!actor) return authRequired();
  data[verified] = actor;
  return next();
}
