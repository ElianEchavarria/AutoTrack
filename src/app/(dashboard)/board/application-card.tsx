import { CalendarClock, Hand, RotateCcw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { STATUS_LABEL } from "@/lib/application-status";
import { cn } from "@/lib/utils";
import type { BoardCard } from "./types";

const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const deadlineFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function ApplicationCard({
  card,
  dragging = false,
  onReset,
}: {
  card: BoardCard;
  dragging?: boolean;
  onReset?: (id: string) => void;
}) {
  const deadline = card.nextDeadline ? new Date(card.nextDeadline) : null;

  return (
    <div
      className={cn(
        "flex flex-col gap-1.5 rounded-lg border bg-card p-3 text-left shadow-xs transition-shadow",
        dragging && "rotate-1 shadow-lg ring-2 ring-ring/40",
      )}
    >
      <p className="text-sm font-semibold leading-tight">{card.company}</p>
      <p className="text-xs text-muted-foreground">{card.role}</p>
      <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs text-muted-foreground">
        {card.appliedAt && <span>Applied {dateFormat.format(new Date(card.appliedAt))}</span>}
        {deadline && (
          <Badge variant={card.deadlineSoon ? "destructive" : "warning"}>
            <CalendarClock /> {deadlineFormat.format(deadline)}
          </Badge>
        )}
        {card.manual && (
          <Badge variant="outline" title="You moved this card. Emails won't move it until you reset it.">
            <Hand /> Manual
          </Badge>
        )}
      </div>
      {card.manual && card.suggestedStatus && onReset && (
        <button
          type="button"
          // Keep pointer/keyboard events from starting a drag.
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          onClick={() => onReset(card.id)}
          className="mt-1 inline-flex items-center gap-1 self-start rounded text-xs text-sky-700 underline-offset-2 hover:underline dark:text-sky-400"
        >
          <RotateCcw className="size-3" /> Emails say {STATUS_LABEL[card.suggestedStatus]}. Use that
        </button>
      )}
    </div>
  );
}
