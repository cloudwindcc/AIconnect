// Maintenance tool. Nothing here, including the input JSON, goes in dist/.
import { constants } from 'node:fs';
import { open, realpath, lstat } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { onRequest as workspace } from '../functions/api/workspace.js';
import { verified } from '../functions/api/_gate.js';
import { openLocalDatabase } from '../server/sqlite.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
const targets = { local: 'http://127.0.0.1:4763', production: 'https://hub.3hk.xyz' };
const tables = [
  'contacts',
  'companies',
  'affiliations',
  'relationships',
  'needs',
  'resources',
  'tasks',
  'interactions',
  'introductions',
  'deals',
  'engagements',
  'milestones',
  'payments',
  'costs',
  'matches',
  'inquiries',
];

class TransferError extends Error {}
function ensure(condition, message) {
  if (!condition) throw new TransferError(message);
}

function parse(args) {
  const [action, ...options] = args;
  ensure(
    ['import', 'check', 'backup'].includes(action),
    '用法：node scripts/transfer.mjs backup|import|check [--production] [--file 文件名]',
  );
  let file,
    production = false;
  while (options.length) {
    const value = options.shift();
    if (value === '--production' && !production) production = true;
    else if (value === '--file' && action !== 'backup' && !file) {
      file = options.shift();
      ensure(file && !file.startsWith('--'), '缺少快照文件名');
    } else throw new TransferError('不支持此命令参数');
  }
  return { action, file: file || 'batch.json', production };
}

async function privateHome(production) {
  ensure(!production || !process.env.HUB_HOME, '生产操作禁止覆盖私有目录');
  const home = resolve(process.env.HUB_HOME || join(project, '.private'));
  const folder = await lstat(home);
  ensure(folder.isDirectory() && !(folder.mode & 0o077), '私有目录必须由当前用户独占，且不得为符号链接');
  return await realpath(home);
}

async function readPrivate(home, filename, secret = false) {
  const path = isAbsolute(filename)
    ? filename
    : filename.startsWith('.private/')
      ? resolve(home, filename.slice('.private/'.length))
      : resolve(home, filename);
  const within = relative(home, path);
  ensure(
    within && !within.startsWith('..' + sep) && within !== '..' && !isAbsolute(within),
    '只能使用私有目录内的文件',
  );
  ensure((await realpath(path)) === resolve(path), '不支持符号链接');
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await handle.stat();
    ensure(
      info.isFile() && !(!secret && basename(path) === 'key') && !(info.mode & 0o077),
      '密钥、快照和批次必须是仅当前用户可读的普通文件',
    );
    return await handle.readFile({ encoding: 'utf8' });
  } finally {
    await handle.close();
  }
}

export async function connect(home, target) {
  ensure(Object.hasOwn(targets, target), '无效的环境');
  const base = targets[target];
  async function send(path, options) {
    const url = base + path;
    const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(30_000) });
    ensure(!response.redirected && (!response.url || response.url === url), '目标地址发生变化，已中止操作');
    return response;
  }
  if (target === 'production') {
    for (const path of ['/api/workspace', '/api/export', '/api/reports']) {
      const res = await send(path, { method: 'GET' });
      await res.body?.cancel();
      ensure(res.status === 401, '生产环境尚未通过匿名访问隔离测试，已停止操作');
    }
  }
  const key = (await readPrivate(home, 'key', true)).trim();
  ensure(/^[!-~]{32,512}$/.test(key), '工作空间密钥无效');
  return async function request(body) {
    const res = await send('/api/workspace', {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    ensure(res.status !== 409, '检测到并发更新，请重新检查后重试');
    ensure(res.status === 200, '私有工作空间请求失败，HTTP ' + res.status);
    const state = await res.json();
    ensure(Number.isSafeInteger(state?.revision) && state.revision >= 0, '版本号无效');
    records(state.data, true);
    return state;
  };
}

function records(data, full = false) {
  ensure(data && typeof data === 'object' && !Array.isArray(data), '批次或快照格式无效');
  const rows = [];
  if (full)
    ensure(
      tables.every((table) => Array.isArray(data[table])),
      '快照缺少记录表',
    );
  for (const [table, items] of Object.entries(data)) {
    ensure(tables.includes(table) && Array.isArray(items), '未知记录表或表格式无效');
    const seen = new Set();
    for (const record of items) {
      ensure(
        typeof record?.id === 'string' && record.id.trim() && !seen.has(record.id),
        '缺少有效标识或存在重复记录',
      );
      seen.add(record.id);
      rows.push({ table, record });
    }
  }
  return rows;
}

function compare(rows, data) {
  const index = Object.fromEntries(tables.map((t) => [t, new Map(data[t].map((r) => [r.id, r]))]));
  const additions = [];
  let conflicts = 0;
  for (const row of rows) {
    const found = index[row.table].get(row.record.id);
    if (!found) additions.push(row);
    else if (!isDeepStrictEqual(found, row.record)) conflicts++;
  }
  return { additions, conflicts };
}

async function restoreTest(rows) {
  if (!rows.length) return;
  // Exercise the real validation, migration and transaction in memory before
  // calling a backup recoverable. Do not touch the user's live SQLite file.
  const db = openLocalDatabase(':memory:');
  try {
    const request = new Request(targets.local + '/api/workspace', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision: 0, changes: rows }),
    });
    const response = await workspace({ request, env: { DB: db }, data: { [verified]: 'restore-test' } });
    ensure(response.status === 200, '快照未通过内存恢复检查，请保留原始数据库');
    const { data } = await response.json();
    const result = compare(rows, data);
    ensure(
      records(data, true).length === rows.length && !result.conflicts && !result.additions.length,
      '恢复后的记录比对失败',
    );
  } finally {
    db.close();
  }
}

export async function transfer(args) {
  const { action, file, production } = parse(args);
  const target = production ? 'production' : 'local';
  const home = await privateHome(production);
  const request = await connect(home, target);
  const state = await request();
  function counts(snapshot) {
    return {
      target,
      revision: snapshot.revision,
      counts: Object.fromEntries(tables.map((t) => [t, snapshot.data[t].length])),
    };
  }
  if (action === 'backup') {
    const name = 'hub-' + new Date().toISOString().replace(/:/g, '-') + '-' + target + '.backup.json';
    const handle = await open(join(home, name), 'wx', 0o600);
    try {
      await handle.writeFile(JSON.stringify(state, null, 2) + '\n');
      await handle.sync();
    } finally {
      await handle.close();
    }
    const copy = JSON.parse(await readPrivate(home, name));
    ensure(isDeepStrictEqual(copy, state), '备份文件与源数据不一致');
    await restoreTest(records(copy.data, true));
    return { ...counts(state), backup: name, restoreVerified: true };
  }
  const batch = JSON.parse(await readPrivate(home, file));
  const rows = records(batch?.data ?? batch, !!batch?.data);
  const { additions, conflicts } = compare(rows, state.data);
  const identical = rows.length - additions.length - conflicts;
  if (action === 'check')
    return { ...counts(state), batch: rows.length, identical, missing: additions.length, conflicts };
  ensure(!conflicts, '已存在 ' + conflicts + ' 条内容不同的同标识记录，导入已中止，没有覆盖任何记录');
  if (!additions.length) return { ...counts(state), added: 0, identical };
  const saved = await request({ revision: state.revision, changes: additions });
  const verifiedState = await request();
  const result = compare(rows, verifiedState.data);
  ensure(
    saved.revision === state.revision + 1 && !result.conflicts && !result.additions.length,
    '导入后校验不一致，请先运行 check 确认状态',
  );
  return { ...counts(verifiedState), added: additions.length, identical };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    console.log(JSON.stringify(await transfer(process.argv.slice(2)), null, 2));
  } catch (error) {
    // Errors from file/transport/JSON libraries may echo personal data.
    console.error(
      error instanceof TransferError
        ? error.message
        : '操作未完成，请核对私有目录、文件权限、数据格式和服务连接。',
    );
    process.exitCode = 1;
  }
}
