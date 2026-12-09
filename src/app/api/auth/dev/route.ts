import { startSession } from "@/lib/auth";
import { col } from "@/lib/db";
import { handle, notFound, ok } from "@/lib/http";
import type { User } from "@/lib/model";

/**
 * Local development only: signs in as VISTAZO_DEV_LOGIN (an email) without a password, so a
 * local demo does not ask for it every time. Off unless all of these hold: not production,
 * the Firestore emulator in use, the variable set, and the request made to localhost.
 */
const devLoginEnabled = () =>
  process.env.NODE_ENV !== "production" && !process.env.VERCEL && !!process.env.FIRESTORE_EMULATOR_HOST && !!process.env.VISTAZO_DEV_LOGIN;

export const POST = handle(async (req: Request) => {
  // The Host the browser used, not the one Next rebuilds req.url with.
  const host = (req.headers.get("host") ?? "").replace(/:\d+$/, "");
  if (!devLoginEnabled() || !["localhost", "127.0.0.1", "[::1]"].includes(host)) throw notFound();
  const email = process.env.VISTAZO_DEV_LOGIN!.toLowerCase().trim();
  const snap = await col.users().where("email", "==", email).limit(1).get();
  if (snap.empty) throw notFound(`No user ${email} in this database`);
  const user = snap.docs[0].data() as User;
  await startSession(user.id);
  return ok({ id: user.id, name: user.name, email: user.email });
});
