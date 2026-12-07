import {
  MessageId,
  type OrchestrationV2LatestVisibleMessageSummary,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

const MAX = 360;
const HEAD = 160;
const TAIL = 180;

export function summarizeLatestVisibleMessageText(rawText: string): string {
  const s = rawText.trim();
  return s.length <= MAX ? s : `${s.slice(0, HEAD).trimEnd()}\n\n${s.slice(-TAIL).trimStart()}`;
}

export function latestVisibleMessageFromProjection(
  projection: Pick<OrchestrationV2ThreadProjection, "messages" | "runs">,
): OrchestrationV2LatestVisibleMessageSummary | null {
  const rolledBack = new Set(
    projection.runs.filter((r) => r.status === "rolled_back").map((r) => r.id),
  );
  let latest: OrchestrationV2ThreadProjection["messages"][number] | null = null;
  let latestMs = -Infinity;

  for (const m of projection.messages) {
    const notifKind = (
      m as { readonly notification?: { readonly source?: { readonly kind?: string } } }
    ).notification?.source?.kind;
    if (
      (m.role !== "user" && m.role !== "assistant") ||
      !m.text.trim() ||
      notifKind === "idle_compaction" ||
      (m.runId !== null && rolledBack.has(m.runId))
    ) {
      continue;
    }
    const ms = DateTime.toEpochMillis(m.updatedAt);
    if (!latest || ms > latestMs || (ms === latestMs && m.id.localeCompare(latest.id) > 0)) {
      latest = m;
      latestMs = ms;
    }
  }
  return latest
    ? {
        id: latest.id,
        role: latest.role,
        text: summarizeLatestVisibleMessageText(latest.text),
        updatedAt: latest.updatedAt,
      }
    : null;
}

export function parseLatestVisibleMessageJson(
  rawJson: string | null,
): OrchestrationV2LatestVisibleMessageSummary | null {
  if (!rawJson) return null;
  try {
    const p = JSON.parse(rawJson) as Record<string, unknown>;
    if (
      typeof p.id !== "string" ||
      (p.role !== "user" && p.role !== "assistant" && p.role !== "system") ||
      typeof p.updatedAt !== "string" ||
      typeof p.head !== "string" ||
      typeof p.tail !== "string"
    ) {
      return null;
    }
    const len = typeof p.len === "number" ? p.len : p.head.length;
    const text =
      len <= MAX
        ? (p.head.length >= len
            ? p.head
            : `${p.head}${p.tail.slice(Math.max(0, p.tail.length - (len - p.head.length)))}`
          ).trim()
        : `${p.head.slice(0, HEAD).trimEnd()}\n\n${p.tail.slice(-TAIL).trimStart()}`;
    return text
      ? {
          id: MessageId.make(p.id),
          role: p.role,
          text,
          updatedAt: DateTime.makeUnsafe(p.updatedAt),
        }
      : null;
  } catch {
    return null;
  }
}
