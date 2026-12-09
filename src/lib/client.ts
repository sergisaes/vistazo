"use client";
import { put } from "@vercel/blob/client";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped calls in older pages
export async function api<T = any>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { ...(init?.json !== undefined ? { "Content-Type": "application/json" } : {}), ...init?.headers },
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Error ${res.status}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return data as T;
}

/** Local demo: signs in on its own when the server allows it (VISTAZO_DEV_LOGIN). */
export async function devLogin() {
  // Once per minute at most: a page that reloads after signing in must not loop.
  const last = Number(sessionStorage.getItem("vz-dev-login") ?? 0);
  if (Date.now() - last < 60_000) return false;
  sessionStorage.setItem("vz-dev-login", String(Date.now()));
  return fetch("/api/auth/dev", { method: "POST" })
    .then((r) => r.ok)
    .catch(() => false);
}

export const fileUrl = (pathname: string) => `/api/files/${pathname.split("/").map(encodeURIComponent).join("/")}`;

export function kindOf(type: string): "image" | "video" | "artifact" {
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  return "artifact";
}

/** Uploads a file straight to private storage with a single-use token. */
export async function uploadFile(projectId: string, file: File) {
  const contentType = file.type || "application/octet-stream";
  const { pathname, clientToken, uploadUrl } = await api<{ pathname: string; clientToken?: string; uploadUrl?: string }>(
    `/api/projects/${projectId}/uploads`,
    { method: "POST", json: { filename: file.name, contentType, size: file.size } },
  );
  if (uploadUrl) await api(uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": contentType } });
  else await put(pathname, file, { access: "private", token: clientToken!, contentType, multipart: file.size > 8e6 });
  let width: number | undefined, height: number | undefined;
  if (contentType.startsWith("image/")) {
    try {
      const bmp = await createImageBitmap(file);
      width = bmp.width;
      height = bmp.height;
    } catch {}
  }
  return {
    pathname,
    kind: kindOf(contentType),
    name: file.name,
    contentType,
    size: file.size,
    width,
    height,
    origin: "manual" as const,
  };
}

export const fmtDate = (t: number) =>
  new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "x";
