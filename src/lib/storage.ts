import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { bad } from "./http";

// Where attachments live.
//
// - Vercel Blob (private), the default on Vercel.
// - A folder on disk with VISTAZO_LOCAL_FILES: for self-hosting on your own server, and
//   for local demos with real data that must never leave the machine.
//
// Safety rule: with the Firestore emulator (local mode), uploads ONLY go to disk. A
// local run never writes to a cloud store by accident, even if .env.local has a Blob
// token. Reads can still fall back to Blob for data that already lives there.

const PATH_RE = /^p\/[A-Za-z0-9_-]{4,40}\/[A-Za-z0-9_-]{16}\/[A-Za-z0-9._-]{1,80}$/;

export function localDir() {
  const d = process.env.VISTAZO_LOCAL_FILES;
  if (!d) return null;
  if (process.env.VERCEL) throw new Error("VISTAZO_LOCAL_FILES can't be used on Vercel: its disk is not persistent");
  return path.resolve(/* turbopackIgnore: true */ d);
}

/** Which store new uploads go to. Throws in local mode without a local folder. */
export function uploadTarget(): "local" | "blob" {
  if (localDir()) return "local";
  if (process.env.FIRESTORE_EMULATOR_HOST) throw bad("Local mode: set VISTAZO_LOCAL_FILES=<folder> so files stay on this machine.");
  return "blob";
}

function fileOf(pathname: string) {
  const dir = localDir();
  if (!dir || !PATH_RE.test(pathname) || pathname.includes("..")) return null;
  const f = path.resolve(/* turbopackIgnore: true */ dir, pathname);
  return f.startsWith(dir + path.sep) ? f : null;
}

export async function writeLocal(pathname: string, body: Buffer, contentType: string) {
  const f = fileOf(pathname);
  if (!f) throw bad("Invalid path");
  await mkdir(path.dirname(f), { recursive: true });
  await writeFile(f, body, { flag: "wx" }); // never overwrite: a version's files are immutable
  await writeFile(`${f}.type`, contentType);
}

export async function readLocal(pathname: string) {
  const f = fileOf(pathname);
  if (!f) return null;
  try {
    const [body, type, s] = await Promise.all([readFile(f), readFile(`${f}.type`, "utf8").catch(() => "application/octet-stream"), stat(f)]);
    return { body, contentType: type, size: s.size };
  } catch {
    return null;
  }
}

export const isUploadPath = (pathname: string, projectId: string) => PATH_RE.test(pathname) && pathname.startsWith(`p/${projectId}/`);
