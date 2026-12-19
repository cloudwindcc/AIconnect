import { btn, icon, section } from './ui.js';
import { escapeHtml as h } from './security/html.js';

// Display local numbers without changing the canonical identifier used by the server.
export const displayIdentifier = (value = '') =>
  value.replace(/^\+86(1[3-9]\d{9})$/, '$1').replace(/^\+852(\d{8})$/, '$1');

const identifier = (autocomplete = 'username') => `<label>邮箱或手机号
  <input name="identifier" required autocomplete="${autocomplete}" autocapitalize="none" spellcheck="false"
  aria-describedby="phone-hint" maxlength="254" placeholder="输入邮箱或手机号" autofocus></label>
  <small id="phone-hint">内地手机号填 11 位，香港手机号填 8 位，均无需加区号。</small>`;
const password = (create) => `<label>${create ? '设置密码' : '密码'}
  <input name="password" type="password" required maxlength="256" minlength="15"
  placeholder="${create ? '至少 15 个字符，建议用长短语' : '输入密码'}"
  autocomplete="${create ? 'new-password' : 'current-password'}" enterkeyhint="go"></label>`;
const submit = (label) => `<button type="submit" class="primary">${label}${icon('ArrowRight')}</button>`;
const views = {
  login: ['登录个人空间', '登录'],
  activate: ['开通个人空间', '开通并登录'],
  'key-login': ['原空间密钥登录', '登录'],
  'bind-owner': ['绑定原空间账号', '确认绑定或重设密码'],
  invite: ['邀请新用户', '生成一次性邀请码'],
};

export function accountDialog(mode, modal, submitForm) {
  const [title, action] = views[mode];
  const back = btn('login', '返回账号登录', '', 'link');
  let layout;
  if (mode === 'key-login') {
    layout = `<label>工作空间密钥<input name="key" type="password" autocomplete="off" required
      placeholder="输入或粘贴密钥" maxlength="512" autofocus autocapitalize="none" spellcheck="false" enterkeyhint="go"></label>
      ${submit(action)}${back}`;
  } else if (mode === 'invite') {
    layout = `<p>为受邀人开通独立的空白空间。请自行核实身份，再把邀请码交给本人。重新生成会使旧码失效。</p>
      ${identifier('off')}${submit(action)}`;
  } else if (mode === 'bind-owner') {
    layout = `<p>请填写你自己的账号。它可以访问当前全部资料。再次绑定同一账号将重设密码并退出该账号的其他会话，原密钥继续有效。</p>
      ${identifier()}${password(true)}${submit(action)}`;
  } else if (mode === 'activate') {
    layout = `<p>填写受邀时使用的账号。开通后可导入自己的会员和人脉。</p>
      ${identifier()}<label>一次性邀请码<input name="code" required autocomplete="one-time-code"
      autocapitalize="none" spellcheck="false" placeholder="粘贴邀请人提供的代码"></label>
      ${password(true)}${submit(action)}${back}`;
  } else {
    layout = `${identifier()}${password(false)}${submit(action)}
      <div class="row between wrap">${btn('activate','首次受邀开通','','link')}${btn('key-login','原空间密钥登录','','link quiet')}</div>`;
  }
  modal(title, `<div class="key-login">${layout}</div>`, submitForm);
}

export function inviteResult({ identifier, code }) {
  return `<div class="key-login"><p>仅供 <b>${h(displayIdentifier(identifier))}</b> 开通独立空间。邀请码在 24 小时内有效，只能使用一次。</p>
    <label>一次性邀请码<input readonly id="invite-code" value="${h(code)}" autocomplete="off"></label>
    ${btn('copy-invite', '复制开通说明和邀请码', 'Copy', 'primary')}
    <small>系统不会自动发送邮件或短信。请通过已核实的联系方式私下转交。</small></div>`;
}

export function accountSettings(account) {
  return section('登录账号',
    `<p>${account ? h(displayIdentifier(account.identifier)) : '原空间密钥'} · ${account && !account.owner ? '个人空间' : '原空间'}</p>
     <p>本空间的会员、人脉与 AI 分析仅使用本账号的资料。刷新或退出后需要重新登录。</p>
     <div class="row wrap">
       ${!account ? btn('bind-owner','绑定我的账号','LockKeyhole','light') : ''}
       ${!account || account.owner ? btn('invite','邀请新用户','Plus','light') : ''}
       ${btn('lock','退出登录','LockKeyhole','light')}
     </div>`);
}
