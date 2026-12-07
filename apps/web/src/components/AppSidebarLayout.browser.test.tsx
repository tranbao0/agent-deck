import "~/index.css";
import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";
import { __setClientSettingsForTests } from "../hooks/useSettings";

vi.mock(import("../state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "mod+b", command: "sidebar.toggle", when: "!terminalFocus" },
  ]);
  return { ...actual, primaryServerKeybindingsAtom: Atom.make(keybindings) };
});
// The thread list needs live environments; the shortcut lives in the shell around it.
vi.mock(import("./Sidebar"), () => ({ default: (() => null) as never }));

import { AppSidebarLayout } from "./AppSidebarLayout";
import { DiffPanelLoadingState, DiffPanelShell } from "./DiffPanelShell";
import { DiffFileTree } from "./diffs/DiffFileTree";

describe("sidebar toggle shortcut", () => {
  it("leaves the key to a focused terminal when its rule excludes terminalFocus", async () => {
    await page.viewport(1280, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    await using screen = await render(
      <AppSidebarLayout>
        <div data-terminal-owner="drawer">
          <textarea aria-label="Terminal input" />
        </div>
        <button type="button">Outside</button>
      </AppSidebarLayout>,
    );
    const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;

    await userEvent.click(screen.getByRole("textbox", { name: "Terminal input" }));
    await userEvent.keyboard("{Control>}b{/Control}");
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded");

    await userEvent.click(screen.getByRole("button", { name: "Outside" }));
    await userEvent.keyboard("{Control>}b{/Control}");
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed"));
  });
});

describe("workspace backdrop shell transparency", () => {
  it("keeps nested right-panel structural surfaces and drawer terminal viewports transparent", async () => {
    await page.viewport(1280, 800);
    await using screen = await render(
      <AppSidebarLayout>
        <div data-slot="sidebar-inset">
          <div data-preview-panel-mode="inline">
            <div data-right-panel-surface-content>
              <div data-testid="diff-panel-host">
                <DiffPanelShell mode="embedded" header={<span>Diff</span>}>
                  <DiffPanelLoadingState label="Loading diff" />
                  <div
                    data-diff-panel-surface
                    data-testid="diff-panel-body"
                    className="bg-background"
                  />
                </DiffPanelShell>
              </div>
              <div data-testid="diff-file-tree-host">
                <DiffFileTree
                  entries={[{ path: "src/app.ts", status: "modified" }]}
                  onSelectFile={() => {}}
                  ariaLabel="Changed files"
                />
              </div>
              <div data-testid="attachment-preview-host">
                <div
                  data-attachment-file-preview
                  data-testid="attachment-preview-surface"
                  className="bg-background"
                />
              </div>
              <div data-testid="pr-code-host">
                <div
                  data-surface-subheader
                  data-testid="pr-code-subheader"
                  className="bg-background"
                />
              </div>
            </div>
          </div>
          <div data-thread-terminal-drawer data-terminal-owner="drawer">
            <div
              data-terminal-canvas-surface
              data-testid="terminal-viewport-mount"
              className="bg-(--terminal-background)"
            />
          </div>
          <div data-testid="standalone-terminal-mount" className="bg-(--terminal-background)" />
        </div>
      </AppSidebarLayout>,
    );

    const diffPanelShell = screen.container.querySelector('[data-testid="diff-panel-host"] > div')!;
    const diffPanelLoading = screen.container.querySelector(
      '[role="status"][aria-label="Loading diff"]',
    )!;
    const diffPanelBody = screen.container.querySelector('[data-testid="diff-panel-body"]')!;
    const diffFileTree = screen.container.querySelector(
      '[data-testid="diff-file-tree-host"] > div',
    )!;
    const attachmentPreview = screen.container.querySelector(
      '[data-testid="attachment-preview-surface"]',
    )!;
    const prCodeSubheader = screen.container.querySelector('[data-testid="pr-code-subheader"]')!;
    const terminalMount = screen.container.querySelector(
      '[data-testid="terminal-viewport-mount"]',
    )!;
    const standaloneTerminalMount = screen.container.querySelector(
      '[data-testid="standalone-terminal-mount"]',
    )!;

    expect({
      diffPanelShell: getComputedStyle(diffPanelShell).backgroundColor,
      diffPanelLoading: getComputedStyle(diffPanelLoading).backgroundColor,
      diffPanelBody: getComputedStyle(diffPanelBody).backgroundColor,
      diffFileTree: getComputedStyle(diffFileTree).backgroundColor,
      attachmentPreview: getComputedStyle(attachmentPreview).backgroundColor,
      prCodeSubheader: getComputedStyle(prCodeSubheader).backgroundColor,
      terminalMount: getComputedStyle(terminalMount).backgroundColor,
    }).toEqual({
      diffPanelShell: "rgba(0, 0, 0, 0)",
      diffPanelLoading: "rgba(0, 0, 0, 0)",
      diffPanelBody: "rgba(0, 0, 0, 0)",
      diffFileTree: "rgba(0, 0, 0, 0)",
      attachmentPreview: "rgba(0, 0, 0, 0)",
      prCodeSubheader: "rgba(0, 0, 0, 0)",
      terminalMount: "rgba(0, 0, 0, 0)",
    });
    expect(getComputedStyle(standaloneTerminalMount).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
  });
});
