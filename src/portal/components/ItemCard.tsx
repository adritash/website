import type { Explained } from "@/portal/lib/types";
import { HealthBadge } from "./Health";

const KIND_LABEL: Record<Explained["kind"], string> = { pr: "Code review", ticket: "Ticket", raid: "RAID" };

/** One item in plain words: what is happening, why it has its colour, and who has to act. */
export function ItemCard({ item, showOwnerBadge }: { item: Explained; showOwnerBadge?: boolean }) {
  return (
    <li className="flex flex-col gap-2 px-5 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <HealthBadge health={item.health} />
        <span className="text-xs font-medium uppercase tracking-wide text-muted">{KIND_LABEL[item.kind]}</span>
        <a href={item.url} target="_blank" rel="noopener noreferrer" className="font-mono text-xs text-gold-ink hover:underline">
          {item.ref}
        </a>
        {showOwnerBadge && item.requestedFromMe ? (
          <span className="rounded-full border border-gold-ink/30 bg-gold/10 px-2 py-0.5 text-xs font-medium text-gold-ink">Your review</span>
        ) : null}
      </div>
      <p className="text-[15px] font-semibold leading-snug text-foreground">{item.title}</p>
      <p className="text-sm text-foreground">{item.sentence}</p>
      <p className="text-sm text-muted">{item.why}</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        <span>
          Waiting on: <strong className="font-semibold text-foreground">{item.waitingOn}</strong>
        </span>
        {item.rawStatus ? <span title="The tool's own status">{item.rawStatus}</span> : null}
      </div>
    </li>
  );
}
