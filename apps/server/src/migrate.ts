import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "./lib/db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "../../../"); // apps/server/src -> project root
const migDir = path.join(projectRoot, "apps/server/migrations");
const altDir = path.join(process.cwd(), "migrations");

async function load() {
  for (const dir of [migDir, altDir]) {
    try {
      const files = (await fs.readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
      for (const f of files) {
        const sql = await fs.readFile(path.join(dir, f), "utf8");
        await pool.query(sql);
        console.log(`[migrate] applied ${f}`);
      }
      if (files.length) return;
    } catch { /* try next */ }
  }
  throw new Error("No migrations found");
}
export async function migrate() {
  const cwdDir = path.join(process.cwd(), "apps/server/migrations");
  const localDir = path.join(process.cwd(), "migrations");
  const rootDir = path.join(projectRoot, "apps/server/migrations");
  for (const dir of [rootDir, cwdDir, localDir, migDir, altDir]) {
    try {
      const files = (await fs.readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
      if (!files.length) continue;
      for (const f of files) {
        await pool.query(await fs.readFile(path.join(dir, f), "utf8"));
        console.log(`[migrate] ${f}`);
      }
      return;
    } catch { /* next */ }
  }
  await load();
}
if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` || process.argv[1]?.endsWith("migrate.ts") || process.argv[1]?.endsWith("migrate.js")) {
  migrate().then(() => pool.end()).catch((e) => { console.error(e); process.exit(1); });
}