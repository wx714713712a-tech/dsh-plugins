window.__ModuleLoader__.load({
  id: '@local/workspace-file-curator',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback, useMemo } = React;
    // Native collapsed quote renderer. Resolved defensively: if a host build
    // does not export QuotePreview we fall back to a styled blockquote below.
    let QuotePreview = null;
    try {
      const primitives = require('@deepseek-ai/dsh-client-ui-primitives');
      if (primitives && typeof primitives.QuotePreview === 'function') QuotePreview = primitives.QuotePreview;
    } catch { /* renderer unavailable on this host */ }

    const ID = '@local/workspace-file-curator';
    const KIND = 'wfc-files';
    const NS = 'wfc';

    // Client timestamps mirror the host stamp (index.js scratchStamp):
    // —— YYYY-MM-DD HH:mm:ss —— on its own line, marking an entry boundary.
    const stampStr = (d) => {
      const t = d instanceof Date ? d : new Date();
      const p = (n) => String(n).padStart(2, '0');
      return '—— ' + t.getFullYear() + '-' + p(t.getMonth() + 1) + '-' + p(t.getDate())
        + ' ' + p(t.getHours()) + ':' + p(t.getMinutes()) + ':' + p(t.getSeconds()) + ' ——';
    };
    const dict = {
      en: {
        'tab.title': 'File curator',
        'guide.title': 'File curator',
        'guide.desc': 'Tidy this session\'s workspace files: tags, pins, notes and a recycle bin. Files you bring in from outside the workspace are listed under External input.',
        'refresh': 'Refresh',
        'recycle': 'Recycle bin',
        'back': 'Back to files',
        'empty': 'No files yet. Chat with the agent or add files to this workspace.',
        'search': 'Filter by name or path…',
        'all': 'All',
        'allTypes': 'All types',
        'scope.session': 'This session',
        'scope.workspace': 'Whole workspace',
        'session.hint': 'Files this session produced or you provided',
        'workspace.hint': 'All files in the workspace',
        'readable': 'Human files',
        'hidden.hint': 'Scripts and data are hidden — click All to see them.',
        'pinned': 'Pinned',
        'important': 'Important',
        'organize': 'Tidy up',
        'organize.done': 'Organized',
        'category': 'Category',
        'audience': 'For',
        'none': 'Unsorted',
        'deliverable': 'Final output',
        'intermediate': 'Intermediate',
        'input': 'External input',
        'script': 'Script',
        'human': 'Human',
        'ai': 'AI',
        'both': 'Both',
        'note': 'Note',
        'note.ph': 'Add a note (e.g. meeting memo)…',
        'open': 'Open',
        'open.local': 'Open with local app',
        'open.dsh': 'Open in DSH',
        'open.fallback': 'Could not open in DSH; opened with the local app instead.',
        'reference': 'Reference in chat',
        'reference.done': 'File referenced in the chat input',
        'reference.fail': 'Could not reference the file (chat input unavailable)',
        'scratch': 'Scratchpad',
        'scratch.ph': 'Jot down notes, requirements, or reminders here…',
        'scratch.hint': 'Each new note starts with a time separator (—— time ——). Saved automatically. Inject into chat to give the agent this context.',
        'scratch.inject': 'Inject into chat',
        'scratch.injected': 'Scratchpad injected into the chat input',
        'scratch.inject.fail': 'Could not inject (chat input unavailable)',
        'scratch.clear': 'Clear',
        'scratch.cleared': 'Scratchpad cleared',
        'scratch.saved': 'Saved',
        'external.badge': 'External',
        'folders.on': 'Folders',
        'folders.off': 'Flat',
        'folders.hint': 'A directory holding two or more files shows as one folder row.',
        'files': 'files',
        'group.hint': 'loose files at the workspace root',
        'folder.open': 'Expand',
        'folder.close': 'Collapse',
        'ext.section': 'External input',
        'ext.hint': 'Files you brought into this session from outside the workspace. Listed in place — never copied.',
        'ext.missing': 'not found on disk',
        'ext.open': 'Open with local app',
        'claim': 'Claim as this session\'s output',
        'unclaim': 'Unclaim from this session',
        'claim.done': 'Claimed to this session',
        'unowned': 'Unowned',
        'unowned.hint': 'Not owned by any session yet. Open the session that made them and click ○ to claim.',
        'scratch.empty': 'Nothing to inject — the scratchpad is empty.',
        'scratch.organize': 'Tidy up',
        'scratch.organizing': 'Tidying…',
        'scratch.organized': 'Tidied',
        'scratch.organized.stats': 'Tidied · {s} sections, {i} items, {d} duplicates removed',
        'scratch.organize.fail': 'Nothing to tidy up',
        'scratch.backups': 'History',
        'scratch.backups.empty': 'No history yet. Tidying up saves a copy first.',
        'scratch.restore': 'Restore',
        'scratch.restored': 'Restored from history',
        'scratch.backup.done': 'A copy was saved to history first',
        'scratch.back': 'Back',
        'scratch.untitled': 'Uncategorized',
        'scratch.ai': 'Let AI organize',
        'scratch.ai.busy': 'AI organizing…',
        'scratch.ai.done': 'AI-organized',
        'scratch.ai.fail': 'AI organize failed — the original is untouched. Try again.',
        'scratch.ai.injected': 'Asked the agent to organize the scratchpad',
        'scratch.ai.prompt': 'Please summarize the scratchpad at {path} into a SHORTER record — do NOT copy it line by line with numbers added. Rewrite in your own words: merge each topic into one short paragraph (keep the topics in their original order, never rank by importance), aim for about a third of the original length, drop filler and minor enumerations, but keep URLs, ports, numbers, dates, code identifiers, firm conclusions and next-step suggestions. Do NOT add sequence numbers (1. 2. 3.) or bullets — timestamps and original order already show the sequence. Lines like —— 2026-12-16 15:42:34 —— are entry boundaries: keep each separator line verbatim as the header of its summary paragraph, summarize each stamped entry separately, never merge entries from different timestamps, never invent one for unstamped content. Keep tables/diagrams only if they carry key information; if too long to inline, note its location. Write the summary to {aiPath}, NOT over the original. If the pad is empty, stop and say so.',
        'scratch.scope.session': 'This session',
        'scratch.scope.workspace': 'Whole workspace',
        'scratch.scope.hint.session': 'Only this conversation window sees and injects this pad.',
        'scratch.scope.hint.workspace': 'Shared by every window in this workspace.',
        'scratch.ws.title': 'Whole workspace',
        'scratch.ws.self': 'Workspace pad (written by you)',
        'scratch.ws.session': 'This session',
        'scratch.ws.session.hint': 'The current window\'s pad, shown here as a reference. Switch to "This session" above to edit it.',
        'scratch.ws.session.empty': 'This session\'s pad is empty.',
        'scratch.ws.edit': 'View / edit',
        'scratch.ws.hide': 'Collapse',
        'scratch.ai.view': 'AI version',
        'scratch.ai.raw': 'Original',
        'scratch.ai.showRaw': 'Show original',
        'scratch.ai.hideRaw': 'Hide original',
        'scratch.ai.clear': 'Remove AI version',
        'scratch.ai.cleared': 'AI version removed — back to the original',
        'scratch.ai.emptyHint': 'No AI version yet. Click "Let AI organize" and the tidied version will appear here; the original stays folded below.',
        'sel.quote': 'Quote text',
        'sel.scratch': 'Save to scratchpad',
        'sel.scratch.done': 'Saved to scratchpad',
        'pin': 'Pin',
        'unpin': 'Unpin',
        'mark': 'Mark important',
        'unmark': 'Unmark',
        'archive': 'Archive — hide from normal views',
        'unarchive': 'Unarchive — show again',
        'archived': 'Archived',
        'archive.empty': 'Nothing archived yet. Use the ▣ button on a file to hide it from the normal views.',
        'delete': 'Delete',
        'restore': 'Restore',
        'purge': 'Delete forever',
        'purge.confirm': 'This cannot be undone. Permanently delete this item?',
        'recycle.empty': 'Recycle bin is empty.',
        'recycle.system': 'Windows Recycle Bin',
        'recycle.gone': 'No longer in the Recycle Bin — it was emptied, so this cannot be restored.',
        'recycle.note': 'Items live in the Windows Recycle Bin and keep using disk space until Windows empties it (30-day timer).',
        'recycle.size': 'Recycle Bin on disk',
        'purge.system': 'Empty the Recycle Bin in Windows to free this space.',
        'delete.done': 'Deleted — moved to the Windows Recycle Bin.',
        'deleted': 'Deleted',
        'err': 'Error',
        'type': 'Type',
        'allTypes': 'All types',
        'type.hint': 'Filter by file type (extension)',
      },
      zh: {
        'tab.title': '文件整理',
        'guide.title': '文件整理',
        'guide.desc': '整理本会话的工作区文件：分类、置顶、备注、可恢复的回收站。从工作区外面拉进本会话的文件，单独列在「外部输入」。',
        'refresh': '刷新',
        'recycle': '回收站',
        'back': '返回文件',
        'empty': '还没有文件。和智能体对话或往工作区加文件后就会出现。',
        'search': '按名称或路径筛选…',
        'all': '全部',
        'allTypes': '所有类型',
        'scope.session': '本会话',
        'scope.workspace': '整个工作区',
        'session.hint': '本会话产出或你提供的文件',
        'workspace.hint': '工作区里的所有文件',
        'readable': '人看的文件',
        'hidden.hint': '脚本和数据已隐藏 — 点「全部」可查看。',
        'pinned': '已置顶',
        'important': '重要',
        'organize': '一键整理',
        'organize.done': '整理完成',
        'category': '分类',
        'audience': '面向',
        'none': '未分类',
        'deliverable': '最终产出',
        'intermediate': '中间过程',
        'input': '外部输入',
        'script': '脚本',
        'human': '人看的',
        'ai': 'AI 看的',
        'both': '两者',
        'note': '备注',
        'note.ph': '写点备注（如备忘录）…',
        'open': '打开',
        'open.local': '用本地应用打开',
        'open.dsh': '在 DSH 里打开',
        'open.fallback': '无法在 DSH 里打开，已改用本地应用打开。',
        'reference': '引用到会话',
        'reference.done': '已把文件引用到聊天输入框',
        'reference.fail': '无法引用文件（聊天输入框不可用）',
        'scratch': '速记板',
        'scratch.ph': '随手记下要点、要求或备忘…',
        'scratch.hint': '每记一条，开头会自动加一行时间分隔（—— 时间 ——）。自动保存。点「注入会话」把内容作为上下文交给智能体。',
        'scratch.inject': '注入会话',
        'scratch.injected': '已把速记板内容注入聊天输入框',
        'scratch.inject.fail': '无法注入（聊天输入框不可用）',
        'scratch.clear': '清空',
        'scratch.cleared': '速记板已清空',
        'scratch.saved': '已保存',
        'external.badge': '外部',
        'folders.on': '文件夹',
        'folders.off': '平铺',
        'folders.hint': '同一目录下有两个以上文件时，合并成一行文件夹。',
        'files': '个文件',
        'group.hint': '工作区根目录下的散落文件',
        'folder.open': '展开',
        'folder.close': '收起',
        'ext.section': '外部输入',
        'ext.hint': '你从工作区外面拉进本会话的文件。只登记路径，不会复制。',
        'ext.missing': '磁盘上找不到',
        'ext.open': '用本地应用打开',
        'claim': '认领为本会话产出',
        'unclaim': '取消认领',
        'claim.done': '已认领到本会话',
        'unowned': '未归属',
        'unowned.hint': '这些文件还没有归属到任何会话。打开对应的会话窗口，点 ○ 认领。',
        'scratch.empty': '速记板是空的，没有可注入的内容。',
        'scratch.organize': '一键整理',
        'scratch.organizing': '整理中…',
        'scratch.organized': '整理完成',
        'scratch.organized.stats': '整理完成 · {s} 个分组、{i} 条内容、去掉 {d} 条重复',
        'scratch.organize.fail': '没有可整理的内容',
        'scratch.backups': '历史版本',
        'scratch.backups.empty': '还没有历史版本。每次整理前会自动存一份。',
        'scratch.restore': '恢复',
        'scratch.restored': '已从历史版本恢复',
        'scratch.backup.done': '已先把当前内容存进历史版本',
        'scratch.back': '返回',
        'scratch.untitled': '未归类',
        'scratch.ai': 'AI 整理',
        'scratch.ai.busy': 'AI 整理中…',
        'scratch.ai.done': 'AI 整理完成',
        'scratch.ai.fail': 'AI 整理失败，原文未动，请重试',
        'scratch.ai.injected': '已让智能体整理速记板',
        'scratch.ai.prompt': '请把速记板 {path} 总结成一份更短的记录——不要逐行照抄只加编号。用自己的话重写：每个主题合并成一条简短的段落（主题保持原文先后，不要按重要程度排序），整篇约为原文三分之一，删掉铺陈和次要枚举，但保留 URL、端口、数字、日期、代码标识符、确定结论和下一步建议。不要加「1. 2. 3.」序号，也不要用项目符号——时间戳和原文顺序本身已表明先后。「—— 年-月-日 时:分:秒 ——」式的时间分隔线是条目边界：把分隔线原样保留在每条总结开头当条头、下面写总结段落，按它分条分别总结，不要把不同时间的条目合并，不要给无时间内容编造时间。表格/示意图仅在承载关键信息时原样保留，太长无法内嵌只标注位置。把总结版写到 {aiPath}（不要覆盖原文）。速记板为空就停下并说明，不要写空文件。',
        'scratch.scope.session': '本会话',
        'scratch.scope.workspace': '整个工作区',
        'scratch.scope.hint.session': '只有当前这个会话窗口能看到并注入这一份。',
        'scratch.scope.hint.workspace': '这个工作区里每个窗口共用这一份。',
        'scratch.ws.title': '整个工作区',
        'scratch.ws.self': '工作区速记（你自己写的）',
        'scratch.ws.session': '本会话',
        'scratch.ws.session.hint': '当前窗口的速记，作为汇总显示在这里。切到上方「本会话」即可编辑。',
        'scratch.ws.session.empty': '本会话速记是空的。',
        'scratch.ws.edit': '查看 / 编辑',
        'scratch.ws.hide': '收起',
        'scratch.ai.view': 'AI 整理版',
        'scratch.ai.raw': '原文',
        'scratch.ai.showRaw': '展开原文',
        'scratch.ai.hideRaw': '收起原文',
        'scratch.ai.clear': '移除 AI 整理版',
        'scratch.ai.cleared': '已移除 AI 整理版，回到原文',
        'scratch.ai.emptyHint': '还没有 AI 整理版。点「AI 整理」后，整理结果会出现在这里；原文折叠在下方，随时可展开。',
        'sel.quote': '引用文本',
        'sel.scratch': '写入速记',
        'sel.scratch.done': '已写入速记板',
        'pin': '置顶',
        'unpin': '取消置顶',
        'mark': '标重要',
        'unmark': '取消重要',
        'archive': '归档 — 从常规视图里隐藏',
        'unarchive': '取消归档 — 重新显示',
        'archived': '已归档',
        'archive.empty': '还没有归档的文件。点文件行上的 ▣ 按钮就能把它从常规视图里隐藏。',
        'delete': '删除',
        'restore': '恢复',
        'purge': '彻底删除',
        'purge.confirm': '此操作无法撤销。确定永久删除这一项吗？',
        'recycle.empty': '回收站是空的。',
        'recycle.system': '系统回收站',
        'recycle.gone': '已不在回收站中（被清空了），无法恢复。',
        'recycle.note': '文件放在 Windows 系统回收站里，在 Windows 清空前仍占用磁盘空间（30 天自动清空）。',
        'recycle.size': '回收站占用',
        'purge.system': '需要在 Windows 回收站里清空才能释放空间。',
        'delete.done': '已删除 —— 已移入 Windows 系统回收站。',
        'deleted': '删除于',
        'err': '错误',
        'type': '类型',
        'allTypes': '所有类型',
        'type.hint': '按文件类型（扩展名）筛选',
      },
    };

    function dirBase(baseUrl) {
      try {
        const url = new URL(baseUrl || 'http://localhost/', 'http://localhost/');
        url.search = ''; url.hash = '';
        if (!url.pathname.endsWith('/')) url.pathname += '/';
        return url.href;
      } catch { return 'http://localhost/'; }
    }
    function api(method, payload) {
      const url = new URL('wfc-api?method=' + encodeURIComponent(method), dirBase(document.baseURI));
      return fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload || {}),
      }).then((r) => r.json());
    }

    const CATEGORIES = ['none', 'deliverable', 'intermediate', 'input', 'script'];
    const AUDIENCES = ['none', 'human', 'ai', 'both'];
    // Compact byte size for a folder row ("1.2 MB").
    function fmtBytes(n) {
      if (!n) return '0 B';
      if (n < 1024) return n + ' B';
      if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
      if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
      return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
    }
    const catColor = {
      deliverable: '#3fb950', intermediate: '#d29922', input: '#58a6ff', script: '#a371f7', none: '#8b949e',
    };

    // ── Reference a file into the conversation composer ────────────────────
    // Port of DSH's own `@`-picker path (as used by dsh-better-sidebar). The
    // file is inserted as a structured reference chip so the composer shows a
    // compact `@name` link while the model receives the full `@path` on send.
    // All services are resolved lazily at click time and degrade to a logged
    // no-op — never a crash.
    function leadFor(draft) {
      if (!draft || draft.trim() === '') return '';
      return /\s$/.test(draft) ? '' : ' ';
    }
    function foldClipboardOffset(draft, occurrences, offset) {
      const target = Math.max(0, Math.min(offset, draft.length));
      let shrink = 0;
      for (const occ of occurrences || []) {
        const end = occ.offset + occ.length;
        if (target >= end) { shrink += occ.length - 1; continue; }
        if (target > occ.offset) return occ.offset - shrink + 1;
        break;
      }
      return target - shrink;
    }
    function appendOffset(snapshot) {
      const { draft, claim } = snapshot;
      const occurrences = snapshot.occurrences || [];
      const token = snapshot.phase === 'claimed' && claim && draft.startsWith(claim.token) ? claim.token : '';
      if (token === '') return foldClipboardOffset(draft, occurrences, draft.length);
      const rest = draft.slice(token.length);
      const inRest = occurrences
        .filter((o) => o.offset >= token.length)
        .map((o) => ({ offset: o.offset - token.length, length: o.length }));
      return 1 + foldClipboardOffset(rest, inRest, rest.length);
    }
    function mentionFor(relativePath) {
      const p = String(relativePath || '').replace(/[\\/]+$/, '');
      if (/[\u0000-\u001f\u007f-\u009f"]/u.test(p)) return undefined;
      return /\s/u.test(p) ? '@"' + p + '"' : '@' + p;
    }
    function doReference(ctx, sessionId, relPath) {
      const mention = mentionFor(relPath);
      if (mention === undefined) return false;
      try {
        const actx = ctx.sessions.scope(sessionId);
        if (actx === undefined) return false;
        const conversation = ctx.get('conversation');
        if (conversation === undefined) return false;
        const input = conversation.input.for(actx);
        const snapshot = input.state.getSnapshot();
        if (input.insertReference === undefined || snapshot.draftRev === undefined) return false;
        if (snapshot.phase === 'adjudicating' || snapshot.phase === 'submitting') return false;
        const at = appendOffset(snapshot);
        if (at === undefined) return false;
        let rev = snapshot.draftRev;
        let start = at;
        if (leadFor(snapshot.draft) !== '') {
          actx.emit('slash/input-insert-text', { text: ' ', span: { draftRev: rev, start: at, end: at } });
          const after = input.state.getSnapshot();
          if (after.draftRev === rev) return false;
          rev = after.draftRev;
          start = at + 1;
        }
        const label = relPath.slice(Math.max(relPath.lastIndexOf('/'), relPath.lastIndexOf('\\')) + 1);
        return input.insertReference({
          source: 'reference', ref: mention, label,
          appearance: 'file', clipboardText: mention,
        }, { draftRev: rev, start, end: start }) === true;
      } catch (e) {
        console.warn('[workspace-file-curator] reference insert failed:', e);
        return false;
      }
    }
    // Append arbitrary text (e.g. the scratchpad) to this session's composer
    // draft. Port of better-sidebar's appendToDraft: the host composer is a
    // Lexical contenteditable with no caret API on this face, so we append at
    // the end. When the draft contains reference chips we must emit a
    // revisioned text-insert event; otherwise setDraft is enough.
    function appendToDraft(ctx, sessionId, text) {
      if (!text || !text.trim()) return false;
      try {
        const actx = ctx.sessions.scope(sessionId);
        if (actx === undefined) return false;
        const conversation = ctx.get('conversation');
        if (conversation === undefined) return false;
        const input = conversation.input.for(actx);
        const snapshot = input.state.getSnapshot();
        const draft = snapshot.draft;
        if ((snapshot.occurrences || []).length > 0 || snapshot.phase === 'claimed') {
          const at = appendOffset(snapshot);
          if (snapshot.draftRev === undefined || at === undefined) return false;
          actx.emit('slash/input-insert-text', {
            text: leadFor(draft) + text,
            span: { draftRev: snapshot.draftRev, start: at, end: at },
          });
          return input.state.getSnapshot().draftRev !== snapshot.draftRev;
        }
        const next = draft && !/\s$/.test(draft) ? draft + '\n' + text : (draft || '') + text;
        input.setDraft(next);
        return true;
      } catch (e) {
        console.warn('[workspace-file-curator] scratchpad inject failed:', e);
        return false;
      }
    }

    function Curator({ sessionId, openInDsh, referenceFile, injectText }) {
      const t = useCallback((k) => {
        const d = dict.zh; // UI follows the user's language; Chinese primary
        return (d[k] || dict.en[k] || k);
      }, []);
      const [files, setFiles] = useState([]);
      const [meta, setMeta] = useState({});
      const [cwd, setCwd] = useState('');
      // Defaults answer "what did THIS conversation produce?" — the session's
      // own files, the ones a person reads, of any type. Opening on the whole
      // workspace buried that under every script and page render the agent ever
      // made, which is the wrong first question for the panel.
      const [filter, setFilter] = useState('readable');
      const [scope, setScope] = useState('session');
      const [allCount, setAllCount] = useState(0);
      const [categoryFilter, setCategoryFilter] = useState('any');
      const [typeFilter, setTypeFilter] = useState('any');
      const [query, setQuery] = useState('');
      const [view, setView] = useState('files');
      // Folder mode is the default: a run of page renders (grh_pages/p001.png …)
      // is agent working material, not a deliverable list. Collapsing each
      // directory into one row keeps the panel readable; expanding is per-row.
      const [folders, setFolders] = useState(true);
      const [openDirs, setOpenDirs] = useState({});
      const [recycle, setRecycle] = useState([]);
      // Extra facts the host returns about the Windows Recycle Bin: how much
      // space the bin currently holds, and the warning that those bytes stay
      // on the disk until Windows empties it.
      const [binInfo, setBinInfo] = useState({ systemBin: null, note: null });
      const [scratch, setScratch] = useState('');
      const [scratchSaved, setScratchSaved] = useState(false);
      const [scratchBusy, setScratchBusy] = useState(false);
      // Scratchpad scope: 'session' = this window only, 'workspace' = shared.
      // Default to the session pad — that is what a quick note in this window
      // should be. Switching views never mixes the two pads.
      const [scratchScopeState, setScratchScopeState] = useState('session');
      // Backups list for the scratchpad, shown behind the "History" toggle.
      const [scratchBackups, setScratchBackups] = useState([]);
      const [scratchView, setScratchView] = useState('edit');
      // AI-organized version and the raw-text fold inside the scratchpad view.
      const [scratchAi, setScratchAi] = useState('');
      const [scratchShowRaw, setScratchShowRaw] = useState(false);
      // Plugin-internal AI pass / whole-workspace two-block view state.
      const [scratchAiBusy, setScratchAiBusy] = useState(false);
      const [wsSelf, setWsSelf] = useState(null); // {text, aiText} of the shared pad
      const [wsSession, setWsSession] = useState(null); // {text, aiText} of THIS window
      const [wsSessionOpen, setWsSessionOpen] = useState(false);
      const [wsSelfOpen, setWsSelfOpen] = useState(false);
      const [error, setError] = useState('');
      const [busy, setBusy] = useState(false);
      const [toast, setToast] = useState('');

      const load = useCallback(async () => {
        setError('');
        const r = await api('tree', { sessionId, scope }).catch((e) => ({ ok: false, error: String(e) }));
        if (!r.ok) { setError(r.error || 'error'); return; }
        const list = r.files || [];
        // A session that produced nothing of its own is now shown honestly as
        // empty (with a hint and a manual workspace button) — the panel no
        // longer auto-switches to the whole workspace, which is what used to
        // dump every session's outputs into every window.
        setFiles(list); setMeta(r.meta || {}); setCwd(r.cwd || ''); setAllCount(r.allCount || 0);
      }, [sessionId, scope, t]);

      const loadRecycle = useCallback(async () => {
        const r = await api('recycle', { sessionId }).catch((e) => ({ ok: false, error: String(e) }));
        if (r.ok) {
          setRecycle(r.items || []);
          setBinInfo({ systemBin: r.systemBin || null, note: r.note || null });
        }
      }, [sessionId]);

      useEffect(() => { load(); }, [load]);

      // Scratchpad: load once on mount; autosave on change (debounced).
      useEffect(() => {
        let alive = true;
        // Changing scope is flushed in switchScratchScope before the state
        // flips; here we only cancel any timer so nothing writes cross-pad.
        api('scratchGet', { sessionId, scope: scratchScopeState }).then((r) => {
          if (alive && r.ok) {
            setScratch(r.text || '');
            setScratchAi(r.aiText || '');
            setScratchSaved(true);
            setScratchShowRaw(false);
            setScratchView('edit');
            if (scratchScopeState === 'workspace') {
              // The workspace view is two blocks: the shared pad (editable,
              // this state) plus this window's pad as a reference block.
              setWsSelf({ text: r.text || '', aiText: r.aiText || '' });
              api('scratchWorkspaceGet', { sessionId }).then((w) => {
                if (alive && w.ok) setWsSession(w.session || null);
              }).catch(() => null);
            }
          }
        });
        return () => { alive = false; };
      }, [sessionId, scratchScopeState]);
      const scratchTimer = React.useRef(null);
      // Switch pad scope: flush the pending autosave of the pad being left
      // first, so a half-typed note lands in the pad it was typed in.
      const switchScratchScope = (next) => {
        if (next === scratchScopeState) return;
        clearTimeout(scratchTimer.current);
        if (!scratchSaved) {
          api('scratchSet', { sessionId, scope: scratchScopeState, text: scratch }).catch(() => null);
        }
        setScratchScopeState(next);
      };
      const changeScratch = (value) => {
        // A fresh note (pad empty -> typed) gets a write-time separator on
        // its own line as the entry header; continued typing into an
        // existing entry — including an edit that clears then retypes —
        // never re-stamps. Only the empty->non-empty transition stamps,
        // and the stamp rides along in the same autosave.
        if (value && !scratch.trim()) {
          const stamped = stampStr() + '\n' + value;
          setScratch(stamped);
          setScratchSaved(false);
          clearTimeout(scratchTimer.current);
          scratchTimer.current = setTimeout(() => {
            api('scratchSet', { sessionId, scope: scratchScopeState, text: stamped }).then((r) => { if (r.ok) setScratchSaved(true); });
          }, 500);
          return;
        }
        setScratch(value);
        setScratchSaved(false);
        clearTimeout(scratchTimer.current);
        scratchTimer.current = setTimeout(() => {
          api('scratchSet', { sessionId, scope: scratchScopeState, text: value }).then((r) => { if (r.ok) setScratchSaved(true); });
        }, 500);
      };
      const injectScratch = () => {
        // Prefer the AI-organized version when one exists: that is the cleaned,
        // categorized text the user wants in chat. Fall back to the raw pad.
        const text = (scratchAi && scratchAi.trim()) ? scratchAi : scratch;
        if (!text.trim()) { setToast(t('scratch.empty')); setTimeout(() => setToast(''), 4000); return; }
        const ok = typeof injectText === 'function' ? injectText(text) : false;
        setToast(t(ok ? 'scratch.injected' : 'scratch.inject.fail'));
        setTimeout(() => setToast(''), 4000);
      };
      const clearScratch = () => {
        if (!window.confirm(t('scratch.clear') + '?')) return;
        setScratch('');
        // The AI copy was derived from this raw text; clearing the raw pad
        // must drop it too, or injection would resurrect the old content.
        setScratchAi('');
        setScratchShowRaw(false);
        api('scratchAiClear', { sessionId, scope: scratchScopeState }).catch(() => null);
        api('scratchSet', { sessionId, scope: scratchScopeState, text: '' }).then((r) => {
          if (r.ok) { setToast(t('scratch.cleared')); setTimeout(() => setToast(''), 4000); }
        });
      };
      // Tidy the scratchpad: group fragments under headings, drop exact
      // duplicates, keep tables/diagrams verbatim. The host saves a backup of
      // the previous text before rewriting, so this is always reversible.
      const organizeScratch = async () => {
        if (!scratch.trim()) { setToast(t('scratch.organize.fail')); setTimeout(() => setToast(''), 4000); return; }
        clearTimeout(scratchTimer.current); // do not race the autosave
        setScratchBusy(true);
        const r = await api('scratchOrganize', { sessionId, scope: scratchScopeState, untitled: t('scratch.untitled') })
          .catch((e) => ({ ok: false, error: String(e) }));
        setScratchBusy(false);
        if (!r.ok) { setToast(t('scratch.organize.fail')); setTimeout(() => setToast(''), 4000); return; }
        setScratch(r.text || '');
        setScratchSaved(true);
        // The local pass rewrote the raw pad — any AI copy derived from the
        // old raw text is now stale and must not be injected.
        setScratchAi('');
        setScratchShowRaw(false);
        api('scratchAiClear', { sessionId, scope: scratchScopeState }).catch(() => null);
        const s = r.stats || {};
        setToast(t('scratch.organized.stats').replace('{s}', s.sections || 0)
          .replace('{i}', s.items || 0).replace('{d}', s.dropped || 0));
        setTimeout(() => setToast(''), 5000);
      };
      const loadScratchBackups = async () => {
        const r = await api('scratchBackups', { sessionId, scope: scratchScopeState }).catch(() => ({ ok: false }));
        if (r.ok) setScratchBackups(r.items || []);
      };
      const restoreScratch = async (name) => {
        if (!window.confirm(t('scratch.restore') + ': ' + name + '?')) return;
        const r = await api('scratchRestore', { sessionId, scope: scratchScopeState, name }).catch((e) => ({ ok: false, error: String(e) }));
        if (r.ok) {
          setScratch(r.text || '');
          setScratchSaved(true);
          // Restored raw text is unrelated to the current AI version — drop
          // it so injection cannot resurrect stale content.
          setScratchAi('');
          setScratchShowRaw(false);
          api('scratchAiClear', { sessionId, scope: scratchScopeState }).catch(() => null);
          setToast(t('scratch.restored'));
          setTimeout(() => setToast(''), 4000);
          await loadScratchBackups();
        } else setError(r.error);
      };
      // Remove the AI-organized version, falling back to the raw pad. The raw
      // text on disk is untouched; this only drops the AI copy.
      const clearAiScratch = async () => {
        if (!window.confirm(t('scratch.ai.clear') + '?')) return;
        const r = await api('scratchAiClear', { sessionId, scope: scratchScopeState }).catch((e) => ({ ok: false, error: String(e) }));
        if (r.ok) {
          setScratchAi('');
          setScratchShowRaw(false);
          setToast(t('scratch.ai.cleared'));
          setTimeout(() => setToast(''), 4000);
        } else setError(r.error);
      };
      // Reload the AI version after the agent finished organizing (the panel
      // also picks it up the next time the scope view is opened).
      const reloadAiScratch = async () => {
        const r = await api('scratchAiGet', { sessionId, scope: scratchScopeState }).catch(() => ({ ok: false }));
        if (r.ok && r.text) setScratchAi(r.text);
      };
      // Ask the agent to re-categorize the scratchpad semantically. The local
      // organizer can only group by existing headings; this hands the actual
      // "归类" judgement to the model, which reads the file, rewrites it in
      // place, and keeps the wording. Injected as a prompt, not executed here.
      // Superseded: the call below now runs inside the plugin (host
      // llm.stream via scratchAiOrganize) and summarizes the pad entry by
      // entry in the original order instead of regrouping it (see
      // SCRATCH_AI_DEFAULT_INSTRUCTIONS in index.js).
      const aiOrganizeScratch = async () => {
        if (!scratch.trim()) { setToast(t('scratch.organize.fail')); setTimeout(() => setToast(''), 4000); return; }
        if (scratchAiBusy) return;
        // Flush the pending autosave so the host reads the latest text.
        clearTimeout(scratchTimer.current);
        const saved = await api('scratchSet', { sessionId, scope: scratchScopeState, text: scratch }).catch(() => null);
        setScratchAiBusy(true);
        try {
          // Plugin-internal pass: the host calls this session's model via
          // llm.stream, backs up the raw pad, and writes scratch-ai.md.
          // No prompt is injected into the chat and nothing is executed here.
          const r = await api('scratchAiOrganize', { sessionId, scope: scratchScopeState })
            .catch((e) => ({ ok: false, error: String(e) }));
          if (r && r.ok && r.text && r.text.trim()) {
            setScratchAi(r.text);
            setScratchShowRaw(false);
            setScratchSaved(true);
            setWsSelf((prev) => (prev && scratchScopeState === 'workspace'
              ? { text: scratch, aiText: r.text } : prev));
            setToast(t('scratch.ai.done'));
          } else {
            setToast(t('scratch.ai.fail'));
          }
        } finally {
          setScratchAiBusy(false);
          setTimeout(() => setToast(''), 5000);
        }
      };
      // Re-read the workspace two-block snapshot (self pad + this session).
      const loadWorkspaceBlocks = async () => {
        const r = await api('scratchWorkspaceGet', { sessionId }).catch((e) => ({ ok: false, error: String(e) }));
        if (r && r.ok) {
          setWsSelf(r.self || null);
          setWsSession(r.session || null);
        }
      };
      // Save edits made in the workspace view's shared-pad block. This is the
      // same shared pad scope 'workspace' writes to — never the session pad.
      const saveWsSelfText = async (value) => {
        // Same empty->non-empty stamp as the main editor (shared pad).
        let stamped = value;
        if (value && !(wsSelf && wsSelf.text && wsSelf.text.trim())) {
          stamped = stampStr() + '\n' + value;
        }
        const r = await api('scratchSet', { sessionId, scope: 'workspace', text: stamped }).catch(() => null);
        if (r && r.ok) {
          setWsSelf((prev) => ({ ...(prev || { text: '', aiText: '' }), text: stamped }));
          // Keep the main workspace editor in sync — both edit the same pad.
          setScratch(stamped);
          setScratchSaved(true);
        }
      };

      const doOrganize = async () => {
        setBusy(true);
        const r = await api('organize', { sessionId, scope }).catch((e) => ({ ok: false, error: String(e) }));
        setBusy(false);
        if (r.ok) {
          setToast(t('organize.done') + ' · ' + r.changed + '/' + r.total);
          setTimeout(() => setToast(''), 4000);
          await load();
        } else setError(r.error);
      };

      const mutateMeta = async (filePath, patch, isExternal) => {
        const r = await api('meta', { sessionId, path: filePath, external: !!isExternal, ...patch });
        if (r.ok) setMeta((m) => ({ ...m, [filePath]: { ...(m[filePath] || {}), ...patch } }));
        else setError(r.error);
      };
      // Claim / unclaim a file as this session's output. Works from either
      // scope view: the current session is the target, never a picker.
      // External inputs are keyed by their absolute path, so the flag is
      // carried through to the host so the right record is toggled.
      const doClaim = async (filePath, add, isExternal) => {
        const r = await api('claim', { sessionId, path: filePath, add, external: !!isExternal }).catch((e) => ({ ok: false, error: String(e) }));
        if (r.ok) {
          setToast(t(add ? 'claim.done' : 'unclaim'));
          setTimeout(() => setToast(''), 4000);
          await load();
        } else setError(r.error);
      };
      // Open with the OS default application (existing behaviour).
      const doOpenLocal = async (filePath, isExternal) => {
        const r = await api('open', { sessionId, path: filePath, external: !!isExternal });
        if (!r.ok) setError(r.error || 'open failed');
      };
      // Open inside DSH as a native editor/preview tab. Falls back to the
      // local app only when this host has no `sidebarRight.openResource`.
      // External inputs open in DSH too: a session-scoped file address carries
      // an absolute path just as well as a workspace-relative one, and the
      // document preview accepts both.
      const doOpenDsh = (filePath, isExternal) => {
        let opened = false;
        try {
          if (typeof openInDsh === 'function') opened = openInDsh(filePath, isExternal) === true;
        } catch { /* fall through to local app */ }
        if (opened) return;
        setToast(t('open.fallback'));
        setTimeout(() => setToast(''), 4000);
        doOpenLocal(filePath, isExternal);
      };
      // Insert a `@file` reference chip into this session's chat input.
      const doReferenceFile = (filePath) => {
        const ok = typeof referenceFile === 'function' ? referenceFile(filePath) : false;
        setToast(t(ok ? 'reference.done' : 'reference.fail'));
        setTimeout(() => setToast(''), 4000);
      };
      const doDelete = async (filePath) => {
        if (!window.confirm(t('delete') + ': ' + filePath)) return;
        setBusy(true);
        const r = await api('delete', { sessionId, path: filePath });
        setBusy(false);
        if (r.ok) {
          setToast(r.system ? t('delete.done') : t('deleted'));
          setTimeout(() => setToast(''), 4000);
          await load(); await loadRecycle();
        } else setError(r.error);
      };
      const doRestore = async (id) => {
        const r = await api('restore', { sessionId, id });
        if (r.ok) { await loadRecycle(); await load(); } else setError(r.error);
      };
      const doPurge = async (id) => {
        // Purge is the ONLY action here that destroys data for good, so it
        // asks twice: once for the item, once to state that it cannot be
        // undone. (System-bin items never reach this button — the host
        // refuses them because only Windows can empty its own bin.)
        if (!window.confirm(t('purge') + '?')) return;
        if (!window.confirm(t('purge.confirm'))) return;
        const r = await api('purge', { sessionId, id });
        if (r.ok) { await loadRecycle(); } else { setError(r.error); }
      };

      const rows = useMemo(() => {
        // Effective metadata: manual choices win, otherwise fall back to the
        // classification suggested by the host (so categories work instantly,
        // without requiring the user to press "Tidy up" first).
        // A file is "owned" by the current session when the persisted producedBy
        // tag lists it — or, in the workspace view, when any session owns it.
        // Unowned files (nobody claimed them yet) are parked at the bottom in a
        // dedicated section instead of leaking into unrelated sessions.
        let list = files.map((f) => {
          const m = { ...(meta[f.path] || {}) };
          const sug = f.suggested || {};
          const manual = m._manual || {};
          if (!manual.category && !m.category && sug.category) m.category = sug.category;
          if (!manual.audience && !m.audience && sug.audience) m.audience = sug.audience;
          return { ...f, m };
        });
        // The "readable" filter hides code/intermediate files. If the user has
        // explicitly picked a category (e.g. 中间过程/脚本), honour that pick and
        // stop applying "readable" — otherwise those category chips show a count
        // but an empty list.
        // Archived files are out of every ordinary view — that is the whole
        // point of archiving. They appear only under the "Archived" filter.
        if (filter !== 'archived') list = list.filter((x) => !x.m.archived);
        // External attachments always stay visible: the user deliberately
        // brought them into this session, so no view filter may hide them.
        if (filter === 'readable' && categoryFilter === 'any') list = list.filter((x) => x.external || x.human || x.m.pinned || x.m.important);
        else if (filter === 'pinned') list = list.filter((x) => x.m.pinned);
        else if (filter === 'important') list = list.filter((x) => x.m.important);
        else if (filter === 'archived') list = list.filter((x) => x.m.archived);
        if (categoryFilter !== 'any') list = list.filter((x) => (x.m.category || 'none') === categoryFilter);
        if (typeFilter !== 'any') {
          const want = typeFilter.toLowerCase();
          list = list.filter((x) => (x.ext || '').toLowerCase() === want);
        }
        if (query.trim()) {
          const q = query.trim().toLowerCase();
          list = list.filter((x) => x.path.toLowerCase().includes(q));
        }
        const catRank = (x) => CATEGORIES.indexOf(x.m.category || 'none');
        const rank = (x) => (x.m.pinned ? 0 : x.m.important ? 1 : 2);
        // In the workspace view, unowned files sink below owned ones so each
        // window's claimed outputs read first; the session view is already
        // filtered to this session, so sorting by ownership is a no-op there.
        // External inputs lead, since they are the material the user
        // explicitly brought into this session.
        const o = (x) => (x.m.producedBy && x.m.producedBy.length ? 0 : 1);
        list.sort((a, b) => (b.external ? 1 : 0) - (a.external ? 1 : 0)
          || (scope === 'workspace' ? o(a) - o(b) : 0)
          || (b.top ? 1 : 0) - (a.top ? 1 : 0)
          || catRank(a) - catRank(b) || rank(a) - rank(b) || a.path.localeCompare(b.path));
        return list;
      }, [files, meta, filter, categoryFilter, query, typeFilter, scope]);

      // Collapse each directory that holds more than one file into a single
      // synthetic row, unless that folder is expanded. A directory holding one
      // file stays a plain file row — folding it would only add a click.
      // Loose files (no directory) are grouped by category the same way: a
      // dozen scratch .py scripts at the root are one row, not twelve.
      // External inputs are never folded: they are individually chosen files.
      const visibleRows = useMemo(() => {
        if (!folders) return rows;
        // In the workspace view, files nobody claimed yet are singled out into
        // the "Unowned" section; they must never be folded into a category
        // bucket with owned files, or the per-session separation gets blurred.
        const owned = (f) => !!((f.m && f.m.producedBy) && f.m.producedBy.length);
        const unowned = (f) => scope === 'workspace' && !f.external && !owned(f);
        const groups = new Map();
        for (const f of rows) {
          if (f.external || unowned(f)) continue;
          const slash = f.path.lastIndexOf('/');
          if (slash < 0) continue;
          const dir = f.path.slice(0, slash);
          if (!groups.has(dir)) groups.set(dir, []);
          groups.get(dir).push(f);
        }
        const folded = new Set();
        for (const [dir, members] of groups) {
          if (members.length > 1) folded.add(dir);
        }
        // Loose files, bucketed by category. A bucket only folds when it has
        // more than one member, so a lone deliverable stays visible.
        // Unowned files are skipped here — see the comment above.
        const loose = new Map();
        for (const f of rows) {
          if (f.external || unowned(f) || f.path.includes('/')) continue;
          const k = f.m.category || 'none';
          if (!loose.has(k)) loose.set(k, []);
          loose.get(k).push(f);
        }
        const looseFolded = new Set();
        for (const [k, members] of loose) {
          if (members.length > 1) looseFolded.add(k);
        }
        if (folded.size === 0 && looseFolded.size === 0) return rows;
        const out = [];
        const emitted = new Set();
        for (const f of rows) {
          if (f.external) { out.push(f); continue; }
          if (unowned(f)) { out.push(f); continue; }
          const slash = f.path.lastIndexOf('/');
          if (slash < 0) {
            // Loose file: fold its category bucket into one row.
            const k = f.m.category || 'none';
            if (!looseFolded.has(k) || openDirs['group:' + k]) { out.push(f); continue; }
            if (emitted.has('group:' + k)) continue;
            emitted.add('group:' + k);
            const members = loose.get(k);
            out.push({
              __group: k, name: t(k), path: t('group.hint'),
              count: members.length,
              size: members.reduce((n, x) => n + (x.size || 0), 0),
              m: members[0].m, members,
            });
            continue;
          }
          const dir = f.path.slice(0, slash);
          if (!folded.has(dir)) { out.push(f); continue; }
          if (openDirs[dir]) { out.push(f); continue; }
          if (emitted.has(dir)) continue;
          emitted.add(dir);
          const members = groups.get(dir);
          const newest = members.reduce((n, x) => Math.max(n, x.mtime || 0), 0);
          const bytes = members.reduce((n, x) => n + (x.size || 0), 0);
          out.push({
            __folder: dir, name: dir.slice(dir.lastIndexOf('/') + 1) || dir,
            path: dir + '/', count: members.length, mtime: newest, size: bytes,
            m: members[0].m, members,
          });
        }
        return out;
      }, [rows, folders, openDirs, t, scope]);

      const catCounts = useMemo(() => {
        const c = {};
        for (const f of files) {
          // Archived files are excluded from every category count except the
          // archive itself, so the chips keep matching what the list shows.
          if ((meta[f.path] || {}).archived) continue;
          let k = (meta[f.path] || {}).category;
          if (!k && f.suggested && f.suggested.category) k = f.suggested.category;
          k = k || 'none';
          c[k] = (c[k] || 0) + 1;
        }
        return c;
      }, [files, meta]);
      const archivedCount = useMemo(
        () => files.filter((f) => (meta[f.path] || {}).archived).length,
        [files, meta],
      );
      // Type (extension) counts across the candidates that match the current
      // non-type filters, so picking a category (e.g. 最终产出) narrows the
      // type chips to that category only — the "91 files" case becomes
      // xlsx/pdf/md/png chips. Sorted by frequency to keep the noisy common
      // types readable in the chip row.
      const typeCounts = useMemo(() => {
        const c = {};
        for (const f of files) {
          const m = meta[f.path] || {};
          if (m.archived) continue;
          if (filter === 'readable' && categoryFilter === 'any' && !(f.external || f.human || m.pinned || m.important)) continue;
          if (filter === 'pinned' && !m.pinned) continue;
          if (filter === 'important' && !m.important) continue;
          if (filter === 'archived' && !m.archived) continue;
          if (categoryFilter !== 'any') {
            let k = m.category;
            if (!k && f.suggested && f.suggested.category) k = f.suggested.category;
            if ((k || 'none') !== categoryFilter) continue;
          }
          const ext = (f.ext || '').toLowerCase();
          if (!ext) continue;
          c[ext] = (c[ext] || 0) + 1;
        }
        return Object.entries(c)
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .map(([ext, n]) => ({ ext, n }));
      }, [files, meta, filter, categoryFilter]);

      const S = {
        wrap: { display: 'flex', flexDirection: 'column', height: '100%', boxSizing: 'border-box', padding: '10px 12px', fontSize: 13, lineHeight: 1.4, color: 'var(--dsw-alias-fg-body, inherit)' },
        head: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8, flexWrap: 'wrap' },
        title: { fontWeight: 600, fontSize: 14, marginRight: 'auto' },
        btn: { border: '1px solid var(--dsw-alias-border, #444)', background: 'transparent', color: 'inherit', borderRadius: 6, padding: '3px 8px', cursor: 'pointer', fontSize: 12 },
        input: { width: '100%', boxSizing: 'border-box', border: '1px solid var(--dsw-alias-border, #444)', background: 'transparent', color: 'inherit', borderRadius: 6, padding: '5px 8px', marginBottom: 8, fontSize: 12 },
        chips: { display: 'flex', gap: 4, marginBottom: 8, flexWrap: 'wrap' },
        chip: (on) => ({ border: '1px solid var(--dsw-alias-border, #444)', background: on ? 'var(--dsw-alias-accent-subtle, rgba(80,140,240,.2))' : 'transparent', color: 'inherit', borderRadius: 12, padding: '2px 10px', cursor: 'pointer', fontSize: 12 }),
        list: { overflowY: 'auto', flex: 1, minHeight: 0 },
        row: { border: '1px solid var(--dsw-alias-border, #333)', borderRadius: 8, padding: '7px 9px', marginBottom: 6 },
        rowTop: { display: 'flex', alignItems: 'center', gap: 6 },
        name: { fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
        path: { opacity: .6, fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
        spacer: { flex: 1 },
        mini: { border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 13, padding: '0 3px', opacity: .85 },
        controls: { display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap', alignItems: 'center' },
        sel: { border: '1px solid var(--dsw-alias-border, #444)', background: 'transparent', color: 'inherit', borderRadius: 5, padding: '2px 4px', fontSize: 11 },
        note: { width: '100%', boxSizing: 'border-box', marginTop: 6, border: '1px solid var(--dsw-alias-border, #333)', background: 'transparent', color: 'inherit', borderRadius: 5, padding: '4px 6px', fontSize: 12 },
        dot: (c) => ({ width: 8, height: 8, borderRadius: 4, background: c, flex: '0 0 auto' }),
        err: { color: '#f85149', fontSize: 12, marginBottom: 6 },
      };

      return h('div', { style: S.wrap },
        h('div', { style: S.head },
          h('span', { style: S.title }, t('tab.title')),
          h('button', { style: { ...S.btn, borderColor: '#3fb950', color: '#3fb950' }, disabled: busy, onClick: doOrganize }, t('organize')),
          h('button', { style: { ...S.btn, borderColor: view === 'scratch' ? '#58a6ff' : undefined }, onClick: () => setView(view === 'scratch' ? 'files' : 'scratch') }, view === 'scratch' ? t('back') : t('scratch')),
          h('button', { style: S.btn, onClick: () => { setView(view === 'recycle' ? 'files' : 'recycle'); if (view !== 'recycle') loadRecycle(); } }, view === 'recycle' ? t('back') : t('recycle')),
          h('button', { style: S.btn, disabled: busy, onClick: () => { load(); if (view === 'recycle') loadRecycle(); } }, t('refresh')),
        ),
        toast ? h('div', { style: { color: '#3fb950', fontSize: 12, marginBottom: 6 } }, toast) : null,
        error ? h('div', { style: S.err }, t('err') + ': ' + error) : null,
        view === 'scratch'
          ? h('div', { style: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 } },
              h('div', { style: S.chips },
                h('button', { style: S.chip(scratchScopeState === 'session'), onClick: () => switchScratchScope('session') }, t('scratch.scope.session')),
                h('button', { style: S.chip(scratchScopeState === 'workspace'), onClick: () => switchScratchScope('workspace') }, t('scratch.scope.workspace')),
                h('span', { style: { opacity: .55, fontSize: 11, alignSelf: 'center' } }, t(scratchScopeState === 'session' ? 'scratch.scope.hint.session' : 'scratch.scope.hint.workspace')),
              ),
              h('div', { style: { display: 'flex', gap: 6, marginBottom: 8, flexWrap: 'wrap', alignItems: 'center' } },
                h('button', {
                  style: { ...S.btn, borderColor: '#3fb950', color: '#3fb950' },
                  disabled: scratchBusy || !scratch.trim(),
                  title: t('scratch.backup.done'),
                  onClick: organizeScratch,
                }, scratchBusy ? t('scratch.organizing') : t('scratch.organize')),
                h('button', {
                  style: { ...S.btn, borderColor: '#a371f7', color: '#a371f7' },
                  disabled: !scratch.trim() || scratchAiBusy,
                  title: t('scratch.ai'),
                  onClick: aiOrganizeScratch,
                }, scratchAiBusy ? t('scratch.ai.busy') : t('scratch.ai')),
                h('button', { style: S.btn, title: t('scratch.ai.view'), onClick: () => { reloadAiScratch(); if (scratchScopeState === 'workspace') loadWorkspaceBlocks(); } }, t('refresh')),
                h('button', {
                  style: { ...S.btn, borderColor: scratchView === 'history' ? '#58a6ff' : undefined },
                  onClick: () => {
                    const next = scratchView === 'history' ? 'edit' : 'history';
                    setScratchView(next);
                    if (next === 'history') loadScratchBackups();
                  },
                }, scratchView === 'history' ? t('scratch.back') : t('scratch.backups')),
                h('span', { style: { opacity: .5, fontSize: 10, marginLeft: 'auto' } }, scratchSaved ? '✓ ' + t('scratch.saved') : ''),
              ),
              // Whole-workspace view, two blocks: the shared pad the user wrote
              // for the whole workspace (edited here), and THIS window's pad
              // surfaced as a read-only reference block — the workspace view
              // includes this session without merging pads on disk.
              scratchScopeState === 'workspace' && scratchView === 'edit' && wsSelf
                ? h('div', { style: { border: '1px solid var(--dsw-alias-border, #333)', borderRadius: 6, padding: '8px 10px', marginBottom: 8 } },
                    h('div', { style: { display: 'flex', gap: 6, alignItems: 'center', marginBottom: 6 } },
                      h('span', { style: { fontSize: 12, fontWeight: 600 } }, t('scratch.ws.title')),
                      h('span', { style: { opacity: .6, fontSize: 11 } }, t('scratch.ws.self')),
                    ),
                    h('div', { style: { opacity: .6, fontSize: 11, marginBottom: 6 } }, t('scratch.scope.hint.workspace')),
                    wsSelfOpen
                      ? h('textarea', {
                          style: { ...S.note, minHeight: 90, resize: 'vertical', marginTop: 0, lineHeight: 1.5 },
                          placeholder: t('scratch.ph'), value: wsSelf.text || '',
                          onChange: (e) => saveWsSelfText(e.target.value),
                        })
                      : h('div', { style: { opacity: .75, fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-word', marginBottom: 4 } },
                          (wsSelf.text && wsSelf.text.trim()) ? wsSelf.text : t('scratch.empty')),
                    h('div', { style: { display: 'flex', gap: 6, marginBottom: 8 } },
                      h('button', { style: S.btn, onClick: () => setWsSelfOpen(!wsSelfOpen) }, wsSelfOpen ? t('scratch.ws.hide') : t('scratch.ws.edit')),
                    ),
                    h('div', { style: { display: 'flex', gap: 6, alignItems: 'center', marginBottom: 4 } },
                      h('span', { style: { fontSize: 12, fontWeight: 600 } }, t('scratch.ws.session')),
                      h('span', { style: { opacity: .55, fontSize: 11 } }, t('scratch.ai.raw')),
                    ),
                    h('div', { style: { opacity: .6, fontSize: 11, marginBottom: 6 } }, t('scratch.ws.session.hint')),
                    h('div', { style: { display: 'flex', gap: 6, marginBottom: 4 } },
                      h('button', { style: S.btn, onClick: () => setWsSessionOpen(!wsSessionOpen) }, wsSessionOpen ? t('scratch.ws.hide') : t('scratch.ws.edit')),
                    ),
                    wsSessionOpen
                      ? ((wsSession && ((wsSession.aiText && wsSession.aiText.trim()) || (wsSession.text && wsSession.text.trim())))
                        ? h('div', null,
                            h('div', { style: { fontSize: 11, fontWeight: 600, marginBottom: 4 } }, t('scratch.ai.view')),
                            h('textarea', {
                              style: { ...S.note, minHeight: 120, resize: 'none', marginTop: 0, lineHeight: 1.5 },
                              readOnly: true,
                              value: (wsSession.aiText && wsSession.aiText.trim()) ? wsSession.aiText : (wsSession.text || ''),
                            }),
                          )
                        : h('div', { style: { opacity: .6, fontSize: 12 } }, t('scratch.ws.session.empty')))
                      : null,
                  )
                : null,
              scratchView === 'history'
                ? (scratchBackups.length === 0
                  ? h('div', { style: { opacity: .6, padding: 12, fontSize: 12 } }, t('scratch.backups.empty'))
                  : h('div', { style: S.list }, scratchBackups.map((name) => h('div', { key: name, style: S.row },
                    h('div', { style: S.rowTop },
                      h('span', { style: { ...S.name, fontSize: 12 } }, name.replace(/\.md$/, '')),
                      h('span', { style: S.spacer }),
                      h('button', { style: S.btn, onClick: () => restoreScratch(name) }, t('scratch.restore')),
                    ),
                  ))))
                : h(React.Fragment, null,
                  h('div', { style: { opacity: .6, fontSize: 11, marginBottom: 8 } }, t('scratch.hint')),
                  scratchAi && scratchAi.trim()
                    ? h(React.Fragment, null,
                        h('div', { style: { display: 'flex', gap: 6, marginBottom: 6, alignItems: 'center' } },
                          h('span', { style: { fontSize: 12, fontWeight: 600 } }, t('scratch.ai.view')),
                          h('span', { style: { opacity: .55, fontSize: 11 } }, t('scratch.ai.raw')),
                          h('button', { style: S.btn, onClick: () => setScratchShowRaw(!scratchShowRaw) }, scratchShowRaw ? t('scratch.ai.hideRaw') : t('scratch.ai.showRaw')),
                          h('span', { style: S.spacer }),
                          h('button', { style: { ...S.btn, color: '#f85149', borderColor: '#f85149' }, onClick: clearAiScratch }, t('scratch.ai.clear')),
                        ),
                        h('textarea', {
                          style: { ...S.note, flex: 1, minHeight: 160, resize: 'none', marginTop: 0, lineHeight: 1.5 },
                          readOnly: true, value: scratchAi,
                        }),
                        scratchShowRaw
                          ? h(React.Fragment, null,
                              h('div', { style: { fontSize: 11, fontWeight: 600, margin: '8px 0 4px' } }, t('scratch.ai.raw')),
                              h('textarea', {
                                style: { ...S.note, flex: 1, minHeight: 140, resize: 'none', marginTop: 0, lineHeight: 1.5 },
                                placeholder: t('scratch.ph'), value: scratch, onChange: (e) => changeScratch(e.target.value),
                              }),
                            )
                          : null,
                      )
                    : h(React.Fragment, null,
                        scratch.trim()
                          ? h('div', { style: { opacity: .6, fontSize: 11, marginBottom: 6 } }, t('scratch.ai.emptyHint'))
                          : null,
                        h('textarea', {
                          style: { ...S.note, flex: 1, minHeight: 160, resize: 'none', marginTop: 0, lineHeight: 1.5 },
                          placeholder: t('scratch.ph'), value: scratch, onChange: (e) => changeScratch(e.target.value),
                        }),
                      ),
                  h('div', { style: { display: 'flex', gap: 6, marginTop: 8 } },
                    h('button', { style: { ...S.btn, borderColor: '#58a6ff', color: '#58a6ff' }, onClick: injectScratch }, t('scratch.inject')),
                    h('button', { style: S.btn, onClick: clearScratch }, t('scratch.clear')),
                  ),
                ),
            )
          : view === 'recycle'
          ? (recycle.length === 0
            ? h('div', { style: { opacity: .6, padding: 12 } }, t('recycle.empty'))
            : h(React.Fragment, null,
              // The bin's real size on disk, plus the warning that those bytes
              // stay put until Windows empties it.
              binInfo.systemBin && binInfo.systemBin.bytes > 0
                ? h('div', { style: { opacity: .7, fontSize: 11, marginBottom: 8 } },
                    t('recycle.size') + ': ' + fmtBytes(binInfo.systemBin.bytes)
                    + ' (' + binInfo.systemBin.files + ')')
                : null,
              binInfo.note
                ? h('div', { style: { opacity: .7, fontSize: 11, marginBottom: 8 } }, binInfo.note)
                : null,
              h('div', { style: S.list }, recycle.map((it) => h('div', { key: it.id, style: S.row },
                h('div', { style: S.rowTop },
                  h('span', { style: S.name }, it.path),
                  h('span', { style: S.spacer }),
                  // A system-bin item that Windows already emptied cannot be
                  // restored, and only Windows may delete it — so the row
                  // offers no action that would silently fail.
                  it.system
                    ? (it.present === false
                        ? h('span', { style: { opacity: .6, fontSize: 11 } }, t('recycle.gone'))
                        : h('span', { style: { opacity: .6, fontSize: 11 } }, t('purge.system')))
                    : null,
                  it.present === false
                    ? null
                    : h('button', { style: S.btn, onClick: () => doRestore(it.id) }, t('restore')),
                  it.system || it.present === false
                    ? null
                    : h('button', { style: S.btn, onClick: () => doPurge(it.id) }, t('purge')),
                ),
                h('div', { style: S.path },
                  t('deleted') + ' ' + new Date(it.deletedAt).toLocaleString()
                  + (it.system ? ' · ' + t('recycle.system') : '')),
              ))),
            )
          )
          : h(React.Fragment, null,
            h('div', { style: S.chips },
              h('button', { key: 'session', style: S.chip(scope === 'session'), onClick: () => setScope('session') }, t('scope.session')),
              h('button', { key: 'workspace', style: S.chip(scope === 'workspace'), onClick: () => setScope('workspace') }, t('scope.workspace') + ' (' + allCount + ')'),
            ),
            h('div', { style: { opacity: .6, fontSize: 11, marginBottom: 8 } }, t(scope === 'session' ? 'session.hint' : 'workspace.hint')),
            h('input', { style: S.input, placeholder: t('search'), value: query, onChange: (e) => setQuery(e.target.value) }),
            h('div', { style: S.chips },
              ['readable', 'all', 'pinned', 'important', 'archived'].map((f) => h('button', {
                key: f,
                style: { ...S.chip(filter === f), ...(f === 'archived' ? { opacity: archivedCount ? 1 : .45 } : null) },
                onClick: () => setFilter(f),
              }, t(f) + (f === 'archived' && archivedCount ? ' ' + archivedCount : ''))),
              h('button', {
                key: 'folders',
                style: { ...S.chip(folders), marginLeft: 'auto' },
                title: t('folders.hint'),
                onClick: () => setFolders(!folders),
              }, folders ? t('folders.on') : t('folders.off')),
            ),
            filter === 'readable' ? h('div', { style: { opacity: .55, fontSize: 11, marginBottom: 8 } }, t('hidden.hint')) : null,
            h('div', { style: { ...S.chips, marginBottom: 6 } },
              h('span', { style: { opacity: .6, fontSize: 11, alignSelf: 'center', marginRight: 2 } }, t('category') + ':'),
              ['any', ...CATEGORIES].map((c) => h('button', {
                key: c,
                style: { ...S.chip(categoryFilter === c), padding: '2px 8px', fontSize: 11, borderColor: c !== 'any' ? (catColor[c] || '#8b949e') : undefined },
                onClick: () => { setCategoryFilter(c); if (c !== 'any') setFilter('all'); },
              }, (c === 'any' ? t('allTypes') : t(c)) + (catCounts[c] ? ' ' + catCounts[c] : ''))),
            ),
            typeCounts.length > 1 || typeFilter !== 'any' ? h('div', { style: { ...S.chips, marginBottom: 6, gap: 4 } },
              h('span', { style: { opacity: .6, fontSize: 11, alignSelf: 'center', marginRight: 2 } }, t('type') + ':'),
              h('button', { key: 't-any', style: { ...S.chip(typeFilter === 'any'), padding: '2px 8px', fontSize: 11 }, onClick: () => setTypeFilter('any') }, t('allTypes') + ' (' + (typeCounts.reduce((n, x) => n + x.n, 0)) + ')'),
              // If the previously selected type no longer appears in the
              // current category (it was filtered out), keep its chip so the
              // selection can always be cleared.
              (typeFilter !== 'any' && !typeCounts.some((x) => x.ext === typeFilter)
                ? [{ ext: typeFilter, n: 0 }].concat(typeCounts)
                : typeCounts).map(({ ext, n }) => h('button', {
                key: 't-' + ext,
                style: { ...S.chip(typeFilter === ext), padding: '2px 8px', fontSize: 11 },
                onClick: () => setTypeFilter(typeFilter === ext ? 'any' : ext),
              }, ext + (n > 0 ? ' ' + n : ''))),
            ) : null,
            h('div', { style: S.path, marginBottom: 8 }, cwd),
            rows.length === 0
              ? h('div', { style: { opacity: .6, padding: 12 } },
                  filter === 'archived'
                    ? t('archive.empty')
                    : scope === 'session'
                      ? h('div', null,
                          h('div', { style: { marginBottom: 8 } }, t('session.hint')),
                          h('button', { style: S.btn, onClick: () => setScope('workspace') }, t('scope.workspace') + ' (' + allCount + ')'),
                        )
                      : t('empty'))
              : h('div', { style: S.list }, visibleRows.flatMap((f, i) => {
                // External inputs form their own section, ahead of every
                // workspace category: they are the material the user pulled in
                // from outside, not part of the workspace tree.
                // In the workspace view, files nobody claimed yet sink to an
                // "Unowned" section at the bottom instead of being mistaken for
                // this window's outputs.
                const owned = !!((f.m && f.m.producedBy) && f.m.producedBy.length);
                const cat = f.external ? '__ext'
                  : (scope === 'workspace' && !owned ? '__unowned'
                    : (f.m.category || 'none'));
                const prevOwned = i > 0 ? !!((visibleRows[i - 1].m && visibleRows[i - 1].m.producedBy) && visibleRows[i - 1].m.producedBy.length) : false;
                const prevCat = i > 0
                  ? (visibleRows[i - 1].external ? '__ext'
                    : (scope === 'workspace' && !prevOwned ? '__unowned'
                      : (visibleRows[i - 1].m.category || 'none')))
                  : null;
                const header = cat !== prevCat ? [h('div', {
                  key: 'h-' + cat + '-' + i,
                  style: { display: 'flex', alignItems: 'center', gap: 6, margin: '8px 0 4px', fontSize: 12, fontWeight: 600, color: cat === '__ext' ? '#58a6ff' : cat === '__unowned' ? '#8b949e' : (catColor[cat] || catColor.none) },
                },
                  h('span', { style: S.dot(cat === '__ext' ? '#58a6ff' : cat === '__unowned' ? '#8b949e' : (catColor[cat] || catColor.none)) }),
                  h('span', {}, cat === '__ext' ? t('ext.section') : cat === '__unowned' ? t('unowned') : t(cat)),
                  h('span', { style: { opacity: .6, fontWeight: 400 } }, '(' + (cat === '__ext'
                    ? visibleRows.filter((x) => x.external).length
                    : cat === '__unowned'
                      ? visibleRows.filter((x) => !x.external && !((x.m && x.m.producedBy) || []).length).length
                      : (catCounts[cat] || 0)) + ')'),
                ),
                  cat === '__unowned' ? h('div', { style: { opacity: .55, fontSize: 11, margin: '2px 0 6px 14px', fontWeight: 400 } }, t('unowned.hint')) : null,
                ] : [];
                // A collapsed folder: one row for the whole directory, with a
                // count instead of the files. Expanding is local to this row.
                // A collapsed category group of loose files works the same way.
                if (f.__folder || f.__group) {
                  const key = f.__folder ? f.__folder : 'group:' + f.__group;
                  const open = !!openDirs[key];
                  const icon = f.__group ? (open ? '📂' : '🗂️') : (open ? '📂' : '📁');
                  return header.concat([h('div', { key: 'dir:' + key, style: S.row },
                    h('div', { style: S.rowTop },
                      h('span', { style: { fontSize: 13, opacity: .85 } }, icon),
                      h('span', {
                        style: { ...S.name, cursor: 'pointer' },
                        title: f.__folder ? f.__folder : f.name,
                        onClick: () => setOpenDirs((d) => ({ ...d, [key]: !d[key] })),
                      }, f.__group ? f.name : f.name + '/'),
                      h('span', { style: { opacity: .6, fontSize: 11 } }, f.count + ' ' + t('files') + ' · ' + fmtBytes(f.size)),
                      h('span', { style: S.spacer }),
                      h('button', {
                        style: S.mini,
                        title: open ? t('folder.close') : t('folder.open'),
                        onClick: () => setOpenDirs((d) => ({ ...d, [key]: !d[key] })),
                      }, open ? '▾' : '▸'),
                    ),
                    h('div', { style: S.path }, f.path),
                  )]);
                }
                return header.concat([h('div', { key: f.path, style: { ...S.row, ...(f.m.archived ? { opacity: .6 } : null) } },
                  h('div', { style: S.rowTop },
                    h('span', { style: S.dot(cat === '__ext' ? '#58a6ff' : (catColor[f.m.category] || catColor.none)) }),
                    h('span', {
                      style: { ...S.name, cursor: 'pointer', textDecoration: 'underline', textUnderlineOffset: 3 },
                      title: t('open.dsh') + ': ' + f.path,
                      onClick: () => doOpenDsh(f.path, f.external),
                    }, f.name),
                    f.external ? h('span', {
                      style: { fontSize: 10, opacity: .7, border: '1px solid currentColor', borderRadius: 4, padding: '0 4px' },
                      title: f.path,
                    }, t('external.badge')) : null,
                    f.external && f.present === false ? h('span', {
                      style: { fontSize: 10, color: '#f85149' },
                    }, t('ext.missing')) : null,
                    h('span', { style: S.spacer }),
                    h(React.Fragment, null,
                      h('button', { style: S.mini, title: t('open.dsh'), onClick: () => doOpenDsh(f.path, f.external) }, 'DSH'),
                      h('button', { style: S.mini, title: t('open.local'), onClick: () => doOpenLocal(f.path, f.external) }, '↗'),
                    ),
                    // Claim / unclaim toggle. Uses the current session as the
                    // target — whichever window the panel is open in owns the
                    // tag. A file can belong to many sessions at once.
                    // Applies to workspace files AND external inputs alike;
                    // external ones are keyed by absolute path in meta, so the
                    // same owned() read works for both.
                    scope === 'session'
                      ? h('button', {
                          style: S.mini,
                          title: owned ? t('unclaim') : t('claim'),
                          onClick: () => doClaim(f.path, !owned, f.external),
                        }, owned ? '◎' : '○')
                      : (owned
                          ? h('span', { style: { fontSize: 12, opacity: .55, margin: '0 2px', cursor: 'default' }, title: t('claim') + ': ' + (f.m.producedBy || []).join(', ') }, '◎')
                          : h('button', {
                              style: S.mini,
                              title: t('claim'),
                              onClick: () => doClaim(f.path, true, f.external),
                            }, '○')),
                    h('button', { style: S.mini, title: t('reference'), onClick: () => doReferenceFile(f.path) }, '@'),
                    h('button', { style: S.mini, title: f.m.pinned ? t('unpin') : t('pin'), onClick: () => mutateMeta(f.path, { pinned: !f.m.pinned }, f.external) }, f.m.pinned ? '★' : '☆'),
                    h('button', { style: S.mini, title: f.m.important ? t('unmark') : t('mark'), onClick: () => mutateMeta(f.path, { important: !f.m.important }, f.external) }, f.m.important ? '❗' : '❕'),
                    h('button', {
                      style: { ...S.mini, opacity: f.m.archived ? 1 : .55 },
                      title: f.m.archived ? t('unarchive') : t('archive'),
                      onClick: () => mutateMeta(f.path, { archived: !f.m.archived }, f.external),
                    }, f.m.archived ? '⤴' : '▣'),
                    f.external ? null : h('button', { style: S.mini, title: t('delete'), onClick: () => doDelete(f.path) }, '🗑'),
                  ),
                  h('div', { style: S.path }, f.path),
                  h('div', { style: S.controls },
                    h('span', {}, t('category') + ':'),
                    h('select', { style: S.sel, value: f.m.category || 'none', onChange: (e) => mutateMeta(f.path, { category: e.target.value }, f.external) },
                      CATEGORIES.map((c) => h('option', { key: c, value: c }, t(c)))),
                    h('span', {}, t('audience') + ':'),
                    h('select', { style: S.sel, value: f.m.audience || 'none', onChange: (e) => mutateMeta(f.path, { audience: e.target.value }, f.external) },
                      AUDIENCES.map((a) => h('option', { key: a, value: a }, t(a)))),
                  ),
                  h('input', { style: S.note, placeholder: t('note.ph'), defaultValue: f.m.note || '', onBlur: (e) => { if (e.target.value !== (f.m.note || '')) mutateMeta(f.path, { note: e.target.value }, f.external); } }),
                )]);
              })),
            ),
      );
    }

    function Title() {
      return h('span', null, dict.zh['tab.title']);
    }

    // Build the native DSH resource address for a workspace-relative path.
    // Mirrors dsh-util-workspace-path: dsh-resource://file/session/<id>/<path>,
    // with each id/path segment component-encoded (drive ':' left literal).
    // An absolute path (a file outside the workspace) keeps its drive letter
    // and goes through the same session scope — the Host resolves it as-is,
    // which is how the document preview opens external inputs.
    function fileAddress(sessionId, relPath) {
      const enc = (s) => encodeURIComponent(s).replace(/%3A/gi, ':');
      const p = String(relPath || '').replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
      return 'dsh-resource://file/session/' + enc(sessionId) + '/' + p.split('/').map(enc).join('/');
    }

    // ── Selection toolbar (Qoder-style: "引用文本" + "写入速记") ────────────
    // Hooks the host's text-interaction surface. The built-in message-quotes
    // plugin is disabled via the profile patch so this interaction wins the
    // first-open dispatch. `activeSessionId` is captured at gesture time; the
    // keyed renderer below is shared across sessions, so we read it at click.
    let activeSessionId = null;
    function SelectionActions({ dismiss, readText, clearSelection, inputActions, useSession, t }) {
      const enabled = useSession(s => !s.removed && (s.subagent === null
        || !s.subagent || s.subagent.address.mode === 'continuable'));
      useEffect(() => { if (!enabled) dismiss(); }, [enabled, dismiss]);
      if (!enabled) return null;
      const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
      const quote = () => {
        const text = readText();
        if (text === null) { dismiss(); return; }
        if (!inputActions || !inputActions.insertQuote(text)) return;
        clearSelection(); dismiss();
      };
      const toScratch = async () => {
        const text = readText();
        if (text === null) { dismiss(); return; }
        await api('scratchAppend', { sessionId: activeSessionId, scope: 'session', text }).catch(() => null);
        clearSelection(); dismiss();
      };
      return h('div', { style: { display: 'flex', gap: 4, whiteSpace: 'nowrap' } },
        h('button', { type: 'button', onPointerDown: stop, title: t('sel.quote'),
          style: { border: '1px solid var(--dsw-alias-border,#444)', background: 'transparent', color: 'inherit', borderRadius: 6, padding: '3px 9px', cursor: 'pointer', fontSize: 12 },
          onClick: quote }, t('sel.quote')),
        h('button', { type: 'button', onPointerDown: stop, title: t('sel.scratch'),
          style: { border: '1px solid #58a6ff', background: 'transparent', color: '#58a6ff', borderRadius: 6, padding: '3px 9px', cursor: 'pointer', fontSize: 12 },
          onClick: toScratch }, t('sel.scratch')),
      );
    }

    // ── Collapsed quote rendering (ported from the native message-quotes) ───
    // Disabling the native plugin to win the selection-toolbar dispatch also
    // removed its `> ` preview renderer, which is what turns quoted lines into
    // a compact chip instead of raw expanded text. Re-implement it here so the
    // two behaviours stay together.
    function quoteTextOf(text) {
      return String(text).replace(/\r\n?/gu, '\n').replace(/^ {0,3}>[ \t]?/gmu, '');
    }
    function messageQuoteRanges(text) {
      const ranges = [];
      for (const match of text.matchAll(/^ {0,3}>[^\r\n]*(?:\r?\n {0,3}>[^\r\n]*)*/gmu)) {
        if (quoteTextOf(match[0]).trim() !== '') {
          ranges.push({ start: match.index, end: match.index + match[0].length });
        }
      }
      return ranges;
    }
    const quoteRule = {
      id: 'quote',
      order: -10,
      match(text, from) {
        for (const range of messageQuoteRanges(text)) {
          for (const start of [range.start - 2, range.start, range.end]) {
            if (start < from) continue;
            if (start === range.start) {
              return { id: 'quote', start, end: range.end, data: { text: quoteTextOf(text.slice(start, range.end)) } };
            }
            if (text.slice(start, start + 2) === '\n\n') {
              return { id: 'text', start, end: start + 2, data: { text: '\n\n', display: ' ' } };
            }
          }
        }
      },
    };
    // Collapsed preview component. Uses the host QuotePreview when available,
    // otherwise a self-contained styled blockquote that stays visually compact.
    function QuotedUserText({ node }) {
      if (QuotePreview) return h(QuotePreview, { text: node && node.data && node.data.text });
      const txt = (node && node.data && node.data.text) || '';
      const first = txt.split('\n').find((l) => l.trim()) || '';
      return h('span', {
        title: txt,
        style: {
          display: 'inline-flex', alignItems: 'center', maxWidth: '100%',
          border: '1px solid var(--dsw-alias-border-l3, #444)',
          borderRadius: 6, padding: '1px 8px', font: 'var(--dsw-font-xs-13, 13px)',
          color: 'var(--dsw-alias-label-secondary, inherit)', cursor: 'default',
        },
      }, '❝ ' + (first.length > 60 ? first.slice(0, 60) + '…' : first));
    }

    return {
      // `sessions` is accessed as `ctx.sessions`, so it must be declared.
      // `conversation` is intentionally NOT declared — it is probed lazily via
      // ctx.get('conversation'), which works without inject and lets the plugin
      // still load on hosts that lack the chat-input service (mirrors the
      // host's own composer-reference path).
      inject: ['slots', 'locale', 'sidebarRightTabs', 'sessions', 'uiConversation'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: dict.zh, en: dict.en }), 'wfc: locale');
        // Selection toolbar interaction. Open for any text selection in a
        // writable conversation; the keyed slot renders our two buttons.
        ctx.effect(() => ctx.uiConversation.interactions.register({
          id: 'wfc-selection',
          onInteraction(request) {
            if (request.trigger !== 'selection' || request.readText() === null) return;
            const binding = ctx.sessions && ctx.sessions.binding && ctx.sessions.binding(request.sessionId);
            if (binding === undefined || binding === null) return;
            const session = binding.session.getSnapshot();
            if (session.removed || (session.subagent && session.subagent.address.mode !== 'continuable')) return;
            activeSessionId = request.sessionId;
            request.open();
          },
        }), 'wfc: selection interaction');
        ctx.effect(() => ctx.slots.inject('conversation.chat.text-interaction', () => ctx.slots.register({
          name: 'conversation.chat.text-interaction',
          key: 'wfc-selection',
          locale: NS,
        }, SelectionActions)), 'wfc: selection toolbar');
        // Collapsed `> ` quote rendering, so quoted text injected into the
        // composer (e.g. from the scratchpad) stays a compact chip rather than
        // expanding into raw text. Same three registrations as the native
        // plugin, minus its toolbar button which our dual-button one replaces.
        ctx.effect(() => ctx.uiConversation.userText.register(quoteRule), 'wfc: userText quote rule');
        ctx.effect(() => ctx.slots.inject('conversation.user.text.node', () => ctx.slots.register({
          name: 'conversation.user.text.node',
          key: 'quote',
          priority: 100,
        }, QuotedUserText)), 'wfc: quote node renderer');
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: ID,
          kind: KIND,
          title: () => dict.zh['tab.title'],
          guide: [{
            id: 'open',
            order: 50,
            title: () => dict.zh['guide.title'],
            description: () => dict.zh['guide.desc'],
          }],
        }), 'wfc: tab type');
        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: ID,
          locale: NS,
          inject: (sessionId) => {
            // `sidebarRight` is optional (stripped-down hosts may lack it), so
            // probe lazily at click time — the service may appear after this
            // tab body is first created. Returns false when unavailable so the
            // component can fall back to the local app.
            const openInDsh = (rel) => {
              try {
                const right = ctx.get('sidebarRight');
                if (right && typeof right.openResource === 'function') {
                  right.openResource(fileAddress(sessionId, rel));
                  return true;
                }
              } catch { /* no native opener available */ }
              return false;
            };
            const referenceFile = (rel) => doReference(ctx, sessionId, rel);
            const injectText = (text) => appendToDraft(ctx, sessionId, text);
            return { sessionId, openInDsh, referenceFile, injectText };
          },
        }, Curator)), 'wfc: body');
        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab.title',
          key: ID,
          locale: NS,
        }, Title)), 'wfc: title');
      },
    };
  },
});
