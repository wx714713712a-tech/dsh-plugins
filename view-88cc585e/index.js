/**
 * Host half of the skills quick-reference plugin.
 *
 * It owns exactly one read-only HTTP route that lists the skill bundles found
 * under ~/.dsh/skills (or $DSH_HOME/skills). The browser half fetches that
 * route every time its page is opened. Nothing here writes to disk, to a
 * Session, or to plugin configuration.
 */
import { readFile, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

const ROUTE_PATH = '/dsh-view-88cc585e-d6f4-4e4b-8aa5-a5510ce5acec/skills';

/** Only the top two directory levels under the skills root can hold skills. */
const MAX_DEPTH = 2;
const MAX_DIRS = 400;
/** Resource subtrees of a skill bundle, never skill directories themselves. */
const SKIP_DIRS = new Set([
  'node_modules', '.system', '.git',
  'references', 'scripts', 'assets', 'results', 'learnings', 'agents',
]);

export const inject = ['webServer', 'connection'];

function skillsRoot() {
  const configured = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : '';
  return join(configured || join(homedir(), '.dsh'), 'skills');
}

/** Read the top-level `name` of a SKILL.md YAML frontmatter block, or null. */
function parseFrontmatterName(text) {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) return null;
  const end = normalized.indexOf('\n---', 4);
  if (end === -1) return null;
  for (const line of normalized.slice(4, end).split('\n')) {
    const match = /^name\s*:\s*(.+?)\s*$/.exec(line);
    if (!match) continue;
    let value = match[1].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1).trim();
    }
    return value || null;
  }
  return null;
}

async function readText(file) {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return null;
  }
}

/** A directory bundle is a skill even when its frontmatter is missing. */
async function bundleName(file, fallback) {
  const text = await readText(file);
  return text === null ? fallback : (parseFrontmatterName(text) || fallback);
}

/** A flat .md file counts as a skill only when it declares a frontmatter name. */
async function flatName(file) {
  const text = await readText(file);
  return text === null ? null : parseFrontmatterName(text);
}

async function safeEntries(dir) {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/**
 * Enumerate skill names and the first-level folder each belongs to.
 * An empty category marks a skill that sits directly under the skills root.
 */
async function collectSkills() {
  const root = skillsRoot();
  const skills = [];
  const seen = new Set();
  let dirs = 0;

  const push = (name, category) => {
    const clean = String(name || '').trim();
    if (!clean) return;
    const key = category + '\u0000' + clean;
    if (seen.has(key)) return;
    seen.add(key);
    skills.push({ name: clean, category });
  };

  async function walk(dir, depth, category) {
    if (depth > MAX_DEPTH || dirs >= MAX_DIRS) return;
    dirs += 1;
    const entries = await safeEntries(dir);
    if (entries.some((entry) => entry.isFile() && entry.name === 'SKILL.md')) {
      push(await bundleName(join(dir, 'SKILL.md'), basename(dir)), depth >= 2 ? category : '');
    }
    for (const entry of entries) {
      const name = entry.name;
      if (name.startsWith('.') || SKIP_DIRS.has(name)) continue;
      const child = join(dir, name);
      if (entry.isDirectory()) {
        await walk(child, depth + 1, depth === 0 ? name : category);
      } else if (entry.isSymbolicLink()) {
        /* A linked skill directory is still a directory the user can see. */
        try {
          if ((await stat(child)).isDirectory()) await walk(child, depth + 1, depth === 0 ? name : category);
        } catch { /* broken link: skip */ }
      } else if (entry.isFile() && depth <= 1 && name.toLowerCase().endsWith('.md') && name !== 'SKILL.md') {
        const found = await flatName(child);
        if (found) push(found, depth >= 1 ? category : '');
      }
    }
  }

  await walk(root, 0, '');
  const collator = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' });
  skills.sort((a, b) => {
    const byCategory = collator.compare(a.category, b.category);
    return byCategory !== 0 ? byCategory : collator.compare(a.name, b.name);
  });
  return skills;
}

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(payload));
}

export function apply(ctx) {
  /** Mirror the shipped browser-trust fence, as `dsh-host-open-in-app` does. */
  const rejected = (req, res) => {
    const rejection = ctx.connection.requestRejection(req);
    if (rejection === undefined) return false;
    res.statusCode = rejection;
    res.end();
    return true;
  };

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: ROUTE_PATH,
    handler: async (req, res) => {
      if (rejected(req, res)) return;
      if (req.method !== 'GET') {
        res.statusCode = 405;
        res.setHeader('allow', 'GET');
        res.end();
        return;
      }
      try {
        sendJson(res, 200, { skills: await collectSkills() });
      } catch {
        sendJson(res, 500, { skills: [], error: 'skills-unavailable' });
      }
    },
  }), 'skills quick reference: GET ' + ROUTE_PATH);
}
