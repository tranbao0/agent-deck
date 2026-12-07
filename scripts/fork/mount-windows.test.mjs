import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import * as asar from "@electron/asar";
import { afterEach, describe, expect, it } from "vite-plus/test";

const scriptDir = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const mountScript = NodePath.join(scriptDir, "mount-windows.mjs");
const mountPsScript = NodePath.join(scriptDir, "mount-windows.ps1");
const isWslHost =
  NodeFS.existsSync("/proc/version") &&
  NodeFS.readFileSync("/proc/version", "utf8").toLowerCase().includes("microsoft");
const tempRoots = [];

async function makeTempRoot() {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3code-mount-windows-test-"));
  tempRoots.push(root);
  return root;
}

async function createDistFixture(root, name, version, marker) {
  const parentDir = NodePath.join(root, name);
  const distDir = NodePath.join(parentDir, "dist");
  const clientDir = NodePath.join(distDir, "client");
  await NodeFSP.mkdir(clientDir, { recursive: true });
  await NodeFSP.writeFile(
    NodePath.join(parentDir, "version.json"),
    `${JSON.stringify({ version })}\n`,
    "utf8",
  );
  await NodeFSP.writeFile(
    NodePath.join(distDir, "bin.mjs"),
    `export const buildMarker = ${JSON.stringify(marker)};\n`,
    "utf8",
  );
  await NodeFSP.writeFile(
    NodePath.join(clientDir, "index.html"),
    `<!doctype html><title>${marker}</title>\n`,
    "utf8",
  );
  return distDir;
}

async function createResourcesFixture(root, version = "0.1.14") {
  const resourcesDir = NodePath.join(root, "resources");
  const appSrc = NodePath.join(root, "app-src");
  const serverSrc = NodePath.join(root, "server-src");
  const serverClientDir = NodePath.join(serverSrc, "apps", "server", "dist", "client");

  await NodeFSP.mkdir(resourcesDir, { recursive: true });
  await NodeFSP.mkdir(appSrc, { recursive: true });
  await NodeFSP.mkdir(serverClientDir, { recursive: true });

  await NodeFSP.writeFile(
    NodePath.join(appSrc, "package.json"),
    `${JSON.stringify({ name: "t3code-desktop", version })}\n`,
    "utf8",
  );
  await NodeFSP.writeFile(
    NodePath.join(serverSrc, "apps", "server", "dist", "bin.mjs"),
    'export const buildMarker = "stock";\n',
    "utf8",
  );
  await NodeFSP.writeFile(
    NodePath.join(serverClientDir, "index.html"),
    "<!doctype html><title>stock</title>\n",
    "utf8",
  );
  await NodeFSP.writeFile(NodePath.join(serverClientDir, "favicon.ico"), "stock-icon", "utf8");

  await asar.createPackage(appSrc, NodePath.join(resourcesDir, "app.asar"));
  await asar.createPackage(serverSrc, NodePath.join(resourcesDir, "server.asar"));
  return resourcesDir;
}

function readServerBin(resourcesDir) {
  return asar
    .extractFile(NodePath.join(resourcesDir, "server.asar"), "apps/server/dist/bin.mjs")
    .toString("utf8");
}

function runMount(args, env) {
  return new Promise((resolve, reject) => {
    const child = NodeChildProcess.spawn(process.execPath, [mountScript, ...args], {
      stdio: ["ignore", "pipe", "pipe"],
      ...(env ? { env } : {}),
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

afterEach(async () => {
  while (tempRoots.length > 0) {
    const root = tempRoots.pop();
    if (root) await NodeFSP.rm(root, { recursive: true, force: true });
  }
});

describe("mount-windows database backup and restore", () => {
  it("backs up statev2.sqlite and -wal without -shm before modifying server.asar", async () => {
    const root = await makeTempRoot();
    const resourcesDir = await createResourcesFixture(root, "0.1.14");
    const distDir = await createDistFixture(root, "fork-v2", "0.1.14", "fork-v2");
    const t3Home = NodePath.join(root, "t3-home");
    const userdataDir = NodePath.join(t3Home, "userdata");
    await NodeFSP.mkdir(userdataDir, { recursive: true });

    const originalDb = Buffer.from("SQLite-v1-db-payload");
    const originalWal = Buffer.from("SQLite-v1-wal-payload");
    await NodeFSP.writeFile(NodePath.join(userdataDir, "statev2.sqlite"), originalDb);
    await NodeFSP.writeFile(NodePath.join(userdataDir, "statev2.sqlite-wal"), originalWal);
    await NodeFSP.writeFile(NodePath.join(userdataDir, "statev2.sqlite-shm"), "ephemeral-shm");

    const result = await runMount([
      "--resources",
      resourcesDir,
      "--dist",
      distDir,
      "--t3-home",
      t3Home,
      "--allow-running",
    ]);

    expect(result.code, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(result.stdout).toContain("Backed up database to ");

    const backupsRoot = NodePath.join(t3Home, "backups");
    const backupEntries = await NodeFSP.readdir(backupsRoot);
    expect(backupEntries).toHaveLength(1);
    expect(backupEntries[0]).toMatch(/^db-\d{8}T\d{6}Z$/);

    const backupDir = NodePath.join(backupsRoot, backupEntries[0]);
    expect(await NodeFSP.readFile(NodePath.join(backupDir, "statev2.sqlite"))).toEqual(originalDb);
    expect(await NodeFSP.readFile(NodePath.join(backupDir, "statev2.sqlite-wal"))).toEqual(
      originalWal,
    );
    expect(NodeFS.existsSync(NodePath.join(backupDir, "statev2.sqlite-shm"))).toBe(false);

    const metadata = JSON.parse(
      await NodeFSP.readFile(NodePath.join(backupDir, "backup.json"), "utf8"),
    );
    expect(metadata).toMatchObject({
      desktopVersion: "0.1.14",
      forkVersion: "0.1.14",
    });
    expect(typeof metadata.createdAt).toBe("string");
    expect(readServerBin(resourcesDir)).toContain("fork-v2");
  });

  it("restores original database, -wal, and stock server.asar while deleting -shm", async () => {
    const root = await makeTempRoot();
    const resourcesDir = await createResourcesFixture(root, "0.1.14");
    const distDir = await createDistFixture(root, "fork-v2", "0.1.14", "fork-v2");
    const t3Home = NodePath.join(root, "t3-home");
    const userdataDir = NodePath.join(t3Home, "userdata");
    await NodeFSP.mkdir(userdataDir, { recursive: true });

    const originalDb = Buffer.from("SQLite-original-bytes");
    const originalWal = Buffer.from("SQLite-original-wal-bytes");
    await NodeFSP.writeFile(NodePath.join(userdataDir, "statev2.sqlite"), originalDb);
    await NodeFSP.writeFile(NodePath.join(userdataDir, "statev2.sqlite-wal"), originalWal);

    const mountRes = await runMount([
      "--resources",
      resourcesDir,
      "--dist",
      distDir,
      "--t3-home",
      t3Home,
      "--allow-running",
    ]);
    expect(mountRes.code, `${mountRes.stdout}\n${mountRes.stderr}`).toBe(0);

    const [backupName] = await NodeFSP.readdir(NodePath.join(t3Home, "backups"));
    const backupDir = NodePath.join(t3Home, "backups", backupName);

    await NodeFSP.writeFile(NodePath.join(userdataDir, "statev2.sqlite"), "migrated-v130-db");
    await NodeFSP.writeFile(NodePath.join(userdataDir, "statev2.sqlite-wal"), "migrated-v130-wal");
    await NodeFSP.writeFile(NodePath.join(userdataDir, "statev2.sqlite-shm"), "migrated-v130-shm");

    const restoreRes = await runMount([
      "--resources",
      resourcesDir,
      "--t3-home",
      t3Home,
      "--restore-db",
      backupDir,
      "--restore",
      "--allow-running",
    ]);

    expect(restoreRes.code, `${restoreRes.stdout}\n${restoreRes.stderr}`).toBe(0);
    expect(restoreRes.stdout).toContain(`Restored database from ${backupDir}.`);
    expect(restoreRes.stdout).toContain("Restored stock server.asar");
    expect(await NodeFSP.readFile(NodePath.join(userdataDir, "statev2.sqlite"))).toEqual(
      originalDb,
    );
    expect(await NodeFSP.readFile(NodePath.join(userdataDir, "statev2.sqlite-wal"))).toEqual(
      originalWal,
    );
    expect(NodeFS.existsSync(NodePath.join(userdataDir, "statev2.sqlite-shm"))).toBe(false);
    expect(readServerBin(resourcesDir)).toContain("stock");
  });

  it("removes newer -wal and -shm when restoring a backup without -wal", async () => {
    const root = await makeTempRoot();
    const resourcesDir = await createResourcesFixture(root, "0.1.14");
    const distDir = await createDistFixture(root, "fork-v2", "0.1.14", "fork-v2");
    const t3Home = NodePath.join(root, "t3-home");
    const userdataDir = NodePath.join(t3Home, "userdata");
    await NodeFSP.mkdir(userdataDir, { recursive: true });

    const originalDb = Buffer.from("SQLite-clean-no-wal");
    await NodeFSP.writeFile(NodePath.join(userdataDir, "statev2.sqlite"), originalDb);

    const mountRes = await runMount([
      "--resources",
      resourcesDir,
      "--dist",
      distDir,
      "--t3-home",
      t3Home,
      "--allow-running",
    ]);
    expect(mountRes.code, `${mountRes.stdout}\n${mountRes.stderr}`).toBe(0);

    const [backupName] = await NodeFSP.readdir(NodePath.join(t3Home, "backups"));
    const backupDir = NodePath.join(t3Home, "backups", backupName);
    expect(NodeFS.existsSync(NodePath.join(backupDir, "statev2.sqlite-wal"))).toBe(false);

    await NodeFSP.writeFile(NodePath.join(userdataDir, "statev2.sqlite"), "mutated-db");
    await NodeFSP.writeFile(NodePath.join(userdataDir, "statev2.sqlite-wal"), "stale-newer-wal");
    await NodeFSP.writeFile(NodePath.join(userdataDir, "statev2.sqlite-shm"), "stale-newer-shm");

    const restoreRes = await runMount([
      "--resources",
      resourcesDir,
      "--t3-home",
      t3Home,
      "--restore-db",
      backupDir,
      "--allow-running",
    ]);

    expect(restoreRes.code, `${restoreRes.stdout}\n${restoreRes.stderr}`).toBe(0);
    expect(await NodeFSP.readFile(NodePath.join(userdataDir, "statev2.sqlite"))).toEqual(
      originalDb,
    );
    expect(NodeFS.existsSync(NodePath.join(userdataDir, "statev2.sqlite-wal"))).toBe(false);
    expect(NodeFS.existsSync(NodePath.join(userdataDir, "statev2.sqlite-shm"))).toBe(false);
    expect(readServerBin(resourcesDir)).toContain("fork-v2");
  });

  it("mounts cleanly when t3-home has no statev2.sqlite", async () => {
    const root = await makeTempRoot();
    const resourcesDir = await createResourcesFixture(root, "0.1.14");
    const distDir = await createDistFixture(root, "fork-v2", "0.1.14", "fork-v2");
    const t3Home = NodePath.join(root, "fresh-t3-home");

    const result = await runMount([
      "--resources",
      resourcesDir,
      "--dist",
      distDir,
      "--t3-home",
      t3Home,
      "--allow-running",
    ]);

    expect(result.code, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(result.stdout).toContain("skipping database backup.");
    expect(NodeFS.existsSync(NodePath.join(t3Home, "backups"))).toBe(false);
    expect(readServerBin(resourcesDir)).toContain("fork-v2");
  });

  it("fails without modifying userdata or server.asar when --restore-db lacks statev2.sqlite", async () => {
    const root = await makeTempRoot();
    const resourcesDir = await createResourcesFixture(root, "0.1.14");
    const distDir = await createDistFixture(root, "fork-v2", "0.1.14", "fork-v2");
    const t3Home = NodePath.join(root, "t3-home");
    const userdataDir = NodePath.join(t3Home, "userdata");
    const emptyBackupDir = NodePath.join(root, "empty-backup");
    await NodeFSP.mkdir(userdataDir, { recursive: true });
    await NodeFSP.mkdir(emptyBackupDir, { recursive: true });

    const liveDb = Buffer.from("live-db-must-stay-intact");
    await NodeFSP.writeFile(NodePath.join(userdataDir, "statev2.sqlite"), liveDb);

    const mountRes = await runMount([
      "--resources",
      resourcesDir,
      "--dist",
      distDir,
      "--t3-home",
      t3Home,
      "--allow-running",
    ]);
    expect(mountRes.code, `${mountRes.stdout}\n${mountRes.stderr}`).toBe(0);

    const failRes = await runMount([
      "--resources",
      resourcesDir,
      "--t3-home",
      t3Home,
      "--restore-db",
      emptyBackupDir,
      "--restore",
      "--allow-running",
    ]);

    expect(failRes.code).not.toBe(0);
    expect(await NodeFSP.readFile(NodePath.join(userdataDir, "statev2.sqlite"))).toEqual(liveDb);
    expect(readServerBin(resourcesDir)).toContain("fork-v2");
  });

  it("composes --restore-db with --dist without creating an extra backup directory", async () => {
    const root = await makeTempRoot();
    const resourcesDir = await createResourcesFixture(root, "0.1.14");
    const distOld = await createDistFixture(root, "fork-v1", "0.1.14", "fork-v1");
    const distNew = await createDistFixture(root, "fork-v2", "0.1.14", "fork-v2");
    const t3Home = NodePath.join(root, "t3-home");
    const userdataDir = NodePath.join(t3Home, "userdata");
    await NodeFSP.mkdir(userdataDir, { recursive: true });

    const originalDb = Buffer.from("SQLite-v1-before-upgrade");
    const originalWal = Buffer.from("SQLite-v1-wal-before-upgrade");
    await NodeFSP.writeFile(NodePath.join(userdataDir, "statev2.sqlite"), originalDb);
    await NodeFSP.writeFile(NodePath.join(userdataDir, "statev2.sqlite-wal"), originalWal);

    const mountRes = await runMount([
      "--resources",
      resourcesDir,
      "--dist",
      distNew,
      "--t3-home",
      t3Home,
      "--allow-running",
    ]);
    expect(mountRes.code, `${mountRes.stdout}\n${mountRes.stderr}`).toBe(0);

    const backupsRoot = NodePath.join(t3Home, "backups");
    const beforeBackups = await NodeFSP.readdir(backupsRoot);
    expect(beforeBackups).toHaveLength(1);
    const backupDir = NodePath.join(backupsRoot, beforeBackups[0]);

    await NodeFSP.writeFile(NodePath.join(userdataDir, "statev2.sqlite"), "migrated-v2-db");
    await NodeFSP.writeFile(NodePath.join(userdataDir, "statev2.sqlite-wal"), "migrated-v2-wal");
    await NodeFSP.writeFile(NodePath.join(userdataDir, "statev2.sqlite-shm"), "migrated-v2-shm");

    const rollbackRes = await runMount([
      "--resources",
      resourcesDir,
      "--t3-home",
      t3Home,
      "--restore-db",
      backupDir,
      "--dist",
      distOld,
      "--allow-running",
    ]);

    expect(rollbackRes.code, `${rollbackRes.stdout}\n${rollbackRes.stderr}`).toBe(0);
    expect(rollbackRes.stdout).toContain(`Restored database from ${backupDir}.`);
    expect(rollbackRes.stdout).not.toContain("Backed up database to ");
    expect(await NodeFSP.readFile(NodePath.join(userdataDir, "statev2.sqlite"))).toEqual(
      originalDb,
    );
    expect(await NodeFSP.readFile(NodePath.join(userdataDir, "statev2.sqlite-wal"))).toEqual(
      originalWal,
    );
    expect(NodeFS.existsSync(NodePath.join(userdataDir, "statev2.sqlite-shm"))).toBe(false);
    expect(readServerBin(resourcesDir)).toContain("fork-v1");
    expect(await NodeFSP.readdir(backupsRoot)).toEqual(beforeBackups);
  });

  it("allocates unique backup directories across back-to-back mounts", async () => {
    const root = await makeTempRoot();
    const resourcesDir = await createResourcesFixture(root, "0.1.14");
    const distDir = await createDistFixture(root, "fork-v2", "0.1.14", "fork-v2");
    const t3Home = NodePath.join(root, "t3-home");
    const userdataDir = NodePath.join(t3Home, "userdata");
    await NodeFSP.mkdir(userdataDir, { recursive: true });
    await NodeFSP.writeFile(NodePath.join(userdataDir, "statev2.sqlite"), "payload-1");

    const first = await runMount([
      "--resources",
      resourcesDir,
      "--dist",
      distDir,
      "--t3-home",
      t3Home,
      "--allow-running",
    ]);
    expect(first.code, `${first.stdout}\n${first.stderr}`).toBe(0);

    const second = await runMount([
      "--resources",
      resourcesDir,
      "--dist",
      distDir,
      "--t3-home",
      t3Home,
      "--allow-running",
    ]);
    expect(second.code, `${second.stdout}\n${second.stderr}`).toBe(0);

    const entries = await NodeFSP.readdir(NodePath.join(t3Home, "backups"));
    expect(entries).toHaveLength(2);
    for (const entry of entries) {
      expect(entry).toMatch(/^db-\d{8}T\d{6}Z(?:-\d+)?$/);
    }
  });

  it("rejects empty path flags and fails closed when process detection fails", async () => {
    const root = await makeTempRoot();
    const resourcesDir = await createResourcesFixture(root, "0.1.14");
    const t3Home = NodePath.join(root, "t3-home");
    const fakeHome = NodePath.join(root, "home");
    const env = { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome };

    const emptyRestoreDb = await runMount(
      [
        "--resources",
        resourcesDir,
        "--t3-home",
        t3Home,
        "--restore",
        "--restore-db",
        "",
        "--allow-running",
      ],
      env,
    );
    expect(emptyRestoreDb.code).not.toBe(0);
    expect(emptyRestoreDb.stderr).toContain("--restore-db");

    const emptyT3Home = await runMount(
      ["--resources", resourcesDir, "--t3-home", "", "--restore", "--allow-running"],
      env,
    );
    expect(emptyT3Home.code).not.toBe(0);
    expect(emptyT3Home.stderr).toContain("--t3-home");

    if (isWslHost) {
      const toWin = (p) =>
        NodeChildProcess.execFileSync("wslpath", ["-w", p], { encoding: "utf8" }).trim();
      const psCmd = `& '${toWin(mountPsScript).replaceAll("'", "''")}' -Restore -RestoreDb '' -Resources '${toWin(resourcesDir).replaceAll("'", "''")}' -T3Home '${toWin(t3Home).replaceAll("'", "''")}'; exit $LASTEXITCODE`;
      const psRes = NodeChildProcess.spawnSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-InputFormat",
          "None",
          "-ExecutionPolicy",
          "Bypass",
          "-Command",
          psCmd,
        ],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env },
      );
      expect(psRes.status).not.toBe(0);
      expect(psRes.stderr).toContain("--restore-db");

      const fakeBin = NodePath.join(root, "bin");
      const backupDir = NodePath.join(root, "backup");
      await NodeFSP.mkdir(fakeBin, { recursive: true });
      await NodeFSP.mkdir(backupDir, { recursive: true });
      await NodeFSP.writeFile(NodePath.join(backupDir, "statev2.sqlite"), "backup-db");
      const fakePs = NodePath.join(fakeBin, "powershell.exe");
      await NodeFSP.writeFile(fakePs, "#!/bin/sh\nexit 1\n", { mode: 0o755 });

      const psFail = await runMount(
        ["--resources", resourcesDir, "--t3-home", t3Home, "--restore-db", backupDir],
        { ...env, PATH: `${fakeBin}:${process.env.PATH ?? ""}` },
      );
      expect(psFail.code).not.toBe(0);

      await NodeFSP.writeFile(fakePs, "#!/bin/sh\nprintf 'oops\\n'\n", { mode: 0o755 });
      const psBadOut = await runMount(
        ["--resources", resourcesDir, "--t3-home", t3Home, "--restore-db", backupDir],
        { ...env, PATH: `${fakeBin}:${process.env.PATH ?? ""}` },
      );
      expect(psBadOut.code).not.toBe(0);
      expect(NodeFS.existsSync(NodePath.join(t3Home, "userdata", "statev2.sqlite"))).toBe(false);
    }
  });
});
