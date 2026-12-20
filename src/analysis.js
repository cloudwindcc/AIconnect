import { escapeHtml as h } from './security/html.js';
import { btn, icon, tag } from './ui.js';
import { labels } from './domain/workspace.js';

export function assistantView(query, results) {
  const questions = [
    '今天最值得推进哪三件事？',
    '哪些板块有销售增长机会？',
    '哪些成本节约机会值得比价？',
    '融资投资线索需要复核什么？',
  ];
  return `<section class="box ask">
  <div class="row wrap"><span class="ai-symbol">${icon('Sparkles', 22)}</span><h3>生成式业务分析</h3></div>
  <p>可以按人名、业务方向或具体难题提问。输入时即时搜索，提交后生成建议。</p>
  <form id="question-form" class="question"><input id="ask" type="search" aria-label="分析问题" placeholder="想推进哪件事？" maxlength="800" required value="${h(query)}">
   <button class="primary" id="generate" type="submit">${icon('Sparkles')}生成分析</button></form>
  <div class="row wrap prompt-row">${questions.map((q) => btn('prompt', q, '', 'light', q)).join('')}</div>
  <label class="row context-toggle"><input type="checkbox" id="context" checked>引用人脉库中的相关记录</label>
  <small id="data-note">生成时由 Cloudflare Workers AI 处理问题与精选业务字段。取消勾选后只发送本次问题。</small>
 </section>
 <section class="box ai-output" id="ai-answer" aria-live="polite" hidden></section>
 <section class="box"><div class="boxhead"><h3>本地搜索</h3><small>输入时不会调用模型</small></div><div id="answers">${results}</div></section>`;
}

function renderAnalysis(result) {
  const { summary, ideas, count, review } = result;
  const heading = `<div class="row wrap"><span class="ai-symbol">${icon('Sparkles')}</span><h3>分析建议</h3>${tag(count ? '参考 ' + count + ' 条记录' : '仅本次问题', 'mint')}</div>`;
  const cards = ideas
    .map(
      (x, i) => `<article class="ai-idea">
   <div class="row wrap"><b>${String(i + 1).padStart(2, '0')}</b><h3>${h(x.title)}</h3>${x.restricted ? tag('仅限复核', 'gold') : ''}</div>
   <p>${h(x.why)}</p>
   ${x.verify ? `<p><strong>待核实</strong>　${h(x.verify)}</p>` : ''}
   <div class="ai-action"><div><strong>下一步</strong>　${h(x.action)}</div>
      ${btn('ai-task', x.restricted ? '起草复核待办' : '起草待办', 'Plus', 'light', String(i))}</div>
   ${x.refs.length ? `<div class="sources row wrap"><small>依据</small>${x.refs.map((r) => btn('view', labels[r.table] + ' · ' + r.label, 'ArrowUpRight', 'link reverse', r.id, r.table)).join('')}</div>` : ''}
 </article>`,
    )
    .join('');
  return (
    heading +
    `<p class="ai-summary">${h(summary)}</p>${review ? '<p class="note">涉及需复核的事项。请先核实资质和授权，勿直接执行。</p>' : ''}${cards}<small>${h(result.model.split('/').pop())} 生成 · 请核对原始记录。未写入档案或发送消息。</small>`
  );
}

export function createAnalyst({ request, modal, editor, panel, revision }) {
  let inFlight;
  function cancel(clear = false) {
    inFlight?.abort();
    inFlight = null;
    const button = document.getElementById('generate');
    if (button) button.disabled = false;
    const box = document.getElementById('ai-answer');
    if (clear && box) {
      box.hidden = true;
      box.replaceChildren();
      box.onclick = null;
    }
  }
  function resetQuestion() {
    cancel(true);
    const value = document.getElementById('ask')?.value || '';
    const useRecords = document.getElementById('context')?.checked;
    const note = document.getElementById('data-note');
    if (note)
      note.textContent = useRecords
        ? '生成时由 Cloudflare Workers AI 处理问题与精选业务字段。取消勾选后只发送本次问题。'
        : '仅提交这次问题，不读取工作空间记录。请勿输入联系方式或密钥。';
    return { mode: useRecords ? 'query' : 'standalone', question: value.trim() };
  }
  function ask() {
    const options = resetQuestion();
    if (!options.question) return document.getElementById('ask')?.focus();
    return analyze(options, true);
  }
  async function analyze(options, inline = false) {
    cancel();
    const controller = (inFlight = new AbortController());
    if (!inline) {
      const title = { match: 'AI 商机研判', profile: 'AI 会前准备', priority: 'AI 今日优先级' }[options.mode];
      modal(title, '<div id="ai-panel" aria-live="polite"></div>', undefined, true);
    }
    const box = document.getElementById(inline ? 'ai-answer' : 'ai-panel');
    const button = inline && document.getElementById('generate');
    if (button) button.disabled = true;
    box.hidden = false;
    box.onclick = null;
    box.innerHTML = `<div class="row wrap ai-wait" role="status">${icon('Sparkles')}正在分析，请稍候…${btn('ai-stop', '停止等待', '', 'light')}</div>`;
    box.querySelector('[data-act=ai-stop]').onclick = () => {
      cancel(true);
      if (!inline) panel.close();
    };
    const here = () => inFlight === controller && box.isConnected && (inline || panel.open);
    try {
      const result = await request('analysis', { ...options, revision: revision() }, controller.signal);
      if (!here()) return;
      box.innerHTML = renderAnalysis(result);
      box.onclick = (e) => {
        const target = e.target.closest('[data-act=ai-task]');
        if (!target || !box.isConnected) return;
        const x = result.ideas[Number(target.dataset.id)];
        if (!x) return;
        editor('tasks', {
          title: (x.restricted ? '复核 · ' : '') + x.title,
          notes: [x.verify, x.action, 'AI 建议，需核对'].filter(Boolean).join('\n'),
          ownerId: x.refs.find((r) => r.ownerId)?.ownerId,
          status: '待办',
        });
      };
    } catch (e) {
      if (!here()) return;
      const reason =
        e.name === 'TimeoutError'
          ? '等待超时，请精简问题后重试。'
          : e.name === 'TypeError'
            ? '连接失败，请检查网络后重试。'
            : e.message;
      box.innerHTML = `<div role="alert"><b>未生成分析</b><p>${h(reason)}</p>${btn('retry-ai', '重新分析', 'RefreshCw', 'light')}</div>`;
      box.querySelector('[data-act=retry-ai]').onclick = () => analyze(options, inline);
    } finally {
      if (inFlight === controller) {
        inFlight = null;
        if (button) button.disabled = false;
      }
    }
  }
  return { cancel, resetQuestion, ask, analyze };
}
