import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

const migrations = [
  '0002_workspace.sql',
  '0003_personal_spaces.sql',
  '0004_accounts.sql',
  '0005_circle_grants.sql',
].map((file) => readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'));

export function openLocalDatabase(path) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  for (const migration of migrations) db.exec(migration);

  // Implements the small D1 prepared-statement surface used by the APIs.
  function prepare(sql, params = []) {
    const stmt = db.prepare(sql);
    return {
      bind: (...values) => prepare(sql, values),
      first: async () => stmt.get(...params),
      all: async () => ({ results: stmt.all(...params) }),
      run: async () => stmt.run(...params),
      execute() {
        if (stmt.columns().length) return { results: stmt.all(...params) };
        stmt.run(...params);
        return { results: [] };
      },
    };
  }
  return {
    prepare,
    async batch(statements) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = statements.map((stmt) => stmt.execute());
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close: () => db.close(),
  };
}
