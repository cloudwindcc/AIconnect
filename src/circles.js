import { circleCards, circleMatches } from './domain/circle.js';
import { signalContext } from './domain/business.js';
import { scenarios } from './domain/business-fields.js';
import { display } from './domain/workspace.js';
import { escapeHtml as h } from './security/html.js';
import { avatar, blank, btn, icon, section, tag } from './ui.js';
import './circles.css';

const statuses = {
  pending: ['待处理', 'gold'],
  active: ['授权中', 'mint'],
  declined: ['已婉拒'],
  withdrawn: ['已撤回'],
  revoked: ['已撤销'],
  expired: ['已到期'],
  accepted: ['愿意引荐', 'mint'],
};
const status = (item) => tag(...statuses[item.status]);
const date = (seconds) => new Date(seconds * 1000).toLocaleDateString('zh-CN', { timeZone: 'Asia/Hong_Kong' });
const summarize = (values) => [...new Set(values.filter(Boolean))].join(' · ');
const norm = (text) => text.normalize('NFKC').toLowerCase().replace(/\s/g, '');
const option = (id, label, selected = false) =>
  `<option value="${h(id)}"${selected ? ' selected' : ''}>${h(label)}</option>`;
const button = (act, label, glyph, cls = 'light', id, table) =>
  btn('circle-' + act, label, glyph, cls, id, table);
const parties = (data) => [...data.contacts, ...data.companies];
const textField = (name, label, hint, required = true) =>
  `<label>${label}<textarea rows="3" name="${name}" maxlength="300" placeholder="${hint}"
   ${required ? 'required' : ''} autocomplete="off"></textarea></label>`;
const nameField = `<label>我的公开名称<input name="name" required maxlength="50" autocomplete="off"
  placeholder="个人或机构名称"><small>对方会看到这个名称。设置后不可修改。</small></label>`;

// The chooser and the recipient use the same presentation of the projected fields.
function summary(card) {
  const line = (label, text) => text ? `<span><b>${label}</b>${h(text)}</span>` : '';
  const signals = (label, rows) => rows.map((row) =>
    line(label, summarize([row.name, ...row.tags, ...row.regions, row.restricted && '需合规复核'])),
  ).join('');
  return `<span class="circle-summary">
    <strong>${h(card.name)}</strong>
    <small>${h(summarize([card.kind === 'companies' ? '公司' : '联系人', card.organization, card.title]))}</small>
    ${line('地区', card.regions.join('、'))}${line('行业', card.industries.join('、'))}
    ${line('能力', card.capabilities.join('、'))}
    ${signals('需求', card.needs)}${signals('资源', card.resources)}
  </span>`;
}

function identity(profile) {
  const own = profile
    ? `<div class="circle-identity"><strong>${h(profile.name)}</strong>
       <div class="row"><input id="circle-code" aria-label="我的对接码" readonly value="${h(profile.code)}">
       ${button('copy', '复制对接码', 'Copy', 'link')}</div></div>`
    : `<div><h3>通过对接码申请授权</h3><p>向熟人索取对接码，或生成自己的对接码供对方申请。</p></div>`;
  return `<section class="circle-identity-bar between wrap">
    ${own}<div class="row wrap">${profile ? '' : button('profile', '生成对接码', 'Link2')}
    ${button('apply', '申请授权', 'Plus', 'primary')}${button('refresh', '刷新', 'RefreshCw', 'solo')}</div>
  </section>`;
}

function directory(root, state, data, matching) {
  const cards = new Map(state.cards.map((card) => [card.id, card]));
  const grants = new Map(state.outgoing.map((grant) => [grant.id, grant]));
  const people = new Map(parties(data).map((p) => [p.id, display(p)]));
  const sources = [...new Set(state.cards.map((card) => card.grantId))];
  const intros = new Map(state.introductions.filter((x) => x.direction === 'outgoing').map((x) => [x.cardId, x]));
  const choices = matching
    ? [['needs', '我的需求找资源'], ['resources', '我的资源找需求']]
    : [['contacts', '联系人'], ['companies', '公司']];
  const matches = matching ? circleMatches(data, state.cards) : [];
  const source = (grant) => summarize([grant.otherName, people.get(grant.anchorId)]);
  const result = (card, match) => {
    const grant = grants.get(card.grantId);
    const intro = intros.get(card.id);
    let content = summary(card);
    if (match) {
      const local = data[match.localTable].find((x) => x.id === match.localId);
      const need = match.localTable === 'needs';
      const { unit } = signalContext(data, local);
      content = `<div class="circle-summary">
        <small>${need ? '我的需求' : '我的资源'} · ${h(people.get(local?.ownerId) || '本空间')}</small>
        <strong>${unit ? h(unit) + ' · ' : ''}${h(display(local))}</strong>
        <small>${need ? '对方资源' : '对方需求'} · ${h(card.name)}</small>
        <strong>${h(match.remoteName)}</strong>
        <div class="row wrap">${tag(match.scenario, 'mint')}${tag(match.matchType)}${tag('匹配分 ' + match.score, 'mint')}${match.restricted ? tag('需合规复核', 'gold') : ''}</div>
        <span>${h(summarize(match.reasons))}</span>
        <details><summary>查看授权摘要</summary>${summary(card)}</details>
      </div>`;
    }
    const progress = { pending: '引荐待回复', accepted: '愿意引荐', declined: '已婉拒引荐' };
    const action = intro
      ? button('tab', progress[intro.status], 'ChevronRight', 'link reverse', 'introductions')
      : button('introduce', '请求引荐', 'Handshake', 'light', card.id);
    return `<article class="box circle-card" data-scene="${h(match?.scenario)}" data-source="${h(grant.id)}" data-kind="${h(match?.localTable || card.kind)}">
      <div class="circle-heading">${avatar(card.name, card.kind === 'companies')}${content}</div>
      <footer class="between wrap"><span>经 ${h(source(grant))} 授权<br><small>至 ${date(grant.expiresAt)}</small></span>
      ${action}</footer></article>`;
  };
  const hint = matching
    ? '只在本机比对你的供需与授权摘要。匹配结果仅供核实，申请引荐时自行填写原因。'
    : '仅显示对方选定的只读摘要，不能转授权。授权到期、撤销或资料更新后，相应内容会隐藏。';
  const search = state.cards.length ? `<div class="circle-filters">
    <label>${icon('Search')}<input type="search" id="circle-search" aria-label="搜索授权摘要"
      placeholder="搜索姓名、机构、行业或供需" autocomplete="off"></label>
    <select aria-label="授权来源">${option('', '全部来源')}${sources.map((id) => option(id, source(grants.get(id)))).join('')}</select>
    ${matching ? `<select aria-label="筛选业务场景">${option('', '全部场景')}${[...scenarios, '待确认'].map((name) => option(name, name)).join('')}</select>` : ''}
    <select aria-label="筛选类型">${option('', matching ? '双向匹配' : '全部类型')}${choices.map(([id, title]) => option(id, title)).join('')}</select>
    </div>` : '';
  const empty = !state.cards.length
    ? '还没有可查看的二级人脉。申请授权后，等待对方选择资料。'
    : !matches.length && matching
      ? '尚无匹配。可先在个人空间补充需求和资源。'
      : '未找到符合条件的结果。';
  root.innerHTML = `${search}<div class="circle-hint"><span>${hint}</span><output aria-live="polite"></output></div>
    <div class="cards">${matching ? matches.map((m) => result(cards.get(m.cardId), m)).join('')
      : state.cards.map((c) => result(c)).join('')}</div>${blank(empty)}`;
  if (!search) return;
  const filters = root.querySelector('.circle-filters');
  const from = filters.querySelector('select');
  const kind = filters.querySelector('[aria-label="筛选类型"]');
  const scene = filters.querySelector('[aria-label="筛选业务场景"]');
  const query = filters.querySelector('input');
  const rows = Array.from(root.querySelectorAll('.circle-card'), (el) => [el, norm(el.textContent)]);
  function update() {
    const q = norm(query.value);
    let count = 0;
    for (const [el, text] of rows) {
      el.hidden = !!((from.value && el.dataset.source !== from.value) ||
        (kind.value && el.dataset.kind !== kind.value) || (scene?.value && el.dataset.scene !== scene.value) || !text.includes(q));
      if (!el.hidden) count++;
    }
    root.querySelector('.blank').hidden = count > 0;
    root.querySelector('output').textContent = count + (matching ? ' 项建议' : ' 张卡片');
  }
  filters.oninput = update;
  update();
}

function management(state, data) {
  const names = new Map(parties(data).map((p) => [p.id, display(p)]));
  function list(grants, incoming) {
    return grants.map((g) => {
      const anchor = names.get(g.anchorId);
      let actions = '';
      if (g.status === 'pending') {
        actions = incoming
          ? button('preview', '选择授权资料', 'Check', 'primary', g.id) + button('decline', '婉拒', '', 'light', g.id)
          : button('withdraw', '撤回申请', '', 'light', g.id);
      } else if (g.status === 'active') {
        actions = (incoming ? button('preview', '调整名单', 'Pencil', 'light', g.id) : '') +
          button('revoke', '撤销授权', '', 'light', g.id);
      }
      return `<article class="circle-entry">
        <div class="between wrap"><strong>${h(g.otherName)}</strong>${status(g)}</div>
        <small>对接码 ${h(g.otherCode)} · ${date(g.createdAt)} 申请</small>
        ${anchor ? `<small>关联档案 · ${h(anchor)}</small>` : ''}
        <p>${h(g.purpose)}</p>
        ${g.status === 'active' ? `<p>当前可见 ${h(g.count)} 张 · 至 ${date(g.expiresAt)}</p>` : ''}
        ${g.sharedNames?.length ? `<details><summary>查看已授权名单</summary>
          <p>${h(g.sharedNames.join('、'))}</p></details>` : ''}
        <div class="row wrap">${actions}</div></article>`;
    }).join('');
  }
  return `<p class="note">公开名称由用户填写。请先通过可信渠道核对对接码与对方身份，再选择授权资料。</p>
    <div class="circle-lists">${section('收到的申请', list(state.incoming, true))}${section('我的申请', list(state.outgoing, false))}</div>`;
}

function introductions(state) {
  const list = (direction) => state.introductions.filter((x) => x.direction === direction).map((x) =>
    `<article class="circle-entry"><div class="between wrap"><strong>${h(x.cardName)}</strong>${status(x)}</div>
      <small>${direction === 'incoming' ? '来自' : '委托'} ${h(x.otherName)} · ${date(x.createdAt)}</small>
      <p>${h(x.reason)}</p>${x.reply ? `<p class="circle-quote">回复 · ${h(x.reply)}</p>` : ''}
      ${direction === 'incoming' && x.status === 'pending' ? `<div class="row wrap">
        ${button('reply', '愿意引荐', 'Handshake', 'primary', x.id, 'accept')}
        ${button('reply', '婉拒', '', 'light', x.id, 'decline')}</div>` : ''}</article>`,
  ).join('');
  return `<p class="note">仅在站内沟通引荐意向。愿意引荐后，仍需征得当事人同意才能交换联系方式。</p>
    <div class="circle-lists">${section('收到的引荐请求', list('incoming'))}${section('我发起的请求', list('outgoing'))}</div>`;
}

export function createCircles({ request, modal, panel, toast, getData, refresh, navigate, isCurrent }) {
  function render(root, state, tab) {
    const pending = state.incoming.filter((x) => x.status === 'pending').length;
    const requests = state.introductions.filter((x) => x.direction === 'incoming' && x.status === 'pending').length;
    const tabs = [['', '二级人脉'], ['matches', '供需匹配'], ['manage', '授权管理', pending], ['introductions', '站内引荐', requests]];
    root.innerHTML = `${identity(state.profile)}<div class="tabs circle-tabs">
      ${tabs.map(([id, label, count]) =>
        button('tab', label + (count ? ' ' + count : ''), '', id === tab ? 'chosen' : '', id)).join('')}
      </div><div class="circle-body"></div>`;
    const body = root.querySelector('.circle-body');
    if (tab === 'manage') body.innerHTML = management(state, getData());
    else if (tab === 'introductions') body.innerHTML = introductions(state);
    else directory(body, state, getData(), tab === 'matches');
  }

  function confirm(state, title, content, submit, payload, success, wide = false) {
    modal(title, `<div class="circle-form">${content}</div><div class="actions">
      ${button('cancel', '取消', '', '')}<button type="submit" class="primary">${submit}</button></div>`,
    async (form) => {
      if (form.dataset.busy) return;
      if (!isCurrent(state)) throw Error('页面已更新，请关闭并重新操作。');
      const values = new FormData(form);
      const read = (name) => String(values.get(name) || '').trim();
      const body = payload(read, values);
      form.dataset.busy = 'true';
      try {
        await request('circles', body);
      } finally {
        delete form.dataset.busy;
      }
      if (!isCurrent(state)) return;
      if (form.isConnected && panel.open) panel.close();
      toast(success);
      await refresh();
    }, wide);
  }

  function apply(state, anchorId) {
    const eligible = circleCards(getData());
    if (anchorId && !eligible.some((p) => p.id === anchorId))
      throw Error('这个档案暂不能对接，请先检查名称和联系授权。');
    const choices = eligible.map((p) => option(p.id, summarize([p.name, p.organization]), p.id === anchorId)).join('');
    confirm(state, '申请授权', `
      ${state.profile ? `<p>你将以 <b>${h(state.profile.name)}</b> 的名义申请。</p>` : nameField}
      <label>对方的对接码<input name="code" required autocomplete="off" autocapitalize="none" spellcheck="false"
        placeholder="粘贴对方提供的 24 位对接码"></label>
      <label>关联我的档案（仅自己可见）<select name="anchorId">${option('', '不关联')}${choices}</select></label>
      ${textField('purpose', '申请用途', '希望对方授权哪些资料？准备用于什么业务？')}
      <small>对方将看到你的公开名称、对接码和申请用途。请勿在说明中填写私密信息。</small>`,
    '发送站内申请', (read) => {
      const code = read('code').toLowerCase();
      if (!/^[a-f0-9]{24}$/.test(code)) throw Error('请填写完整的 24 位对接码。');
      if (code === state.profile?.code) throw Error('请填写对方的对接码。');
      return {
        action: 'apply', code, purpose: read('purpose'), anchorId: read('anchorId'),
        ...(!state.profile && { name: read('name') }),
      };
    }, '已发送申请，可在授权管理中查看进度');
  }

  async function preview(state, grant) {
    const editing = grant.status === 'active';
    modal('选择授权资料', '<p class="circle-loading">正在准备可授权摘要…</p>');
    const loading = panel.querySelector('.circle-loading');
    const current = () => isCurrent(state) && panel.open && loading.isConnected;
    let preview;
    try {
      preview = await request('circles', { action: editing ? 'edit-preview' : 'preview', id: grant.id });
    } catch (error) {
      if (current()) loading.textContent = error.message;
      return;
    }
    if (!current()) return;
    const { cards, revision, selected } = preview;
    if (!cards.length) {
      loading.textContent = '目前没有符合条件的联系人或公司可供授权。';
      return;
    }
    confirm(state, editing ? '调整授权名单' : '选择授权资料', `
      <div class="circle-quote"><strong>${h(grant.otherName)}</strong> · 对接码 ${h(grant.otherCode)}
        <p>${h(grant.purpose)}</p></div>
      <small>请先核对对接码与对方身份，并确认有权分享。对方只能查看勾选的摘要，不能转授权。请检查摘要内是否含有敏感信息，资料变化后需重新授权。</small>
      <input type="search" aria-label="搜索可授权资料" placeholder="搜索姓名、机构、行业或供需" autocomplete="off">
      <div class="between wrap"><label class="circle-check"><input type="checkbox" id="circle-all">全选当前结果</label>
        <output aria-live="polite"></output></div>
      <div class="circle-picks">${cards.map((card) =>
        `<label class="circle-check"><input type="checkbox" name="ids" value="${h(card.id)}" ${selected.includes(card.id) ? 'checked' : ''}>${summary(card)}</label>`).join('')}
        <p hidden>没有符合条件的档案</p></div>
      ${editing ? `<p>授权到期日仍为 ${date(grant.expiresAt)}。取消勾选后，对方将看不到该档案和相关引荐。如需移除全部档案，请撤销授权。</p>`
        : `<label>授权期限<select name="days">${[30, 90, 180].map((d) => option(d, d + ' 天')).join('')}</select></label>`}`,
    '确认授权', (read, values) => {
      const ids = values.getAll('ids');
      if (!ids.length || ids.length > 200) throw Error('请选择 1 至 200 张资料卡。');
      if (editing) return { action: 'adjust', id: grant.id, ids, revision };
      return { action: 'approve', id: grant.id, ids, days: Number(read('days')), revision };
    }, '授权已生效', true);
    const form = panel.querySelector('form');
    const query = form.querySelector('[type=search]');
    const all = form.querySelector('#circle-all');
    const boxes = Array.from(form.querySelectorAll('[name=ids]'));
    const labels = boxes.map((box) => norm(box.parentElement.textContent));
    query.onkeydown = (event) => {
      if (event.key === 'Enter') event.preventDefault();
    };
    function update() {
      const selected = boxes.filter((box) => box.checked).length;
      const visible = boxes.filter((box) => !box.parentElement.hidden);
      const checked = visible.filter((box) => box.checked).length;
      all.checked = !!visible.length && checked === visible.length;
      all.indeterminate = checked > 0 && !all.checked;
      all.disabled = !visible.length || selected + visible.length - checked > 200;
      form.querySelector('.circle-picks p').hidden = !!visible.length;
      form.querySelector('output').textContent = `已选 ${selected} / 200 张${selected > checked ? '（含筛选外 ' + (selected - checked) + ' 张）' : ''}`;
      form.querySelector('[type=submit]').disabled = !selected || selected > 200;
    }
    query.oninput = () => {
      const term = norm(query.value);
      boxes.forEach((box, i) => { box.parentElement.hidden = !labels[i].includes(term); });
      update();
    };
    form.onchange = (event) => {
      if (event.target === all) {
        for (const box of boxes) if (!box.parentElement.hidden) box.checked = all.checked;
      }
      update();
    };
    update();
  }

  async function action(act, id, table, state) {
    if (act === 'circle-cancel') return panel.close();
    if (act === 'circle-refresh') return refresh();
    if (act === 'circle-tab') return navigate(id);
    if (!isCurrent(state)) return;
    if (act === 'circle-copy') {
      const input = document.querySelector('#circle-code');
      input.select();
      try {
        await navigator.clipboard.writeText(input.value);
        if (isCurrent(state)) toast('已复制对接码，请私下交给已核实身份的人');
      } catch {
        if (isCurrent(state)) toast('请手动复制选中的对接码');
      }
    }
    if (act === 'circle-profile')
      return confirm(state, '生成对接码', `${nameField}<p>可把对接码私下交给熟人。收到申请后，你再逐条选择可查看的资料。</p>`,
        '确认生成', (read) => ({ action: 'profile', name: read('name') }), '已生成对接码');
    if (act === 'circle-apply') return apply(state);
    const grant = [...state.incoming, ...state.outgoing].find((g) => g.id === id);
    if (act === 'circle-preview' && grant) return preview(state, grant);
    const decisions = {
      'circle-revoke': ['撤销授权', '撤销后相关摘要与引荐记录将不再显示。'],
      'circle-decline': ['婉拒申请', '本次申请将被关闭，不会共享任何资料。'],
      'circle-withdraw': ['撤回申请', '对方将无法再批准本次申请。'],
    };
    if (grant && decisions[act]) {
      const [title, explanation] = decisions[act];
      return confirm(state, title, `<strong>${h(grant.otherName)}</strong><p>${h(grant.purpose)}</p><small>${explanation}</small>`,
        '确认' + title, () => ({ action: act.slice(7), id }), '操作已完成');
    }
    if (act === 'circle-introduce') {
      const card = state.cards.find((c) => c.id === id);
      const via = state.outgoing.find((g) => g.id === card?.grantId);
      if (!card || !via) throw Error('授权资料已变化，请刷新。');
      return confirm(state, '请求引荐', `
        <p>请 <b>${h(via.otherName)}</b> 协助引荐 <b>${h(card.name)}</b>。</p>
        ${textField('reason', '引荐原因', '说明合作目标和希望对方协助的事项')}
        <small>每张卡片在本次授权内只能请求一次。信息仅发给授权人，不会自动联系当事人或附上你的档案。</small>`,
      '发送站内请求', (read) => ({ action: 'introduce', grantId: card.grantId, cardId: card.id, reason: read('reason') }),
      '已向授权人请求引荐');
    }
    if (act === 'circle-reply') {
      const item = state.introductions.find((x) => x.id === id && x.direction === 'incoming');
      if (!item) throw Error('引荐请求已变化，请刷新。');
      const accept = table === 'accept';
      return confirm(state, accept ? '愿意引荐' : '婉拒引荐', `
        <p>${h(item.otherName)} 希望你引荐 ${h(item.cardName)}</p>
        <div class="circle-quote">${h(item.reason)}</div>
        ${textField('reply', '给申请人的回复（选填）', '请勿填入未经同意的联系方式', false)}
        <small>仅回复站内请求，不会自动联系当事人。</small>`,
      '确认回复', (read) => ({ action: 'reply', id, accept, reply: read('reply') }), '已回复引荐请求');
    }
  }
  return { render, action, apply };
}
