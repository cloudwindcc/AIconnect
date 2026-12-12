import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, cpSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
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
  'Pages middleware, private workspace and public form work on isolated local D1',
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
    cpSync(join(project, 'migrations/0002_workspace.sql'), join(cwd, 'init.sql'));
    mkdirSync(join(cwd, 'dist'));
    writeFileSync(join(cwd, 'dist/index.html'), '<p>Test</p>');
    writeFileSync(
      join(cwd, 'wrangler.toml'),
      [
        'name = "hub-pages-test"',
        'pages_build_output_dir = "dist"',
        'compatibility_date = "2026-06-21"',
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
    const headers = { authorization: 'Bearer ' + key, 'content-type': 'application/json', origin };
    const read = () => request('/api/workspace', { headers });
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
    assert.equal((await (await read()).json()).data.inquiries.length, 1);
    const scan = await request('/api/scan-business-card', {
      method: 'POST',
      headers,
      body: JSON.stringify({ image: 'data:image/png;base64,iVBORw0KGgo=' }),
    });
    assert.equal(scan.status, 503);
    assert.match((await scan.json()).error, /手动/);
  },
);
