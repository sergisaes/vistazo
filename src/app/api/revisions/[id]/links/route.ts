import { z } from "zod";
import { need } from "@/lib/auth";
import { col, db } from "@/lib/db";
import { linkName } from "@/lib/evolution";
import { bad, handle, ok } from "@/lib/http";
import type { Revision } from "@/lib/model";
import { revAccess } from "@/lib/revaccess";
import { httpsUrl } from "@/lib/revisions";
import { clean } from "@/lib/untrusted";

type Ctx = { params: Promise<{ id: string }> };

const body = z.object({ url: httpsUrl, label: z.string().trim().max(120).optional() });

/** The design of a version lives somewhere else (a Claude artifact, Figma…): its link can be added later. */
async function edit(id: string, fn: (p: Revision["previews"]) => Revision["previews"]) {
  return db().runTransaction(async (tx) => {
    const ref = col.revisions().doc(id);
    const previews = fn(((await tx.get(ref)).data() as Revision).previews ?? []);
    if (previews.length > 10) throw bad("Up to 10 links per version");
    tx.update(ref, { previews });
    return previews;
  });
}

export const POST = handle(async (req: Request, { params }: Ctx) => {
  const { id } = await params;
  need((await revAccess(req, id)).a, "publish");
  const b = body.parse(await req.json());
  const url = clean(b.url, 2000);
  return ok({ previews: await edit(id, (p) => [...p.filter((x) => x.url !== url), { kind: "web", label: clean(b.label || linkName(url), 120), url }]) });
});

export const DELETE = handle(async (req: Request, { params }: Ctx) => {
  const { id } = await params;
  need((await revAccess(req, id)).a, "publish");
  const { url } = z.object({ url: z.string().max(2000) }).parse(await req.json());
  return ok({ previews: await edit(id, (p) => p.filter((x) => !(x.kind === "web" && x.url === url))) });
});
