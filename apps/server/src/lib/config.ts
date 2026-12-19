import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "../../../..");

dotenv.config({ path: path.resolve(root, ".env") });

function int(v: string | undefined, dflt: number) {
  const n = v ? parseInt(v, 10) : NaN;
  return Number.isFinite(n) ? n : dflt;
}

export const config = {
  port: int(process.env.PORT, 8787),
  host: process.env.HOST ?? "0.0.0.0",
  nodeEnv: process.env.NODE_ENV ?? "development",
  databaseUrl:
    process.env.DATABASE_URL ?? "postgres://ghc:ghc_dev_only@localhost:5433/ghc_club",
  clubPasscode: process.env.CLUB_PASSCODE ?? "",
  sessionSecret: process.env.SESSION_SECRET ?? "dev-only-change-me-please-32chars!!",
  adminUsername: (process.env.ADMIN_USERNAME ?? "").trim().toLowerCase(),
  vapidPublicKey: process.env.VAPID_PUBLIC_KEY ?? "BDClCcG25FyMKZtbe2NOa3OLC4CPi4XV5mwFdcJFGCVtGWKJIv1LD3Hw3c7PKH0dOUKIm4VpME-pz0Ri2WShsd0",
  vapidPrivateKey: process.env.VAPID_PRIVATE_KEY ?? "xSiw3RIGK9fgl36cpPxX11iZRha_MdcEfrvAvhFqkaU",
  vapidSubject: process.env.VAPID_SUBJECT ?? "mailto:admin@ghcclub.local",
  uploadDir: path.isAbsolute(process.env.UPLOAD_DIR ?? "") ? (process.env.UPLOAD_DIR as string) : path.join(root, process.env.UPLOAD_DIR ?? "data/uploads"),
  thumbDir: path.isAbsolute(process.env.THUMB_DIR ?? "") ? (process.env.THUMB_DIR as string) : path.join(root, process.env.THUMB_DIR ?? "data/thumbs"),
  maxUploadBytes: int(process.env.MAX_UPLOAD_MB, 20) * 1024 * 1024,
  cookieDomain: process.env.COOKIE_DOMAIN || undefined,
  corsOrigin: (process.env.CORS_ORIGIN ?? "http://localhost:5173").split(",").map((s) => s.trim()).filter(Boolean),
  trustProxy: process.env.NODE_ENV === "production",
};

export const CHANNELS = [
  { id: "class_d", displayName: "Class D", requiredExp: 0 },
  { id: "class_c", displayName: "Class C", requiredExp: 250 },
  { id: "class_b", displayName: "Class B", requiredExp: 750 },
  { id: "class_a", displayName: "Class A", requiredExp: 1500 },
  { id: "class_s", displayName: "Class S", requiredExp: 3000 },
] as const;

export const CLASS_LABELS: Record<string, string> = {
  class_d: "D", class_c: "C", class_b: "B", class_a: "A", class_s: "S",
};

export const CLASS_COLORS: Record<string, string> = {
  class_d: "#9ca3af", class_c: "#3b82f6", class_b: "#8b5cf6", class_a: "#ef4444", class_s: "#f59e0b",
};

/** EXP multiplier applied to rewards based on the user's current class (from exp). */
export const CLASS_MULTIPLIERS: Record<string, number> = {
  class_d: 1.0, class_c: 1.2, class_b: 1.5, class_a: 2.0, class_s: 2.5,
};

export function classForExp(exp: number): string {
  let cls = "class_d";
  for (const ch of CHANNELS) {
    if (exp >= ch.requiredExp) cls = ch.id;
  }
  return cls;
}

export function classMultiplier(exp: number): number {
  return CLASS_MULTIPLIERS[classForExp(exp)] ?? 1;
}

export const EXP_REWARDS = {
  textMessage: 2,
  image: 5,
  file: 5,
  voiceJoinPer10Min: 5,
  voiceActivePer10Min: 1,
} as const;

export function levelForExp(exp: number): { level: number; currentExp: number; nextLevelExp: number; progress: number } {
  const need = (lvl: number) => Math.floor(100 * Math.pow(lvl - 1, 1.6));
  let level = 1;
  while (need(level + 1) <= exp) level++;
  const cur = need(level);
  const next = need(level + 1);
  return { level, currentExp: exp - cur, nextLevelExp: next - cur, progress: next === cur ? 1 : (exp - cur) / (next - cur) };
}

export function assertProdSecrets() {
  if (config.nodeEnv === "production") {
    if (!process.env.CLUB_PASSCODE) throw new Error("CLUB_PASSCODE env is required in production");
    if ((process.env.SESSION_SECRET ?? "").length < 32) throw new Error("SESSION_SECRET must be >=32 chars in production");
  }
}