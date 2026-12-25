import {
  createElement,
  ArrowUpRight,
  ArrowRight,
  ArrowLeft,
  Users,
  Building2,
  BriefcaseBusiness,
  Plus,
  Search,
  SquareCheckBig,
  CalendarDays,
  ChevronRight,
  CircleCheck,
  Circle,
  Menu,
  X,
  Network,
  LayoutDashboard,
  ScanLine,
  Settings2,
  LockKeyhole,
  ShieldCheck,
  Sparkles,
  Download,
  Upload,
  Target,
  Layers,
  Wallet,
  Mic,
  FileText,
  ClipboardList,
  MessagesSquare,
  Handshake,
  Link2,
  Star,
  RefreshCw,
  Check,
  Archive,
  Pencil,
  Globe2,
  MessageCircle,
  TrendingUp,
  Inbox,
  Ellipsis,
  NotebookPen,
  Copy,
  Eye,
} from 'lucide';
import { escapeHtml as h } from './security/html.js';
const icons = {
  ArrowUpRight,
  ArrowRight,
  ArrowLeft,
  Users,
  Building2,
  BriefcaseBusiness,
  Plus,
  Search,
  SquareCheckBig,
  CalendarDays,
  ChevronRight,
  CircleCheck,
  Circle,
  Menu,
  X,
  Network,
  LayoutDashboard,
  ScanLine,
  Settings2,
  LockKeyhole,
  ShieldCheck,
  Sparkles,
  Download,
  Upload,
  Target,
  Layers,
  Wallet,
  Mic,
  FileText,
  ClipboardList,
  MessagesSquare,
  Handshake,
  Link2,
  Star,
  RefreshCw,
  Check,
  Archive,
  Pencil,
  Globe2,
  MessageCircle,
  TrendingUp,
  Inbox,
  Ellipsis,
  NotebookPen,
  Copy,
  Eye,
};
export const icon = (name, size = 18) =>
  createElement(icons[name] || Circle, {
    width: size,
    height: size,
    'stroke-width': 1.8,
    'aria-hidden': 'true',
  }).outerHTML;
export const logo = `<div class="logo"><img src="/jihui.svg" width="464" height="200" alt="際會 · 3HK"></div>`;
export const btn = (action, label, glyph, cls = '', id = '', table = '') =>
  `<button type="button" class="${cls}" data-act="${action}" data-id="${h(id)}" data-table="${h(table)}" aria-label="${h(label)}">${glyph ? icon(glyph) : ''}${cls.includes('solo') ? '' : h(label)}</button>`;
export const tag = (value, cls = '') => (value ? `<span class="tag ${cls}">${h(value)}</span>` : '');
export const blank = (message = '暂无记录') =>
  `<div class="blank">${icon('Inbox', 25)}<span>${h(message)}</span></div>`;
export const section = (title, body, action = '', cls = '') =>
  `<section class="box ${cls}"><div class="boxhead"><h3>${h(title)}</h3>${action}</div>${body || blank()}</section>`;
export const avatar = (s, company = false) =>
  `<div class="avatar c${(s?.charCodeAt(0) || 0) % 5}">${company ? icon('Building2', 21) : h(/^[a-z]/i.test(s) ? s.slice(0, 2).toUpperCase() : s?.[0] || '·')}</div>`;
export const starMap = () => {
  const pts = [
    [30, 130],
    [91, 72],
    [110, 190],
    [133, 285],
    [173, 119],
    [200, 46],
    [243, 233],
    [267, 145],
    [285, 317],
    [339, 76],
    [379, 228],
    [428, 135],
    [503, 52],
    [501, 263],
    [566, 184],
    [404, 330],
    [368, 13],
    [555, 355],
  ];
  return `<svg class="constellation" aria-hidden="true" viewBox="0 0 590 365"><defs><radialGradient id="a"><stop stop-color="#d9f7a2" stop-opacity=".45"/><stop offset="1" stop-color="#8bd590" stop-opacity="0"/></radialGradient></defs>
 ${[96, 171, 243, 300].map((r) => `<circle cx="276" cy="156" r="${r}" fill="none" stroke="#d8edb4" opacity=".17" stroke-dasharray="2 5"/>`).join('')}
 ${pts.flatMap(([x, y], i) => pts.map(([u, v], j) => (i < j && Math.hypot(x - u, y - v) < 162 ? `<path d="M${x} ${y}L${u} ${v}" stroke="#c1ecc8" opacity=".37"/>` : ''))).join('')}
 ${pts.map(([x, y], i) => `<g transform="translate(${x},${y})">${[7, 4, 10, 12, 2, 15].includes(i) ? '<circle r="58" fill="url(#a)"/><circle r="15" stroke="#e2fbad" fill="none" opacity=".45"/>' : ''}<circle r="${i === 7 ? 10 : [4, 10, 12, 2, 15].includes(i) ? 6 : 3}" fill="${i % 3 === 1 ? '#def991' : '#daf5e2'}"/></g>`).join('')}</svg>`;
};
export function landing() {
  return `<div class="landing"><header>${logo}${btn('login', '登录个人空间', 'LockKeyhole', 'light')}</header>
 <main><div class="intro"><div>
 <div class="kicker" lang="en">3HK　 /　 BUSINESS NETWORK</div>
 <h1 lang="zh-Hant">從相識，到成事。</h1>
 <p class="tagline" lang="en">Where Connections Become Opportunities.</p>
 <p>梳理拓展需求，核实当地渠道，安排双方认可的商务会谈。</p>
 <div class="row">${btn('inquiry', '提交需求', 'ArrowUpRight', 'lime', '提交需求')}${btn('inquiry', '提供资源', 'Layers', 'ghost', '提供资源')}</div></div>${starMap()}</div>
 <section class="brand-story" aria-labelledby="brand-title">
   <div>
     <h2 id="brand-title">品牌释义</h2>
     <p lang="zh-Hant">人際的際，機會的會。</p>
   </div>
   <div>
     <p>世界上从来不缺资源，也不缺需求。</p>
     <p>有时候，只缺一个值得信赖的连接者。</p>
   </div>
 </section>
 <div class="public-grid">${[
   ['Globe2', '市场与渠道', '明确目标市场，筛选符合业务条件的经销商与渠道伙伴。'],
   ['Handshake', '商务引荐', '先匿名沟通合作意向，双方授权后再交换联络信息。'],
   ['ClipboardList', '项目跟进', '记录会谈结论、约定交付物、关键节点和责任人。'],
 ]
   .map(([g, title, s]) => `<article>${icon(g, 25)}<h3>${title}</h3><p>${s}</p></article>`)
   .join('')}</div>
 <footer><span>際會 · 3HK　 /　 AIconnect 2.0</span>${btn('inquiry', '申请合作', 'ArrowUpRight', 'link', '申请合作')}</footer></main></div>`;
}
