import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

// Secrets the app stores for integrations (a GitHub token, a Slack webhook URL) are
// encrypted at rest with AES-256-GCM. The key comes from VISTAZO_ENCRYPTION_KEY or,
// if it is not set, is derived from SESSION_SECRET. Rotating that secret makes the
// stored integrations unreadable: they have to be connected again (said in Settings).

function key() {
  const base = process.env.VISTAZO_ENCRYPTION_KEY || process.env.SESSION_SECRET;
  if (!base || base.length < 32) throw new Error("VISTAZO_ENCRYPTION_KEY or SESSION_SECRET missing or too short");
  return Buffer.from(hkdfSync("sha256", base, "vistazo", "integrations/v1", 32));
}

export function seal(plain: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1.${iv.toString("base64url")}.${body.toString("base64url")}.${c.getAuthTag().toString("base64url")}`;
}

export function open(sealed: string): string | null {
  try {
    const [v, iv, body, tag] = sealed.split(".");
    if (v !== "v1") return null;
    const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** Last characters of a secret, to recognise it without showing it. */
export const hint = (s: string) => `…${s.slice(-4)}`;
