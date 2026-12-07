#!/usr/bin/env node

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

const { join, dirname, resolve } = NodePath;
const DB_BACKUP_HEADROOM_BYTES = 256 * 1024 * 1024;
const UNPACK_GLOBS = ["**/*.dll", "**/*.exe", "**/*.so", "**/*.so.*", "**/*.dylib"];
const STOCK_ICONS = [
  "apple-touch-icon.png",
  "favicon-16x16.png",
  "favicon-32x32.png",
  "favicon.ico",
  "icon-192x192.png",
  "icon-512x512.png",
];
const SSH_OPTS = [
  "-o",
  "ConnectTimeout=10",
  "-o",
  "ServerAliveInterval=10",
  "-o",
  "ServerAliveCountMax=3",
];
const scriptDir = dirname(NodeURL.fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "../..");
// oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone CLI runs outside Effect runtime.
const hostPlatform = NodeOS.platform();

const log = (msg) => console.log(`[mount] ${msg}`);
const fail = (msg) => {
  throw new Error(msg);
};
const exec = (cmd, args, opts = {}) =>
  NodeChildProcess.execFileSync(cmd, args, { stdio: "inherit", ...opts });
const execOut = (cmd, args, timeout = 15_000) =>
  exec(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout }).trim();

const HELP = `Mount or restore the T3 Code fork inside a Windows T3 Code desktop install.
Usage: node scripts/fork/mount-windows.mjs [options]
  --resources <dir>       Path to T3 Code desktop resources directory
  --dist <dir>            Path to built server dist directory (default: apps/server/dist)
  --t3-home <dir>         Path to Windows T3 Code home directory (default: <USERPROFILE>/.t3)
  --restore               Restore the backed-up stock server.asar
  --restore-db <dir>      Restore statev2.sqlite from a database backup directory
  --force                 Mount even when desktop app version differs from fork version
  --allow-running         Skip the running T3 Code process check (for staging tests)
  --restart               Close Windows T3 Code before mounting and relaunch it afterward
  --pack-bundle <file>    Create a portable .tar.gz bundle for another Windows machine
  --bundle <file>         Reuse an existing portable .tar.gz bundle with --ssh
  --ssh <host>            Deploy and mount onto a remote Windows host over SSH
  -h, --help              Show this help message`;

const parseCli = (argv) =>
  NodeUtil.parseArgs({
    args: argv,
    options: {
      resources: { type: "string" },
      dist: { type: "string" },
      "t3-home": { type: "string" },
      restore: { type: "boolean", default: false },
      "restore-db": { type: "string" },
      force: { type: "boolean", default: false },
      "allow-running": { type: "boolean", default: false },
      restart: { type: "boolean", default: false },
      "pack-bundle": { type: "string" },
      bundle: { type: "string" },
      ssh: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
    strict: true,
    allowPositionals: false,
  }).values;

async function loadAsar() {
  try {
    return await import("@electron/asar");
  } catch {
    const cache = join(NodeOS.tmpdir(), "t3code-fork-asar-tool");
    const entry = join(cache, "node_modules", "@electron", "asar", "lib", "asar.js");
    if (!NodeFS.existsSync(entry)) {
      await NodeFSP.mkdir(cache, { recursive: true });
      log("Installing @electron/asar helper in temp cache...");
      const args = ["install", "--no-save", "--prefix", cache, "@electron/asar@^4.3.0"];
      const win = hostPlatform === "win32";
      exec(
        win ? process.env.ComSpec || "cmd.exe" : "npm",
        win ? ["/d", "/s", "/c", "npm.cmd", ...args] : args,
      );
    }
    return await import(NodeURL.pathToFileURL(entry).href);
  }
}

function isWsl() {
  if (hostPlatform !== "linux") return false;
  try {
    return NodeFS.readFileSync("/proc/version", "utf8").toLowerCase().includes("microsoft");
  } catch {
    return false;
  }
}

function detectResourcesDir() {
  const dirs = [];
  if (hostPlatform === "win32" && process.env.LOCALAPPDATA) {
    dirs.push(join(process.env.LOCALAPPDATA, "Programs", "t3code", "resources"));
  }
  if (isWsl() && NodeFS.existsSync("/mnt/c/Users")) {
    const at = (u) =>
      join("/mnt/c/Users", u, "AppData", "Local", "Programs", "t3code", "resources");
    dirs.push(at(NodeOS.userInfo().username), ...NodeFS.readdirSync("/mnt/c/Users").map(at));
  }
  return (
    dirs.find(NodeFS.existsSync) ??
    fail("Could not locate Windows T3 Code resources folder. Pass --resources <path-to-resources>.")
  );
}

const toWinPath = (p) => (isWsl() ? execOut("wslpath", ["-w", p], 10_000) : p);
const fromWinPath = (p) => execOut("wslpath", ["-u", p], 10_000);
const runPs = (cmd) =>
  execOut("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-WindowStyle",
    "Hidden",
    "-Command",
    cmd,
  ]);
const tryRunPs = (cmd) => {
  try {
    return runPs(cmd);
  } catch {
    return "";
  }
};

function deriveWinUserProfileFromResourcesDir(resourcesDir) {
  if (!resourcesDir) return null;
  const normalized = resolve(resourcesDir);
  const parts = normalized.split(NodePath.sep);
  const lower = parts.map((p) => p.toLowerCase());
  for (let i = lower.length - 1; i >= 3; i -= 1) {
    if (lower[i] === "programs" && lower[i - 1] === "local" && lower[i - 2] === "appdata") {
      const profile = parts.slice(0, i - 2).join(NodePath.sep);
      if (profile && profile !== NodePath.sep) return profile;
    }
  }
  return null;
}

function resolveT3Home(opts, resourcesDir) {
  if (opts["t3-home"] !== undefined) {
    const explicit = opts["t3-home"].trim();
    if (!explicit) fail("--t3-home requires a non-empty directory path.");
    return resolve(explicit);
  }
  if (hostPlatform === "win32") {
    const envHome = process.env.T3CODE_HOME?.trim();
    return envHome ? resolve(envHome) : join(NodeOS.homedir(), ".t3");
  }
  if (isWsl()) {
    // WSL runs in Linux; resolve the Windows T3CODE_HOME and profile from Windows itself.
    const winT3Home = tryRunPs(
      "$v=[Environment]::GetEnvironmentVariable('T3CODE_HOME'); if (-not $v) { $v=[Environment]::GetEnvironmentVariable('T3CODE_HOME','User') }; if (-not $v) { $v=[Environment]::GetEnvironmentVariable('T3CODE_HOME','Machine') }; $v",
    );
    if (winT3Home) return fromWinPath(winT3Home);
    const derivedProfile = deriveWinUserProfileFromResourcesDir(resourcesDir);
    if (derivedProfile) return join(derivedProfile, ".t3");
    const winProfile = tryRunPs("$env:USERPROFILE");
    if (winProfile) return join(fromWinPath(winProfile), ".t3");
  }
  fail("Could not locate Windows T3 Code home directory. Pass --t3-home <path>.");
}

function psFilter(resourcesDir) {
  const dir = resourcesDir ? toWinPath(dirname(resourcesDir)).replaceAll("'", "''") : null;
  const byName = "$_.ProcessName -eq 'T3 Code (Beta)'";
  return dir
    ? `${byName} -or ($_.Path -and $_.Path.StartsWith('${dir}', [System.StringComparison]::OrdinalIgnoreCase))`
    : byName;
}

function isRunning(resourcesDir) {
  if (hostPlatform !== "win32" && !isWsl()) return false;
  const raw = runPs(
    `@(Get-Process -ErrorAction SilentlyContinue | Where-Object { ${psFilter(resourcesDir)} }).Count`,
  );
  if (!/^\d+$/.test(raw)) {
    fail(
      `Could not determine whether Windows T3 Code is running (unexpected output: ${raw || "<empty>"}).`,
    );
  }
  return Number(raw) > 0;
}

async function stopT3(resourcesDir) {
  if (!isRunning(resourcesDir)) return;
  log("Closing Windows T3 Code (Beta)...");
  try {
    runPs(
      `Get-Process -ErrorAction SilentlyContinue | Where-Object { ${psFilter(resourcesDir)} } | Stop-Process -Force -ErrorAction SilentlyContinue`,
    );
  } catch {}
  for (let i = 0; i < 25; i += 1) {
    if (!isRunning(resourcesDir)) {
      await NodeTimersPromises.setTimeout(500);
      return;
    }
    await NodeTimersPromises.setTimeout(400);
  }
  fail("Timed out waiting for T3 Code (Beta).exe to close.");
}

function launchT3(resourcesDir) {
  const installDir = dirname(resourcesDir);
  const exePath = join(installDir, "T3 Code (Beta).exe");
  if (!NodeFS.existsSync(exePath)) fail(`Could not find Windows T3 Code executable at ${exePath}.`);
  const winDir = toWinPath(installDir).replaceAll("'", "''");
  const winExe = toWinPath(exePath);
  const escExe = winExe.replaceAll("'", "''");
  // SSH sessions run in Session 0; schedule an interactive one-shot task there so the window opens on the desktop.
  runPs(`$dir='${winDir}'; $exe='${escExe}'
if ([System.Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0) {
  $t='T3CodeForkRelaunch_'+[guid]::NewGuid().ToString('N')
  $p=New-ScheduledTaskPrincipal -UserId ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
  $s=New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 0)
  Register-ScheduledTask -TaskName $t -Action (New-ScheduledTaskAction -Execute $exe -WorkingDirectory $dir) -Principal $p -Settings $s -Force | Out-Null
  try { Start-ScheduledTask -TaskName $t; Start-Sleep -Milliseconds 1500 } finally { Unregister-ScheduledTask -TaskName $t -Confirm:$false -ErrorAction SilentlyContinue }
} else { Start-Process -FilePath $exe -WorkingDirectory $dir }`);
  log(`Relaunched ${winExe}.`);
}

const parseVersion = (raw) => {
  const v = JSON.parse(raw).version;
  return typeof v === "string" && v.trim() ? v.trim() : null;
};

function readForkVersion(distDir) {
  for (const file of [
    join(dirname(distDir), "version.json"),
    join(repoRoot, "apps", "server", "package.json"),
  ]) {
    if (NodeFS.existsSync(file)) {
      const v = parseVersion(NodeFS.readFileSync(file, "utf8"));
      if (v) return v;
    }
  }
  return null;
}

function readDesktopVersion(asar, resourcesDir) {
  const appAsar = join(resourcesDir, "app.asar");
  if (!NodeFS.existsSync(appAsar)) return null;
  try {
    return parseVersion(asar.extractFile(appAsar, "package.json").toString("utf8"));
  } catch {
    return null;
  }
}

const copyDir = (src, dest, skipMaps = false) =>
  NodeFSP.cp(src, dest, {
    recursive: true,
    force: true,
    ...(skipMaps ? { filter: (p) => !p.endsWith(".map") } : {}),
  });

async function replaceDirIfPresent(src, dest) {
  if (!NodeFS.existsSync(src)) return;
  await NodeFSP.rm(dest, { recursive: true, force: true });
  await copyDir(src, dest);
}

async function collectPeAddons(rootDir) {
  const out = [];
  for (const rel of await NodeFSP.readdir(rootDir, { recursive: true })) {
    if (!rel.endsWith(".node")) continue;
    let fd;
    try {
      fd = await NodeFSP.open(join(rootDir, rel), "r");
      const hdr = Buffer.alloc(2);
      await fd.read(hdr, 0, 2, 0);
      if (hdr[0] === 0x4d && hdr[1] === 0x5a) out.push(`**/${rel.split(NodePath.sep).join("/")}`);
    } catch {
    } finally {
      await fd?.close();
    }
  }
  return out;
}

async function packPortableBundle(distDir, outputTarGz) {
  if (!NodeFS.existsSync(join(distDir, "bin.mjs")))
    fail(`Built server not found at ${distDir}. Run "vp run --filter t3 build" first.`);
  const version = readForkVersion(distDir) ?? "unknown";
  const stageDir = await NodeFSP.mkdtemp(join(NodeOS.tmpdir(), "t3code-fork-bundle-"));
  try {
    const root = join(stageDir, "t3code-fork-bundle");
    await NodeFSP.mkdir(root, { recursive: true });
    await copyDir(distDir, join(root, "dist"), true);
    await NodeFSP.copyFile(NodeURL.fileURLToPath(import.meta.url), join(root, "mount-windows.mjs"));
    const ps1 = join(scriptDir, "mount-windows.ps1");
    if (NodeFS.existsSync(ps1)) await NodeFSP.copyFile(ps1, join(root, "mount-windows.ps1"));
    await NodeFSP.writeFile(
      join(root, "version.json"),
      `${JSON.stringify({ version }, null, 2)}\n`,
      "utf8",
    );
    const out = resolve(outputTarGz);
    await NodeFSP.mkdir(dirname(out), { recursive: true });
    exec("tar", ["-czf", out, "-C", stageDir, "t3code-fork-bundle"]);
    const { size } = await NodeFSP.stat(out);
    log(`Created portable bundle ${out} (${(size / (1024 * 1024)).toFixed(1)} MB, v${version}).`);
  } finally {
    await NodeFSP.rm(stageDir, { recursive: true, force: true });
  }
}

async function statIfPresent(filePath) {
  try {
    return await NodeFSP.stat(filePath);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

function nearestExistingDir(targetPath) {
  let dir = resolve(targetPath);
  while (!NodeFS.existsSync(dir)) {
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return dir;
}

function formatUtcBackupStamp(date) {
  return date
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z")
    .replaceAll("-", "")
    .replaceAll(":", "");
}

async function backupDatabase(t3Home, { desktopVersion, forkVersion }) {
  const userdataDir = join(t3Home, "userdata");
  const dbPath = join(userdataDir, "statev2.sqlite");
  const walPath = join(userdataDir, "statev2.sqlite-wal");
  const dbStat = await statIfPresent(dbPath);
  if (!dbStat) {
    log(`No database found at ${dbPath}; skipping database backup.`);
    return null;
  }

  const walStat = await statIfPresent(walPath);
  const backupsRoot = join(t3Home, "backups");
  const requiredBytes =
    BigInt(dbStat.size) + BigInt(walStat?.size ?? 0) + BigInt(DB_BACKUP_HEADROOM_BYTES);
  const fsStats = await NodeFSP.statfs(nearestExistingDir(backupsRoot));
  const freeBytes = BigInt(fsStats.bavail) * BigInt(fsStats.bsize);
  if (freeBytes < requiredBytes) {
    fail(
      `Insufficient free disk space to back up database at ${backupsRoot} (need ${requiredBytes} bytes, available ${freeBytes} bytes).`,
    );
  }

  await NodeFSP.mkdir(backupsRoot, { recursive: true });
  const now = new Date();
  const baseName = `db-${formatUtcBackupStamp(now)}`;
  let backupDir = null;
  for (let suffix = 0; suffix < 1000; suffix += 1) {
    const candidate = join(backupsRoot, suffix === 0 ? baseName : `${baseName}-${suffix}`);
    try {
      await NodeFSP.mkdir(candidate);
      backupDir = candidate;
      break;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
  }
  if (!backupDir) fail(`Could not allocate a unique database backup directory in ${backupsRoot}.`);

  try {
    await NodeFSP.copyFile(dbPath, join(backupDir, "statev2.sqlite"));
    if (walStat) {
      await NodeFSP.copyFile(walPath, join(backupDir, "statev2.sqlite-wal"));
    }
    await NodeFSP.writeFile(
      join(backupDir, "backup.json"),
      `${JSON.stringify({ createdAt: now.toISOString(), desktopVersion, forkVersion }, null, 2)}\n`,
      "utf8",
    );
  } catch (error) {
    await NodeFSP.rm(backupDir, { recursive: true, force: true });
    throw error;
  }
  log(`Backed up database to ${backupDir}.`);
  return backupDir;
}

async function validateDbBackup(backupDir) {
  const srcDb = join(backupDir, "statev2.sqlite");
  const dbStat = await statIfPresent(srcDb);
  if (!dbStat || !dbStat.isFile()) {
    fail(`Database backup file not found at ${srcDb}.`);
  }
  try {
    await NodeFSP.access(srcDb, NodeFS.constants.R_OK);
  } catch {
    fail(`Database backup file is not readable at ${srcDb}.`);
  }
  const srcWal = join(backupDir, "statev2.sqlite-wal");
  const walStat = await statIfPresent(srcWal);
  if (walStat) {
    if (!walStat.isFile()) fail(`Database WAL backup is not a file at ${srcWal}.`);
    try {
      await NodeFSP.access(srcWal, NodeFS.constants.R_OK);
    } catch {
      fail(`Database WAL backup is not readable at ${srcWal}.`);
    }
  }
}

async function restoreDatabase(t3Home, backupDir) {
  const resolvedBackup = resolve(backupDir);
  const userdataDir = join(t3Home, "userdata");
  if (resolvedBackup === resolve(userdataDir)) {
    fail("Database backup directory must differ from the live userdata directory.");
  }
  await validateDbBackup(resolvedBackup);
  await NodeFSP.mkdir(userdataDir, { recursive: true });
  await NodeFSP.copyFile(
    join(resolvedBackup, "statev2.sqlite"),
    join(userdataDir, "statev2.sqlite"),
  );
  const srcWal = join(resolvedBackup, "statev2.sqlite-wal");
  const destWal = join(userdataDir, "statev2.sqlite-wal");
  if (NodeFS.existsSync(srcWal)) {
    await NodeFSP.copyFile(srcWal, destWal);
  } else {
    await NodeFSP.rm(destWal, { force: true });
  }
  await NodeFSP.rm(join(userdataDir, "statev2.sqlite-shm"), { force: true });
  log(`Restored database from ${resolvedBackup}.`);
}

async function restoreStock(resourcesDir) {
  const stockAsar = join(resourcesDir, "server.asar.stock");
  if (!NodeFS.existsSync(stockAsar)) fail(`No stock backup found at ${stockAsar}.`);
  await NodeFSP.copyFile(stockAsar, join(resourcesDir, "server.asar"));
  await replaceDirIfPresent(
    join(resourcesDir, "server.asar.unpacked.stock"),
    join(resourcesDir, "server.asar.unpacked"),
  );
  log(`Restored stock server.asar in ${resourcesDir}.`);
}

function compareSemver(a, b) {
  const [pa, pb] = [a, b].map((s) => s.split("-")[0].split(".").map(Number));
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  }
  return a.localeCompare(b);
}

async function mountRemoteViaSsh(distDir, opts) {
  let bundle = opts.bundle ? resolve(opts.bundle) : null;
  let tempDir = null;
  try {
    if (!bundle) {
      tempDir = await NodeFSP.mkdtemp(join(NodeOS.tmpdir(), "t3code-fork-ssh-"));
      bundle = join(tempDir, "t3code-fork-bundle.tar.gz");
      await packPortableBundle(distDir, bundle);
    } else if (!NodeFS.existsSync(bundle)) {
      fail(`Bundle not found at ${bundle}.`);
    }
    const remoteFile = `.t3code-fork-stage-${Date.now()}.tar.gz`;
    log(`Uploading fork bundle to ${opts.ssh}...`);
    exec("scp", ["-q", ...SSH_OPTS, bundle, `${opts.ssh}:${remoteFile}`]);

    const fwd = [
      ...(opts.restore ? ["--restore"] : []),
      ...(opts["restore-db"] ? ["--restore-db", opts["restore-db"].trim()] : []),
      ...(opts.force ? ["--force"] : []),
      ...(opts["allow-running"] ? ["--allow-running"] : []),
      ...(opts.restart ? ["--restart"] : []),
      ...(opts.resources ? ["--resources", opts.resources] : []),
      ...(opts["t3-home"] ? ["--t3-home", opts["t3-home"].trim()] : []),
    ]
      .map((a) => `'${a.replaceAll("'", "''")}'`)
      .join(", ");
    const mountBundledDist =
      Boolean(opts["restore-db"]) && !opts.restore && Boolean(opts.dist || opts.bundle);
    const distArg = mountBundledDist ? ", '--dist', (Join-Path $s 't3code-fork-bundle\\dist')" : "";

    const script = `$ErrorActionPreference='Stop'
$b=Join-Path $env:USERPROFILE '${remoteFile}'; $s=Join-Path $env:TEMP ('t3code-fork-remote-'+[guid]::NewGuid().ToString('N'))
try { New-Item -ItemType Directory -Path $s -Force | Out-Null; tar -xzf $b -C $s; if ($LASTEXITCODE -ne 0) { throw 'Failed to extract fork bundle on remote host.' }
  $a=@((Join-Path $s 't3code-fork-bundle\\mount-windows.mjs')${fwd ? `, ${fwd}` : ""}${distArg}); & node @a; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally { Remove-Item $s -Recurse -Force -ErrorAction SilentlyContinue; Remove-Item $b -Force -ErrorAction SilentlyContinue }`;
    log(`Mounting fork on ${opts.ssh}...`);
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    exec("ssh", [
      ...SSH_OPTS,
      opts.ssh,
      `powershell -NoProfile -NonInteractive -EncodedCommand ${encoded}`,
    ]);
  } finally {
    if (tempDir) await NodeFSP.rm(tempDir, { recursive: true, force: true });
  }
}

async function mountFork(opts) {
  if (opts.restore && opts.dist) fail("Cannot combine --restore with --dist.");
  for (const flag of ["resources", "dist", "t3-home", "restore-db"]) {
    if (opts[flag] !== undefined && !opts[flag].trim()) {
      fail(`--${flag} requires a non-empty directory path.`);
    }
  }

  const distDir = opts.dist
    ? resolve(opts.dist)
    : NodeFS.existsSync(join(scriptDir, "dist", "bin.mjs"))
      ? join(scriptDir, "dist")
      : join(repoRoot, "apps", "server", "dist");
  if (opts.ssh) return mountRemoteViaSsh(distDir, opts);
  if (opts["pack-bundle"]) return packPortableBundle(distDir, opts["pack-bundle"]);

  const restoreDbDir = opts["restore-db"] ? resolve(opts["restore-db"].trim()) : null;
  const dbRestoreOnly = Boolean(restoreDbDir) && !opts.restore && !opts.dist;
  let resourcesDir = opts.resources ? resolve(opts.resources) : null;
  if (!resourcesDir) {
    if (dbRestoreOnly && !opts.restart && opts["t3-home"]) {
      try {
        resourcesDir = detectResourcesDir();
      } catch {
        resourcesDir = null;
      }
    } else {
      resourcesDir = detectResourcesDir();
    }
  }

  if (opts.restart) await stopT3(resourcesDir);
  else if (!opts["allow-running"] && isRunning(resourcesDir)) {
    fail(
      "T3 Code (Beta).exe is currently running. Close T3 Code completely (or pass --restart), then re-run this script.",
    );
  }

  if (restoreDbDir) {
    await validateDbBackup(restoreDbDir);
  }

  if (opts.restore) {
    const stockAsar = join(resourcesDir, "server.asar.stock");
    if (!NodeFS.existsSync(stockAsar)) fail(`No stock backup found at ${stockAsar}.`);
    if (restoreDbDir) await restoreDatabase(resolveT3Home(opts, resourcesDir), restoreDbDir);
    await restoreStock(resourcesDir);
    if (opts.restart) launchT3(resourcesDir);
    return;
  }
  if (dbRestoreOnly) {
    await restoreDatabase(resolveT3Home(opts, resourcesDir), restoreDbDir);
    if (opts.restart) launchT3(resourcesDir);
    return;
  }
  if (
    !NodeFS.existsSync(join(distDir, "bin.mjs")) ||
    !NodeFS.existsSync(join(distDir, "client", "index.html"))
  ) {
    fail(
      `Fork build missing at ${distDir}. Run "vp run --filter t3 build" first or pass --dist <dir>.`,
    );
  }

  const asar = await loadAsar();
  const desktopVersion = readDesktopVersion(asar, resourcesDir);
  const forkVersion = readForkVersion(distDir);
  if (desktopVersion && forkVersion && desktopVersion !== forkVersion && !opts.force) {
    const action =
      compareSemver(desktopVersion, forkVersion) > 0
        ? `Rebase and rebuild the fork for v${desktopVersion} first`
        : `Update Windows T3 Code to v${forkVersion} first`;
    fail(
      `Version mismatch: installed Windows T3 Code is v${desktopVersion}, but fork is v${forkVersion}. ${action} (or pass --force to override).`,
    );
  }

  const serverAsar = join(resourcesDir, "server.asar");
  const serverUnpacked = `${serverAsar}.unpacked`;
  const stockAsar = `${serverAsar}.stock`;
  const stockUnpacked = `${serverUnpacked}.stock`;
  const stockVerFile = `${stockAsar}.version`;
  if (!NodeFS.existsSync(serverAsar)) fail(`Missing ${serverAsar}. Check --resources path.`);

  const t3Home = resolveT3Home(opts, resourcesDir);
  if (restoreDbDir) {
    await restoreDatabase(t3Home, restoreDbDir);
  } else {
    await backupDatabase(t3Home, { desktopVersion, forkVersion });
  }

  const recorded = NodeFS.existsSync(stockVerFile)
    ? NodeFS.readFileSync(stockVerFile, "utf8").trim()
    : null;
  if (!NodeFS.existsSync(stockAsar) || (desktopVersion !== null && recorded !== desktopVersion)) {
    log(`Backing up stock server.asar (v${desktopVersion ?? "unknown"}) to server.asar.stock...`);
    await NodeFSP.copyFile(serverAsar, stockAsar);
    await replaceDirIfPresent(serverUnpacked, stockUnpacked);
    if (desktopVersion) await NodeFSP.writeFile(stockVerFile, `${desktopVersion}\n`, "utf8");
  }

  const tempRoot = await NodeFSP.mkdtemp(join(NodeOS.tmpdir(), "t3code-fork-mount-"));
  try {
    const extractDir = join(tempRoot, "server-tree");
    const stockMirror = join(tempRoot, "stock.asar");
    await NodeFSP.copyFile(stockAsar, stockMirror);
    if (NodeFS.existsSync(stockUnpacked)) await copyDir(stockUnpacked, `${stockMirror}.unpacked`);
    log("Extracting stock server.asar...");
    asar.extractAll(stockMirror, extractDir);

    const targetDist = join(extractDir, "apps", "server", "dist");
    const savedIcons = new Map();
    for (const icon of STOCK_ICONS) {
      const p = join(targetDist, "client", icon);
      if (NodeFS.existsSync(p)) savedIcons.set(icon, await NodeFSP.readFile(p));
    }
    log("Replacing apps/server/dist with fork build...");
    await NodeFSP.rm(targetDist, { recursive: true, force: true });
    await copyDir(distDir, targetDist, true);
    for (const [icon, bytes] of savedIcons)
      await NodeFSP.writeFile(join(targetDist, "client", icon), bytes);

    const unpack = `{${[...UNPACK_GLOBS, ...(await collectPeAddons(extractDir))].join(",")}}`;
    const newAsar = join(tempRoot, "server.asar.new");
    log("Repacking server.asar with Windows native modules...");
    await asar.createPackageWithOptions(extractDir, newAsar, { dot: true, unpack });
    const packed = new Set(asar.listPackage(newAsar).map((f) => f.replaceAll("\\", "/")));
    if (
      !packed.has("/apps/server/dist/bin.mjs") ||
      !packed.has("/apps/server/dist/client/index.html")
    ) {
      fail("Repacked server.asar failed validation (missing bin.mjs or client/index.html).");
    }

    log("Installing repacked server.asar into Windows T3 Code...");
    await NodeFSP.copyFile(newAsar, serverAsar);
    await replaceDirIfPresent(`${newAsar}.unpacked`, serverUnpacked);
    const hint = opts.restart ? "" : " Start T3 Code (Beta) to use Dashboard and Needs reply.";
    log(`Done! Mounted fork v${forkVersion ?? "unknown"} into ${resourcesDir}.${hint}`);
    if (opts.restart) launchT3(resourcesDir);
  } finally {
    await NodeFSP.rm(tempRoot, { recursive: true, force: true });
  }
}

try {
  const opts = parseCli(process.argv.slice(2));
  if (opts.help) console.log(HELP);
  else await mountFork(opts);
} catch (error) {
  console.error(`[mount] Error: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
