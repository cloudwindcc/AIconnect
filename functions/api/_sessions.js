const encoder = new TextEncoder();
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
export const randomSecret = (size = 32) => hex(crypto.getRandomValues(new Uint8Array(size)));
export const hash = async (value) =>
  hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));

export const sessionToken = (request) =>
  /^Bearer (hub1_[a-f0-9]{64})$/i.exec(request.headers.get('authorization') || '')?.[1];

export async function sessionActor(db, token) {
  const row = await db.prepare(`
    SELECT a.id, a.owner FROM hub_account_sessions s
    JOIN hub_accounts a ON a.id=s.account_id
    WHERE s.token_hash=? AND s.expires>unixepoch() AND a.password_hash IS NOT NULL
  `).bind(await hash(token)).first();
  if (!row) return null;
  return row.owner === 1 ? 'workspace-owner' : 'user:' + row.id;
}

// Do not issue sessions against an obsolete password after a concurrent change.
export async function issueSession(db, account) {
  const token = 'hub1_' + randomSecret();
  const expires = Math.floor(Date.now() / 1000) + 8 * 3600;
  const row = await db.prepare(`
    INSERT INTO hub_account_sessions(token_hash, account_id, expires)
    SELECT ?, id, ? FROM hub_accounts WHERE id=? AND password_hash=? RETURNING account_id
  `).bind(await hash(token), expires, account.id, account.password_hash).first();
  if (!row) return null;
  return { token, expires, identifier: account.identifier, owner: account.owner === 1 };
}
