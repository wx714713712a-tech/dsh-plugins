/**
 * email-blaster Excel import bridge (S2).
 *
 * Parses a multi-sheet Excel workbook where each sheet is one macro slot
 * (50 sentences per column) using the system Python + openpyxl.
 * Returns a normalized slotPool: { title: [...], opening: [...], ... }
 */
import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BRIDGE_SCRIPT = join(__dirname, '..', 'scripts', 'excel_import.py');

/** Resolve the system Python from the DSH bundled runtime if present. */
function resolvePython() {
  const home = process.env.DSH_HOME || process.env.USERPROFILE || '';
  const rel = join('dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python', 'python.exe');
  const abs = [
    process.env.DSH_PYTHON,
    process.env.EMAIL_BLASTER_PYTHON,
    // DSH_HOME 本身就是 <用户>/.dsh；也要兼容 home 是用户目录的情况
    home && join(home, rel),
    home && join(home, '.dsh', rel),
    process.env.USERPROFILE && join(process.env.USERPROFILE, '.dsh', rel),
  ].filter(Boolean);
  for (const p of abs) { try { if (existsSync(p)) return p; } catch { /* ignore */ } }
  return process.env.DSH_PYTHON || process.env.EMAIL_BLASTER_PYTHON || 'python';
}

function runPython(script, args) {
  return new Promise((resolve, reject) => {
    const py = resolvePython();
    const child = spawn(py, [script, ...args], { windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('close', (code) => {
      if (code === 0) {
        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(new Error(`Excel bridge returned non-JSON: ${stdout.slice(0, 300)}`));
        }
      } else {
        reject(new Error(`Excel bridge failed (${code}): ${stderr.slice(0, 500)}`));
      }
    });
    child.on('error', (err) => reject(err));
  });
}

/**
 * Parse an .xlsx workbook into a slotPool.
 * @param {string} filePath - absolute path to .xlsx
 * @param {object} opts - { slotOrder?: string[], sheetNameToSlot?: Record<string,string> }
 * @returns {Promise<Record<string,string[]>>}
 */
export async function importMacrosFromExcel(filePath, opts = {}) {
  const workDir = join(tmpdir(), `email-blaster-${Date.now()}`);
  mkdirSync(workDir, { recursive: true });
  const outFile = join(workDir, 'slots.json');
  try {
    const slotArg = JSON.stringify(opts.slotOrder || ['title', 'opening', 'line1', 'line2', 'line3', 'line4', 'closing']);
    const mappingArg = JSON.stringify(opts.sheetNameToSlot || {});
    await runPython(BRIDGE_SCRIPT, [filePath, slotArg, mappingArg, outFile]);
    const slots = JSON.parse(readFileSync(outFile, 'utf8'));
    return slots;
  } finally {
    try { rmSync(workDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

export { resolvePython, runPython };