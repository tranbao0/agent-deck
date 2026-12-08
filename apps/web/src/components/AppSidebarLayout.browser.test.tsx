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
import { PreviewPanelShell } from "./preview/PreviewPanelShell";
import { RightPanelSheet } from "./RightPanelSheet";
import { setWorkspaceHomeMode } from "../dashboard/dashboardPreferences";
import { applyThemeCss } from "../themeCss";

function parseColorAlpha(color: string): number {
  const trimmed = color.trim().toLowerCase();
  if (trimmed === "transparent") return 0;
  const slashAlpha = trimmed.match(/\/\s*([\d.]+%?)\s*\)$/);
  if (slashAlpha?.[1]) {
    const raw = slashAlpha[1];
    return raw.endsWith("%") ? Number.parseFloat(raw) / 100 : Number.parseFloat(raw);
  }
  const rgbaAlpha = trimmed.match(
    /^rgba\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*([\d.]+)\s*\)$/,
  );
  if (rgbaAlpha?.[1]) return Number.parseFloat(rgbaAlpha[1]);
  return 1;
}

const TEST_BACKDROP_IMAGE =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='4' height='4'%3E%3Crect width='4' height='4' fill='%2311323c'/%3E%3C/svg%3E\")";

function withThemeBackgroundImage() {
  const root = document.documentElement;
  const previous = root.style.getPropertyValue("--theme-background-image");
  root.style.setProperty("--theme-background-image", TEST_BACKDROP_IMAGE);
  return {
    [Symbol.dispose]() {
      if (previous) root.style.setProperty("--theme-background-image", previous);
      else root.style.removeProperty("--theme-background-image");
    },
  };
}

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
    using _backdrop = withThemeBackgroundImage();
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

  it("keeps the Classic shell desktop and mobile sheet sidebars translucent over the root backdrop", async () => {
    setWorkspaceHomeMode("classic");
    using _backdrop = withThemeBackgroundImage();
    using _restoreHomeMode = {
      [Symbol.dispose]() {
        setWorkspaceHomeMode("dashboard");
      },
    };

    await page.viewport(1280, 800);
    await using desktopScreen = await render(
      <AppSidebarLayout>
        <div data-slot="sidebar-inset" />
      </AppSidebarLayout>,
    );
    const desktopSidebar = desktopScreen.container.querySelector('[data-slot="sidebar-inner"]')!;
    const desktopStyle = getComputedStyle(desktopSidebar);
    expect(desktopStyle.backgroundImage).toBe("none");
    expect(parseColorAlpha(desktopStyle.backgroundColor)).toBeGreaterThan(0);
    expect(parseColorAlpha(desktopStyle.backgroundColor)).toBeLessThan(0.75);

    await page.viewport(640, 800);
    await using mobileScreen = await render(
      <AppSidebarLayout>
        <div data-slot="sidebar-inset" />
      </AppSidebarLayout>,
    );
    const mobileSidebar = mobileScreen.container.ownerDocument.querySelector(
      '[data-slot="sidebar"][data-mobile="true"]',
    )!;
    const mobileStyle = getComputedStyle(mobileSidebar);
    expect(mobileStyle.backgroundImage).toBe("none");
    expect(mobileStyle.backdropFilter).toBe("none");
    expect(parseColorAlpha(mobileStyle.backgroundColor)).toBeGreaterThan(0);
    expect(parseColorAlpha(mobileStyle.backgroundColor)).toBeLessThan(0.75);

    // Clearing the published image turns translucency back off dynamically.
    document.documentElement.style.removeProperty("--theme-background-image");
    await vi.waitFor(() => {
      const revertedStyle = getComputedStyle(mobileSidebar);
      expect(revertedStyle.backgroundImage).not.toBe("none");
      expect(parseColorAlpha(revertedStyle.backgroundColor)).toBe(1);
    });
  });

  it("keeps right-panel inline and portaled sheet modes, empty state, and nested surfaces translucent", async () => {
    setWorkspaceHomeMode("classic");
    using _backdrop = withThemeBackgroundImage();
    using _restoreHomeMode = {
      [Symbol.dispose]() {
        setWorkspaceHomeMode("dashboard");
      },
    };

    await page.viewport(1280, 800);
    await using screen = await render(
      <AppSidebarLayout>
        <div data-slot="sidebar-inset">
          <PreviewPanelShell mode="inline">
            <div data-right-panel-tabbar />
            <div data-right-panel-surface-content>
              <div data-testid="inline-empty-state" />
              <PreviewPanelShell mode="embedded">
                <div data-testid="inline-embedded-child" />
              </PreviewPanelShell>
            </div>
          </PreviewPanelShell>
        </div>
        <RightPanelSheet animationDurationMs={0} open onClose={() => {}}>
          <PreviewPanelShell mode="sheet">
            <div data-right-panel-tabbar />
            <div data-right-panel-surface-content>
              <div data-testid="sheet-empty-state" />
              <div data-testid="sheet-diff-host">
                <DiffPanelShell mode="embedded" header={<span>Diff</span>}>
                  <div
                    data-diff-panel-surface
                    data-testid="sheet-diff-body"
                    className="bg-background"
                  />
                </DiffPanelShell>
              </div>
              <div
                data-file-explorer-pane
                data-testid="sheet-file-explorer"
                className="bg-background"
              />
              <PreviewPanelShell mode="embedded">
                <div data-testid="sheet-embedded-child" />
              </PreviewPanelShell>
              <div
                data-thread-terminal-drawer
                data-terminal-owner="right-panel"
                data-testid="sheet-terminal-drawer"
                className="bg-background"
              >
                <div
                  data-terminal-canvas-surface
                  data-testid="sheet-terminal-canvas"
                  className="bg-(--terminal-background)"
                />
              </div>
            </div>
          </PreviewPanelShell>
        </RightPanelSheet>
      </AppSidebarLayout>,
    );

    const doc = screen.container.ownerDocument;
    const inlinePanel = doc.querySelector('[data-preview-panel-mode="inline"]')!;
    const inlineTabbar = inlinePanel.querySelector("[data-right-panel-tabbar]")!;
    const inlineEmpty = doc.querySelector('[data-testid="inline-empty-state"]')!;
    const inlineEmbedded = inlinePanel.querySelector('[data-preview-panel-mode="embedded"]')!;

    const sheetPanel = doc.querySelector('[data-preview-panel-mode="sheet"]')!;
    const sheetPopup = sheetPanel.closest('[data-slot="sheet-popup"]')!;
    const sheetBackdrop = doc.querySelector('[data-slot="sheet-backdrop"]');
    const sidebarInset = doc.querySelector('[data-slot="sidebar-inset"]')!;
    const sheetTabbar = sheetPanel.querySelector("[data-right-panel-tabbar]")!;
    const sheetEmpty = doc.querySelector('[data-testid="sheet-empty-state"]')!;
    const sheetDiffShell = doc.querySelector('[data-testid="sheet-diff-host"] > div')!;
    const sheetDiffBody = doc.querySelector('[data-testid="sheet-diff-body"]')!;
    const sheetFileExplorer = doc.querySelector('[data-testid="sheet-file-explorer"]')!;
    const sheetEmbedded = sheetPanel.querySelector('[data-preview-panel-mode="embedded"]')!;
    const sheetTerminalDrawer = doc.querySelector('[data-testid="sheet-terminal-drawer"]')!;
    const sheetTerminalCanvas = doc.querySelector('[data-testid="sheet-terminal-canvas"]')!;

    expect(parseColorAlpha(getComputedStyle(inlinePanel).backgroundColor)).toBeGreaterThan(0);
    expect(parseColorAlpha(getComputedStyle(inlinePanel).backgroundColor)).toBeLessThan(0.75);
    expect(parseColorAlpha(getComputedStyle(inlineTabbar).backgroundColor)).toBeGreaterThan(0);
    expect(parseColorAlpha(getComputedStyle(inlineTabbar).backgroundColor)).toBeLessThan(0.75);
    expect(getComputedStyle(inlineEmpty).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(getComputedStyle(inlineEmbedded).backgroundColor).toBe("rgba(0, 0, 0, 0)");

    expect(getComputedStyle(sheetPopup).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(getComputedStyle(sheetPanel).backdropFilter).toBe("none");
    expect(getComputedStyle(sidebarInset).clipPath).toContain("inset(");
    if (sheetBackdrop) {
      expect(getComputedStyle(sheetBackdrop).backdropFilter).toBe("none");
      expect(getComputedStyle(sheetBackdrop).clipPath).toContain("inset(");
      expect(parseColorAlpha(getComputedStyle(sheetBackdrop).backgroundColor)).toBeLessThanOrEqual(
        0.35,
      );
    }
    const sheetWidth = sheetPopup.getBoundingClientRect().width;
    const normalClipRight = Number.parseFloat(
      getComputedStyle(sidebarInset).clipPath.match(/inset\(\s*0px\s+([\d.]+)px/)?.[1] ?? "NaN",
    );
    expect(normalClipRight).toBeCloseTo(sheetWidth, 0);

    doc.documentElement.classList.add("electron", "electron-windows");
    using _restoreWindows = {
      [Symbol.dispose]() {
        doc.documentElement.classList.remove("electron", "electron-windows", "wco");
      },
    };
    const windowsClipRight = Number.parseFloat(
      getComputedStyle(sidebarInset).clipPath.match(/inset\(\s*0px\s+([\d.]+)px/)?.[1] ?? "NaN",
    );
    expect(windowsClipRight).toBeCloseTo(sheetWidth - 6, 0);

    doc.documentElement.classList.add("wco");
    const wcoClip = getComputedStyle(sidebarInset).clipPath;
    expect(wcoClip).toContain("polygon(");
    const wcoSubtractedPx = Number.parseFloat(
      wcoClip.match(/calc\(100%\s*-\s*([\d.]+)px\)/)?.[1] ?? "NaN",
    );
    expect(wcoSubtractedPx).toBeCloseTo(sheetWidth - 6, 0);
    doc.documentElement.classList.remove("electron", "electron-windows", "wco");
    expect(parseColorAlpha(getComputedStyle(sheetPanel).backgroundColor)).toBeGreaterThan(0);
    expect(parseColorAlpha(getComputedStyle(sheetPanel).backgroundColor)).toBeLessThan(0.75);
    expect(parseColorAlpha(getComputedStyle(sheetTabbar).backgroundColor)).toBeGreaterThan(0);
    expect(parseColorAlpha(getComputedStyle(sheetTabbar).backgroundColor)).toBeLessThan(0.75);
    expect({
      sheetEmpty: getComputedStyle(sheetEmpty).backgroundColor,
      sheetDiffShell: getComputedStyle(sheetDiffShell).backgroundColor,
      sheetDiffBody: getComputedStyle(sheetDiffBody).backgroundColor,
      sheetFileExplorer: getComputedStyle(sheetFileExplorer).backgroundColor,
      sheetEmbedded: getComputedStyle(sheetEmbedded).backgroundColor,
      sheetTerminalDrawer: getComputedStyle(sheetTerminalDrawer).backgroundColor,
      sheetTerminalCanvas: getComputedStyle(sheetTerminalCanvas).backgroundColor,
    }).toEqual({
      sheetEmpty: "rgba(0, 0, 0, 0)",
      sheetDiffShell: "rgba(0, 0, 0, 0)",
      sheetDiffBody: "rgba(0, 0, 0, 0)",
      sheetFileExplorer: "rgba(0, 0, 0, 0)",
      sheetEmbedded: "rgba(0, 0, 0, 0)",
      sheetTerminalDrawer: "rgba(0, 0, 0, 0)",
      sheetTerminalCanvas: "rgba(0, 0, 0, 0)",
    });
  });

  it("paints a theme conversation stylesheet only once on the root backdrop", async () => {
    const hadDark = document.documentElement.classList.contains("dark");
    document.documentElement.classList.add("dark");
    applyThemeCss(`
      .dark [data-workspace-area="conversation"] {
        background: linear-gradient(170deg, #11323c 0%, #071a22 100%) !important;
      }
      .dark [data-workspace-area="conversation"]::before {
        content: "";
        display: block;
        background: linear-gradient(#f2813a, #0a1c25);
      }
    `);
    using _restoreTheme = {
      [Symbol.dispose]() {
        applyThemeCss("");
        if (!hadDark) document.documentElement.classList.remove("dark");
      },
    };

    await page.viewport(1280, 800);
    await using screen = await render(
      <AppSidebarLayout>
        <div data-slot="sidebar-inset">
          <div
            data-testid="main-conversation"
            data-workspace-area="conversation"
            className="bg-background"
          />
        </div>
        <RightPanelSheet animationDurationMs={0} open onClose={() => {}}>
          <PreviewPanelShell mode="sheet">
            <div data-right-panel-surface-content>
              <div data-side-chat-pane="side-1">
                <div
                  data-testid="sheet-side-conversation"
                  data-workspace-area="conversation"
                  className="bg-background"
                />
              </div>
            </div>
          </PreviewPanelShell>
        </RightPanelSheet>
      </AppSidebarLayout>,
    );

    const doc = screen.container.ownerDocument;
    const backdrop = doc.querySelector('[data-workspace-backdrop="true"]')!;
    const mainConversation = doc.querySelector('[data-testid="main-conversation"]')!;
    const sheetSideConversation = doc.querySelector('[data-testid="sheet-side-conversation"]')!;

    expect(getComputedStyle(backdrop).backgroundImage).toContain("linear-gradient");
    expect(getComputedStyle(mainConversation).backgroundImage).toBe("none");
    expect(getComputedStyle(mainConversation).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(getComputedStyle(mainConversation, "::before").display).toBe("none");
    expect(getComputedStyle(sheetSideConversation).backgroundImage).toBe("none");
    expect(getComputedStyle(sheetSideConversation).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(getComputedStyle(sheetSideConversation, "::before").display).toBe("none");
  });

  it("applies always-on rules and omits backdrop-gated rules in plain Classic and Dashboard modes", async () => {
    setWorkspaceHomeMode("classic");
    const hadDark = document.documentElement.classList.contains("dark");
    document.documentElement.classList.add("dark");
    applyThemeCss(`[data-slot="button"] { border-radius: 0; }`);
    using _restore = {
      [Symbol.dispose]() {
        applyThemeCss("");
        setWorkspaceHomeMode("dashboard");
        delete document.documentElement.dataset.paneResizing;
        if (!hadDark) document.documentElement.classList.remove("dark");
      },
    };

    await page.viewport(1280, 800);
    await using classicScreen = await render(
      <AppSidebarLayout>
        <div data-slot="sidebar-inset">
          <header data-chat-header />
          <div data-chat-column />
          <PreviewPanelShell mode="inline">
            <div data-right-panel-tabbar />
            <div data-right-panel-surface-content>
              <div data-testid="inline-plain-body" className="bg-background" />
            </div>
          </PreviewPanelShell>
          <div data-thread-terminal-drawer data-terminal-owner="drawer">
            <div
              data-terminal-canvas-surface
              data-testid="plain-terminal-canvas"
              className="bg-(--terminal-background)"
            />
          </div>
        </div>
        <RightPanelSheet animationDurationMs={0} open onClose={() => {}}>
          <PreviewPanelShell mode="sheet">
            <div data-right-panel-tabbar />
            <div data-right-panel-surface-content>
              <div data-testid="sheet-plain-body" className="bg-background" />
            </div>
          </PreviewPanelShell>
        </RightPanelSheet>
      </AppSidebarLayout>,
    );
    const classicDoc = classicScreen.container.ownerDocument;
    const classicSidebar = classicDoc.querySelector('[data-slot="sidebar-inner"]')!;
    const classicSidebarStyle = getComputedStyle(classicSidebar);
    const classicHeader = classicDoc.querySelector("[data-chat-header]")!;
    const classicHeaderStyle = getComputedStyle(classicHeader);
    const classicChatColumn = classicDoc.querySelector("[data-chat-column]")!;
    const inlinePanel = classicDoc.querySelector('[data-preview-panel-mode="inline"]')!;
    const inlineTabbar = inlinePanel.querySelector("[data-right-panel-tabbar]")!;
    const inlineTabbarStyle = getComputedStyle(inlineTabbar);
    const inlinePlainBody = classicDoc.querySelector('[data-testid="inline-plain-body"]')!;
    const plainTerminalCanvas = classicDoc.querySelector('[data-testid="plain-terminal-canvas"]')!;
    const sheetPanel = classicDoc.querySelector('[data-preview-panel-mode="sheet"]')!;
    const sheetTabbar = sheetPanel.querySelector("[data-right-panel-tabbar]")!;
    const sheetPlainBody = classicDoc.querySelector('[data-testid="sheet-plain-body"]')!;
    const sheetPopup = sheetPanel.closest('[data-slot="sheet-popup"]')!;
    const sheetBackdrop = classicDoc.querySelector('[data-slot="sheet-backdrop"]');
    const sidebarInset = classicDoc.querySelector('[data-slot="sidebar-inset"]')!;

    // Always-on rules apply in plain Classic mode.
    expect(classicDoc.body.dataset.workspaceBackdropHost).toBe("true");
    expect(getComputedStyle(classicDoc.body).backgroundImage).toBe("none");
    expect(classicHeaderStyle.borderBottomWidth).toBe("1px");
    expect(classicHeaderStyle.borderBottomStyle).toBe("solid");
    expect(parseColorAlpha(classicHeaderStyle.backgroundColor)).toBeCloseTo(0.42, 2);
    expect(inlineTabbarStyle.borderBottomWidth).toBe("1px");
    expect(inlineTabbarStyle.borderBottomStyle).toBe("solid");
    expect(parseColorAlpha(inlineTabbarStyle.backgroundColor)).toBeCloseTo(0.42, 2);
    expect(parseColorAlpha(getComputedStyle(classicChatColumn).backgroundColor)).toBeCloseTo(
      0.46,
      2,
    );
    expect(parseColorAlpha(getComputedStyle(inlinePanel).backgroundColor)).toBeCloseTo(0.46, 2);
    expect(getComputedStyle(inlinePlainBody).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(getComputedStyle(plainTerminalCanvas).backgroundColor).toBe("rgba(0, 0, 0, 0)");

    // Backdrop-gated rules stay off in plain Classic mode.
    expect(classicDoc.body.dataset.workspaceBackdropShell).toBeUndefined();
    expect(classicSidebarStyle.backgroundImage).not.toBe("none");
    expect(parseColorAlpha(classicSidebarStyle.backgroundColor)).toBe(1);
    expect(parseColorAlpha(getComputedStyle(sheetPopup).backgroundColor)).toBe(1);
    expect(parseColorAlpha(getComputedStyle(sheetPanel).backgroundColor)).toBe(1);
    expect(getComputedStyle(sheetPanel).backdropFilter).toBe("none");
    expect(getComputedStyle(sheetTabbar).borderBottomWidth).toBe("0px");
    expect(parseColorAlpha(getComputedStyle(sheetPlainBody).backgroundColor)).toBe(1);
    expect(getComputedStyle(sidebarInset).clipPath).toBe("none");
    if (sheetBackdrop) {
      expect(getComputedStyle(sheetBackdrop).clipPath).toBe("none");
    }

    await page.viewport(640, 800);
    await using mobileScreen = await render(
      <AppSidebarLayout>
        <div data-slot="sidebar-inset" />
      </AppSidebarLayout>,
    );
    const mobileSidebar = mobileScreen.container.ownerDocument.querySelector(
      '[data-slot="sidebar"][data-mobile="true"]',
    )!;
    const mobileStyle = getComputedStyle(mobileSidebar);
    const mobileInset = mobileScreen.container.ownerDocument.querySelector(
      '[data-slot="sidebar-inset"]',
    )!;
    expect(mobileStyle.backgroundImage).not.toBe("none");
    expect(parseColorAlpha(mobileStyle.backgroundColor)).toBe(1);
    expect(mobileStyle.backdropFilter).toBe("none");
    expect(getComputedStyle(mobileInset).clipPath).toBe("none");

    // Plain Dashboard keeps header divider, glass sidebar opacity without grain, and resize containment.
    setWorkspaceHomeMode("dashboard");
    await page.viewport(1280, 800);
    await using dashboardScreen = await render(
      <AppSidebarLayout>
        <div data-slot="sidebar-inset">
          <header data-chat-header />
        </div>
      </AppSidebarLayout>,
    );
    const dashboardDoc = dashboardScreen.container.ownerDocument;
    const dashboardSidebar = dashboardDoc.querySelector('[data-slot="sidebar-inner"]')!;
    const dashboardSidebarStyle = getComputedStyle(dashboardSidebar);
    const dashboardHeader = dashboardDoc.querySelector("[data-chat-header]")!;
    const dashboardHeaderStyle = getComputedStyle(dashboardHeader);
    const dashboardInset = dashboardDoc.querySelector('[data-slot="sidebar-inset"]')!;

    expect(dashboardDoc.body.dataset.workspaceBackdropHost).toBe("true");
    expect(dashboardDoc.body.dataset.dashboardShell).toBe("true");
    expect(dashboardDoc.body.dataset.workspaceBackdropShell).toBeUndefined();
    expect(dashboardHeaderStyle.borderBottomWidth).toBe("1px");
    expect(dashboardHeaderStyle.borderBottomStyle).toBe("solid");
    expect(parseColorAlpha(dashboardHeaderStyle.backgroundColor)).toBeCloseTo(0.42, 2);
    expect(dashboardSidebarStyle.backgroundImage).toBe("none");
    expect(parseColorAlpha(dashboardSidebarStyle.backgroundColor)).toBeCloseTo(0.8, 2);

    expect(getComputedStyle(dashboardInset).contain).toBe("none");
    dashboardDoc.documentElement.dataset.paneResizing = "true";
    expect(getComputedStyle(dashboardInset).contain).toBe("content");
    delete dashboardDoc.documentElement.dataset.paneResizing;
  });
});
