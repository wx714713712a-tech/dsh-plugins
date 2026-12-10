/**
 * email-blaster recipient import bridge (S3).
 * Parses CSV / Excel recipient lists via the Python bridge.
 */
import { runPython, resolvePython } from './excel-import.js';
import { readFileSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BRIDGE_SCRIPT = join(__dirname, '..', 'scripts', 'recipient_import.py');

/**
 * @param {string} filePath - absolute path to .csv / .txt / .xlsx
 * @returns {Promise<Array<Record<string, unknown>>>} raw rows keyed by header
 */
export async function importRecipientsRaw(filePath) {
  const workDir = join(tmpdir(), `email-blaster-recip-${Date.now()}`);
  mkdirSync(workDir, { recursive: true });
  const outFile = join(workDir, 'rows.json');
  try {
    await runPython(BRIDGE_SCRIPT, [filePath, outFile]);
    return JSON.parse(readFileSync(outFile, 'utf8'));
  } finally {
    try { rmSync(workDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

export { resolvePython };