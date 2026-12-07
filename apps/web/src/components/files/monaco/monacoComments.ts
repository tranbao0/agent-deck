import type { editor } from "monaco-editor/editor";
import { observeResize } from "~/lib/observeResize";
import { buildFileReviewComment, type ReviewCommentContext } from "~/reviewCommentContext";
import {
  promptFileCommentEntries,
  type FileCommentAnnotationEntry,
} from "../fileCommentAnnotations";

export function syncFileReviewComments(
  entries: ReadonlyArray<FileCommentAnnotationEntry>,
  promptIds: ReadonlySet<string>,
  filePath: string,
  contents: string,
  update: (comment: ReviewCommentContext) => void,
): void {
  for (const entry of promptFileCommentEntries(entries, promptIds)) {
    if (entry.kind === "comment") update(buildFileReviewComment({ ...entry, filePath, contents }));
  }
}

export function attachCommentZone(
  instance: editor.IStandaloneCodeEditor,
  id: string,
  node: HTMLElement,
) {
  const widget: editor.IOverlayWidget = {
    getId: () => id,
    getDomNode: () => node,
    getPosition: () => null,
  };
  const resizeWidth = ({ contentWidth, contentLeft }: editor.EditorLayoutInfo) => {
    node.style.left = `${contentLeft}px`;
    node.style.width = `${contentWidth}px`;
  };
  resizeWidth(instance.getLayoutInfo());
  const layoutListener = instance.onDidLayoutChange(resizeWidth);
  instance.addOverlayWidget(widget);

  // View zones are hidden from assistive technology. The overlay hosts the interactive controls.
  const options: editor.IViewZone = {
    afterLineNumber: 0,
    heightInPx: node.scrollHeight,
    domNode: document.createElement("div"),
    onDomNodeTop: (top) => {
      node.style.top = `${top}px`;
      node.inert = top < -node.offsetHeight || top >= instance.getLayoutInfo().height;
    },
  };
  let zoneId = "";
  instance.changeViewZones((accessor) => {
    zoneId = accessor.addZone(options);
  });
  const layout = () => instance.changeViewZones((accessor) => accessor.layoutZone(zoneId));
  const stopResize = observeResize(
    node.firstElementChild ?? node,
    () => {
      if (options.heightInPx === node.scrollHeight) return;
      options.heightInPx = node.scrollHeight;
      layout();
    },
    { priority: "essential" },
  );

  return {
    setLine(line: number) {
      options.afterLineNumber = line;
      layout();
    },
    dispose() {
      stopResize();
      layoutListener.dispose();
      instance.removeOverlayWidget(widget);
      instance.changeViewZones((accessor) => accessor.removeZone(zoneId));
    },
  };
}
