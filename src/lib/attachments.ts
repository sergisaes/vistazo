import { z } from "zod";
import { bad } from "./http";
import type { Attachment, Author } from "./model";
import { clean } from "./untrusted";

/** A file already uploaded to the app's storage (POST /api/projects/:id/uploads). */
export const attachmentIn = z.object({
  pathname: z.string().max(400),
  name: z.string().max(200),
  contentType: z.string().max(100),
  width: z.number().int().positive().max(20000).optional(),
  height: z.number().int().positive().max(20000).optional(),
  caption: z.string().max(300).optional(),
});

export function toAttachments(list: z.infer<typeof attachmentIn>[], projectId: string, by: Author, at: number): Attachment[] {
  return list.map((x) => {
    if (!x.pathname.startsWith(`p/${projectId}/`) || x.pathname.includes("..")) throw bad(`Attachment outside this app: ${x.name}`);
    return { ...x, name: clean(x.name, 200), ...(x.caption ? { caption: clean(x.caption, 300) } : {}), by, at };
  });
}
