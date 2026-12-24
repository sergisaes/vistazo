"use client";
import { Equals, Minus, Plus } from "@phosphor-icons/react";
import { fileUrl } from "@/lib/client";
import type { Asset } from "@/lib/model";
import type { Status } from "./compare";

/**
 * A screenshot inside the shape of what it shows: a phone (portrait) or a window.
 * Phones keep their real proportions and a sensible size instead of stretching
 * to the column width.
 */
export function Frame({ portrait, children, className = "", clip = true, mini = false }: { portrait: boolean; children: React.ReactNode; className?: string; clip?: boolean; mini?: boolean }) {
  if (portrait)
    return (
      <div className={`inline-block bg-[#16171b] ${mini ? "rounded-[9px] p-[2.5px]" : "rounded-[22px] p-[5px] shadow-[0_10px_30px_-12px_rgb(0_0_0/0.45)]"} ${className}`}>
        <div className={`relative bg-white ${mini ? "rounded-[7px]" : "rounded-[17px]"} ${clip ? "overflow-hidden" : ""}`}>{children}</div>
      </div>
    );
  return (
    <div className={`${clip ? "overflow-hidden" : ""} border border-line bg-white ${mini ? "rounded-md" : "rounded-xl shadow-[0_6px_20px_-14px_rgb(0_0_0/0.35)]"} ${className}`}>
      <div aria-hidden className={`flex items-center gap-1 border-b border-line bg-sunken px-2 ${mini ? "hidden" : "h-5"}`}>
        <span className="h-1.5 w-1.5 rounded-full bg-field/50" />
        <span className="h-1.5 w-1.5 rounded-full bg-field/50" />
        <span className="h-1.5 w-1.5 rounded-full bg-field/50" />
      </div>
      <div className="relative">{children}</div>
    </div>
  );
}

/** Small framed screenshot for strips and lists. */
export function Thumb({ asset, portrait, className = "", mini = false, small = false }: { asset?: Pick<Asset, "pathname">; portrait: boolean; className?: string; mini?: boolean; small?: boolean }) {
  const size = mini ? (portrait ? "h-[66px] w-[30px]" : "h-10 w-16") : small ? (portrait ? "h-28 w-[52px]" : "h-[68px] w-28") : portrait ? "h-36 w-[66px]" : "h-[86px] w-36";
  return (
    <Frame portrait={portrait} className={className} mini={mini}>
      {asset ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={fileUrl(asset.pathname)} alt="" loading="lazy" className={`${size} block object-cover object-top`} />
      ) : (
        <span className={`${size} block bg-sunken`} />
      )}
    </Frame>
  );
}

const BADGE: Record<Status, { cls: string; label: string }> = {
  changed: { cls: "bg-accent text-on-accent", label: "changed" },
  new: { cls: "bg-ok text-okbg", label: "new" },
  gone: { cls: "bg-bad text-badbg", label: "removed" },
  same: { cls: "bg-card text-muted border border-line", label: "unchanged" },
  pending: { cls: "bg-card text-muted border border-line animate-pulse", label: "comparing" },
  noshot: { cls: "bg-card text-muted border border-dashed border-field", label: "one screenshot missing" },
  error: { cls: "bg-badbg text-bad", label: "could not compare" },
};

/** Round badge on a screen: number of changed zones, + new, − removed, = same. */
export function ChangeBadge({ status, zones = 0, className = "" }: { status: Status; zones?: number; className?: string }) {
  const b = BADGE[status];
  return (
    <span className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-semibold tabular-nums shadow-sm ${b.cls} ${className}`} aria-label={status === "changed" ? `${zones} changed ${zones === 1 ? "zone" : "zones"}` : b.label} title={b.label}>
      {status === "changed" ? zones : status === "new" ? <Plus size={12} weight="bold" /> : status === "gone" ? <Minus size={12} weight="bold" /> : status === "same" ? <Equals size={12} weight="bold" /> : "·"}
    </span>
  );
}
