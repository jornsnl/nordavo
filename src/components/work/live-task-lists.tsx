"use client";

import type { ReactNode } from "react";
import type { TaskListItem } from "@/lib/work/data";
import type { TaskView } from "@/lib/offline/overlay";
import { dueState } from "@/lib/work/time";
import { useOfflineTasks } from "@/components/offline/use-offline-tasks";
import { DueGroups, TaskGroup } from "@/components/work/task-row";
import { TaskBoard } from "@/components/work/task-board";
import { TaskCalendar } from "@/components/work/task-calendar";
import { TaskTimeline } from "@/components/work/task-timeline";

export type TaskLayout = "due" | "group" | "recent" | "today" | "board" | "calendar" | "timeline";


/**
 * A task list as this device has it: the server's tasks with the changes
 * made here laid over them, and tasks made here (also offline) added where
 * they belong (`view`). Renders the same groups as before; `empty` when
 * nothing is left.
 */
export function LiveTasks({
  tasks,
  view,
  layout,
  timeZone,
  showContext = true,
  title = "",
  description,
  recentSince,
  empty,
}: {
  tasks: TaskListItem[];
  view: TaskView;
  layout: TaskLayout;
  timeZone: string;
  showContext?: boolean;
  /** For layout "group". */
  title?: string;
  description?: string;
  /** For layout "recent": tasks made from this moment on are in "Just added". */
  recentSince?: string;
  empty: ReactNode;
}) {
  const live = useOfflineTasks(tasks, view);
  // The calendar shows its own "no date" tray and the timeline its own empty period, so no empty state.
  if (layout === "calendar") return <TaskCalendar tasks={tasks} view={view} timeZone={timeZone} />;
  if (layout === "timeline") return <TaskTimeline tasks={tasks} view={view} timeZone={timeZone} defaultLanes={showContext ? "project" : "person"} />;
  if (layout === "board") {
    return live.length === 0 && tasks.length === 0 ? empty : <TaskBoard tasks={tasks} timeZone={timeZone} showContext={showContext} view={view} />;
  }
  if (live.length === 0) return empty;
  if (layout === "due") return <DueGroups tasks={live} timeZone={timeZone} showContext={showContext} />;
  if (layout === "recent") {
    // The inbox as a braindump (feedback Julius): newest first, the last 7 days on top.
    const sorted = [...live].sort((a, b) => (b.createdAt ?? b.updatedAt).localeCompare(a.createdAt ?? a.updatedAt));
    const since = recentSince ? Date.parse(recentSince) : Number.POSITIVE_INFINITY;
    const recent = sorted.filter((t) => Date.parse(t.createdAt ?? t.updatedAt) >= since);
    const older = sorted.filter((t) => Date.parse(t.createdAt ?? t.updatedAt) < since);
    return (
      <div className="space-y-4">
        {recent.length > 0 && <TaskGroup title="Just added" description="Last 7 days, newest first" tasks={recent} timeZone={timeZone} showContext={showContext} />}
        {older.length > 0 && <TaskGroup title={recent.length > 0 ? "Older in your inbox" : title} description={description} tasks={older} timeZone={timeZone} showContext={showContext} />}
      </div>
    );
  }
  if (layout === "group") return <TaskGroup title={title} description={description} tasks={live} timeZone={timeZone} showContext={showContext} />;
  const overdue = live.filter((t) => dueState(t.dueAt, timeZone) === "overdue");
  const today = live.filter((t) => dueState(t.dueAt, timeZone) !== "overdue");
  return (
    <div className="space-y-4">
      {overdue.length > 0 && <TaskGroup title="Overdue" tone="danger" tasks={overdue} timeZone={timeZone} showContext={showContext} />}
      {today.length > 0 && <TaskGroup title="Due today" tasks={today} timeZone={timeZone} showContext={showContext} />}
    </div>
  );
}
