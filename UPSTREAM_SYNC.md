# Upstream Sync Guide

Custom fork features live on `custom/main` rebased on `upstream/main` (`https://github.com/pingdotgg/t3code.git`).

## Sync Procedure

```bash
git fetch upstream --tags
git checkout main && git merge --ff-only upstream/main
git checkout custom/main && git rebase upstream/main
vp i
./scripts/verify-custom.sh
vp run check:changed
```

## Mounting on Windows and WSL

```bash
vp run --filter t3 build
node scripts/fork/mount-windows.mjs            # --restart to relaunch, --restore to revert
./scripts/fork/mount-wsl.sh                    # --restore to revert stock t3code.service
node scripts/fork/mount-windows.mjs --pack-bundle /tmp/t3code-fork-bundle.tar.gz
```
