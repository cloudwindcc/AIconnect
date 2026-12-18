import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, cpSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

const project = fileURLToPath(new URL('../', import.meta.url));
const wrangler = join(project, 'node_modules/wrangler/bin/wrangler.js');

test(
  'Pages middleware isolates owner, invited accounts and public submissions on local D1',
  { timeout: 60_000 },
  async (t) => {
    // Never load the active Wrangler file, account, .dev.vars or real database.
    const cwd = mkdtempSync(join(tmpdir(), 'hub-pages-test-'));
    const env = {
      PATH: process.env.PATH,
      HOME: cwd,
      TMPDIR: cwd,
      XDG_CONFIG_HOME: cwd,
      WRANGLER_SEND_METRICS: 'false',
      WRANGLER_LOG: 'error',
      CI: '1',
    };
    const key = randomBytes(32).toString('hex');
    const hash = createHash('sha256').update(key).digest('hex');
    let pages;
    t.after(async () => {
      if (pages && pages.exitCode === null && !pages.signalCode) {
        const killed = once(pages, 'exit');
        // Wrangler's CLI owns an additional node process. Stop the isolated
        // test process group before removing the server's working directory.
        const stop = (signal) => {
          if (process.platform === 'win32') pages.kill(signal);
          else
            try {
              process.kill(-pages.pid, signal);
            } catch (error) {
              if (error.code !== 'ESRCH') throw error;
            }
        };
        stop('SIGTERM');
        const force = setTimeout(() => stop('SIGKILL'), 1800);
        await killed;
        clearTimeout(force);
      }
      rmSync(cwd, { recursive: true, force: true });
    });
    cpSync(join(project, 'functions'), join(cwd, 'functions'), { recursive: true });
    cpSync(join(project, 'src/domain'), join(cwd, 'src/domain'), { recursive: true });
    const migrations = ['0002_workspace.sql', '0003_personal_spaces.sql', '0004_accounts.sql', '0005_circle_grants.sql'];
    writeFileSync(
      join(cwd, 'init.sql'),
      migrations.map((file) => readFileSync(join(project, 'migrations', file), 'utf8')).join('\n'),
    );
    mkdirSync(join(cwd, 'dist'));
    writeFileSync(join(cwd, 'dist/index.html'), '<p>Test</p>');
    writeFileSync(
      join(cwd, 'wrangler.toml'),
      [
        'name = "hub-pages-test"',
        'pages_build_output_dir = "dist"',
        'compatibility_date = "2026-06-21"',
        'compatibility_flags = ["nodejs_compat"]',
        '[[d1_databases]]',
        'binding = "DB"',
        'database_name = "hub-pages-test"',
        'database_id = "' + randomUUID() + '"',
      ].join('\n'),
    );
    writeFileSync(join(cwd, '.dev.vars'), 'HUB_KEY_HASH=' + hash + '\n', { mode: 0o600 });
    execFileSync(process.execPath, [wrangler, 'd1', 'execute', 'DB', '--local', '--file', 'init.sql'], {
      cwd,
      env,
      timeout: 20_000,
    });
    const probe = createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const port = probe.address().port;
    await new Promise((resolve) => probe.close(resolve));
    const origin = 'http://127.0.0.1:' + port;
    pages = spawn(
      process.execPath,
      [
        wrangler,
        'pages',
        'dev',
        'dist',
        '--ip',
        '127.0.0.1',
        '--port',
        String(port),
        '--inspector-port',
        '0',
      ],
      {
        cwd,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
      },
    );
    let logs = '';
    for (const stream of [pages.stdout, pages.stderr])
      stream.on('data', (d) => {
        logs += d.toString();
      });
    const request = (path, options = {}) =>
      fetch(origin + path, { redirect: 'error', signal: AbortSignal.timeout(6_000), ...options });
    let ready = false;
    for (let i = 0; i < 90 && pages.exitCode === null; i++) {
      try {
        const resp = await request('/');
        if ((await resp.text()).includes('<p>Test</p>')) {
          ready = true;
          break;
        }
      } catch {
        /* wait for workerd */
      }
      await delay(150);
    }
    assert.ok(ready, 'Pages did not start. ' + logs.slice(-1000));
    for (const path of ['workspace', 'companies', 'reports', 'export', 'scan-business-card', 'analysis']) {
      const res = await request('/api/' + path);
      assert.equal(res.status, 401, path);
    }
    const auth = (token) => ({ authorization: 'Bearer ' + token, 'content-type': 'application/json', origin });
    const headers = auth(key);
    const read = (token = key) => request('/api/workspace', { headers: auth(token) });
    const empty = await read();
    assert.equal(empty.status, 200, 'D1 unavailable. ' + logs.slice(-1000));
    assert.equal((await empty.json()).revision, 0);
    const changes = Array.from({ length: 250 }, (_, i) => ({
      table: 'contacts',
      record: { id: 'p' + i, advisor: true, name: '测试', notes: 'Unicode 中文'.repeat(20), group: null },
    }));
    changes.push({ table: 'companies', record: { id: 'c', name: null } });
    const write = () =>
      request('/api/workspace', { method: 'POST', headers, body: JSON.stringify({ revision: 0, changes }) });
    const saved = await write();
    assert.equal(saved.status, 200, 'D1 batch failed. ' + logs.slice(-1000));
    const state = await saved.json();
    assert.equal(state.revision, 1);
    assert.equal(state.data.contacts.length, 250);
    assert.deepEqual(
      state.data.contacts.find((x) => x.id === 'p0'),
      changes[0].record,
    );
    assert.equal((await write()).status, 409);
    const post = await request('/api/inquiry', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({
        name: 'Test',
        kind: '合作',
        contact: 'example@example.test',
        notes: '示例需求',
      }),
    });
    assert.equal(post.status, 201);
    const original = await (await read()).json();
    assert.equal(original.data.inquiries.length, 1);
    const scan = await request('/api/scan-business-card', {
      method: 'POST',
      headers,
      body: JSON.stringify({ image: 'data:image/png;base64,iVBORw0KGgo=' }),
    });
    assert.equal(scan.status, 503);
    assert.match((await scan.json()).error, /手动/);

    const account = (body, token) =>
      request('/api/account', {
        method: 'POST',
        headers: token ? auth(token) : { 'content-type': 'application/json', origin },
        body: JSON.stringify(body),
      });
    const password = randomBytes(16).toString('hex') + 'Aa1!';
    const activate = async (identifier) => {
      const invite = await account({ action: 'invite', identifier }, key);
      assert.ok(invite.ok, 'Invite failed: ' + invite.status);
      const { code } = await invite.json();
      assert.ok(code);
      const result = await account({ action: 'activate', identifier, code, password });
      assert.ok(result.ok, 'Activation failed: ' + result.status);
      const { token } = await result.json();
      assert.ok(token);
      const fresh = await read(token);
      assert.equal(fresh.status, 200);
      const snapshot = await fresh.json();
      assert.equal(snapshot.revision, 0);
      assert.deepEqual(Object.values(snapshot.data).flat(), []);
      return token;
    };
    const savePersonal = async (token, name) => {
      // Reuse the owner's IDs in both accounts, including a public inquiry ID.
      const contact = { id: 'p0', name };
      const inquiry = { id: original.data.inquiries[0].id, name };
      const result = await request('/api/workspace', {
        method: 'POST',
        headers: auth(token),
        body: JSON.stringify({
          revision: 0,
          changes: [
            { table: 'contacts', record: contact },
            { table: 'inquiries', record: inquiry },
          ],
        }),
      });
      assert.equal(result.status, 200);
      const snapshot = await result.json();
      assert.equal(snapshot.revision, 1);
      assert.deepEqual(snapshot.data.contacts, [contact]);
      assert.deepEqual(snapshot.data.inquiries, [inquiry]);
      assert.deepEqual(snapshot.data.companies, []);
      return snapshot;
    };
    const identifier = 'alice@example.test';
    const alice = await activate(identifier);
    for (const path of ['companies', 'companies/1', 'reports', 'export', 'import', 'advisors']) {
      const denied = await request('/api/' + path, { headers: auth(alice) });
      assert.ok([401, 403, 404].includes(denied.status), path + ' should be inaccessible');
    }
    const inbox = await request('/api/inquiry', { headers: auth(alice) });
    assert.equal(inbox.status, 405);
    const first = await savePersonal(alice, '甲');
    const bob = await activate('bob@example.test');
    const second = await savePersonal(bob, '乙');
    assert.equal((await request('/api/circles')).status, 401);
    async function circle(token, body, expected = 200) {
      const response = await request('/api/circles', {
        headers: auth(token),
        ...(body && { method: 'POST', body: JSON.stringify(body) }),
      });
      assert.equal(response.status, expected, 'circle ' + (body?.action || 'overview') + ': ' + logs.slice(-300));
      return response.json();
    }
    await circle(alice, { action: 'profile', name: '甲商会' });
    const code = (await circle(alice)).profile.code;
    await circle(key, { action: 'apply', name: '个人', code, purpose: '会员活动' });
    const id = (await circle(alice)).incoming[0].id;
    await circle(bob, { action: 'preview', id }, 409);
    assert.equal((await circle(key)).cards.length, 0);
    const { cards, revision } = await circle(alice, { action: 'preview', id });
    assert.deepEqual(cards.map((r) => r.id), ['p0']);
    await circle(alice, { action: 'approve', id, revision, ids: ['p0'], days: 30 });
    const circleState = await circle(key);
    assert.deepEqual(circleState.cards.map((r) => r.name), ['甲']);
    const cardId = circleState.cards[0].id;
    assert.notEqual(cardId, 'p0');
    assert.deepEqual((await circle(bob)).cards, []);
    const intro = { action: 'introduce', cardId, grantId: id, reason: '请协助介绍' };
    await circle(bob, intro, 409);
    await circle(key, intro);
    const message = (await circle(alice)).introductions[0];
    await circle(alice, { action: 'reply', id: message.id, accept: true, reply: '可以' });
    assert.equal((await circle(key)).introductions[0].status, 'accepted');
    await circle(alice, { action: 'revoke', id });
    assert.deepEqual((await circle(key)).cards, []);
    await circle(key, intro, 409);
    assert.deepEqual(await (await read(alice)).json(), first);
    assert.deepEqual(await (await read(bob)).json(), second);
    assert.deepEqual(await (await read()).json(), original);

    assert.ok((await account({ action: 'logout' }, alice)).ok);
    assert.equal((await read(alice)).status, 401);
    const login = await account({ action: 'login', identifier, password });
    assert.ok(login.ok, 'Login failed: ' + login.status);
    const { token } = await login.json();
    assert.ok(token && token !== alice);
    assert.deepEqual(await (await read(token)).json(), first);
    assert.equal((await read(alice)).status, 401);
    assert.deepEqual(await (await read(bob)).json(), second);
    assert.deepEqual(await (await read()).json(), original);
  },
);
