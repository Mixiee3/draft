// Files an agent may ask Draft to copy into the vault (AgentAssets.swift).
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { refuse } from "./edits.js";

const IMAGES = new Set(["png", "jpg", "jpeg", "gif", "heic", "webp", "tiff", "tif"]);
const FILES = new Set(["pdf", "txt", "md", "csv", "rtf", "json", "docx", "xlsx", "pptx", "pages", "numbers", "key", "zip", "mp3", "m4a", "mp4", "mov"]);
const MB = 1_048_576, IMAGE_MB = 25, FILE_MB = 100;

/** Reads the file once, so the bytes that are checked are the bytes that are copied. */
export async function checkFile(file, action) {
  if (!path.isAbsolute(file ?? "")) refuse("Give the file's full path.");
  const full = path.resolve(file), name = path.basename(full), ext = path.extname(full).slice(1).toLowerCase(), image = action === "insert_image";
  const info = await fs.lstat(full).catch(() => refuse(`There's no file at ${file}.`));
  if (!info.isFile()) refuse(`${name} isn't a plain file (links and folders aren't copied).`);
  if (image ? !IMAGES.has(ext) : !IMAGES.has(ext) && !FILES.has(ext)) refuse(`Draft doesn't take .${ext || "(none)"} files here. Allowed: ${[...(image ? [] : FILES), ...IMAGES].sort().join(", ")}.`);
  const most = image ? IMAGE_MB : FILE_MB;
  if (info.size > most * MB) refuse(`“${name}” is ${Math.ceil(info.size / MB)} MB; the limit is ${most} MB.`);
  const data = await fs.readFile(full).catch(() => refuse(`“${name}” can't be read.`));
  if (!data.length) refuse(`“${name}” is empty.`);
  return { name, ext, size: data.length, data, sha256: createHash("sha256").update(data).digest("hex") };
}
