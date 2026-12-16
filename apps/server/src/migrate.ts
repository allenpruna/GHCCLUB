import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "./lib/db.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Find migrations directory - try multiple locations
async function findMigDir(): Promise<string> {
  // 1. From src: projectRoot = __dirname/../.. -> apps/server/migrations
  let projectRoot = path.resolve(__dirname, "../..");
  let migDir = path.join(projectRoot, "apps/server/migrations");
  try {
    await fs.readdir(migDir);
    return migDir;
  } catch {}

  // 2. From apps/server: projectRoot = __dirname/.. -> migrations
  projectRoot = path.resolve(__dirname, "..");
  migDir = path.join(projectRoot, "migrations");
  try {
    await fs.readdir(migDir);
    return migDir;
  } catch {}

  // 3. From process.cwd (project root): apps/server/migrations
  migDir = path.join(process.cwd(), "apps/server/migrations");
  try {
    await fs.readdir(migDir);
    return migDir;
  } catch {}

  // 4. From process.cwd (apps/server): migrations
  migDir = path.join(process.cwd(), "migrations");
  try {
    await fs.readdir(migDir);
    return migDir;
  } catch {}

  throw new Error("Migrations directory not found");
}

let MIG_DIR: string;

async function initMigDir() {
  MIG_DIR = await findMigDir();
  console.log(`[migrate] using directory: ${MIG_DIR}`);
}

export async function migrate() {
  await initMigDir();
  const files = (await fs.readdir(MIG_DIR)).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) {
    const sql = await fs.readFile(path.join(MIG_DIR, f), "utf8");
    await pool.query(sql);
    console.log(`[migrate] applied ${f}`);
  }
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` || process.argv[1]?.endsWith("migrate.ts") || process.argv[1]?.endsWith("migrate.js")) {
  migrate().then(() => pool.end()).catch((e) => { console.error(e); process.exit(1); });
}