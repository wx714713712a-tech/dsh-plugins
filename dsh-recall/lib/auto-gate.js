// auto-gate.js — host auto-recall gating for dsh-recall (direction-1 layer).
//
// Offline-calibrated on the real manual-trigger corpus
// (scripts/analyze-triggers.mjs): user messages that preceded a manual
// `recall` call are almost all either
//   P  process commands ("继续", "我重启了", runtime-context restores) — the
//      agent should resume prior work, so the last-pre-turn topic is recalled
//      (measured: 56% of contexts, 3.6% baseline), or
//   A  past-reference wording ("之前说/记得吗/搜索历史/当时…") combined with
//      B3 old-only segments — message vocabulary that is NOT visible in the
//      current turn (referring noun phrases; trigger 89% cover with P, 8.9%
//      baseline at B3>=0.6 in the study).
//
// Pure functions + an injected verification callback, so the whole gate is
// unit-testable offline without a DSH runtime.
//
// NOTE: keep the word bags / process patterns in sync with
// scripts/analyze-triggers.mjs (they are the same signal definitions).

// ── signal A: past-reference wording ──────────────────────────────────────
export const WORD_BAGS = {
  strong: [
    '之前', '上次', '以前', '刚才', '昨天', '前天', '前几天', '当时', '原来',
    '此前', '以往', '过往', '历史上', '早前', '早些时候', '上一次',
    '我们讨论', '我们说过', '你说过', '我说过', '讨论过', '提到过', '提到',
    '说过', '讲过', '还记得', '记得吗', '回忆', '回顾', '回想',
    '之前说', '上次说', '前面说', '上面说', '上文', '哪次', '几次',
    '搜索历史', '查一下历史', '找历史', '之前做的', '之前弄', '之前那',
    '上次那个', '当时那个', '以前那个', '原来的', '之前那个', '之前的',
    '之前聊过', '上次聊过', '之前讨论', '上次讨论', '以前说', '上次谈',
  ],
  mid: [
    '前面', '上面', '刚说', '刚提到', '前文', '回看', '翻回去',
    '再看看', '重新看', '之前聊', '上次聊', '当时说', '之前讲', '上面提到',
    '刚刚', '先头', '开头', '最早', '一开始', '最初', '过去', '老早',
    '旧版', '旧版本', '旧方案', '原来说', '原本', '前几个', '前面几',
    '前几次', '前一轮', '上一轮', '上一版', '上一阶段', '上一章', '上一步',
    '早先', '前阵子', '前段时间', '前些',
  ],
}

// ── signal P: process-command patterns ────────────────────────────────────
export const PROCESS_PATTERNS = [
  /^[好嗯啊]*\s*继续/,
  /^继续[。.!！]?$/,
  /^继续吧/,
  /^好的?,?\s*继续/,
  /^嗯?,?\s*继续/,
  /^我们?继续/,
  /^接着(上一[轮步次]|刚才|之前)?/,
  /^我?重启了/,
  /^重启[好了完][。.!！]?$/,
  /^重启完成/,
  /^已?经?重启/,
  /^Current runtime context/,
  /^手动?重启/,
  /^我?手动?重启/,
]

/** System-injected runtime-context blocks (not user-authored messages). */
export function isRuntimeCtx(text) {
  return typeof text === 'string' && text.startsWith('Current runtime context')
}

export function wordingHits(text) {
  const hits = { strong: [], mid: [] }
  for (const level of ['strong', 'mid']) {
    for (const w of WORD_BAGS[level]) {
      if (text.includes(w)) hits[level].push(w)
    }
  }
  return hits
}

export function isProcessPattern(text) {
  return PROCESS_PATTERNS.some((r) => r.test(text))
}

// ── signal B3: old-only referring segments ────────────────────────────────
const MIN_SEGMENT_LEN = 4 // chars; shorter fragments are noise for recall
const MAX_SEGMENTS = 3
const MAX_SEGMENT_CHARS = 20

function bigramsOf(text) {
  const chars = Array.from(String(text || '').replace(/\s+/g, ''))
  const out = []
  for (let i = 0; i + 2 <= chars.length; i += 1) out.push(chars[i] + chars[i + 1])
  return out
}

/**
 * Contiguous runs of message characters whose char-bigrams appear in NONE of
 * the recent blocks ("recent" = what the current turn already shows the
 * agent). These are the referring noun phrases the current context lacks.
 * Returns up to MAX_SEGMENTS segments, longest first, each 4..20 chars.
 */
export function extractReferringSegments(text, recentBlocks) {
  const chars = Array.from(String(text || '').replace(/\s+/g, ''))
  if (chars.length < MIN_SEGMENT_LEN) return []
  const recent = new Set()
  for (const b of recentBlocks || []) {
    for (const bg of bigramsOf(b && b.text)) recent.add(bg)
  }
  // flags[k] = bigrams[k] (chars[k]+chars[k+1]) is NOT visible in recent blocks
  const flags = []
  for (let i = 0; i + 2 <= chars.length; i += 1) {
    flags.push(!recent.has(chars[i] + chars[i + 1]))
  }
  const segments = []
  let i = 0
  while (i < flags.length) {
    if (flags[i]) {
      let j = i
      while (j < flags.length && flags[j]) j += 1
      // bigrams i..j-1 → chars i..j
      const seg = chars.slice(i, j + 1).join('')
      if (seg.length >= MIN_SEGMENT_LEN) segments.push(seg.slice(0, MAX_SEGMENT_CHARS))
      i = j
    } else {
      i += 1
    }
  }
  segments.sort((a, b) => b.length - a.length)
  return segments.slice(0, MAX_SEGMENTS)
}

/**
 * Gate decision for one user message.
 *   pass = P | (A && segments && verify(segments[0]))
 * query = the strongest referring segment (fallbacks: first segment; else the
 * caller's previous-turn query, which `fallbackQuery` carries when P fired
 * with no own segments).
 *
 * verifyQuery(segment) is injected by the host: run the segment through the
 * fuzzy index scoped to the current session (any hit ⇒ the phrase really
 * existed earlier). When omitted, A requires segments alone.
 */
export async function evaluateAutoRecall(text, { recentBlocks, verifyQuery, fallbackQuery }) {
  const isRuntime = isRuntimeCtx(text)
  if (isRuntime) {
    // Session-restore injection (runtime context at turn start): recall the
    // previous turn's topic once (rounds=1 by the caller) — matches what an
    // agent itself searches for in this situation. Nothing to recall ⇒ pass.
    return { pass: !!fallbackQuery, kind: 'restore', segments: [], query: fallbackQuery || null }
  }
  const p = isProcessPattern(text)
  const segments = extractReferringSegments(text, recentBlocks)
  if (p) {
    return { pass: true, kind: 'process', segments, query: segments[0] || fallbackQuery || null }
  }
  const hits = wordingHits(text)
  if (!hits.strong.length && !hits.mid.length) return { pass: false }
  if (!segments.length) return { pass: false }
  if (verifyQuery) {
    let ok = false
    try {
      ok = await verifyQuery(segments[0])
    } catch {
      ok = false
    }
    if (!ok) return { pass: false }
  }
  return { pass: true, kind: 'wording', segments, query: segments[0] }
}