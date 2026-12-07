import { T } from "gt-react";
import { cn } from "~/lib/utils";

import { CommandBlock } from "./CommandBlock";

/**
 * Setup steps for another computer: install `t3`, then run `command`. Both installers are shown
 * because the browser showing this is often not the computer being set up.
 */
export function InstallT3Commands({
  command,
  className,
}: {
  readonly command: string;
  readonly className?: string;
}) {
  return (
    <div className={cn("space-y-2", className)}>
      <p className="text-xs text-muted-foreground">
        <T>Clone and build Agent Deck from source</T>
      </p>
      <CommandBlock command="git clone https://github.com/tranbao0/agent-deck.git && cd agent-deck && vp i && vp run --filter t3 build" />
      <p className="text-xs text-muted-foreground">
        <T>Then</T>
      </p>
      <CommandBlock command={command} />
      <p className="text-xs text-muted-foreground">
        <T>
          Skip the build step if you already have <code className="font-mono">t3</code> installed on
          that machine.
        </T>
      </p>
    </div>
  );
}
