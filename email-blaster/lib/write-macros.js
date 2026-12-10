/**
 * email-blaster macro write bridge.
 * Writes a slotPool (Record<slot,string[]>) into an .xlsx via the Python bridge.
 */
import { runPython } from './excel-import.js';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BRIDGE_SCRIPT = join(__dirname, '..', 'scripts', 'write_macros.py');

/**
 * @param {Record<string,string[]>} slots - slot -> sentences
 * @param {string} outPath - target .xlsx path
 * @returns {Promise<{ok: boolean, counts?: Record<string,number>, error?: string}>}
 */
export async function writeMacrosToExcel(slots, outPath) {
  return runPython(BRIDGE_SCRIPT, [JSON.stringify(slots), outPath]);
}