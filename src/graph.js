import { Minus, Plus, Scan, createElement } from 'lucide';
import { active, display, paths } from './domain/workspace.js';
import { escapeHtml as h } from './security/html.js';
import { icon } from './ui.js';
import './graph.css';

const graphIcon = (glyph) => createElement(glyph, { width: 16, height: 16, 'aria-hidden': 'true' }).outerHTML;
const key = (a, b) => JSON.stringify([a, b].sort());
const short = (text, limit) => {
  let result = '';
  for (const char of text) {
    limit -= char.codePointAt(0) > 255 ? 1 : 0.57;
    if (limit < 0) return result.slice(0, -1) + '…';
    result += char;
  }
  return result;
};
const kind = (n) => (n.table === 'companies' ? '公司' : n.row.advisor ? '顾问' : '联系人');
const caption = (n) => n.row.shortName || display(n.row);
const initials = (n) =>
  /^[a-z]/i.test(caption(n)) ? caption(n).slice(0, 2).toUpperCase() : [...caption(n)][0];

function network(data, matches) {
  const nodes = new Map();
  for (const table of ['contacts', 'companies']) {
    for (const row of data[table]) nodes.set(row.id, { id: row.id, row, table, links: [] });
  }
  const links = new Map();
  function add(a, b, detail, suggestion = false) {
    if (!nodes.has(a) || !nodes.has(b) || a === b) return;
    const id = key(a, b);
    if (!links.has(id)) {
      const edge = { id, a, b, facts: [], suggestions: [] };
      links.set(id, edge);
      nodes.get(a).links.push(edge);
      nodes.get(b).links.push(edge);
    }
    const edge = links.get(id);
    if (suggestion) edge.suggestions.push(detail);
    else edge.facts.push(detail);
  }
  // Unlinked or historical appointments stay in the profile, not the path graph.
  for (const f of data.affiliations) if (f.current === true) add(f.contactId, f.companyId, f.title || '任职');
  for (const r of data.relationships) {
    if (r.kind && !/推断|推测|待核实|候选/.test(r.kind)) add(r.fromId, r.toId, r.kind);
  }
  const needs = new Map(data.needs.map((x) => [x.id, x]));
  const resources = new Map(data.resources.map((x) => [x.id, x]));
  for (const m of matches || []) {
    const need = needs.get(m.needId),
      resource = resources.get(m.resourceId);
    if (need && resource)
      add(need.ownerId, resource.ownerId, { need, resource, restricted: m.restricted }, true);
  }
  for (const node of nodes.values()) {
    node.jobs = data.affiliations.filter((f) => f.contactId === node.id);
    node.facts = node.links.filter((e) => e.facts.length).length;
    const r = node.row;
    node.search = [
      display(r),
      r.shortName,
      r.alias,
      r.organization,
      r.title,
      r.city,
      r.regions,
      r.region,
      r.industry,
      r.industries,
      r.capabilities,
      ...node.jobs.flatMap((f) => [f.organization, f.title]),
    ]
      .join(' ')
      .toLowerCase();
  }
  return { nodes, edges: [...links.values()] };
}

// A bounded grid keeps labels apart. Fill central cells first, pulling connected
// nodes toward their already-placed neighbours without an animation loop.
function layout(nodes, edges, w, h) {
  const count = nodes.length;
  const assigned = new Map();
  const compact = w < 480;
  const columns = Math.max(1, Math.min(count, Math.round(Math.sqrt(((count * w) / h) * 0.88))));
  const rows = Math.ceil(count / columns);
  const dx = w / columns,
    dy = h / rows;
  const unit = Math.min(1, dx / 88, dy / 78);
  const cells = nodes.map((_, i) => {
    const row = Math.floor(i / columns);
    const inRow = Math.min(count - row * columns, columns);
    return {
      x: dx * ((i % columns) + 0.5 + (columns - inRow) / 2 + 0.044 * Math.sin(7 * i)),
      y: dy * (row + 0.5 + 0.074 * Math.sin(3.7 * i)) - 8 * unit,
    };
  });
  const visible = new Set(edges);
  const priority = (node) =>
    node.links.reduce((weight, e) => weight + (visible.has(e) ? (e.facts.length ? 3 : 1) : 0), 0);
  const queue = [...nodes].sort((a, b) => priority(b) - priority(a) || a.id.localeCompare(b.id));
  for (const n of queue) {
    const linked = n.links
      .filter((e) => visible.has(e))
      .map((e) => ({
        pos: assigned.get(e.a === n.id ? e.b : e.a),
        weight: e.facts.length ? 3 : 1,
      }))
      .filter((item) => item.pos);
    const cost = (cell) =>
      linked.reduce(
        (d, { pos, weight }) => d + Math.hypot(pos.x - cell.x, pos.y - cell.y) * weight,
        Math.hypot(cell.x - w / 2, cell.y - h / 2) * 0.35,
      );
    let best = 0;
    for (let i = 1; i < cells.length; i++) if (cost(cells[i]) < cost(cells[best])) best = i;
    const [pos] = cells.splice(best, 1);
    const r = Math.min(compact ? 18 : 22, 15 + Math.sqrt(priority(n)) * 1.5);
    assigned.set(n.id, { ...pos, r: r * unit });
  }
  return { assigned, font: Math.min(12, Math.max(10, 12 * unit)), dx };
}

export function mountGraph(element, raw, matches, onSelect) {
  const data = active(raw);
  const { nodes, edges } = network(data, matches);
  const all = [...nodes.values()];
  const initial = [...all].sort((a, b) => b.facts - a.facts || b.links.length - a.links.length)[0];
  const options = all
    .map((n) => '<option value="' + h(n.id) + '">' + h(display(n.row)) + '</option>')
    .join('');
  const routeData = {
    contacts: data.contacts
      .filter((c) => c.noContact || c.cadence === '暂停')
      .map((c) => ({ ...c, noContact: true })),
    affiliations: [],
    relationships: edges.filter((e) => e.facts.length).map((e) => ({ fromId: e.a, toId: e.b })),
  };
  element.innerHTML = `
    <div class="hub-map">
      <div class="hg-toolbar">
        <label class="hg-search">${icon('Search', 16)}<input type="search" aria-label="搜索节点" placeholder="搜索姓名、机构或行业" /></label>
        <select class="hg-filter" aria-label="筛选节点">
          <option value="all">全部节点</option><option value="people">人脉与顾问</option>
          <option value="expert">顾问</option><option value="company">公司</option>
          <option value="near">所选节点及其关系</option>
        </select>
        <label class="hg-switch"><input type="checkbox" checked>显示候选匹配</label>
      </div>
      <div class="hg-body">
        <section class="hg-main">
          <div class="hg-legend">
            <span><i></i>联系人</span><span><i class="hg-lime"></i>顾问</span><span><i class="hg-square"></i>公司</span>
            <span><i class="hg-edge"></i>记录关系</span><span class="hg-proposed"><i class="hg-edge"></i>候选匹配</span>
          </div>
          <div class="hg-stage">
            <svg class="hg-viewport" aria-label="人脉关系图，可拖动节点或画布" role="group"></svg>
            <div class="hg-empty" hidden>没有符合条件的节点</div>
          </div>
          <div class="hg-tools">
            <span class="hg-total" aria-live="polite"></span>
            <button type="button" data-zoom="out" aria-label="缩小">${graphIcon(Minus)}</button>
            <output>100%</output>
            <button type="button" data-zoom="in" aria-label="放大">${graphIcon(Plus)}</button>
            <button type="button" data-zoom="fit" aria-label="恢复全图">${graphIcon(Scan)}</button>
          </div>
        </section>
        <aside class="hg-rail">
          <div class="hg-paths">
            <h3>${icon('Network', 17)} 查找关系路径</h3>
            <label>起点<select aria-label="路径起点" class="hg-start">${options}</select></label>
            <label>终点<select aria-label="路径终点" class="hg-end"><option value="">选择联系人或公司</option>${options}</select></label>
            <div class="hg-results" aria-live="polite"></div>
          </div>
          <div class="hg-detail"></div>
        </aside>
      </div>
    </div>`;
  const root = element.querySelector('.hub-map');
  const find = (selector) => root.querySelector(selector);
  const svg = find('.hg-viewport');
  const stage = find('.hg-stage');
  const search = find('.hg-search input'),
    filter = find('.hg-filter'),
    toggle = find('.hg-switch input');
  const start = find('.hg-start'),
    end = find('.hg-end');
  const detail = find('.hg-detail');
  if (initial) start.value = initial.id;
  let selected = initial?.id,
    routes = [],
    routeIndex = 0;
  let width = 1,
    height = 1,
    zoom = 1,
    panX = 0,
    panY = 0;
  let assigned = new Map(),
    visible = [],
    links = [];
  const pointers = new Map();

  function camera() {
    svg.setAttribute('viewBox', [panX, panY, width / zoom, height / zoom].join(' '));
    find('output').textContent = Math.round(zoom * 100) + '%';
  }
  function scale(factor, x = width / 2, y = height / 2) {
    const next = Math.max(0.55, Math.min(4, zoom * factor));
    panX += x / zoom - x / next;
    panY += y / zoom - y / next;
    zoom = next;
    camera();
  }
  function pathLine(e) {
    const a = assigned.get(e.a),
      b = assigned.get(e.b);
    return 'M' + a.x + ',' + a.y + ' L' + b.x + ',' + b.y;
  }
  function draw() {
    const q = search.value.trim().toLowerCase();
    const neighbours = new Set([selected]);
    for (const edge of nodes.get(selected)?.links || []) {
      if (toggle.checked || edge.facts.length) {
        neighbours.add(edge.a);
        neighbours.add(edge.b);
      }
    }
    visible = all.filter(
      (n) =>
        n.search.includes(q) &&
        (filter.value === 'all' ||
          (filter.value === 'people' && n.table === 'contacts') ||
          (filter.value === 'expert' && n.row.advisor) ||
          (filter.value === 'company' && n.table === 'companies') ||
          (filter.value === 'near' && neighbours.has(n.id))),
    );
    const ids = new Set(visible.map((n) => n.id));
    links = edges.filter((e) => ids.has(e.a) && ids.has(e.b) && (toggle.checked || e.facts.length));
    const positions = layout(visible, links, width, height);
    assigned = positions.assigned;
    find('.hg-empty').hidden = !!visible.length;
    find('.hg-total').textContent = visible.length + ' 个节点 · ' + links.length + ' 条连接';
    find('.hg-proposed').hidden = !toggle.checked;
    const lineMarkup = links
      .map(
        (e) => `
      <path class="hg-line ${e.facts.length ? '' : 'candidate'}" d="${pathLine(e)}">
        <title>${h(e.facts.join('、') || '供需候选，关系待核实')}</title>
      </path>`,
      )
      .join('');
    const vertices = visible
      .map((n) => {
        const { x, y, r } = assigned.get(n.id);
        const company = n.table === 'companies';
        const shape = company
          ? `<rect x="${-r}" y="${-r}" width="${2 * r}" height="${2 * r}" rx="${r * 0.55}"></rect>
             <g transform="translate(${-r * 0.65},${-r * 0.65})">${icon('Building2', r * 1.3)}</g>`
          : `<circle r="${r}"></circle><text class="hg-initial" dy=".35em" font-size="${r * 0.82}">${h(initials(n))}</text>`;
        return `<g class="hg-node ${company ? 'institution' : n.row.advisor ? 'advisor' : 'person'}" data-node="${h(n.id)}"
        role="button" tabindex="0" aria-label="${h(display(n.row))}，${kind(n)}" transform="translate(${x},${y})">
        <title>${h(display(n.row))}</title>
        <circle class="hg-ring" r="${r + 5}"></circle>${shape}
        <text class="hg-label" y="${r + positions.font + 5}" font-size="${positions.font}">${h(short(caption(n), (positions.dx * 0.85) / positions.font))}</text>
      </g>`;
      })
      .join('');
    svg.innerHTML = lineMarkup + vertices;
    zoom = 1;
    panX = panY = 0;
    camera();
    highlight();
  }

  function highlight() {
    const route = routes[routeIndex] || [];
    const via = new Set(route.slice(1).map((id, i) => key(route[i], id)));
    const context = new Set(route.length ? route : [selected]);
    const lines = svg.querySelectorAll('.hg-line');
    links.forEach((e, i) => {
      const active = via.size ? via.has(e.id) : e.a === selected || e.b === selected;
      lines[i].classList.toggle('highlight', active);
      lines[i].classList.toggle('dim', via.size > 0 && !active);
      if (active) {
        context.add(e.a);
        context.add(e.b);
      }
    });
    for (const g of svg.querySelectorAll('.hg-node')) {
      const id = g.dataset.node;
      g.classList.toggle('selected', id === selected);
      g.classList.toggle('route', route.includes(id));
      g.classList.toggle('dim', route.length > 0 && !context.has(id));
      g.setAttribute('aria-pressed', String(id === selected));
    }
  }

  function showDetails() {
    const n = nodes.get(selected);
    if (!n) {
      detail.innerHTML = '<p>选择一个节点查看详情</p>';
      return;
    }
    const r = n.row;
    const linked = n.links
      .filter((e) => toggle.checked || e.facts.length)
      .map((e) => {
        const peer = nodes.get(e.a === n.id ? e.b : e.a);
        const facts = e.facts.map(h).join('、');
        const hint = toggle.checked
          ? e.suggestions
              .map(
                ({ need, resource, restricted }) =>
                  '<small>候选 · ' +
                  h(need.name) +
                  ' ↔ ' +
                  h(resource.name) +
                  (restricted ? ' · 需合规核实' : '') +
                  '</small>',
              )
              .join('')
          : '';
        return `<button type="button" data-peer="${h(peer.id)}"><span>${h(display(peer.row))}${facts ? '<small>' + facts + '</small>' : ''}${hint}</span>${icon('ChevronRight', 15)}</button>`;
      })
      .join('');
    const roles = n.jobs
      .filter((f) => f.organization || f.title)
      .map(
        (f) =>
          `<button type="button" data-job="${h(f.id)}"><span>${h(f.organization || f.title)}<small>${h([f.organization && f.title, f.current === false ? '曾任' : f.current ? '现任' : '任职时间待核实'].filter(Boolean).join(' · '))}</small></span>${icon('ChevronRight', 15)}</button>`,
      )
      .join('');
    const subtitle = [kind(n), r.title, r.industry, r.city || r.region || r.regions?.join?.('、')]
      .filter(Boolean)
      .join(' · ');
    detail.innerHTML = `
      <button type="button" class="hg-profile" data-profile>
        <span>${h(display(n.row))}<small>${h(subtitle)}</small></span>${icon('ArrowUpRight', 19)}
      </button>
      ${r.noContact || r.cadence === '暂停' ? '<p>暂停联系</p>' : ''}
      ${linked ? '<h4>相邻节点</h4>' + linked : '<p>当前没有直接连接</p>'}
      ${roles ? '<h4>任职记录</h4>' + roles : ''}`;
    detail.scrollTop = 0;
  }

  function showPaths() {
    const results = find('.hg-results');
    let output = '仅查找四步以内的记录关系，实际引荐需双方同意。';
    if (start.value && end.value) {
      if (start.value === end.value) output = '请选择不同的起点和终点。';
      else if (!routes.length) output = '暂无可用路径。候选匹配和暂停联系的节点不参与引荐。';
      else
        output = routes
          .map(
            (route, i) =>
              `<button type="button" data-route="${i}" aria-pressed="${i === routeIndex}">${route.map((id) => h(caption(nodes.get(id)))).join(' → ')}</button>`,
          )
          .join('');
    }
    results.innerHTML = output;
  }
  function choose(id) {
    if (!nodes.has(id)) return;
    selected = start.value = id;
    end.value = '';
    routes = [];
    routeIndex = 0;
    if (filter.value === 'near' || !assigned.has(id)) {
      if (filter.value !== 'near') filter.value = 'all';
      search.value = '';
      draw();
    } else highlight();
    showPaths();
    showDetails();
  }
  function applyFilter() {
    end.value = '';
    routes = [];
    routeIndex = 0;
    draw();
    if (!assigned.has(selected)) choose(visible[0]?.id);
    if (!visible.length) selected = undefined;
    showPaths();
    showDetails();
  }
  function routeChange() {
    search.value = '';
    filter.value = 'all';
    selected = start.value;
    routeIndex = 0;
    routes =
      start.value && end.value && start.value !== end.value ? paths(routeData, start.value, end.value) : [];
    draw();
    showPaths();
    showDetails();
  }
  toggle.onchange = filter.onchange = search.oninput = applyFilter;
  start.onchange = end.onchange = routeChange;
  search.onkeydown = (e) => {
    if (e.key === 'Enter' && visible[0]) choose(visible[0].id);
  };
  root.onclick = (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    const d = button.dataset;
    if (d.zoom === 'fit') draw();
    else if (d.zoom) scale(d.zoom === 'in' ? 1.25 : 0.8);
    else if ('route' in d) {
      routeIndex = Number(d.route);
      showPaths();
      highlight();
    } else if (d.peer) choose(d.peer);
    else if (d.job) onSelect('affiliations', d.job);
    else if ('profile' in d && selected) onSelect(nodes.get(selected).table, selected);
  };
  function activate(id) {
    if (!id) return;
    if (selected === id) onSelect(nodes.get(id).table, id);
    else choose(id);
  }
  svg.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      activate(e.target.closest('.hg-node')?.dataset.node);
    }
  };
  svg.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      scale(e.deltaY > 0 ? 0.9 : 1 / 0.9, e.clientX - rect.left, e.clientY - rect.top);
    },
    { passive: false },
  );
  svg.onpointerdown = (event) => {
    if (event.button !== 0) return;
    const target = event.target.closest('.hg-node');
    svg.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, moved: 0, target });
  };
  svg.onpointermove = (event) => {
    const p = pointers.get(event.pointerId);
    if (!p) return;
    const dx = event.clientX - p.x,
      dy = event.clientY - p.y;
    p.x += dx;
    p.y += dy;
    p.moved += Math.hypot(dx, dy);
    if (pointers.size > 1) {
      const other = [...pointers.values()].find((x) => x !== p);
      const dist = Math.hypot(p.x - other.x, p.y - other.y);
      const prev = Math.hypot(p.x - dx - other.x, p.y - dy - other.y);
      const rect = svg.getBoundingClientRect();
      p.moved = other.moved = 10;
      if (prev > 0) scale(dist / prev, (p.x + other.x) / 2 - rect.left, (p.y + other.y) / 2 - rect.top);
    } else if (p.target && p.moved > 4) {
      const id = p.target.dataset.node;
      const point = assigned.get(id);
      if (!point) return;
      point.x += dx / zoom;
      point.y += dy / zoom;
      p.target.setAttribute('transform', 'translate(' + point.x + ',' + point.y + ')');
      const lines = svg.querySelectorAll('.hg-line');
      links.forEach((e, i) => {
        if (e.a === id || e.b === id) lines[i].setAttribute('d', pathLine(e));
      });
    } else if (!p.target) {
      panX -= dx / zoom;
      panY -= dy / zoom;
      camera();
    }
  };
  svg.onpointerup = (e) => {
    const p = pointers.get(e.pointerId);
    pointers.delete(e.pointerId);
    if (p?.target && p.moved <= 4) activate(p.target.dataset.node);
  };
  svg.onlostpointercapture = svg.onpointercancel = (e) => pointers.delete(e.pointerId);

  function resize() {
    width = stage.clientWidth;
    height = stage.clientHeight;
    if (width && height) draw();
  }
  const observer = new ResizeObserver(() => {
    if (!root.isConnected) observer.disconnect();
    else if (stage.clientWidth !== width || stage.clientHeight !== height) resize();
  });
  observer.observe(stage);
  resize();
  showPaths();
  showDetails();
  return () => observer.disconnect();
}
