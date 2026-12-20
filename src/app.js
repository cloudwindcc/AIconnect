import { accountDialog, inviteResult, accountSettings, displayIdentifier } from './accounts.js';
import { createCircles } from './circles.js';
import { escapeHtml as h } from './security/html.js';
import { createBusinessCardScanner } from './business-card.js';
import {
  review,
  labels,
  uid,
  today,
  display,
  active,
  empty,
  money,
  totals,
  cashflow,
  reminders,
  canIntroduce,
  stages,
} from './domain/workspace.js';
import { search, suggestMatches, parseNote, brief } from './domain/assistant.js';
import { signalContext, unitDirectory } from './domain/business.js';
import { graphScene, matchTrace, scenarioTabs, typeTabs, sideLabel } from './business-view.js';
import { fields, field, extract, info, titleFor, bindBusinessFields } from './forms.js';
import { icon, btn, tag, blank, avatar, section, logo, landing } from './ui.js';
import { mountGraph } from './graph.js';
import { mountHomeGraph } from './home-graph.js';
import { assistantView, createAnalyst } from './analysis.js';

const $ = (s) => document.querySelector(s),
  app = $('#app'),
  panel = $('#panel');
const nav = {
  home: ['今日', 'LayoutDashboard'],
  tasks: ['待办与承诺', 'SquareCheckBig'],
  contacts: ['人脉', 'Users'],
  companies: ['企业与组织', 'Building2'],
  graph: ['关系图谱', 'Network'],
  resources: ['资源', 'Layers'],
  needs: ['需求', 'Target'],
  matches: ['匹配建议', 'Sparkles'],
  circles: ['扩展匹配', 'Network'],
  deals: ['商机', 'BriefcaseBusiness'],
  finance: ['收入', 'Wallet'],
  assistant: ['AI 助理', 'MessagesSquare'],
  inquiries: ['合作来询', 'Inbox'],
  settings: ['设置', 'Settings2'],
};
const quick = (t, label = '新增' + titleFor(t), cls = 'primary', id = '') =>
  btn('new', label, 'Plus', cls, id, t);
const go = (t, label = '查看全部') => btn('go', label, 'ChevronRight', 'link reverse', t);
const detailBtn = (t, r, txt) => btn('view', txt || display(r), 'ArrowUpRight', 'link reverse', r.id, t);
const close = () => panel.close();
const analyst = createAnalyst({ request, modal, editor, panel, revision: () => snapshot.revision });
let key = '',
  account = null,
  expiry,
  snapshot = null,
  data = empty(),
  matches = [],
  units = new Map(),
  scenario = '',
  selectedMatch = '',
  matchType = '',
  page = 'home',
  tab = '',
  query = '',
  saving = false,
  timer,
  session = 0,
  releaseGraph;
let circleState = null, circleRequest = 0, circleTimer, circlePending = 0;
const circles = createCircles({
  request, modal, panel, toast: (message) => toast(message), getData: () => data,
  isCurrent: (state) => !!snapshot && state === circleState,
  refresh: () => page === 'circles' ? loadCircles() : goto('circles', 'manage'),
  navigate: (next) => goto('circles', next),
});

function clearCircles() {
  clearTimeout(circleTimer);
  circleRequest++;
  circleState = null;
}
function circleBadge(count) {
  circlePending = count;
  const button = $('#side [data-id=circles]');
  if (button) {
    button.querySelector('small')?.remove();
    if (count) button.appendChild(document.createElement('small')).textContent = count;
  }
}
async function checkInbox() {
  const current = session;
  try {
    const summary = await request('circles?summary=1');
    if (session === current && page !== 'circles') circleBadge(summary.pending);
  } catch { /* The private workspace remains usable independently of sharing. */ }
}
async function loadCircles(background = false) {
  if (!snapshot || page !== 'circles') return;
  clearTimeout(circleTimer);
  const seq = ++circleRequest, view = $('#view');
  if (!background) view.innerHTML = blank('正在核对授权…');
  try {
    const state = await request('circles');
    if (seq !== circleRequest || !view.isConnected) return;
    if (!background || JSON.stringify(state) !== JSON.stringify(circleState)) {
      if (background && panel.open) {
        close();
        toast('授权状态已变化，请核对后再操作。');
      }
      circleState = state;
      circleBadge(state.incoming.filter((g) => g.status === 'pending').length);
      circles.render(view, state, tab);
    }
    circleTimer = setTimeout(() => loadCircles(true), 30000);
  } catch {
    if (seq !== circleRequest || !view.isConnected) return;
    clearCircles();
    close();
    view.innerHTML = section('暂时无法核对授权', '<p>为保护授权资料，已隐藏二级人脉。</p>' +
      btn('go', '重新加载', 'RefreshCw', 'light', 'circles'));
  }
}
const current = () => [...data.contacts, ...data.companies];
const by = (t, id) => data[t]?.find((r) => r.id === id);
const party = (id) => current().find((r) => r.id === id);
const name = (id) =>
  display(
    party(id) ||
      Object.values(data)
        .flat()
        .find((r) => r.id === id),
  ) || '未关联';
const authHeaders = () => (key ? { Authorization: 'Bearer ' + key } : {});
const toast = (s) => {
  const n = $('#toast');
  n.textContent = s;
  n.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => (n.hidden = true), 4000);
};
const warn = (s) => {
  if (panel.open && $('#error')) $('#error').textContent = s;
  else toast(s);
};
const link = (table, r, record) => ({ table, record: { ...r, ...record, id: r.id || uid() } });
const tabs = (choices, selected) =>
  `<div class="tabs">${choices.map(([val, l]) => btn('tab', l, '', val === selected ? 'chosen' : '', val)).join('')}</div>`;
function modal(title, html, submit, wide = false) {
  panel.className = wide ? 'broad' : '';
  panel.innerHTML = `<div class="boxhead"><h2>${h(title)}</h2>${btn('close', '关闭', 'X', 'solo')}</div><form id="edit"><div class="modalbody">${html}<div id="error" role="alert"></div></div></form>`;
  panel.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    if (!submit || saving) return;
    const form = e.target, b = e.submitter;
    const started = session;
    if (b) b.disabled = true;
    try {
      await submit(form, b);
    } catch (e) {
      if (started === session && form.isConnected && panel.open) warn(e.message);
    } finally {
      if (b) b.disabled = false;
    }
  };
  if (!panel.open) panel.showModal();
  panel.scrollTop = 0;
}
const submit = (label = '保存') =>
  `<div class="actions">${btn('close', '取消')}<button type="submit" class="primary">${h(label)}</button></div>`;
async function request(path, body, signal, token) {
  const started = session;
  const timeout = AbortSignal.timeout(path === 'analysis' ? 46000 : 25000);
  const res = await fetch('/api/' + path, {
    method: body ? 'POST' : 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : authHeaders()),
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  const result = await res.json().catch(() => null);
  if (res.status === 401 && !token && started === session && snapshot) {
    expired();
    throw Error('请重新登录。');
  }
  if (!res.ok || !result)
    throw Error(
      res.status === 401 && path === 'workspace' && !token?.startsWith('hub1_')
        ? '无法解锁，请确认工作空间密钥。'
        : result?.error || '服务暂时无法连接，请稍后重试。',
    );
  return result;
}
function update(state) {
  if (!state?.data?.contacts || !Number.isInteger(state.revision)) throw Error('无法识别服务返回的数据。');
  snapshot = state;
  data = active(state.data);
  units = unitDirectory(data);
  matches = suggestMatches(data).sort(
    (a, b) => Number(a.restricted) - Number(b.restricted) || b.score - a.score,
  );
}
async function save(changes, message = '已保存') {
  if (!changes.length || saving) throw Error('没有可提交的变更，或正在保存。');
  saving = true;
  const started = session;
  try {
    const result = await request('workspace', { revision: snapshot.revision, changes });
    if (started !== session) return;
    update(result);
    close();
    render();
    toast(message);
  } finally {
    if (started === session) saving = false;
  }
}
function revoke(token) {
  // A tab owns its own session. Never persist or share it between tabs.
  if (!token?.startsWith('hub1_')) return;
  fetch('/api/account', {
    method: 'POST', keepalive: true, cache: 'no-store', redirect: 'error',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'logout' }),
  }).catch(() => {}); // Expiration is also checked on the server.
}
function expired() {
  lock();
  toast('登录已过期，请重新登录。');
}
function lock() {
  clearCircles();
  circlePending = 0;
  revoke(key);
  account = null;
  clearTimeout(expiry);
  clearTimeout(timer);
  $('#toast').hidden = true;
  $('#toast').textContent = '';
  saving = false;
  analyst.cancel(true);
  releaseGraph?.();
  releaseGraph = null;
  session++;
  key = '';
  snapshot = null;
  data = empty();
  matches = [];
  units = new Map();
  scenario = selectedMatch = matchType = '';
  page = 'home';
  tab = '';
  query = '';
  close();
  panel.innerHTML = '';
  scanner.close();
  app.innerHTML = landing();
  document.title = '3HK Hub · 人脉与商务协作';
}
function login(mode = 'login') {
  accountDialog(mode, modal, async (form) => {
    const started = session;
    const current = () => form.isConnected && panel.open && session === started;
    const payload = Object.fromEntries(new FormData(form));
    if (mode === 'invite' || mode === 'bind-owner') {
      const result = await request('account', { action: mode, ...payload });
      if (!current()) return;
      form.reset();
      if (mode === 'invite') {
        modal('邀请已生成', inviteResult(result));
        panel.className = 'key-dialog';
        $('#invite-code').select();
      } else {
        ownerEvents?.postMessage('reset');
        close();
        toast('绑定成功。下次可用该账号和密码登录原空间。');
      }
      return;
    }
    let token, info;
    if (mode === 'key-login') {
      token = payload.key.trim();
      if (!/^[!-~]{32,512}$/.test(token) || token.startsWith('hub1_'))
        throw Error('请输入完整的工作空间密钥。');
    } else {
      const result = await request('account', { action: mode, ...payload });
      token = result.token;
      if (!/^hub1_[0-9a-f]{64}$/.test(token)) throw Error('无法确认登录状态。');
      info = { identifier: result.identifier, owner: result.owner, expires: result.expires };
    }
    if (!current()) return revoke(token);
    form.reset();
    try {
      const state = await request('workspace', undefined, undefined, token);
      if (!current()) return revoke(token);
      update(state);
    } catch (error) {
      revoke(token);
      throw error;
    }
    key = token;
    account = info || null;
    session++;
    if (account) expiry = setTimeout(expired, Math.max(0, account.expires * 1000 - Date.now()));
    close();
    panel.innerHTML = '';
    render();
    checkInbox();
  });
  panel.className = 'key-dialog';
  panel.querySelector('input')?.focus();
}
function inquiry(kind) {
  const specs = [
    'kind:合作类型:提交需求|提供资源|申请合作!',
    'name:称呼:text!',
    'contact:邮箱或电话:text!',
    'notes:简述业务方向与合作目标:area!',
  ];
  modal(
    kind,
    `<p>仅用于本次合作沟通。请勿提交第三方的联系方式或未公开资料。</p><div class="gridform">${specs.map((s) => field(s, { kind }, data)).join('')}</div>${submit('提交')}`,
    async (f) => {
      await request('inquiry', extract(f, specs));
      close();
      toast('已提交，感谢你的信任。');
    },
  );
}
function goto(target, v = '', focus) {
  close();
  const keepScene = target === 'graph' && page === 'home';
  scenario = focus?.scenario || (keepScene ? scenario : '');
  selectedMatch = focus?.id || (keepScene ? selectedMatch : '');
  matchType = '';
  page = target;
  tab = v;
  query = '';
  render();
  window.scrollTo(0, 0);
}
const pending = () =>
  data.tasks
    .filter((t) => t.status !== '完成')
    .sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
const live = () => data.deals.filter((d) => !['已结项', '暂停', '未成交'].includes(d.stage));
function render() {
  clearCircles();
  analyst.cancel(true);
  releaseGraph?.();
  releaseGraph = null;
  const button = (k) => {
    const n =
      k === 'tasks'
        ? pending().length
        : k === 'circles' ? circlePending
        : k === 'inquiries'
          ? data.inquiries.filter((x) => x.status === '待审核').length
          : 0;
    return `<button class="nav ${page === k ? 'selected' : ''}" data-act="go" data-id="${k}">${icon(nav[k][1], 19)}<span>${nav[k][0]}</span>${n ? `<small>${n}</small>` : ''}</button>`;
  };
  const items = Object.keys(nav)
    .filter((k) => k !== 'inquiries' || !account || account.owner || data.inquiries.length)
    .map((k) => (['contacts', 'resources', 'assistant'].includes(k) ? '<hr>' : '') + button(k))
    .join('');
  const date = new Date().toLocaleDateString('zh-CN', {
    month: 'long',
    day: 'numeric',
    weekday: 'long',
    timeZone: 'Asia/Hong_Kong',
  });
  document.title = nav[page][0] + ' · 3HK Hub';
  const accountLabel = h(displayIdentifier(account?.identifier) || '原空间 · 密钥登录');
  app.innerHTML = `<div class="workspace"><aside id="side">${logo}<nav>${items}</nav><div class="account">${icon('ShieldCheck')}<div><b title="${accountLabel}">${accountLabel}</b><small>${location.hostname === '127.0.0.1' ? '本机数据库' : '云端数据库'} · ${account && !account.owner ? '个人空间' : '原空间'}</small></div>${btn('lock', '锁定', 'LockKeyhole', 'solo')}</div></aside>
 <div class="scrim" data-act="menu"></div><main class="main"><header class="top">${btn('menu', '菜单', 'Menu', 'solo mobile')}<span class="crumb">工作空间　 /　 <b>${nav[page][0]}</b></span>
 <div class="tools">${btn('search', '搜索人脉与业务', 'Search', 'searchbar')}${btn('refresh', '刷新', 'RefreshCw', 'solo desktop')}${btn('scan', '名片扫描', 'ScanLine', 'light scan')}${btn('quick', '快速记录', 'Plus', 'primary')}</div></header>
 <div class="content"><div class="heading"><div><div class="kicker">${page === 'home' ? date : '3HK HUB　 /　 ' + h(nav[page][0])}</div>
 <h1>${page === 'home' ? '今日工作台' : nav[page][0]}</h1></div><div class="row">${headActions()}</div></div><div id="view"></div></div></main>
 <div class="bottom">${button('home')}${button('contacts')}${btn('quick', '快速记录', 'Plus', 'solo primary')}${button('deals')}${button('assistant')}</div></div>`;
  renderView();
}
function headActions() {
  if (page === 'matches') return btn('extended', '扩展匹配', 'Network', 'light') +
    btn('priority-ai', 'AI 排优先级', 'Sparkles', 'primary');
  if (['contacts', 'companies', 'needs', 'resources', 'tasks', 'deals'].includes(page)) return quick(page);
  if (page === 'finance') return quick('engagements') + quick('payments', '登记收款', 'light');
  if (page === 'graph') return quick('relationships') + quick('affiliations', '新增任职', 'light') +
    btn('go', '二级人脉', 'Network', 'light', 'circles');
  if (page === 'home')
    return (
      btn('review', '经营复盘', 'TrendingUp', 'light') +
      btn('priority-ai', 'AI 排优先级', 'Sparkles', 'primary')
    );
  return '';
}
function renderView() {
  const view = $('#view');
  if (page === 'circles') return loadCircles();
  releaseGraph?.();
  releaseGraph = null;
  const scene = page === 'graph' || page === 'home' ? graphScene(data, matches, scenario, selectedMatch) : null;
  if (page === 'graph') return (releaseGraph = mountGraph(view, data, matches, details, scene));
  if (page === 'home') {
    view.innerHTML = home();
    releaseGraph = mountHomeGraph(view.querySelector('.home-graph'), data, matches, details, scene);
  } else if (page === 'settings') view.innerHTML = settings();
  else if (page === 'assistant') {
    view.innerHTML = assistantView(query, answers(query));
    $('#question-form').onsubmit = (e) => {
      e.preventDefault();
      analyst.ask();
    };
    $('#context').onchange = analyst.resetQuestion;
  } else if (page === 'matches') view.innerHTML = opportunities();
  else if (page === 'finance') view.innerHTML = finance();
  else view.innerHTML = directory();
}
function taskRow(r) {
  const done = r.status === '完成',
    late = !done && r.due && r.due < today();
  return `<div class="line task">${btn('toggle', done ? '重新打开' : '标记完成', done ? 'CircleCheck' : 'Circle', 'solo check', r.id)}<button class="linebody ${done ? 'done' : ''}" data-act="view" data-id="${h(r.id)}" data-table="tasks"><strong>${h(r.title)}</strong><small>${h([r.ownerId && name(r.ownerId), r.dealId && name(r.dealId), r.promise && '承诺'].filter(Boolean).join(' · '))}</small></button>${tag(done ? '完成' : r.due || '未排期', late ? 'red' : r.due === today() ? 'gold' : '')}</div>`;
}
function matchCard(m, compact = false) {
  const n = by('needs', m.needId),
    r = by('resources', m.resourceId);
  return `<article class="match ${compact ? 'line' : 'box'}"><div class="row between"><b>${h(m.scenario)} · ${h(m.matchType)}</b>${tag(m.restricted ? '需合规复核' : '待核实', m.restricted ? 'gold' : 'mint')}</div>
 <div class="match-parties">${h(sideLabel(data, n))} ${icon('ArrowRight', 14)} ${h(sideLabel(data, r))}</div>
 <p>${h(display(n))} · ${h(display(r))}</p>
 ${compact ? '' : `<small>${h(m.reasons.join(' · '))}</small><p>${h(m.nextStep)}</p>`}
 <div class="row between"><span class="score">匹配分 ${h(m.score)} / 100</span>${btn('match', '查看依据', 'ChevronRight', 'link reverse', m.id)}</div></article>`;
}
function home() {
  const list = pending(),
    rem = reminders(data),
    balance = cashflow(data, today().slice(0, 7)),
    todayDue = list.filter((x) => x.due && x.due <= today()).length;
  const stats = [
    ['tasks', '待办事项', list.length, 'SquareCheckBig', todayDue + ' 项今天到期或逾期'],
    [
      'contacts',
      '人脉档案',
      data.contacts.length,
      'Users',
      data.contacts.filter((x) => x.advisor).length + ' 位顾问 · ' + data.companies.length + ' 家公司',
    ],
    [
      'deals',
      '推进中项目',
      live().length,
      'BriefcaseBusiness',
      data.needs.length + ' 项需求 · ' + data.resources.length + ' 项资源',
    ],
    [
      'finance',
      '本月净回款',
      totals(balance, 'period'),
      'Wallet',
      Object.keys(balance).length ? '已扣除本月退款' : '尚无收费委托',
    ],
  ];
  return `<section class="home-graph" aria-label="关系图谱"></section><div class="stats">${stats.map(([id, k, n, g, s]) => `<button data-act="go" data-id="${id}" class="stat box"><span>${k}${icon(g, 20)}</span><strong>${h(n)}</strong><small>${h(s)}</small></button>`).join('')}</div>
 <div class="columns"><div>${section('优先行动', list.slice(0, 5).map(taskRow).join('') || blank('暂时没有待办事项'), go('tasks'))}
 ${section(
   '关系维护',
   rem
     .slice(0, 4)
     .map(
       (r) =>
         `<div class="line">${avatar(name(r.ownerId))}<div class="linebody">${detailBtn('contacts', party(r.ownerId))}<small>上次互动 · ${h(r.last)}</small></div>${tag(r.due)}</div>`,
     )
     .join('') ||
     `<p class="note">暂无到期回访。在联系人档案中设置认识日期与回访间隔，记录会面后会自动更新提醒。</p>`,
   go('contacts', '管理人脉'),
 )}
 ${section(
   '最近的需求',
   data.needs
     .slice(-4)
     .reverse()
     .map((x) => item('needs', x))
     .join(''),
   go('needs'),
 )}</div>
 <div> ${section(
   scenario ? scenario + ' · 候选匹配' : '推荐匹配',
   matches.filter((m) => !scenario || m.scenario === scenario)
     .slice(0, 3)
     .map((m) => matchCard(m, true))
     .join('') || blank('暂无合适的匹配'),
   scenario ? btn('scene-list', '查看本场景', 'ArrowUpRight', 'link reverse', scenario) : go('matches', '查看 ' + matches.length + ' 条'),
 )}</div></div>`;
}

function item(t, r) {
  if (!r) return '';
  if (t === 'tasks') return taskRow(r);
  const title =
    r.name || r.alias || r.title || r.organization || r.kind || (t === 'introductions' ? '商务引荐' : r.id);
  const partyRecord = ['companies', 'contacts'].includes(t);
  const subtitle = {
    contacts: [r.organization, r.title, r.regions?.join('、'), r.member && '会员' + (r.memberNo ? ' ' + r.memberNo : '')],
    companies: [r.shortName, r.city || r.region, r.industry, r.businessUnits?.join('、'), r.mainBusiness],
    affiliations: [
      r.contactId && name(r.contactId),
      r.organization || name(r.companyId),
      r.current === false ? '曾任' : '',
    ],
    relationships: [name(r.fromId), name(r.toId)],
    introductions: [name(r.fromId), name(r.toId), r.scope],
    interactions: [name(r.ownerId), r.date, r.notes],
    inquiries: [r.kind, r.notes],
  }[t] || [
    r.ownerId && name(r.ownerId),
    r.businessUnit, r.scenario, r.matchType,
    r.engagementId && name(r.engagementId),
    r.dealId && name(r.dealId),
    r.payer,
    r.date,
    r.due,
    r.tags?.join('、'),
    r.nextStep,
  ];
  const status =
    t === 'contacts'
      ? r.noContact
        ? '暂停联系'
        : r.advisor
          ? '顾问'
          : r.group
      : t === 'introductions' && !canIntroduce(r, current())
        ? '授权未生效'
        : r.possibleDuplicateId
          ? '疑似重复'
          : r.status || r.stage;
  return `<button class="line record" data-act="view" data-id="${h(r.id)}" data-table="${t}">${partyRecord ? avatar(title, t === 'companies') : ''}<div class="linebody"><strong>${h(title)}</strong><small>${h(subtitle.filter(Boolean).join(' · '))}</small></div>
 ${r.amount != null ? `<b class="amount">${h(money(r.amount, r.currency))}</b>` : ''}${tag(status, status === '待核实' || r.possibleDuplicateId ? 'gold' : status === '已确认' || r.advisor ? 'mint' : '')}${icon('ChevronRight', 15)}</button>`;
}
function directory() {
  const filters = {
    contacts: [
      ['', '全部'],
      ['members', '会员'],
      ['advisors', '顾问'],
      ['affiliations', '任职'],
      ['interactions', '互动记录'],
      ['relationships', '关系'],
    ],
    tasks: [
      ['', '待处理'],
      ['promise', '承诺'],
      ['done', '已完成'],
    ],
    deals: [
      ['', '项目看板'],
      ['introductions', '引荐'],
      ['list', '全部项目'],
    ],
    needs: [
      ['', '全部'],
      ['pending', '待核实'],
      ['valid', '已确认'],
    ],
    resources: [
      ['', '全部'],
      ['pending', '待核实'],
      ['valid', '已确认'],
    ],
  }[page];
  const t = Object.hasOwn(labels, tab) ? tab : page;
  let rows = data[t] || [];
  if (tab === 'advisors') rows = rows.filter((r) => r.advisor);
  if (tab === 'members') rows = rows.filter((r) => r.member === true);
  if (page === 'tasks')
    rows =
      tab === 'done' ? rows.filter((r) => r.status === '完成') : pending().filter((r) => !tab || r.promise);
  if (['pending', 'valid'].includes(tab))
    rows = rows.filter((r) => r.status === (tab === 'pending' ? '待核实' : '已确认'));
  if (t === 'interactions') rows = [...rows].sort((a, b) => b.date?.localeCompare(a.date));
  const sub = filters
    ? `<div class="between row">${tabs(filters, tab)}${page !== t ? quick(t, '添加' + labels[t], 'light') : ''}</div>`
    : '';
  if (page === 'deals' && !tab)
    return (
      sub +
      `<div class="board">${stages
        .map(
          (stage) =>
            `<section><h3>${stage} ${tag(String(rows.filter((r) => r.stage === stage).length))}</h3>${
              rows
                .filter((r) => r.stage === stage)
                .map((r) => item(t, r))
                .join('') || '<small>暂无项目</small>'
            }</section>`,
        )
        .join('')}</div>`
    );
  return (
    sub +
    `<section class="box"><div class="boxhead"><h3>${h(tab === 'advisors' ? '顾问' : tab === 'members' ? '会员' : labels[t])} <small id="count">${rows.length}</small></h3><input type="search" id="filter" placeholder="筛选当前列表" aria-label="筛选当前列表"></div><div id="records">${rows.map((x) => item(t, x)).join('') || blank()}</div></section>`
  );
}
function opportunities() {
  const suggestions = matches.filter((m) =>
    (!scenario || m.scenario === scenario) && (!matchType || m.matchType === matchType) &&
    (tab === 'regulated' ? m.restricted : tab === 'general' ? !m.restricted : true)
  );
  return (
    (tab === 'ignored' ? '' : scenarioTabs(matches, scenario, true) + typeTabs(matchType)) +
    tabs(
      [
        ['', '全部'],
        ['general', '一般合作'],
        ['regulated', '需合规复核'],
        ['ignored', '已忽略'],
      ],
      tab,
    ) +
    `<p class="note">匹配分反映已有证据的覆盖程度。先核实需求和资源，再决定是否立项。</p>` +
    (tab === 'ignored'
      ? section(
          '已忽略',
          data.matches
            .filter((m) => m.status === '忽略')
            .map(
              (m) =>
                `<div class="line"><div class="linebody">${h(name(m.needId))} → ${h(name(m.resourceId))}</div>${btn('unignore', '恢复', 'RefreshCw', 'light', m.id)}</div>`,
            )
            .join(''),
        )
      : suggestions.length
        ? `<div class="cards">${suggestions.map((m) => matchCard(m)).join('')}</div>`
        : blank('暂无符合条件的匹配') +
          (scenario && scenario !== '待确认' ? btn('scene-new', '新增需求', 'Plus', 'primary', scenario, 'needs') + btn('scene-new', '新增资源', 'Plus', 'light', scenario, 'resources') : ''))
  );
}
function finance() {
  const rows = cashflow(data, today().slice(0, 7)),
    type = tab || 'engagements';
  return (
    `<div class="balances">${
      Object.entries(rows)
        .map(
          ([currency, x]) =>
            `<section class="box"><div class="boxhead"><h3>${h(currency)} · 项目收支</h3></div><div class="figures">${[
              ['约定服务费', 'signed'],
              ['验收后待收', 'due'],
              ['已逾期', 'overdue'],
              ['累计回款', 'received'],
              ['退款', 'refund'],
              ['分成及成本', 'cost'],
              ['实际贡献', 'contribution'],
              ['本月净回款', 'period'],
            ]
              .map(([k, id]) => `<div><small>${k}</small><b>${x[id].toLocaleString('zh-CN')}</b></div>`)
              .join('')}</div></section>`,
        )
        .join('') || blank('项目确认收费后，建立委托并分笔记录交付与收支。')
    }</div>` +
    tabs(
      [
        ['', '收费委托'],
        ['milestones', '交付节点'],
        ['payments', '回款与退款'],
        ['costs', '成本与分成'],
      ],
      tab,
    ) +
    section(titleFor(type), data[type].map((x) => item(type, x)).join(''), quick(type, '新增记录', 'light'))
  );
}
function settings() {
  const archived = Object.entries(snapshot.data).flatMap(([t, a]) =>
    a
      .filter((r) => r.archived)
      .map(
        (r) =>
          `<div class="line"><span class="linebody">${labels[t]} · ${h(display(r))}</span>${btn('recover', '恢复', 'RefreshCw', 'light', r.id, t)}</div>`,
      ),
  );
  return `<div class="columns"><div>${section('私有数据与备份', `<p>完整 JSON 包含原文、联系方式、关系和收支。Excel 用于整理人脉和供需。请将文件保存到受保护的位置。</p><div class="row wrap">${btn('backup', '完整备份', 'Download', 'primary')}${btn('sheet', '导出 Excel', 'Download', 'light')}${btn('restore', '预览导入', 'Upload', 'light')}</div><p class="note">支持 JSON、XLSX。仅在预览后确认写入。不会自动删除现有记录。</p>`)}${section('已归档', archived.join(''))}</div>
 <div>${accountSettings(account)}${section('访问与隐私', `<p>工作空间版本 ${snapshot.revision} · ${location.hostname === '127.0.0.1' ? '本机独立副本' : '云端私有库'}</p><p>输入时本地搜索。点击 AI 分析、会前准备或排优先级时，Cloudflare Workers AI 会处理问题与相关档案的精选业务字段，包括姓名、机构和供需。不会读取私人原文、联系方式字段及收支明细。取消引用人脉库可只分析问题。</p><p>AI 提取会提交所填会面文字，名片识别会提交所选图片。语音输入由设备的语音服务处理。请核对建议，确认保存后才会写入资料。</p>`)}</div></div>`;
}
function answers(q) {
  if (!q.trim()) return blank('输入关键词或问题开始查询');
  const hits = search(data, q);
  return (
    hits
      .slice(0, 40)
      .map(
        (x) =>
          `<div class="result"><small>${h(labels[x.table])}　${h(x.reason)}</small>${item(x.table, x.record)}</div>`,
      )
      .join('') || blank('未找到匹配记录，请尝试更具体的关键词')
  );
}
function unitDetails(id) {
  const u = units.get(id);
  if (!u) return toast('业务板块已变更，请刷新后重试');
  const rows = (table) => section(labels[table], u[table].map((r) => item(table, r)).join('') ||
    blank('还没有记录'), btn('unit-add', '添加', 'Plus', 'link', id, table));
  const relevant = matches.filter((m) => u.needs.some((r) => r.id === m.needId) ||
    u.resources.some((r) => r.id === m.resourceId));
  const people = [...u.contacts].map((key) => by('contacts', key)).filter(Boolean);
  modal(u.name, `<div class="unit-detail">
    <div class="row wrap">${tag('业务板块', 'mint')}${detailBtn('companies', by('companies', u.companyId))}</div>
    <div class="row wrap">${people.map((p) => detailBtn('contacts', p)).join('') || '<small>暂无明确关联本板块的联系人</small>'}
      ${btn('unit-add', '关联任职', 'Plus', 'link', id, 'affiliations')}</div>
    ${rows('needs')}${rows('resources')}
    ${relevant.length ? '<h3>板块候选匹配</h3>' + relevant.map((m) => matchCard(m, true)).join('') : ''}
  </div>`);
}
function details(t, id) {
  if (t === 'units') return unitDetails(id);
  const r = by(t, id);
  if (!r) return toast('该记录不可用或已归档');
  const person = t === 'contacts',
    co = t === 'companies',
    project = t === 'deals',
    fee = t === 'engagements';
  function related(type, records, canAdd = true) {
    if (!records.length && !canAdd) return '';
    return `<div class="related"><div class="boxhead"><h3>${titleFor(type)} · ${records.length}</h3>${canAdd ? quick(type, '添加', 'link', id) : ''}</div>${records.map((x) => item(type, x)).join('')}</div>`;
  }
  const affiliations = data.affiliations.filter((a) => a.companyId === id || a.contactId === id);
  const connected = affiliations
    .map((a) => by(person ? 'companies' : 'contacts', person ? a.companyId : a.contactId))
    .filter(Boolean);
  const title = r.name || r.alias || r.title || r.kind || titleFor(t);
  const unitLinks = person || co ? [...units.values()].filter((u) =>
    co ? u.companyId === id : u.contacts.has(id) || affiliations.some((a) =>
      a.current === true && a.companyId === u.companyId && !a.businessUnit)) : [];
  const relatedSignals = new Set();
  if (person || co) {
    for (const row of [...data.needs, ...data.resources]) {
      const { company, unit } = signalContext(data, row);
      if (row.ownerId === id || company?.id === id || (person && company && affiliations.some((a) =>
        a.current === true && a.companyId === company.id && (!a.businessUnit || !unit || unit === a.businessUnit)))) relatedSignals.add(row);
    }
  }
  const picked = matches.filter((m) => [m.needId, m.resourceId].includes(id) ||
    relatedSignals.has(by('needs', m.needId)) || relatedSignals.has(by('resources', m.resourceId)));
  const body = `<div class="row wrap">${btn('edit', '编辑', 'Pencil', 'light', id, t)}${person || co ? btn('brief', '会前简报', 'Sparkles', 'primary', id, t) + btn('draft', '联系草稿', 'MessageCircle', 'light', id, t) : ''}${project ? btn('report', '项目简报', 'FileText', 'primary', id) : ''}${btn('archive', '归档', 'Archive', 'quiet', id, t)}</div>
 ${(person || co) && !r.noContact && r.cadence !== '暂停' ? `<div class="ai-entry">${btn('profile-ai', 'AI 会前准备', 'Sparkles', 'light', id, t)}<small>用相关档案生成会面建议</small></div>` : ''}
 ${project && r.scenario ? `<div class="row wrap">${tag(r.scenario, 'mint')}${tag(r.matchType)}${h(r.outcome)}</div>` : ''}
 ${r.possibleDuplicateId ? `<p class="note">可能与 ${h(name(r.possibleDuplicateId))} 重复，核实前分开保留。</p>` : ''}
 ${t === 'introductions' ? `<p>${tag(canIntroduce(r, current()) ? '本次授权有效' : '请勿披露联系方式', canIntroduce(r, current()) ? 'mint' : 'gold')}</p>` : ''}
 ${(person || co) && !r.noContact && r.cadence !== '暂停' ? `<div class="ai-entry">${btn('circle-apply', '申请扩展匹配授权', 'Network', 'light', id, t)}<small>对方同意后查看其授权的二级人脉</small></div>` : ''}
 ${person || co ? `<div class="unit-links"><h3>${person ? '关联机构的业务板块' : '业务板块'}</h3>
   ${unitLinks.map((u) => detailBtn('units', u, person ? u.organization + ' · ' + u.name : u.name)).join('')}
   ${co ? btn('edit', '管理板块', 'Layers', 'link', id, t) : unitLinks.length ? '' : quick('affiliations', '补充任职和板块', 'link', id)}
 </div>` : ''}
 <dl>${info(t, r, name)}</dl>${r.cardNotes ? `<p>${h(r.cardNotes)}</p>` : ''}
 ${r.sourceText ? `<details><summary>查看私有原文</summary><p>${h(r.sourceText)}</p></details>` : ''}
 ${connected.length ? related(person ? 'companies' : 'contacts', connected, false) : ''}
 ${
   person || co
     ? related('affiliations', affiliations) +
       related(
         'relationships',
         data.relationships.filter((x) => x.fromId === id || x.toId === id),
       ) +
       ['needs', 'resources', 'deals']
         .map((k) =>
           related(
             k,
             data[k].filter((x) => x.ownerId === id),
           ),
         )
         .join('')
     : ''
 }
 ${
   person || co || project
     ? ['tasks', 'interactions', 'introductions']
         .map((k) =>
           related(
             k,
             data[k]
               .filter((x) => [x.ownerId, x.dealId, x.fromId, x.toId].includes(id))
               .sort((a, b) => (b.date || '').localeCompare(a.date || '')),
           ),
         )
         .join('')
     : ''
 }
 ${
   project
     ? related(
         'engagements',
         data.engagements.filter((e) => e.dealId === id),
       )
     : ''
 }
 ${
   fee
     ? ['milestones', 'payments', 'costs']
         .map((k) =>
           related(
             k,
             data[k].filter((x) => x.engagementId === id),
           ),
         )
         .join('')
     : ''
 }
 ${picked.length ? `<h3>候选匹配</h3>${picked.map((m) => matchCard(m, true)).join('')}` : ''}`;
  modal(title, body);
}
function matchDetail(m) {
  const n = by('needs', m.needId),
    r = by('resources', m.resourceId);
  modal(
    '匹配依据',
    `<div class="row">${tag('匹配分 ' + m.score, 'mint')}${tag(m.restricted ? '需合规复核' : '未立项', 'gold')}</div>
 ${matchTrace(data, m, n, r)}
 <ul>${m.reasons.map((s) => `<li>${h(s)}</li>`).join('')}</ul>
 <h3>可评估的服务</h3><p>${h(m.service)}</p><h3>核实与跟进</h3><p>${h(m.nextStep)}</p>
 <div class="ai-entry">${btn('match-ai', 'AI 商机研判', 'Sparkles', 'light', m.id)}<small>用这组供需分析可行性和风险</small></div>
 <p class="note">双方尚未授权本次引荐。${m.restricted ? '请先核实监管要求和业务资质，当前仅可记录复核任务。' : ''}</p>
 <div class="actions">${btn('ignore', '忽略', '', 'quiet', m.id)}${btn('follow', '创建待办', 'Plus', 'light', m.id)}${m.restricted ? '' : btn('convert', '确认立项', 'BriefcaseBusiness', 'primary', m.id)}</div>`,
  );
}
function report(id) {
  const r = by('deals', id),
    es = data.engagements.filter((e) => e.dealId === id);
  const flows = cashflow({ ...data, engagements: es });
  const notes = [
    display(r),
    name(r.ownerId) + ' · ' + r.stage,
    r.scenario && '场景　' + r.scenario + ' · ' + r.matchType,
    r.outcome && '验证目标　' + r.outcome,
    '下一步　' + (r.nextStep || '待安排'),
    '需求　' + name(r.needId),
    '资源　' + name(r.resourceId),
    '已实现贡献　' + totals(flows, 'contribution'),
    '验收后应收　' + totals(flows, 'due'),
    ...Object.entries(flows).map(([c, v]) =>
      r.hours ? '每小时贡献　' + money(v.contribution / r.hours, c) : '',
    ),
    ...data.tasks.filter((x) => x.dealId === id).map((x) => [x.status, x.title, x.due].join(' · ')),
    ...data.interactions.filter((x) => x.dealId === id).map((x) => [x.date, x.kind, x.notes].join(' · ')),
  ]
    .filter(Boolean)
    .join('\n\n');
  modal('项目简报 · 仅供本人', `<pre>${h(notes)}</pre>${btn('download', '下载简报', 'Download', 'primary')}`);
}

function defaults(t, parent) {
  const deal = by('deals', parent);
  const parties = party(parent);
  const engagement = by('engagements', parent);
  const initial =
    {
      tasks: { status: '待办' },
      interactions: { date: today(), kind: '会面' },
      deals: { stage: stages[0] },
      needs: { status: '待核实' },
      resources: { status: '待核实' },
      contacts: { advisor: tab === 'advisors', member: tab === 'members' },
      introductions: { left: '待确认', right: '待确认', status: '待授权' },
      payments: { kind: '回款', date: today() },
      costs: { kind: '直接成本', date: today() },
      milestones: { status: '未交付' },
      engagements: { date: today() },
    }[t] || {};
  if (deal) {
    initial.dealId = parent;
    if (deal.ownerId) initial.ownerId = deal.ownerId;
  }
  if (parties) initial.ownerId = parent;
  if (t === 'affiliations' && parties) initial[by('companies', parent) ? 'companyId' : 'contactId'] = parent;
  if (['introductions', 'relationships'].includes(t)) initial.fromId = initial.ownerId;
  if (engagement) {
    initial.engagementId = parent;
    initial.currency = engagement.currency;
  }
  return initial;
}
function editor(t, r = {}, extra = []) {
  const specs = fields[t];
  modal(
    (r.id ? '编辑' : '新增') + titleFor(t),
    `<div class="gridform">${specs.map((x) => field(x, r, data)).join('')}</div>${submit()}`,
    async (f) => {
      const values = extract(f, specs);
      if (t === 'companies' && !values.name && !values.shortName && !r.alias)
        throw Error('请填写公司名称或简称');
      if (t === 'affiliations' && !values.organization && !values.companyId)
        throw Error('请填写机构或关联公司');
      if (t === 'introductions' && values.status === '可以安排' && !canIntroduce(values, current()))
        throw Error('需要双方明确同意、可披露范围和有效期限');
      if (t === 'contacts' && values.cadence === '暂停') values.noContact = true;
      if (t === 'tasks') values.completedAt = values.status === '完成' ? r.completedAt || today() : null;
      const existing = t === 'contacts' && !r.id && data.contacts.some((c) => c.name === values.name);
      if (existing && !confirm('已存在同名联系人。确认作为不同的人新增？')) return;
      const change = link(t, r, values);
      if (
        t === 'contacts' &&
        values.organization &&
        r.organization !== values.organization &&
        !data.affiliations.some(
          (x) => x.contactId === change.record.id && x.organization === values.organization,
        )
      )
        extra = [
          ...extra,
          link('affiliations', {
            contactId: change.record.id,
            companyId: data.companies.find((c) => c.name === values.organization)?.id,
            organization: values.organization,
            title: values.title,
            current: true,
          }),
        ];
      await save([change, ...extra]);
    },
    specs.length > 12,
  );
  bindBusinessFields($('#edit'), t, data);
  if (t === 'contacts') {
    const group = panel.querySelector('[name=group]');
    group.onchange = () => {
      const cadence = panel.querySelector('[name=cadence]');
      if (!cadence.value)
        cadence.value =
          { 核心伙伴: '30', 关键连接人: '60', 资源提供方: '60', 行业朋友: '90', 新认识的人: '2' }[
            group.value
          ] || '180';
    };
  }
  const eng = panel.querySelector('[name=engagementId]');
  if (eng) {
    const currency = panel.querySelector('[name=currency]');
    currency.disabled = true;
    eng.onchange = () => (currency.value = by('engagements', eng.value)?.currency || '');
    eng.onchange();
  }
}
function quickNote() {
  modal(
    '快速记录',
    `<label><span>记录一次见面、一个需求或一项承诺</span><textarea name="note" rows="5" required placeholder="今天见了王总，想寻找海外经销商。我答应周五前回复。"></textarea></label>
 <div class="row wrap">${btn('voice', '语音输入', 'Mic', 'light')}${btn('scan', '名片扫描', 'ScanLine', 'light')}</div>
 <p class="note">本地解析不调用模型。选择 AI 提取会将这段文字交由 Cloudflare Workers AI 处理。语音输入由设备提供。</p>
 <div class="actions"><button type="submit" class="light">本地解析</button><button type="submit" name="ai" class="primary">${icon('Sparkles')}AI 提取并核对</button></div>`,
    async (f, submitter) => {
      const note = f.elements.note.value.trim();
      if (!note) throw Error('请先填写会面记录。');
      const useAI = submitter?.name === 'ai';
      const v = useAI ? (await request('analysis', { mode: 'note', question: note })).draft : parseNote(note),
        same = data.contacts.filter((c) => c.name === v.name);
      if (!panel.open || !f.isConnected || !snapshot) return;
      if (f.elements.note.value.trim() !== note) throw Error('记录已修改，请重新提取。');
      const specs = [
        'ownerId:关联已有对象:@party',
        'name:新联系人姓名',
        'organization:机构',
        'region:所在地',
        'city:城市',
        'industry:行业',
        'need:需求',
        'targetRegion:目标市场',
        'budget:需求预算:money',
        'currency:币种:CNY|HKD|USD|EUR|PHP|SGD|AED|PGK',
        'resource:可提供资源',
        'task:我的承诺',
        'due:到期日:date',
        'notes:会面记录:area!',
      ];
      modal(
        '核对后录入',
        `<p>选择已有对象将追加记录。留空则根据姓名或机构创建档案。请核对推断字段。</p><div class="gridform">${specs.map((s) => field(s, { ...v, notes: note, ownerId: same.length === 1 ? same[0].id : '' }, data)).join('')}</div>${submit('确认录入')}`,
        async (form) => {
          const x = extract(form, specs),
            changes = [];
          let ownerId = x.ownerId;
          if (!ownerId) {
            if (
              x.name &&
              data.contacts.some((c) => c.name === x.name) &&
              !confirm('已有同名联系人。确认新建独立档案？')
            )
              return;
            if (!x.name && !x.organization) throw Error('请指定联系人或公司');
            let co = data.companies.find((c) => x.organization && c.name === x.organization);
            if (x.organization && !co) {
              co = { id: uid(), name: x.organization, region: x.region, city: x.city, industry: x.industry };
              changes.push(link('companies', co));
            }
            ownerId = co?.id;
            if (x.name) {
              ownerId = uid();
              changes.push(
                link('contacts', {
                  id: ownerId,
                  name: x.name,
                  organization: x.organization,
                  regions: [x.region, x.city].filter(Boolean),
                  industries: [x.industry].filter(Boolean),
                  metAt: today(),
                  cadence: '2',
                }),
              );
              if (co)
                changes.push(
                  link('affiliations', {
                    contactId: ownerId,
                    organization: x.organization,
                    companyId: co.id,
                    current: true,
                  }),
                );
            }
          }
          changes.push(link('interactions', { ownerId, date: today(), kind: '会面', notes: x.notes }));
          if (x.need)
            changes.push(
              link('needs', {
                ownerId,
                name: x.need,
                status: '待核实',
                amount: x.budget,
                currency: x.currency,
                regions: [x.targetRegion].filter(Boolean),
              }),
            );
          if (x.resource) changes.push(link('resources', { ownerId, name: x.resource, status: '待核实' }));
          if (x.task)
            changes.push(
              link('tasks', { ownerId, title: x.task, due: x.due, promise: true, status: '待办' }),
            );
          await save(changes, '已保存会面与关联记录');
        },
        true,
      );
    },
  );
}
function voice() {
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Speech) return warn('此设备不支持语音识别，请使用系统听写或文字输入。');
  const recognition = new Speech(),
    input = panel.querySelector('[name=note]');
  recognition.lang = 'zh-CN';
  recognition.onresult = (e) => (input.value += e.results[0][0].transcript);
  recognition.onerror = () => warn('无法识别语音，可改用文字输入。');
  const b = panel.querySelector('[data-act=voice]');
  b.disabled = true;
  b.textContent = '正在听…';
  recognition.onend = () => {
    b.disabled = false;
    b.textContent = '语音输入';
  };
  panel.addEventListener('close', () => recognition.abort(), { once: true });
  recognition.start();
}
const normalized = (s) =>
  String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s/g, '');
function knownCompany(d) {
  return d.companyName && data.companies.find((x) => normalized(x.name) === normalized(d.companyName));
}
function knownPerson(d) {
  return (
    d.contactName &&
    data.contacts.find(
      (x) =>
        normalized(x.name) === normalized(d.contactName) &&
        normalized(x.organization) === normalized(d.companyName),
    )
  );
}
const scanner = createBusinessCardScanner({
  canEdit: () => !!snapshot,
  onUnauthorized: expired,
  authHeaders,
  findDuplicate: (d) => (d.recordType === 'company' ? knownCompany(d) : knownPerson(d)),
  onSave: async (d) => {
    const changes = [],
      co = knownCompany(d),
      person = knownPerson(d),
      companyId = d.companyName ? co?.id || uid() : null;
    const contactId = d.contactName ? person?.id || uid() : null;
    function fill(r, values) {
      const result = { ...r };
      for (const [k, v] of Object.entries(values)) if (v && !result[k]) result[k] = v;
      return result;
    }
    const { phone, email, website, address, cardNotes } = d;
    if (companyId)
      changes.push(
        link(
          'companies',
          fill(co, {
            id: companyId,
            name: d.companyName,
            region: d.countryRegion,
            city: d.city,
            industry: d.industry,
            mainBusiness: d.mainBusiness,
            website,
            ...(!contactId ? { phone, email, address, cardNotes } : {}),
          }),
        ),
      );
    if (contactId) {
      const personRow = fill(person, {
        id: contactId,
        name: d.contactName,
        organization: d.companyName,
        title: d.contactTitle,
        advisor: d.recordType === 'advisor',
        phone,
        email,
        website,
        address,
        cardNotes,
        regions: [d.countryRegion, d.city].filter(Boolean),
        industries: [d.industry].filter(Boolean),
      });
      changes.push(link('contacts', personRow));
      if (companyId && !data.affiliations.some((x) => x.companyId === companyId && x.contactId === contactId))
        changes.push(
          link('affiliations', {
            contactId,
            companyId,
            organization: d.companyName,
            title: d.contactTitle,
            current: true,
          }),
        );
    }
    await save(changes, '名片已保存');
  },
});
function download(file, bytes, mime = 'application/json') {
  const anchor = document.createElement('a');
  anchor.href = URL.createObjectURL(new Blob([bytes], { type: mime }));
  anchor.download = file;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}
$('#restore').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file || !snapshot) return;
  const before = snapshot;
  try {
    if (file.size > 8_000_000) throw Error('文件过大，请拆分后再试');
    const { parseImport } = await import('./domain/exchange.js');
    const plan = await parseImport(await file.arrayBuffer(), file.name, before.data);
    if (before !== snapshot) return;
    modal(
      '导入预览',
      `<p>新增 ${plan.added} 条 · 更新 ${plan.updated} 条</p>${plan.warnings.map((x) => `<p class="note">${h(x)}</p>`).join('')}
 <div class="preview">${plan.changes.map((x) => `<div>${h(labels[x.table])}　${h(display(x.record))}</div>`).join('')}</div>${plan.changes.length ? submit('确认导入') : ''}`,
      () => save(plan.changes, '导入完成'),
    );
  } catch (e) {
    if (before === snapshot) toast(e.message);
  }
};
async function action({ act, id, table: t }) {
  if (!snapshot) {
    if (['login', 'key-login', 'activate'].includes(act)) login(act);
    if (act === 'inquiry') inquiry(id);
    if (act === 'close') close();
    return;
  }
  if (act === 'circle-cancel') return close();
  if (act === 'extended') return goto('circles', 'matches');
  if (act === 'circle-apply' && page !== 'circles') {
    const original = panel.querySelector('form'), seq = ++circleRequest;
    const state = await request('circles?profile=1');
    if (seq !== circleRequest || !original?.isConnected || !panel.open) return;
    circleState = state;
    return circles.apply(state, id);
  }
  if (act.startsWith('circle-') && page === 'circles' && circleState)
    return circles.action(act, id, t, circleState);
  const r = t && by(t, id);
  const m = matches.find((m) => m.id === id);
  switch (act) {
    case 'go':
      return goto(id);
    case 'scene':
      scenario = id;
      selectedMatch = matchType = tab = '';
      return renderView();
    case 'match-type':
      matchType = id;
      tab = '';
      return renderView();
    case 'scene-list':
      return goto('matches', '', { scenario: id });
    case 'scene-pair':
      selectedMatch = id;
      return renderView();
    case 'map-match':
      return goto('graph', '', m);
    case 'scene-new':
      return editor(t, { status: '待核实', scenario: id === '待确认' ? '' : id });
    case 'unit-add': {
      const u = units.get(id);
      if (!u) return;
      const record = t === 'affiliations' ? { companyId: u.companyId, current: true } :
        { ownerId: u.companyId, status: '待核实', scenario: scenario === '待确认' ? '' : scenario };
      return editor(t, { ...record, businessUnit: u.name });
    }
    case 'tab':
      tab = id;
      return renderView();
    case 'close':
      return close();
    case 'invite':
    case 'bind-owner':
      return login(act);
    case 'copy-invite': {
      const code = $('#invite-code');
      if (!code) return;
      const current = session;
      try {
        await navigator.clipboard.writeText(`请打开 ${location.origin}/#workspace ，选择「首次受邀开通」，输入受邀账号并设置密码。一次性邀请码为 ${code.value} ，24 小时内有效，请勿转发。`);
        if (current === session && code.isConnected) $('#error').textContent = '已复制，请私下转交给受邀人。';
      } catch {
        if (current === session && code.isConnected) {
          code.select();
          warn('请手动复制邀请码。');
        }
      }
      return;
    }
    case 'lock':
      return lock();
    case 'menu':
      return $('#side').classList.toggle('open');
    case 'priority-ai':
      return analyst.analyze({ mode: 'priority' });
    case 'profile-ai':
      return analyst.analyze({ mode: 'profile', id, table: t });
    case 'match-ai':
      return analyst.analyze({ mode: 'match', id });
    case 'scan':
      close();
      return scanner.open();
    case 'quick':
      return quickNote();
    case 'voice':
      return voice();
    case 'new':
      return editor(t, defaults(t, id));
    case 'edit':
      return editor(t, r);
    case 'view':
      return details(t, id);
    case 'refresh': {
      const prev = snapshot,
        state = await request('workspace');
      if (prev === snapshot) {
        update(state);
        render();
        toast('已刷新');
      }
      return;
    }
    case 'archive':
      if (confirm('归档后此记录不再显示，关联历史仍保留。确认归档？'))
        return save([link(t, r, { archived: true })], '已归档');
      return;
    case 'recover':
      return save(
        [
          link(
            t,
            snapshot.data[t].find((x) => x.id === id),
            { archived: false },
          ),
        ],
        '已恢复',
      );
    case 'toggle': {
      const x = by('tasks', id),
        done = x.status !== '完成';
      return save([link('tasks', x, { status: done ? '完成' : '待办', completedAt: done ? today() : null })]);
    }
    case 'match':
      return matchDetail(m);
    case 'ignore':
      return save([
        link('matches', { id: m.id, needId: m.needId, resourceId: m.resourceId, status: '忽略' }),
      ]);
    case 'unignore':
      return save([link('matches', by('matches', id), { status: '恢复' })]);
    case 'follow':
    case 'convert': {
      const need = by('needs', m.needId);
      if (act === 'follow' || m.restricted)
        return editor('tasks', {
          ownerId: need.ownerId,
          title: '核实 · ' + need.name,
          notes: [m.scenario + ' · ' + m.matchType, sideLabel(data, need) + ' → ' + sideLabel(data, by('resources', m.resourceId)),
            display(by('resources', m.resourceId)), m.outcome, m.nextStep].join('\n'),
          status: '待办',
        });
      return editor(
        'deals',
        {
          ownerId: need.ownerId,
          needId: need.id,
          resourceId: m.resourceId,
          stage: stages[0],
          name: need.name,
          nextStep: m.nextStep,
          scenario: m.scenario,
          matchType: m.matchType,
          outcome: m.outcome,
        },
        [link('matches', { id: m.id, needId: m.needId, resourceId: m.resourceId, status: '已立项' })],
      );
    }
    case 'draft': {
      if (r.noContact || r.cadence === '暂停') return toast('对方已暂停联系');
      const need = data.needs.find(
        (x) => x.ownerId === r.id && x.status !== '已关闭' && (!x.expires || x.expires >= today()),
      );
      const message =
        '您好！' +
        (need
          ? '上次谈到的“' + need.name + '”，现在还在推进吗？如果方便，想和您确认一下优先条件和时间安排。'
          : '想了解一下您近期的业务重点，有需要我留意的资源或可以一起推进的事情吗？') +
        '涉及引荐，我会先单独征得双方同意。';
      modal(
        '联系草稿',
        '<label><span>请核对后自行发送</span><textarea rows="6" name="draft">' +
          h(message) +
          '</textarea></label>' +
          submit('复制草稿'),
        async (f) => {
          await navigator.clipboard.writeText(f.elements.draft.value);
          close();
          toast('已复制');
        },
      );
      return;
    }
    case 'brief':
      return modal(
        '会前简报',
        `<pre>${h(brief(data, id))}</pre>${quick('interactions', '会后记录', 'primary', id)}`,
      );
    case 'review':
      return modal(
        '经营复盘',
        '<p>最近七天按香港日期计算，累计指标包含所有未归档记录。</p><dl>' +
          review(data)
            .map(([k, v]) => '<div><dt>' + h(k) + '</dt><dd>' + h(v) + '</dd></div>')
            .join('') +
          '</dl><h3>未来七天待办</h3>' +
          (pending()
            .filter((x) => x.due && x.due >= today() && x.due <= today(7))
            .map(taskRow)
            .join('') || blank('暂无已排期事项')),
      );
    case 'report':
      return report(id);
    case 'download':
      return download('项目简报-' + today() + '.txt', panel.querySelector('pre').textContent, 'text/plain');
    case 'backup':
      return download('3HK-' + today() + '.backup.json', JSON.stringify(snapshot, null, 2));
    case 'sheet': {
      const before = snapshot, source = data;
      const { workbook } = await import('./domain/exchange.js');
      if (before !== snapshot) return;
      const buf = await workbook(source);
      if (before === snapshot)
        download(
          '3HK-' + today() + '.xlsx',
          buf,
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        );
      return;
    }
    case 'restore':
      return $('#restore').click();
    case 'search':
      goto('assistant');
      return $('#ask').focus();
    case 'prompt':
      analyst.cancel(true);
      query = id;
      $('#ask').value = id;
      $('#answers').innerHTML = answers(query);
      return;
  }
}
document.addEventListener('click', (e) => {
  const target = e.target.closest('[data-act]');
  const started = session;
  if (target) action(target.dataset).catch((e) => { if (session === started) warn(e.message); });
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'filter') {
    let n = 0;
    for (const el of document.querySelectorAll('#records > .line')) {
      const target = el.matches('[data-table]') ? el : el.querySelector('[data-table]');
      const r = target && by(target.dataset.table, target.dataset.id);
      const names = r
        ? data.affiliations
            .filter((x) => [x.contactId, x.companyId].includes(r.id))
            .map((x) => [x.organization, name(x.contactId)])
        : [];
      el.hidden = !normalized(el.textContent + JSON.stringify(names) + JSON.stringify(r)).includes(
        normalized(e.target.value),
      );
      if (!el.hidden) n++;
    }
    $('#count').textContent = n;
  }
  if (e.target.id === 'ask') {
    analyst.resetQuestion();
    $('#answers').innerHTML = answers(e.target.value);
    query = e.target.value;
  }
});
document.addEventListener('keydown', (e) => {
  if (snapshot && !panel.open && (e.ctrlKey || e.metaKey) && e.key === 'k') {
    e.preventDefault();
    goto('assistant');
    $('#ask').focus();
  }
});
window.addEventListener('pagehide', lock);
const ownerEvents = typeof BroadcastChannel === 'function' ? new BroadcastChannel('hub-owner') : null;
ownerEvents?.addEventListener('message', ({ data }) => {
  if (data === 'reset' && account?.owner) expired();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && snapshot) {
    if (page === 'circles') loadCircles(true);
    else checkInbox();
  }
  if (!document.hidden && account) {
    if (Date.now() >= account.expires * 1000) expired();
    else request('account', { action: 'status' }).catch(() => {}); // request locks on 401.
  }
});
panel.addEventListener('close', () => {
  if (panel.open) return;
  if (panel.querySelector('#ai-panel')) analyst.cancel();
  panel.replaceChildren();
});
window.addEventListener('hashchange', () => {
  if (location.hash === '#workspace' && !snapshot && !panel.open) login();
});
lock();
if (location.hash === '#workspace') login();
