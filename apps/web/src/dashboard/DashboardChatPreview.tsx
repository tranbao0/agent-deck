import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { memo } from "react";
import ChatView from "../components/ChatView";
import type { DraftId } from "../composerDraftStore";
import styles from "./dashboard.module.css";

export interface DashboardChatPreviewProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly routeKind: "server" | "draft";
  readonly draftId?: DraftId;
  readonly paneId: string;
  readonly chatViewKey: string;
  readonly boardCollapsed: boolean;
  readonly onClose: () => void;
}

export const DashboardChatPreview = memo(function DashboardChatPreview(
  p: DashboardChatPreviewProps,
) {
  const gt = useGT();
  const routeProps =
    p.routeKind === "draft" && p.draftId
      ? ({ routeKind: "draft", draftId: p.draftId } as const)
      : ({ routeKind: "server" } as const);
  return (
    <section
      className={`${styles.previewPane} relative flex flex-1 flex-col min-w-0 min-h-0 bg-transparent`}
      data-dashboard-thread-pane={p.paneId}
      aria-label={gt`Thread view`}
    >
      <ChatView
        key={p.chatViewKey || undefined}
        environmentId={p.environmentId}
        threadId={p.threadId}
        {...routeProps}
        boardHost={{ boardVisible: !p.boardCollapsed, onClose: p.onClose }}
      />
    </section>
  );
});
