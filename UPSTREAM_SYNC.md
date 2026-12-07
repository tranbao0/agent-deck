# Upstream Sync Guide

Agent Deck tracks upstream releases from `https://github.com/pingdotgg/t3code.git`.

## Sync procedure

```bash
git fetch upstream --tags
git checkout main && git merge --ff-only upstream/main
git checkout custom/main && git rebase upstream/main
vp i
./scripts/verify-custom.sh
vp run check:changed
```

## Optional Windows and WSL mount helpers

```bash
vp run --filter t3 build
node scripts/fork/mount-windows.mjs            # --restart to relaunch, --restore to revert
./scripts/fork/mount-wsl.sh                    # --restore to revert stock service
node scripts/fork/mount-windows.mjs --pack-bundle /tmp/agent-deck-bundle.tar.gz
```
