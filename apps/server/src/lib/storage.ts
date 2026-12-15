import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import sharp from "sharp";
import heicConvert from "heic-convert";
import { config } from "./config.js";

const HEIC_BRANDS = new Set(["heic", "heix", "mif1", "msf1", "hevx", "mif2"]);
export function isHeic(buf: Buffer): boolean {
  return buf.length > 12 && buf.subarray(4, 8).toString("ascii") === "ftyp" && HEIC_BRANDS.has(buf.subarray(8, 12).toString("ascii"));
}
export async function heicToJpeg(buf: Buffer): Promise<Buffer> {
  return Buffer.from(await heicConvert({ buffer: buf, format: "JPEG", quality: 0.92 }));
}

/**
 * Storage abstraction. Local disk now; swap put/getUrl for S3/R2 in production
 * (keys are already content-addressed, so migration is a copy).
 */
export async function saveBuffer(buf: Buffer, ext: string): Promise<{ key: string; thumbKey: string | null; width: number | null; height: number | null; mime?: string }> {
  let mime: string | undefined;
  if (isHeic(buf)) {
    try {
      buf = await heicToJpeg(buf);
      ext = ".jpg";
      mime = "image/jpeg";
    } catch { /* keep original bytes */ }
  }
  await fs.mkdir(config.uploadDir, { recursive: true });
  await fs.mkdir(config.thumbDir, { recursive: true });
  const key = `${crypto.randomUUID()}${ext}`;
  await fs.writeFile(path.join(config.uploadDir, key), buf);
  let thumbKey: string | null = null, width: number | null = null, height: number | null = null;
  try {
    const meta = await sharp(buf).metadata();
    width = meta.width ?? null; height = meta.height ?? null;
    if (meta.width && meta.width > 480) {
      thumbKey = `thumb_${key}.webp`;
      await sharp(buf).resize({ width: 480 }).webp({ quality: 72 }).toFile(path.join(config.thumbDir, thumbKey));
    }
  } catch { /* non-image: no thumb */ }
  return { key, thumbKey, width, height, mime };
}
export const uploadPath = (key: string) => path.join(config.uploadDir, path.basename(key));
export const thumbPath = (key: string) => path.join(config.thumbDir, path.basename(key));

// Client-side declared MIME is never trusted; server sniffs magic bytes.
const SIG: Record<string, { mime: string; kind: "image" | "file" | "audio" }[]> = {
  "89504e47": [{ mime: "image/png", kind: "image" }],
  "ffd8ff": [{ mime: "image/jpeg", kind: "image" }],
  "47494638": [{ mime: "image/gif", kind: "image" }],
  "52494646": [{ mime: "image/webp", kind: "image" }], // RIFF....WEBP checked below
  "25504446": [{ mime: "application/pdf", kind: "file" }],
  "504b0304": [{ mime: "application/zip", kind: "file" }],
  "1a45dfa3": [{ mime: "video/webm", kind: "file" }],
  "494433": [{ mime: "audio/mpeg", kind: "audio" }],
};
export function sniff(buf: Buffer): { mime: string; kind: "image" | "file" | "audio"; ext: string } | null {
  const hex = buf.subarray(0, 4).toString("hex");
  if (hex === "52494646" && buf.length > 12 && buf.subarray(8, 12).toString("ascii") === "WEBP") return { mime: "image/webp", kind: "image", ext: ".webp" };
  if (hex.startsWith("fffb") || hex.startsWith("fff3") || hex.startsWith("fff2")) return { mime: "audio/mpeg", kind: "audio", ext: ".mp3" };
  for (const [sig, v] of Object.entries(SIG)) if (hex.startsWith(sig)) { const t = v[0]; return { ...t, ext: t.mime === "image/jpeg" ? ".jpg" : t.mime === "image/png" ? ".png" : t.mime === "application/pdf" ? ".pdf" : t.mime === "audio/mpeg" ? ".mp3" : "" }; }
  // MP4/MOV/HEIC/AVIF: bytes 4-8 == ftyp, brand at 8-12
  if (buf.length > 12 && buf.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = buf.subarray(8, 12).toString("ascii");
    if (HEIC_BRANDS.has(brand)) return { mime: "image/heic", kind: "image", ext: ".heic" };
    if (brand === "avif" || brand === "avis") return { mime: "image/avif", kind: "image", ext: ".avif" };
    return { mime: "video/mp4", kind: "file", ext: ".mp4" };
  }
  // Ogg audio
  if (buf.subarray(0, 4).toString("ascii") === "OggS") return { mime: "audio/ogg", kind: "audio", ext: ".ogg" };
  // WAV
  if (hex === "52494646" && buf.subarray(8, 12).toString("ascii") === "WAVE") return { mime: "audio/wav", kind: "audio", ext: ".wav" };
  // RAR archives
  if (hex.startsWith("52617221")) return { mime: "application/vnd.rar", kind: "file", ext: ".rar" };
  // Plain text (.txt/.md/.csv/...): no magic bytes — accept only clean UTF-8 text with no markup
  // (rejecting "<" keeps SVG/HTML uploads out, avoiding inline-script serving risks).
  if (buf.length > 0) {
    const head = buf.subarray(0, 65536);
    if (!head.includes(0) && !head.toString("utf8").trimStart().startsWith("<")) {
      try {
        new TextDecoder("utf-8", { fatal: true }).decode(head);
        return { mime: "text/plain", kind: "file", ext: ".txt" };
      } catch { /* not text */ }
    }
  }
  return null;
}
export const ALLOWED_KINDS = new Set(["image", "file", "audio"]);
