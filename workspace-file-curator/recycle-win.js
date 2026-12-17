/**
 * Windows Recycle Bin bridge for the curator.
 *
 * The curator's own `recycle/` folder was a plugin-local bin: recoverable,
 * but the bytes stayed on the disk forever and the user could not see the
 * deleted files in Explorer. The user's disk-hygiene rule is stricter —
 * every deletion must land in the SYSTEM Recycle Bin, which Windows empties
 * on a 30-day Storage Sense timer.
 *
 * So on Windows the delete action now uses the real bin:
 *
 *   1. Send the file/dir to the bin. The shell API does this without a
 *      permanent delete: `FOF_ALLOWUNDO` is what turns SHFileOperation into
 *      "move to the Recycle Bin" instead of "erase".
 *   2. The bin records the original path in a `$I<id>` metadata file next to
 *      the payload in `$R<id>`. We read that record back so a later restore
 *      knows exactly where the file came from — that is what makes the action
 *      reversible from inside the panel.
 *   3. Restore moves the `$R<id>` payload back to the recorded original path
 *      and drops the stale `$I` record.
 *
 * Everything here is Windows-specific. On other platforms the caller falls
 * back to the plugin-local bin, which is what this module used to do.
 *
 * `$I` file layout (version 2, the only format Windows 10/11 writes):
 *   offset  0 : uint8   version (2)
 *   offset  8 : uint64  original size in bytes
 *   offset 16 : int64   deletion time as a Windows FILETIME
 *   offset 24 : uint32  original path length, in UTF-16 code units
 *   offset 28 : UTF-16LE original path, NOT null-terminated
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

export const isWindows = process.platform === 'win32';

// `$I`/`$R` live in `<drive>\$Recycle.Bin\<sid>\`. The SID is the current
// user's, but Node reports uid = -1 on Windows, so the SID directory is
// discovered by scanning instead of computed.
function recycleRoot(drive) {
  return path.join(drive, '$Recycle.Bin');
}

function driveOf(abs) {
  const root = path.parse(abs).root;              // 'D:\'
  return root.replace(/[\\/]+$/, '');
}

// Every `$I` record currently in the bin, across all SID folders.
// Returns [{ id, iPath, rPath }].
async function listBinRecords(drive) {
  const out = [];
  const root = recycleRoot(drive);
  let sids;
  try {
    sids = await fs.readdir(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const sid of sids) {
    if (!sid.isDirectory()) continue;
    const dir = path.join(root, sid.name);
    let names;
    try {
      names = await fs.readdir(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!name.startsWith('$I')) continue;
      const id = name.slice(2);
      const iPath = path.join(dir, name);
      const rPath = path.join(dir, '$R' + id);
      out.push({ id, iPath, rPath });
    }
  }
  return out;
}

// Parse a `$I` version-2 record.
async function readBinRecord(iPath) {
  let buf;
  try {
    buf = await fs.readFile(iPath);
  } catch {
    return null;
  }
  if (buf.length < 28 || buf[0] !== 2) return null;
  const size = buf.readBigUInt64LE(8);
  const fileTime = buf.readBigInt64LE(16);
  const pathLen = buf.readUInt32LE(24);
  if (28 + pathLen * 2 > buf.length) return null;
  // Windows stores the path length INCLUDING a trailing NUL code unit, so
  // the decoded string ends in '\0'. Every later comparison and every
  // fs call needs the clean path, so strip it here once.
  const origPath = buf.toString('utf16le', 28, 28 + pathLen * 2).replace(/\0+$/, '');
  let deletedAt = 0;
  try {
    // FILETIME is 100-ns ticks since 1601-01-01.
    const ms = Number(fileTime / 10000n) - 11644473600000;
    deletedAt = ms;
  } catch {
    deletedAt = 0;
  }
  return { size: Number(size), deletedAt, origPath, pathLen };
}

// Snapshot of bin record ids, so a delete can be matched to the record the
// shell just wrote.
async function binSnapshot(drive) {
  const recs = await listBinRecords(drive);
  return new Set(recs.map((r) => r.iPath));
}

// Move a file to the system Recycle Bin.
//
// PowerShell is used instead of a native addon because the .NET
// VisualBasic.FileIO API is the supported way to reach the shell's recycle
// handler, and it handles long paths and UNC paths correctly.
//
// The target path travels through an ENVIRONMENT VARIABLE, never through the
// command line: `-EncodedCommand` refuses extra positional arguments (it
// fails with "cannot be used with -Command and -EncodedCommand"), so the
// path cannot be passed as an argument, and any quoting trick used to smuggle
// it in would be a quoting bug waiting to happen.
//
// The failure message is written to a temp file as UTF-8: PowerShell's
// stderr comes back in the OEM code page, which Node decodes into mojibake.
const DELETE_SCRIPT = [
  '$ErrorActionPreference = "Stop"',
  'try {',
  '  $p = $env:WFC_TARGET_PATH',
  '  if (-not $p) { throw "no target path in WFC_TARGET_PATH" }',
  '  Add-Type -AssemblyName Microsoft.VisualBasic',
  '  $ro = [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin',
  '  $uo = [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs',
  '  $st = [System.IO.File]::GetAttributes($p)',
  '  if ($st -band [System.IO.FileAttributes]::Directory) {',
  '    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, $uo, $ro)',
  '  } else {',
  '    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, $uo, $ro)',
  '  }',
  '  Write-Output "WFC_OK"',
  '} catch {',
  '  $msg = $_.Exception.GetType().FullName + ": " + $_.Exception.Message',
  '  try { [System.IO.File]::WriteAllText($env:WFC_ERROR_FILE, $msg, [System.Text.UTF8Encoding]::new($false)) } catch {}',
  '  Write-Output "WFC_ERR"',
  '}',
].join('\n');

const DELETE_ENCODED = Buffer.from(DELETE_SCRIPT, 'utf16le').toString('base64');

function runDelete(absPath) {
  return new Promise((resolve) => {
    const ps = process.env.SystemRoot
      ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      : 'powershell.exe';
    const errFile = path.join(os.tmpdir(), `wfc-bin-err-${process.pid}-${Date.now()}.txt`);
    const child = spawn(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-EncodedCommand', DELETE_ENCODED], {
      env: { ...process.env, WFC_TARGET_PATH: absPath, WFC_ERROR_FILE: errFile },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', () => { /* the real detail lands in the error file */ });
    child.on('error', (e) => resolve({ ok: false, error: String(e && e.message ? e.message : e) }));
    child.on('close', async (code) => {
      const done = out.includes('WFC_OK');
      let detail = '';
      try {
        detail = (await fs.readFile(errFile, 'utf8')).trim();
      } catch {
        detail = '';
      }
      await fs.rm(errFile, { force: true }).catch(() => {});
      if (done) {
        resolve({ ok: true });
        return;
      }
      resolve({ ok: false, error: detail || `powershell exit ${code}` });
    });
  });
}

/**
 * Send `absPath` to the system Recycle Bin.
 *
 * Returns { ok: true, iPath, rPath, origPath, size, deletedAt } on success, or
 * { ok: false, error } — the caller then falls back to the local bin.
 */
export async function sendToSystemBin(absPath) {
  if (!isWindows) return { ok: false, error: 'not windows' };
  const drive = driveOf(absPath);
  const before = await binSnapshot(drive);

  const res = await runDelete(absPath);
  if (!res.ok) {
    return { ok: false, error: res.error || 'recycle failed' };
  }

  // The shell wrote a new record; find it and read the original path back.
  const after = await listBinRecords(drive);
  const fresh = after.filter((r) => !before.has(r.iPath));
  for (const rec of fresh) {
    const meta = await readBinRecord(rec.iPath);
    if (!meta) continue;
    const samePath = meta.origPath && path.resolve(meta.origPath).toLowerCase() === path.resolve(absPath).toLowerCase();
    if (!samePath) continue;
    return {
      ok: true,
      iPath: rec.iPath,
      rPath: rec.rPath,
      origPath: meta.origPath,
      size: meta.size,
      deletedAt: meta.deletedAt,
    };
  }
  // The delete succeeded but the record could not be matched — the file IS in
  // the bin, it just cannot be restored from the panel. Report it as a
  // partial success rather than pretending the file is still there.
  return { ok: true, iPath: null, rPath: null, origPath: absPath, size: 0, deletedAt: Date.now(), untracked: true };
}

/**
 * Put a binned file back where it came from.
 *
 * `entry` needs the record paths saved at delete time (iPath / rPath) and the
 * original path. When they are missing we try to rediscover the record by
 * scanning the bin for a matching original path.
 */
export async function restoreFromSystemBin(entry) {
  if (!isWindows) return { ok: false, error: 'not windows' };
  const origPath = entry.origPath || entry.path;
  if (!origPath) return { ok: false, error: 'no original path recorded' };

  let rPath = entry.rPath;
  let iPath = entry.iPath;

  if (!rPath) {
    const drive = driveOf(origPath);
    const recs = await listBinRecords(drive);
    for (const rec of recs) {
      const meta = await readBinRecord(rec.iPath);
      if (!meta || !meta.origPath) continue;
      if (path.resolve(meta.origPath).toLowerCase() === path.resolve(origPath).toLowerCase()) {
        rPath = rec.rPath;
        iPath = rec.iPath;
        break;
      }
    }
  }
  if (!rPath) return { ok: false, error: 'payload not found in the Recycle Bin (it may have been emptied)' };

  const payloadExists = await fs.stat(rPath).then(() => true).catch(() => false);
  if (!payloadExists) {
    return { ok: false, error: 'payload not found in the Recycle Bin (it may have been emptied)' };
  }

  try {
    await fs.mkdir(path.dirname(origPath), { recursive: true });
    await fs.rename(rPath, origPath).catch(async (e) => {
      // Cross-device rename fails; fall back to copy + remove.
      if (e && (e.code === 'EXDEV' || e.code === 'EPERM')) {
        await fs.copyFile(rPath, origPath);
        await fs.rm(rPath, { recursive: true, force: true });
        return;
      }
      throw e;
    });
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : String(e) };
  }

  // Drop the stale metadata record so Explorer does not keep listing a
  // payload that is no longer in the bin.
  if (iPath) await fs.rm(iPath, { force: true }).catch(() => {});
  return { ok: true, restored: origPath };
}

/**
 * List what the curator has put into the system Recycle Bin.
 *
 * The panel only ever shows ITS OWN deletions, so the list comes from the
 * curator's own index (see index.js) and each row is checked against the bin
 * so an externally emptied bin shows up honestly instead of offering a
 * restore that cannot work.
 */
export async function binRecordStatus(entry) {
  if (!isWindows) return { present: false };
  const rPath = entry.rPath;
  if (!rPath) return { present: false, reason: 'no bin record' };
  const present = await fs.stat(rPath).then(() => true).catch(() => false);
  return { present, rPath };
}

/**
 * Total bytes currently sitting in the system Recycle Bin on a drive.
 * Used for the "the space is still used until Windows empties it" note.
 */
export async function binSize(drive) {
  const root = recycleRoot(drive);
  let total = 0;
  let count = 0;
  const walk = async (dir, depth) => {
    if (depth > 3) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        await walk(full, depth + 1);
        continue;
      }
      if (!e.name.startsWith('$R')) continue;
      const st = await fs.stat(full).catch(() => null);
      if (st) {
        total += st.size;
        count += 1;
      }
    }
  };
  await walk(root, 0);
  return { bytes: total, files: count };
}

export const homeDir = os.homedir();
