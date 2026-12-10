"use client";

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { useId, useMemo, useOptimistic, useState, useTransition } from "react";
import type { ApplicationStatus } from "@/generated/prisma/enums";
import { BOARD_COLUMNS, STATUS_LABEL } from "@/lib/application-status";
import { cn } from "@/lib/utils";
import { moveApplicationAction, resetToAutomaticAction } from "./actions";
import { ApplicationCard } from "./application-card";
import type { BoardCard } from "./types";

type Move = { id: string; status: ApplicationStatus };

export function KanbanBoard({ cards }: { cards: BoardCard[] }) {
  // Optimistic: the card lands immediately; if the server rejects the move, React
  // drops the optimistic state and the card snaps back to the server's truth.
  const [optimisticCards, applyMove] = useOptimistic(cards, (state, move: Move) =>
    state.map((c) => (c.id === move.id ? { ...c, status: move.status, manual: true, suggestedStatus: null } : c)),
  );
  const [, startTransition] = useTransition();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // dnd-kit's default ids come from a module counter, which differs between the server
  // render and hydration. A React id is stable across both.
  const dndId = useId();

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // Long-press on touch so swiping still scrolls the board horizontally.
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );

  const byStatus = useMemo(() => Map.groupBy(optimisticCards, (c) => c.status), [optimisticCards]);
  const byId = useMemo(() => new Map(optimisticCards.map((c) => [c.id, c])), [optimisticCards]);
  const activeCard = activeId ? byId.get(activeId) : undefined;

  function onDragStart(event: DragStartEvent) {
    setActiveId(String(event.active.id));
    setError(null);
  }

  function onDragEnd(event: DragEndEvent) {
    setActiveId(null);
    const id = String(event.active.id);
    const target = event.over?.id as ApplicationStatus | undefined;
    const card = byId.get(id);
    if (!card || !target || card.status === target) return;

    startTransition(async () => {
      applyMove({ id, status: target });
      const result = await moveApplicationAction(id, target);
      if (!result.ok) setError(result.error);
    });
  }

  function onReset(id: string) {
    startTransition(async () => {
      const result = await resetToAutomaticAction(id);
      if (!result.ok) setError(result.error);
    });
  }

  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${byId.get(String(active.id))?.company ?? "application"}.`,
    onDragOver: ({ over }) => (over ? `Over ${STATUS_LABEL[over.id as ApplicationStatus]}.` : "Not over a column."),
    onDragEnd: ({ active, over }) =>
      over ? `Moved ${byId.get(String(active.id))?.company ?? "application"} to ${STATUS_LABEL[over.id as ApplicationStatus]}.` : "Move cancelled.",
    onDragCancel: () => "Move cancelled.",
  };

  return (
    <DndContext
      id={dndId}
      sensors={sensors}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={() => setActiveId(null)}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable: "Press space or enter to pick up the application. Use arrow keys to move it between columns, then space or enter to drop, or escape to cancel.",
        },
      }}
    >
      {error && (
        <p role="alert" className="mb-3 rounded-md border border-destructive/40 bg-card px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="grid flex-1 auto-cols-[minmax(240px,1fr)] grid-flow-col gap-4 overflow-x-auto pb-2">
        {BOARD_COLUMNS.map((column) => (
          <Column key={column.status} status={column.status} label={column.label} accent={column.accent} cards={byStatus.get(column.status) ?? []} onReset={onReset} />
        ))}
      </div>
      <DragOverlay dropAnimation={null}>{activeCard ? <ApplicationCard card={activeCard} dragging /> : null}</DragOverlay>
    </DndContext>
  );
}

function Column({
  status,
  label,
  accent,
  cards,
  onReset,
}: {
  status: ApplicationStatus;
  label: string;
  accent: string;
  cards: BoardCard[];
  onReset: (id: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  return (
    <section
      ref={setNodeRef}
      aria-labelledby={`col-${status}`}
      data-testid={`column-${status}`}
      className={cn("flex min-h-64 flex-col gap-3 rounded-xl bg-muted/60 p-3 transition-colors", isOver && "bg-accent ring-2 ring-ring/30")}
    >
      <header className="flex items-center gap-2 px-1">
        <span className={cn("size-2 rounded-full", accent)} aria-hidden />
        <h2 id={`col-${status}`} className="text-sm font-medium">
          {label}
        </h2>
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">{cards.length}</span>
      </header>
      {cards.length === 0 ? (
        <p className="rounded-lg border border-dashed px-3 py-6 text-center text-xs text-muted-foreground">Drop here</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {cards.map((card) => (
            <li key={card.id}>
              <DraggableCard card={card} onReset={onReset} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function DraggableCard({ card, onReset }: { card: BoardCard; onReset: (id: string) => void }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: card.id });
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      aria-label={`${card.company}, ${card.role}, ${STATUS_LABEL[card.status]}`}
      style={{ transform: CSS.Translate.toString(transform) }}
      className={cn("cursor-grab rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing", isDragging && "opacity-30")}
    >
      <ApplicationCard card={card} onReset={onReset} />
    </div>
  );
}
