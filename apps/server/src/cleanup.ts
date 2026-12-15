import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./lib/config.js";
import { pool } from "./lib/db.js";

const KEEP = ["aoji", "kyonicchi"];
const apply = process.argv.includes("--apply");

function targetLabel() {
  try {
    const u = new URL(config.databaseUrl);
    return `${u.protocol}//${u.host}${u.pathname}`;
  } catch {
    return "(unparsable DATABASE_URL)";
  }
}

async function counts(c: any) {
  const tables = ["users", "messages", "message_attachments", "notifications", "music_queue", "music_history", "experience_transactions", "user_activity", "voice_sessions", "system_events", "user_sessions"] as const;
  const out: Record<string, number> = {};
  for (const t of tables) {
    const r = await c.query(`SELECT count(*)::int AS n FROM ${t}`);
    out[t] = r.rows[0].n;
  }
  return out;
}

async function main() {
  console.log(`Target: ${targetLabel()}`);
  console.log(apply ? "Mode: APPLY (deletes will run)" : "Mode: dry-run (no deletes; pass --apply to execute)");

  let client;
  try {
    client = await pool.connect();
  } catch (e: any) {
    console.error(`Could not connect to ${targetLabel()}: ${e?.code ?? e?.message ?? e}`);
    console.error("Check that DATABASE_URL in .env points at a reachable Postgres (use the EXTERNAL connection string for hosted DBs).");
    process.exitCode = 1;
    await pool.end().catch(() => {});
    return;
  }
  try {
    await client.query("BEGIN");

    const kept = await client.query(
      `SELECT id, username, username_lower, role, exp, level FROM users WHERE username_lower = ANY($1) ORDER BY username_lower`,
      [KEEP],
    );
    const found = kept.rows.map((r: any) => r.username_lower);
    const missing = KEEP.filter((k) => !found.includes(k));
    if (missing.length) {
      await client.query("ROLLBACK");
      console.error(`Aborting: retained user(s) not found in this database: ${missing.join(", ")}`);
      process.exitCode = 1;
      return;
    }
    console.log("Retained users:");
    for (const r of kept.rows) console.log(`  ${r.username} (role=${r.role}, exp=${r.exp}, level=${r.level})`);

    const before = await counts(client);
    console.log("Before:", before);

    if (!apply) {
      await client.query("ROLLBACK");
      console.log("Dry-run only — nothing was deleted.");
      return;
    }

    const atts = await client.query(`SELECT storage_key, thumb_key FROM message_attachments`);
    const musicThumbs = await client.query(`SELECT thumb_key FROM music_queue WHERE thumb_key IS NOT NULL`);
    const removedAvatars = await client.query(
      `SELECT avatar_key FROM users WHERE username_lower <> ALL($1) AND avatar_key IS NOT NULL`,
      [KEEP],
    );
    const filesToRemove = new Set<string>();
    for (const a of atts.rows) {
      if (a.storage_key) filesToRemove.add(path.join(config.uploadDir, path.basename(a.storage_key)));
      if (a.thumb_key) filesToRemove.add(path.join(config.thumbDir, path.basename(a.thumb_key)));
    }
    for (const a of musicThumbs.rows) {
      if (a.thumb_key) filesToRemove.add(path.join(config.thumbDir, path.basename(a.thumb_key)));
    }
    for (const a of removedAvatars.rows) {
      if (a.avatar_key) filesToRemove.add(path.join(config.uploadDir, path.basename(a.avatar_key)));
    }

    const del = async (sql: string, params?: any[]) => {
      const r = await client.query(sql, params);
      console.log(`deleted ${r.rowCount ?? 0} row(s): ${sql.slice(0, 60)}...`);
    };

    await del(`DELETE FROM notifications`);
    await del(`DELETE FROM music_history`);
    await del(`DELETE FROM music_queue`);
    await del(`DELETE FROM experience_transactions`);
    await del(`DELETE FROM user_activity`);
    await del(`DELETE FROM voice_sessions`);
    await del(`DELETE FROM system_events`);
    await del(`DELETE FROM messages`);
    await del(`DELETE FROM users WHERE username_lower <> ALL($1)`, [KEEP]);
    await del(`UPDATE users SET role='creator' WHERE username_lower='aoji'`);

    const after = await counts(client);
    console.log("After:", after);

    const remaining = await client.query(`SELECT username, role FROM users ORDER BY username`);
    console.log("Remaining users:", remaining.rows.map((r: any) => `${r.username} (${r.role})`).join(", ") || "(none)");

    await client.query("COMMIT");

    let removedFiles = 0;
    for (const f of filesToRemove) {
      try {
        await fs.unlink(f);
        removedFiles++;
      } catch { }
    }
    console.log(`Commit done. Removed ${removedFiles} stored file(s) from local upload/thumb dirs (missing files ignored).`);
  } catch (e) {
    console.error("Cleanup failed, transaction rolled back:", e);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end().catch(() => {});
  }
}

await main();
