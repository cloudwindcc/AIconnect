import { display } from './domain/workspace.js';
import { signalContext, humanRoute, signalPeople, unitId, recordedRelation } from './domain/business.js';
import { scenarios, matchTypes } from './domain/business-fields.js';
import { btn, icon, tag } from './ui.js';
import { escapeHtml as h } from './security/html.js';
import { linkLabels } from './domain/network.js';
import './business.css';

export function annotations(links, positions) {
  return linkLabels(links, positions).map(({ x, y, label, match }) =>
    `<text class="link-note${match ? ' proposal' : ''}" x="${x}" y="${y}" dy=".35em" aria-hidden="true">${h(label)}</text>`
  ).join('');
}

const hints = {
  销售增长: '先记录目标客户、销售区域和可提供的产品或渠道。',
  成本节约: '先记录采购需求、现有成本和可替代的供应方案。',
  融资投资: '先记录资金或项目的供求方向、行业和融资阶段。',
  待确认: '请在需求或资源中补充业务场景。',
};
const get = (data, table, id) => data[table].find((r) => r.id === id);
const view = (table, row, label) => btn('view', label || display(row), '', 'trace-link', row.id, table);

export function scenarioTabs(matches, selected, list = false) {
  const choices = ['', ...scenarios];
  if (selected === '待确认' || matches.some((m) => m.scenario === '待确认')) choices.push('待确认');
  return `<div class="scene-tabs" aria-label="业务场景">${choices.map((name) => {
    const count = name ? matches.filter((m) => m.scenario === name).length : matches.length;
    return `<button type="button" data-act="scene" data-id="${name}" aria-pressed="${selected === name}">${name || (list ? '全部场景' : '全部关系')}${name || list ? `<b>${count}</b>` : ''}</button>`;
  }).join('')}</div>`;
}

export function typeTabs(selected) {
  return `<div aria-label="匹配类型" class="match-types">${['', ...matchTypes].map((name) =>
    `<button type="button" data-act="match-type" data-id="${name}" aria-pressed="${name === selected}">${name || '全部类型'}</button>`
  ).join('')}</div>`;
}

export function sideLabel(data, row) {
  const { company, unit, ambiguous } = signalContext(data, row);
  const owner = get(data, 'contacts', row.ownerId);
  return [company?.shortName || display(company || owner), ambiguous ? '单位待确认' : unit || '板块待确认'].join(' · ');
}

export function graphScene(data, matches, scenario, selectedId) {
  const tabs = scenarioTabs(matches, scenario);
  if (!scenario) return { tabs, summary: '' };
  const results = matches.filter((m) => m.scenario === scenario);
  const index = Math.max(0, results.findIndex((m) => m.id === selectedId));
  const focus = results[index];
  if (!focus) {
    return { tabs, empty: `<div class="scene-empty"><h3>暂无${h(scenario)}候选</h3><p>${h(hints[scenario])}</p>
      ${btn('scene-new', '新增需求', 'Plus', 'light', scenario, 'needs')}
      ${btn('scene-new', '新增资源', 'Plus', 'light', scenario, 'resources')}</div>` };
  }
  const need = get(data, 'needs', focus.needId), resource = get(data, 'resources', focus.resourceId);
  const route = humanRoute(data, need, resource);
  const more = results.length > 1
    ? btn('scene-pair', `下一条  ${index + 1}/${results.length}`, 'ChevronRight', 'reverse', results[(index + 1) % results.length].id)
    : '';
  const missing = [['needs', need], ['resources', resource]].filter(([, row]) => {
    const { unit, company } = signalContext(data, row);
    return !unit || !company;
  });
  const complete = missing.map(([table, row]) =>
    btn('edit', table === 'needs' ? '补充需求归属' : '补充资源归属', '', '', row.id, table)).join('');
  const summary = `<div class="scene-summary">
    <div><b>${h(focus.matchType)} · ${h(need.name)} → ${h(resource.name)}</b>
    <small>${route.length ? '已记录的人际路径　' + route.map((p) => h(display(p))).join(' → ') : '暂无已记录的人际引荐路径'}${focus.restricted ? '　·　需合规复核' : '　·　候选待核实'}</small></div>
    <div class="scene-options">${complete}${more}${btn('match', '查看依据', 'ArrowUpRight', 'reverse', focus.id)}</div></div>`;
  return { tabs, focus, summary };
}

export function matchTrace(data, m, need, resource) {
  const route = humanRoute(data, need, resource);
  const chain = route.map((p, i) => {
    const prev = route[i - 1];
    const link = prev && data.relationships.find((r) => recordedRelation(r) &&
      ((r.fromId === prev.id && r.toId === p.id) || (r.toId === prev.id && r.fromId === p.id)));
    return (link ? `<small>${h(link.kind)} →</small>` : '') + view('contacts', p);
  }).join('');
  function side(row, table, label) {
    const context = signalContext(data, row);
    const { company, unit, ambiguous } = context;
    const people = signalPeople(data, row);
    const parties = people.map((p) => view('contacts', p)).join('');
    const unitLink = company && unit
      ? view('units', { id: unitId(company.id, unit), name: unit })
      : btn('edit', unit || '补充业务板块', 'Pencil', 'trace-link', row.id, table);
    return `<div class="trace-side"><small>${label}</small>
      <div>${parties || '联系人待确认'}</div>${icon('ArrowRight', 14)}
      <div>${company ? view('companies', company) : btn('edit', ambiguous ? '单位待确认' : '未关联单位', 'Pencil', 'trace-link', row.id, table)}</div>${icon('ArrowRight', 14)}
      <div>${unitLink}${context.fromJob ? '<small>按现任板块归类，待核实</small>' : ''}</div>
      <div>${view(table, row)}</div></div>`;
  }
  return `<div class="match-trace">
    <div class="row wrap">${tag(m.scenario, 'mint')}${tag(m.matchType)}<b>核实目标</b>${h(m.outcome)}</div>
    <h3>人际路径</h3><div class="trace-route">${chain || '四步内暂无已记录的人际路径，需先确认引荐人。'}</div>
    <div class="trace-sides">${side(need, 'needs', '需求方') }${side(resource, 'resources', '资源方')}</div>
    ${btn('map-match', '在图谱中查看', 'Network', 'light', m.id)}
  </div>`;
}
