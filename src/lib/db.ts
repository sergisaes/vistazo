import { applicationDefault, cert, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

// Firebase is used ONLY as a database (Firestore). Credentials come from an
// environment variable (service account JSON in base64), never from the repo.
let _db: Firestore | null = null;

export function db(): Firestore {
  if (_db) return _db;
  // Development and tests: with FIRESTORE_EMULATOR_HOST the local emulator is used
  // (no credentials, never touching the real database).
  const emulator = process.env.FIRESTORE_EMULATOR_HOST;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_B64;
  // On your own server: the standard Google credentials (a mounted file, or the machine's identity).
  const adc = !raw && (!!process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.VISTAZO_GOOGLE_IDENTITY === "1");
  if (!raw && !emulator && !adc) throw new Error("Missing FIREBASE_SERVICE_ACCOUNT_B64");
  const app =
    getApps()[0] ??
    (emulator
      ? initializeApp({ projectId: process.env.FIREBASE_PROJECT_ID || "vistazo-local" })
      : adc
        ? initializeApp({ credential: applicationDefault(), ...(process.env.FIREBASE_PROJECT_ID ? { projectId: process.env.FIREBASE_PROJECT_ID } : {}) })
        : (() => {
          const sa = JSON.parse(Buffer.from(raw!, "base64").toString("utf8"));
          return initializeApp({ credential: cert(sa), projectId: sa.project_id });
        })());
  _db = getFirestore(app);
  _db.settings({ ignoreUndefinedProperties: true });
  return _db;
}

export const col = {
  users: () => db().collection("users"),
  projects: () => db().collection("projects"),
  links: () => db().collection("shareLinks"),
  keys: () => db().collection("apiKeys"),
  revisions: () => db().collection("revisions"),
  comments: () => db().collection("comments"),
  reviews: () => db().collection("reviews"),
  integrations: () => db().collection("integrations"),
  baselines: () => db().collection("baselines"),
};
