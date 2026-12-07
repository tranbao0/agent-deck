import { expect, it, vi } from "vite-plus/test";
import { syncFileReviewComments } from "./monacoComments";

it("refreshes the prompt from tracked lines and leaves sent comments out", () => {
  const update = vi.fn();
  const entries = [
    { id: "active", kind: "comment" as const, startLine: 2, endLine: 3, text: "Check this" },
    { id: "sent", kind: "comment" as const, startLine: 2, endLine: 2, text: "Sent" },
  ];
  syncFileReviewComments(entries, new Set(["active"]), "a.ts", "a\nb\nc", update);
  expect(update).toHaveBeenCalledOnce();
  expect(update).toHaveBeenCalledWith(
    expect.objectContaining({ id: "active", startIndex: 1, endIndex: 2, diff: "b\nc" }),
  );
});
