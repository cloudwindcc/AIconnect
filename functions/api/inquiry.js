import { InputError, readBody, reply, respondError, sameOrigin } from './_gate.js';
import { checkRateLimit } from './_shared.js';

const fields = { name: 80, contact: 180, kind: 50, notes: 1500 };

export async function onRequest({ request, env }) {
  if (!sameOrigin(request)) return reply({ error: '不接受跨站请求' }, 403);
  if (request.method !== 'POST') return reply({ error: '仅支持提交咨询' }, 405);
  try {
    checkRateLimit(request, 10);
    const body = await readBody(request, 12000);
    const lead = { id: crypto.randomUUID(), status: '待审核', createdAt: new Date().toISOString() };
    for (const [key, limit] of Object.entries(fields)) {
      const value = typeof body[key] === 'string' ? body[key].trim() : '';
      if (!value || value.length > limit) throw new InputError('请检查姓名、联系方式、咨询类别和说明的长度');
      lead[key] = value;
    }
    await env.DB.prepare('INSERT INTO hub_inquiries (id,payload) VALUES (?,?)')
      .bind(lead.id, JSON.stringify(lead))
      .run();
    return reply({ ok: true }, 201);
  } catch (error) {
    if (error.status === 429) return reply({ error: '提交过于频繁，请稍后重试' }, 429);
    return respondError(error);
  }
}
