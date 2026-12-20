import { Pause, Play, createElement } from 'lucide';
import { network, businessLayout, short, caption, kind, initials } from './domain/network.js';
import { orbitOrder, orbitLayout, orbitCapacity, orbitSegment } from './domain/orbit.js';
import { display } from './domain/workspace.js';
import { escapeHtml as h } from './security/html.js';
import { btn, icon } from './ui.js';
import { annotations } from './business-view.js';
import './home-graph.css';

const explore = btn('go', '完整图谱', 'ArrowUpRight', 'lime reverse', 'graph');

function nodeMarkup(node, r, width) {
  const company = node.table === 'companies';
  const unit = node.table === 'units';
  const type = unit ? 'unit' : company ? 'company' : node.row.advisor ? 'advisor' : 'person';
  const name = h((unit ? node.row.organization + ' · ' : '') + display(node.row));
  const label = h(short(caption(node), r < 16 ? 3 : width < 930 ? 5 : 6));
  const glyph = company || unit
    ? `<g transform="translate(${-r * 0.55},${-r * 0.55})">${icon(unit ? 'Layers' : 'Building2', r * 1.1)}</g>`
    : `<text class="orbit-initial" dy=".35em" font-size="${r * 0.83}">${h(initials(node))}</text>`;
  return `<g class="orbit-node ${type}" data-node="${h(node.id)}" tabindex="0" role="button"
      aria-label="${name}，${kind(node)}，查看档案">
    <title>${name} · ${kind(node)}</title>
    <circle r="${r + 6}" class="orbit-halo"/>
    <circle r="${r}" class="orbit-disc"/>${glyph}
    <text class="orbit-label" y="${r + 18}">${label}</text>
  </g>`;
}

export function mountHomeGraph(root, data, matches, onSelect, scene) {
  const { nodes, edges, levels } = network(data, matches, scene.focus);
  if (!nodes.size) {
    root.innerHTML = `<div class="orbit-empty">
      ${icon('Network', 32)}<h2>导入你的第一批会员和人脉</h2>
      <p>添加人脉或导入 Excel、JSON 文件，开始构建关系图谱。</p>
      <div>${btn('new', '添加人脉', 'Plus', 'lime', '', 'contacts')}
      ${btn('restore', '预览导入', 'Upload', 'ghost')}
      ${btn('sheet', '下载空白模板', 'Download', 'ghost')}</div>
    </div>`;
    return;
  }

  const order = orbitOrder(nodes);
  const candidates = edges.filter((edge) => !edge.facts.length).length;
  root.innerHTML = `<div class="orbit-bar">
      <div class="orbit-heading"><h2>关系图谱</h2>
        <span>${nodes.size} 个节点 · ${edges.length} 条连线</span>
      </div>
      <div class="orbit-tools">
        <button type="button" class="ghost" data-orbit="pause"></button>
        <button type="button" class="ghost" data-orbit="next">${icon('RefreshCw', 15)}换一组</button>
        ${explore}
      </div>
    </div>
    ${scene.tabs}
    <svg class="orbit-stage" role="group" aria-label="选择联系人或公司查看档案"></svg>
    <div class="orbit-foot">
      <div class="orbit-legend">
        <span class="person">联系人</span>${data.contacts.some((p) => p.advisor) ? '<span class="advisor">顾问</span>' : ''}
        <span class="company">企业 / 组织</span>${[...nodes.values()].some((n) => n.table === 'units') ? '<span class="unit">业务板块</span>' : ''}
        ${edges.length > candidates ? '<span class="fact">已记录</span>' : ''}
        ${candidates ? '<span class="possible">候选匹配</span>' : ''}
      </div>
      <span class="orbit-page" aria-live="polite"></span>
    </div>${scene.summary}`;
  if (scene.empty) {
    root.querySelector('.orbit-stage').outerHTML = scene.empty;
    root.querySelector('.orbit-tools').remove();
    root.querySelector('.orbit-foot').remove();
    return;
  }
  const stage = root.querySelector('.orbit-stage');
  const toggle = root.querySelector('[data-orbit=pause]');
  const next = root.querySelector('[data-orbit=next]');
  const page = root.querySelector('.orbit-page');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let paused = motion.matches, visible = true, frame, last = 0, time = 0;
  let groupIndex = 0, groupCount, points, lines, hovered, focused;

  function draw() {
    for (const p of points.values()) {
      p.x = p.base.x + 3.2 * Math.sin(time * 0.74 + p.phase);
      p.y = p.base.y + 2.8 * Math.cos(time + p.phase * 1.3);
      p.el.setAttribute('transform', `translate(${p.x},${p.y})`);
    }
    for (const { el, from, to, segment } of lines) {
      el.setAttribute('d', `M${from.x},${from.y}${segment}${to.x},${to.y}`);
    }
  }

  function layout() {
    const width = stage.clientWidth, height = stage.clientHeight;
    const limit = scene.focus ? order.length : orbitCapacity(width);
    groupCount = Math.ceil(order.length / limit);
    groupIndex = Math.min(groupIndex, groupCount - 1);
    const group = order.slice(groupIndex * limit, (groupIndex + 1) * limit);
    const slots = scene.focus && businessLayout(levels, width, height);
    const positions = slots && group.every((n) => slots.has(n.id)) ? slots : orbitLayout(group, width, height);
    const links = edges.filter((e) => positions.has(e.a) && positions.has(e.b));
    next.hidden = groupCount <= 1;
    page.textContent = groupCount > 1 ? `第 ${groupIndex + 1} / ${groupCount} 组` : '';
    stage.classList.remove('highlighting');
    stage.innerHTML = links.map((e) =>
      `<path class="orbit-line ${e.facts.length ? '' : 'possible'}"><title>${h(e.facts.join('、') || e.suggestions.map((m) => m.scenario + ' · ' + m.matchType + '，待核实').join('、'))}</title></path>`,
    ).join('') + (scene.focus ? annotations(links, positions) : '') + group.map((node) => nodeMarkup(node, positions.get(node.id).r, width)).join('');
    points = new Map();
    stage.querySelectorAll('.orbit-node').forEach((el, i) => {
      const id = el.dataset.node;
      points.set(id, { el, base: positions.get(id), phase: i * 2.4 });
    });
    const seats = [...positions.values()];
    lines = [...stage.querySelectorAll('.orbit-line')].map((el, i) => ({
      el, from: points.get(links[i].a), to: points.get(links[i].b),
      segment: orbitSegment(positions.get(links[i].a), positions.get(links[i].b), seats, width, height),
    }));
    draw();
  }

  function animate(now) {
    if (now - last >= 48) {
      time += Math.min(now - last, 100) / 1000;
      last = now;
      draw();
    }
    frame = requestAnimationFrame(animate);
  }
  function updateMotion() {
    cancelAnimationFrame(frame);
    if (points && visible && !paused && !document.hidden && !hovered && !focused) {
      last = performance.now();
      frame = requestAnimationFrame(animate);
    }
  }
  function setPaused(value) {
    paused = value;
    toggle.title = paused ? '播放动画' : '暂停动画';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-pressed', String(paused));
    toggle.replaceChildren(createElement(paused ? Play : Pause, { width: 16, height: 16, 'aria-hidden': true }));
    updateMotion();
  }

  function highlight() {
    const selected = hovered || focused;
    stage.classList.toggle('highlighting', !!selected);
    for (const { el, from, to } of lines) {
      el.classList.toggle('lit', selected === from.el || selected === to.el);
    }
    updateMotion();
  }
  stage.onpointermove = (event) => {
    if (event.pointerType !== 'mouse' || !matchMedia('(hover: hover)').matches) return;
    const target = event.target.closest('[data-node]');
    if (hovered === target) return;
    hovered = target;
    highlight();
  };
  stage.onpointerleave = () => { hovered = null; highlight(); };
  stage.addEventListener('focusin', (event) => {
    focused = event.target.closest('[data-node]:focus-visible');
    highlight();
  });
  stage.addEventListener('focusout', () => { focused = null; highlight(); });
  function open(event) {
    const item = nodes.get(event.target.closest('[data-node]')?.dataset.node);
    if (item) onSelect(item.table, item.id);
  }
  stage.onclick = open;
  stage.onkeydown = (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      open(event);
    }
  };
  toggle.onclick = () => setPaused(!paused);
  next.onclick = () => {
    hovered = focused = null;
    groupIndex = (groupIndex + 1) % groupCount;
    layout();
    updateMotion();
  };
  const reduce = () => setPaused(motion.matches);
  const resize = new ResizeObserver(() => {
    hovered = focused = null;
    layout();
    updateMotion();
  });
  const viewport = new IntersectionObserver(([entry]) => {
    visible = root.isConnected && entry.isIntersecting;
    updateMotion();
  });
  resize.observe(stage);
  viewport.observe(root);
  motion.addEventListener('change', reduce);
  document.addEventListener('visibilitychange', updateMotion);
  setPaused(paused);
  return () => {
    visible = false;
    cancelAnimationFrame(frame);
    resize.disconnect();
    viewport.disconnect();
    motion.removeEventListener('change', reduce);
    document.removeEventListener('visibilitychange', updateMotion);
  };
}
