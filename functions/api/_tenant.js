import { InputError } from './_gate.js';

// Capture the authenticated identity once for every query in a request.
// Never accept a space, user ID or owner flag from the request payload.
export function workspaceStore(env, actor) {
  if (typeof actor === 'string') {
    if (/^user:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(actor)) {
      return personalStore(env.DB, actor.slice(5));
    }
    const admins = String(env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase());
    if (
      ['workspace-owner', 'owner', 'restore-test'].includes(actor) ||
      (/^[^:\s@]+@[^:\s@]+$/.test(actor) && admins.includes(actor))
    ) {
      return ownerStore(env.DB, actor);
    }
  }
  throw new InputError('工作空间身份无效，请重新登录。', 403);
}

function personalStore(db, userId) {
  return {
    // Read revision and data in one SQLite snapshot. Imported inquiries belong
    // to this account only and never enter the public inbox or AI context.
    snapshot({ includeInquiries = true } = {}) {
      const sql = `
        SELECT 'revision' AS collection, COALESCE(MAX(revision),0) AS payload
        FROM hub_personal_revisions WHERE user_id=?
        UNION ALL SELECT collection,payload FROM hub_personal_records WHERE user_id=?`;
      return db.prepare(includeInquiries ? sql : sql + " AND collection <> 'inquiries'").bind(userId, userId);
    },
    writes(revision, changes) {
      return [
        db
          .prepare('INSERT INTO hub_personal_revisions (user_id,revision,changed_count) VALUES (?,?,?)')
          .bind(userId, revision, changes.length),
        db
          .prepare(`
            INSERT INTO hub_personal_records (user_id,collection,id,payload,revision)
            SELECT ?,json_extract(value,'$.table'),json_extract(value,'$.record.id'),json_extract(value,'$.record'),?
            FROM json_each(?) WHERE 1
            ON CONFLICT(user_id,collection,id) DO UPDATE SET payload=excluded.payload,revision=excluded.revision`)
          .bind(userId, revision, JSON.stringify(changes)),
      ];
    },
    hasRevision(revision) {
      return db
        .prepare('SELECT revision FROM hub_personal_revisions WHERE user_id=? AND revision=?')
        .bind(userId, revision)
        .first();
    },
  };
}

function ownerStore(db, actor) {
  return {
    snapshot({ includeInquiries = true } = {}) {
      const sql = `
        SELECT 'revision' AS collection, COALESCE(MAX(revision),0) AS payload FROM hub_revisions
        UNION ALL SELECT collection,payload FROM hub_records`;
      return db.prepare(includeInquiries ? sql + " UNION ALL SELECT 'inquiries',payload FROM hub_inquiries" : sql);
    },
    writes(revision, changes) {
      const batch = [
        db
          .prepare('INSERT INTO hub_revisions (revision,actor,changed_count) VALUES (?,?,?)')
          .bind(revision, actor, changes.length),
      ];
      const records = changes.filter((c) => c.table !== 'inquiries');
      const inquiries = changes.filter((c) => c.table === 'inquiries');
      if (records.length) {
        batch.push(
          db
            .prepare(`
              INSERT INTO hub_records (collection,id,payload,revision)
              SELECT json_extract(value,'$.table'),json_extract(value,'$.record.id'),json_extract(value,'$.record'),?
              FROM json_each(?) WHERE 1
              ON CONFLICT(collection,id) DO UPDATE SET payload=excluded.payload,revision=excluded.revision`)
            .bind(revision, JSON.stringify(records)),
        );
      }
      if (inquiries.length) {
        batch.push(
          db
            .prepare(`
              INSERT INTO hub_inquiries (id,payload)
              SELECT json_extract(value,'$.record.id'),json_extract(value,'$.record')
              FROM json_each(?) WHERE 1
              ON CONFLICT(id) DO UPDATE SET payload=excluded.payload`)
            .bind(JSON.stringify(inquiries)),
        );
      }
      return batch;
    },
    hasRevision(revision) {
      return db.prepare('SELECT revision FROM hub_revisions WHERE revision=?').bind(revision).first();
    },
  };
}
