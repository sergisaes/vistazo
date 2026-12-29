import type { DesignLink, SlimFlow } from "@/lib/evolution";
import type { KindDef } from "@/lib/kit";
import type { Anchor, Comment, Platform, Review, Revision, Verdict } from "@/lib/model";

export type Me = {
  role: string;
  name: string;
  id?: string;
  kind: string;
  isAuthor: boolean;
  can: { view: boolean; comment: boolean; publish: boolean; resolve: boolean; approve: boolean; manage: boolean };
};

export type Check = { id: string; title: string; description?: string; flowKey?: string };

export type ReviewData = {
  revision: Revision;
  previous: Revision | null;
  review: Review;
  latest: { id: string; number: number; verdicts: Verdict[]; openComments: number; openHere: number };
  versions: {
    id: string;
    number: number;
    title: string;
    summary: string;
    createdAt: number;
    approved: boolean;
    verdicts: Verdict[];
    publishedBy: Revision["publishedBy"];
    source: Revision["source"];
    meta: Record<string, string>;
    screens: number;
    live: boolean;
    flows: SlimFlow[];
    /** Where its design opens: a Claude artifact, Figma… */
    links: DesignLink[];
  }[];
  /** How it was before the first version. */
  before: { label: string; flows: SlimFlow[] } | null;
  /** In force on this version. */
  comments: Comment[];
  /** Every comment of the concept, on any version, oldest first. */
  history: Comment[];
  shared: boolean;
  project: { id: string; name: string; context: string; checklist: Check[]; platform: Platform | null; kinds: KindDef[] };
  me: Me;
};

export type Ctx = {
  data: ReviewData;
  numberOf: (c: Comment) => number;
  /** On this version, or on another one of the same concept. */
  addComment: (anchor: Anchor, body: string, revisionId?: string) => Promise<void>;
  focus: string | null;
  setFocus: (id: string | null) => void;
  reload: () => Promise<void>;
  /** Set for whoever can finish the review: opens the verdict. */
  finish?: { verdict: boolean; open: (d: "approve" | "changes" | "finish") => void };
};
