/*
 * Browser half of the skills quick-reference plugin.
 *
 * It contributes two registrations and nothing else:
 *   - a package-prefixed entry in `sidebar.panellist` (an icon, plus a label),
 *   - a keyed global page in the root-scoped `main` slot under the same id.
 *
 * The page reads the local skill directory through the plugin's own read-only
 * Host route every time it is opened, lists names with their categories,
 * filters by name, and copies "使用 <name> 技能" on a row click. It never
 * writes to the filesystem, a Session, or configuration.
 */
window.__ModuleLoader__.load({
  id: '@dsh-local/view-88cc585e-d6f4-4e4b-8aa5-a5510ce5acec',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const NS = 'dshSkillsQuickref88cc585e';
    /* Same id addresses both the sidebar launcher and the main-area page. */
    const PANEL_ID = '@dsh-local/view-88cc585e-d6f4-4e4b-8aa5-a5510ce5acec:skills';
    /* Browser-relative form of the Host route declared in ./index.js: GET only. */
    const SKILLS_ROUTE = 'dsh-view-88cc585e-d6f4-4e4b-8aa5-a5510ce5acec/skills';

    const zh = {
      'panel': '技能速查',
      'title': '技能速查',
      'subtitle': '本机 ~/.dsh/skills 下的技能目录 · 页面只读',
      'readOnly': '只读',
      'searchLabel': '按名称搜索技能',
      'searchPlaceholder': '按名称搜索技能…',
      'back': '返回会话',
      'refresh': '重新读取',
      'loading': '正在读取技能目录…',
      'error': '无法读取技能目录',
      'retry': '重试',
      'empty': '技能目录中没有可显示的技能',
      'noMatches': '没有匹配的技能',
      'count': '共 {count} 个技能',
      'uncategorized': '未分类',
      'copyHint': '点击复制「使用 {name} 技能」',
      'copied': '已复制「使用 {name} 技能」',
      'copyFailed': '复制失败，请手动选择文本复制',
    };
    const en = {
      'panel': 'Skills quick reference',
      'title': 'Skills quick reference',
      'subtitle': 'Skills under ~/.dsh/skills on this machine · read-only page',
      'readOnly': 'Read-only',
      'searchLabel': 'Search skills by name',
      'searchPlaceholder': 'Search skills by name…',
      'back': 'Back to conversation',
      'refresh': 'Reload',
      'loading': 'Reading the skills directory…',
      'error': 'Could not read the skills directory',
      'retry': 'Retry',
      'empty': 'No skills to show in the skills directory',
      'noMatches': 'No matching skills',
      'count': '{count} skills',
      'uncategorized': 'Uncategorized',
      'copyHint': 'Click to copy "Use {name} skill"',
      'copied': 'Copied "Use {name} skill"',
      'copyFailed': 'Copy failed — please select and copy the text manually',
    };

    const CSS = [
      '.sqr-root{box-sizing:border-box;display:flex;flex-direction:column;height:100%;min-height:0;width:100%;',
      'background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);',
      'font-family:var(--dsw-font-family,inherit);font-size:14px;line-height:22px;',
      'padding:calc(var(--dsh-frame-top-clearance, 0px) + 24px) clamp(16px,5vw,48px) 0}',
      '.sqr-root *,.sqr-root *::before,.sqr-root *::after{box-sizing:border-box}',
      '.sqr-head{flex:none;display:flex;flex-direction:column;gap:4px}',
      '.sqr-topline{display:flex;align-items:center;gap:10px;flex-wrap:wrap}',
      '.sqr-title{margin:0;font-size:20px;line-height:28px;font-weight:600}',
      '.sqr-badge{font-size:11px;line-height:16px;padding:1px 9px;border-radius:999px;',
      'border:1px solid var(--dsw-alias-border-l4);color:var(--dsw-alias-label-secondary);',
      'background:var(--dsw-alias-bg-layer-1)}',
      '.sqr-sub{margin:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}',
      '.sqr-tools{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:18px 0 10px}',
      '.sqr-search{flex:1 1 240px;min-width:0;height:34px;padding:0 12px;border-radius:8px;',
      'border:1px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-module-platform);',
      'color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;outline:none}',
      '.sqr-search::placeholder{color:var(--dsw-alias-label-tertiary)}',
      '.sqr-search:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}',
      '.sqr-btn{height:34px;padding:0 12px;border-radius:8px;cursor:pointer;font:inherit;font-size:13px;',
      'border:1px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-layer-1);',
      'color:var(--dsw-alias-label-primary);display:inline-flex;align-items:center;gap:6px}',
      '.sqr-btn:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.sqr-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}',
      '.sqr-btn:disabled{cursor:default;color:var(--dsw-alias-label-caption)}',
      '.sqr-meta{flex:none;display:flex;align-items:center;gap:10px;min-height:24px;margin:0 0 8px;',
      'color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}',
      '.sqr-status{padding:2px 8px;border-radius:6px;background:var(--dsw-alias-bg-layer-1);',
      'border:1px solid var(--dsw-alias-border-l4)}',
      '.sqr-status[data-kind="ok"]{color:var(--dsw-alias-state-success-primary)}',
      '.sqr-status[data-kind="err"]{color:var(--dsw-alias-state-error-primary)}',
      '.sqr-list{flex:1 1 auto;min-height:0;overflow-y:auto;padding:0 2px 28px}',
      '.sqr-group{margin:0 0 18px}',
      '.sqr-grouphead{position:sticky;top:0;z-index:1;padding:6px 4px;margin:0 0 6px;',
      'font-size:12px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-secondary);',
      'background:var(--dsw-alias-bg-base)}',
      '.sqr-row{width:100%;display:flex;align-items:center;gap:12px;text-align:left;',
      'padding:9px 12px;margin:0 0 6px;border-radius:8px;cursor:pointer;font:inherit;',
      'border:1px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-layer-1);',
      'color:var(--dsw-alias-label-primary)}',
      '.sqr-row:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.sqr-row:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}',
      '.sqr-row[data-copied="true"]{border-color:var(--dsw-alias-state-success-primary)}',
      '.sqr-rowname{flex:1 1 auto;min-width:0;font-size:14px;line-height:20px;',
      'overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.sqr-rowcat{flex:none;max-width:44%;padding:1px 8px;border-radius:6px;font-size:11px;',
      'line-height:16px;color:var(--dsw-alias-label-secondary);',
      'background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l4);',
      'overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.sqr-copy{flex:none;font-size:11px;line-height:16px;color:var(--dsw-alias-brand-primary)}',
      '.sqr-empty{padding:36px 8px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:13px}',
      '.sqr-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;',
      'clip:rect(0,0,0,0);white-space:nowrap;border:0}',
      '@media (prefers-reduced-motion:reduce){.sqr-row,.sqr-btn{transition:none}}',
    ].join('');

    /** Small navigation icon rendered inside the sidebar panel row. */
    function SkillsIcon(props) {
      const size = props && typeof props.size === 'number' ? props.size : 18;
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size,
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.7,
        strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
        style: { display: 'block', flex: 'none' },
      },
        h('path', { d: 'M5 4.5h11.5A2.5 2.5 0 0 1 19 7v12.5H7.5A2.5 2.5 0 0 1 5 17V4.5Z' }),
        h('path', { d: 'M8.5 9h7M8.5 12.5h5' }),
        h('circle', { cx: 16.5, cy: 16.5, r: 2.6 }),
        h('path', { d: 'm18.5 18.5 2.2 2.2' }));
    }

    function translate(t, key, params) {
      let value = typeof t === 'function' ? t(key, params) : undefined;
      if (!value || value === key) {
        const dict = en;
        value = dict[key] !== undefined ? dict[key] : key;
        if (params) value = String(value).replace(/\{(\w+)\}/g, (m, n) => (n in params ? String(params[n]) : m));
      }
      return String(value);
    }

    /** The global page. Mounting it is "opening" the page, so it re-reads then. */
    function SkillsPage(props) {
      const t = props && props.t;
      const tr = (key, params) => translate(t, key, params);
      const onBack = props && props.onBack;

      const [skills, setSkills] = React.useState([]);
      const [status, setStatus] = React.useState('loading');
      const [reloadToken, setReloadToken] = React.useState(0);
      const [query, setQuery] = React.useState('');
      const [copied, setCopied] = React.useState(null);
      const [copyFailed, setCopyFailed] = React.useState(false);
      const copyTimer = React.useRef(null);
      const hiddenField = React.useRef(null);

      React.useEffect(() => {
        let cancelled = false;
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        setStatus('loading');
        setSkills([]);
        const init = { headers: { accept: 'application/json' } };
        if (controller) init.signal = controller.signal;
        fetch(SKILLS_ROUTE, init).then((response) => {
          if (!response.ok) throw new Error('HTTP ' + response.status);
          return response.json();
        }).then((payload) => {
          if (cancelled) return;
          const list = payload && Array.isArray(payload.skills) ? payload.skills : [];
          const clean = list.filter((item) => item && typeof item.name === 'string' && item.name.trim()).map((item) => ({
            name: String(item.name).trim(),
            category: typeof item.category === 'string' ? item.category : '',
          }));
          setSkills(clean);
          setStatus(payload && payload.error ? 'error' : 'ready');
        }).catch(() => {
          if (!cancelled) { setSkills([]); setStatus('error'); }
        });
        return () => {
          cancelled = true;
          if (controller) controller.abort();
        };
      }, [reloadToken]);

      React.useEffect(() => () => {
        if (copyTimer.current !== null) clearTimeout(copyTimer.current);
      }, []);

      const filtered = React.useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return skills;
        return skills.filter((skill) => skill.name.toLowerCase().indexOf(q) !== -1);
      }, [skills, query]);

      const groups = React.useMemo(() => {
        const map = new Map();
        for (const skill of filtered) {
          if (!map.has(skill.category)) map.set(skill.category, []);
          map.get(skill.category).push(skill);
        }
        return Array.from(map, ([category, items]) => ({ category: category, items: items }));
      }, [filtered]);

      const copyPhrase = async (name) => {
        const text = '使用 ' + name + ' 技能';
        let ok = false;
        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(text);
            ok = true;
          }
        } catch (_error) { /* fall through to the contained fallback */ }
        if (!ok && hiddenField.current) {
          try {
            const field = hiddenField.current;
            field.value = text;
            field.focus();
            field.select();
            ok = typeof document.execCommand === 'function' && document.execCommand('copy');
          } catch (_error) { ok = false; }
        }
        if (copyTimer.current !== null) clearTimeout(copyTimer.current);
        setCopyFailed(!ok);
        setCopied(ok ? name : null);
        copyTimer.current = setTimeout(() => {
          copyTimer.current = null;
          setCopied(null);
          setCopyFailed(false);
        }, 2000);
      };

      const rows = [];
      for (const group of groups) {
        rows.push(h('div', { key: 'g:' + group.category, className: 'sqr-group' },
          h('div', { className: 'sqr-grouphead' }, group.category || tr('uncategorized')),
          group.items.map((skill) => h('button', {
            key: skill.category + '\u0000' + skill.name,
            type: 'button',
            className: 'sqr-row',
            'data-copied': copied === skill.name ? 'true' : undefined,
            title: tr('copyHint', { name: skill.name }),
            'aria-label': tr('copyHint', { name: skill.name }),
            onClick: () => { copyPhrase(skill.name); },
          },
            h('span', { className: 'sqr-rowname' }, skill.name),
            skill.category ? h('span', { className: 'sqr-rowcat' }, skill.category) : null,
            h('span', { className: 'sqr-copy' }, copied === skill.name ? tr('copied', { name: skill.name }) : tr('copyHint', { name: skill.name }))))));
      }

      let body;
      if (status === 'loading') {
        body = h('div', { className: 'sqr-empty' }, tr('loading'));
      } else if (status === 'error') {
        body = h('div', { className: 'sqr-empty' },
          h('div', null, tr('error')),
          h('button', { type: 'button', className: 'sqr-btn', style: { marginTop: 12 }, onClick: () => setReloadToken((n) => n + 1) }, tr('retry')));
      } else if (groups.length === 0) {
        body = h('div', { className: 'sqr-empty' }, skills.length === 0 ? tr('empty') : tr('noMatches'));
      } else {
        body = h('div', { className: 'sqr-list' }, rows);
      }

      return h('div', { className: 'sqr-root' },
        h('style', null, CSS),
        h('div', { className: 'sqr-head' },
          h('div', { className: 'sqr-topline' },
            h('h1', { className: 'sqr-title' }, tr('title')),
            h('span', { className: 'sqr-badge' }, tr('readOnly'))),
          h('p', { className: 'sqr-sub' }, tr('subtitle'))),
        h('div', { className: 'sqr-tools' },
          h('input', {
            type: 'search', className: 'sqr-search', value: query,
            'aria-label': tr('searchLabel'), placeholder: tr('searchPlaceholder'),
            onChange: (event) => setQuery(event.target.value),
          }),
          h('button', {
            type: 'button', className: 'sqr-btn', disabled: status === 'loading',
            onClick: () => setReloadToken((n) => n + 1),
          }, tr('refresh')),
          h('button', {
            type: 'button', className: 'sqr-btn',
            onClick: () => { if (typeof onBack === 'function') onBack(); },
          }, tr('back'))),
        h('div', { className: 'sqr-meta' },
          h('span', null, tr('count', { count: String(filtered.length) })),
          copyFailed ? h('span', { className: 'sqr-status', 'data-kind': 'err' }, tr('copyFailed')) : null,
          copied !== null ? h('span', { className: 'sqr-status', 'data-kind': 'ok' }, tr('copied', { name: copied })) : null),
        body,
        h('textarea', { ref: hiddenField, className: 'sqr-sr', 'aria-hidden': 'true', tabIndex: -1, readOnly: true }));
    }

    return {
      inject: ['slots', 'locale', 'layout'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: zh, en: en }), 'skills quick reference: dictionaries');
        const t = ctx.locale.bind(NS);

        /* Leave the global page only when this plugin still owns the selection. */
        ctx.effect(() => () => {
          try {
            const info = ctx.layout.panelInfo.getSnapshot();
            if (info.activePanelId === PANEL_ID) ctx.layout.selectPanel(null);
          } catch (_error) { /* layout already torn down */ }
        }, 'skills quick reference: release owned panel');

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          inject: () => ({
            onBack: () => ctx.layout.selectPanel(null),
          }),
        }, SkillsPage));

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 10,
          locale: NS,
          label: () => t('panel'),
        }, SkillsIcon));
      },
    };
  },
});
