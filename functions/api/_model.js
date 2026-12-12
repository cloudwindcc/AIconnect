import { InputError } from './_gate.js';

export const textModel = '@cf/zai-org/glm-4.7-flash';
export const visionModel = '@cf/google/gemma-4-26b-a4b-it';

export async function generate(env, messages, model = textModel) {
  if (!env.AI?.run) throw new InputError('当前环境未接入生成式模型，可继续使用本地功能。', 503);
  let timer;
  try {
    const result = await Promise.race([
      env.AI.run(model, {
        messages,
        temperature: 0.2,
        max_completion_tokens: 1800,
        store: false,
        response_format: { type: 'json_object' },
        chat_template_kwargs: { enable_thinking: false },
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new InputError('模型响应超时，请稍后重试。', 504)), 40000);
      }),
    ]);
    const choice = result?.choices?.[0];
    if (choice?.finish_reason === 'length') throw new InputError('内容过长，请缩小问题范围后重试。', 502);
    const raw = choice?.message?.content ?? result?.response;
    const obj =
      typeof raw === 'string'
        ? JSON.parse(
            raw.replace(/^<think>[\s\S]*?<\/think>\s*/i, '').replace(/^```(?:json)?\s*|\s*```$/gi, ''),
          )
        : raw;
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw Error();
    return obj;
  } catch (error) {
    if (error instanceof InputError) throw error;
    if (error?.status === 429) throw new InputError('模型服务繁忙，请稍后再试。', 429);
    throw new InputError('模型暂时无法提供有效结果，请稍后重试。', 502);
  } finally {
    clearTimeout(timer);
  }
}
