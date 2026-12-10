// dsh-all-transfer — Web (client) half.
/**
 * All Transfer panel: back up ALL installed plugins (including self-created
 * local ones), free-model data and account secrets into a private GitHub repo,
 * and restore them on another machine. Thin HTTP client over /all-transfer/api/*.
 * Only `react` is required; no host internals are touched.
 */
try {
  window.__ModuleLoader__.load({
    id: 'dsh-all-transfer',
    factory(require) {
      const React = require('react')
      const h = React.createElement
      const { useState, useEffect, useCallback } = React

      const NS = 'dsh-all-transfer'
      const API_BASE = '/all-transfer/api/'
      const TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=repo&description=DSH%20All%20Transfer'

      const ZH = {
        nav: '全量迁移',
        title: '全量迁移',
        subtitle: '把全部插件、免费模型数据与账号密钥打包到私有 GitHub 仓库，换机一键取回。',
        refresh: '刷新',
        refreshBusy: '刷新中…',
        loading: '加载中…',
        loadFailed: '加载失败',
        save: '保存',
        saving: '保存中…',
        repo: '仓库',
        branch: '分支',
        token: 'GitHub Token',
        tokenHint: 'classic token，勾选 repo；只保存在本机，不回显',
        tokenSet: '已保存',
        tokenUnset: '未设置',
        openToken: '去 GitHub 生成 Token',
        autoRepo: '自动创建私有仓库',
        autoBusy: '创建中…',
        status: '状态',
        statusValid: '有效（私有）',
        statusInvalid: '无效',
        lastPush: '最近推送',
        never: '从未同步',
        plugins: '插件',
        dataFiles: '数据文件',
        secretFiles: '密钥文件',
        files: '文件总数',
        packages: '备份包',
        bytes: '体积',
        preview: '预览',
        previewBusy: '预览中…',
        previewTitle: '推送预览',
        push: '上传全部',
        pushBusy: '上传中…',
        pull: '下载到暂存目录',
        pullBusy: '下载中…',
        confirmPush: '确认上传',
        cancel: '取消',
        warnings: '警告',
        pluginList: '插件清单',
        skippedBuiltins: '随 DSH 应用安装、无需同步',
        securityTitle: '安全提示',
        securityBody: '此插件会把 API 密钥等敏感文件一并上传到你的私有仓库。请确保仓库设为 Private，且家里电脑可信。U 盘明文备份用完请删除。',
        restoreHint: '下载只会解包到 ~/.dsh/all-transfer-restored，不会覆盖现有插件；请按说明手动归还。',
        success: '完成',
        failed: '失败',
        detail: '详情',
        hide: '收起',
        selTitle: '上传范围（可选）',
        selPlugins: '插件',
        selData: '数据文件',
        selSecrets: '密钥文件',
        selectAll: '全选',
        selectNone: '全不选',
        selEmpty: '暂无可选插件',
        selHint: '只打勾要上传的内容；未勾选的不打包。上传会增量对比，未变化的备份包自动跳过。',
        saveSel: '保存勾选',
        saveSelBusy: '保存中…',
        pullScopeTitle: '下载范围（可选）',
        fetchRemote: '读取远端清单',
        fetchRemoteBusy: '读取中…',
        pullHint: '打勾要下载到暂存目录的内容；下载只解包，不覆盖现有插件。',
        pullAll: '下载全部',
        pullChecked: '下载勾选',
        pullBusy2: '下载中…',
        pullLegacy: '远端为旧版格式，无分组信息，只能整包下载',
        pullEmpty: '远端暂无可用选择',
        pullPreviewTitle: '远端内容',
        pullPacks: '备份包',
        pullBackupAt: '备份时间',
        histTitle: '最近操作',
        histEmpty: '暂无操作记录',
        histUp: '上传',
        histDown: '下载',
      }
      const EN = {
        nav: 'All Transfer',
        title: 'All Transfer',
        subtitle: 'Back up all plugins, free-model data and account secrets to a private GitHub repo, restore on another machine.',
        refresh: 'Refresh',
        refreshBusy: 'Refreshing…',
        loading: 'Loading…',
        loadFailed: 'Load failed',
        save: 'Save',
        saving: 'Saving…',
        repo: 'Repository',
        branch: 'Branch',
        token: 'GitHub Token',
        tokenHint: 'classic token with repo scope; stored locally, never echoed',
        tokenSet: 'Saved',
        tokenUnset: 'Not set',
        openToken: 'Create Token on GitHub',
        autoRepo: 'Create private repo',
        autoBusy: 'Creating…',
        status: 'Status',
        statusValid: 'Valid (private)',
        statusInvalid: 'Invalid',
        lastPush: 'Last push',
        never: 'Never synced',
        plugins: 'Plugins',
        dataFiles: 'Data files',
        secretFiles: 'Secret files',
        files: 'Total files',
        packages: 'Backup packs',
        bytes: 'Size',
        preview: 'Preview',
        previewBusy: 'Previewing…',
        previewTitle: 'Push preview',
        push: 'Upload all',
        pushBusy: 'Uploading…',
        pull: 'Download to staging',
        pullBusy: 'Downloading…',
        confirmPush: 'Confirm upload',
        cancel: 'Cancel',
        warnings: 'Warnings',
        pluginList: 'Plugin list',
        skippedBuiltins: 'Bundled with DSH (no sync needed)',
        securityTitle: 'Security',
        securityBody: 'This plugin uploads API keys and other secrets to your private repo. Keep the repo Private and trust the target machine. Delete any plaintext USB backup after use.',
        restoreHint: 'Download only unpacks to ~/.dsh/all-transfer-restored and will not overwrite existing plugins; restore manually per the guide.',
        success: 'Done',
        failed: 'Failed',
        detail: 'Details',
        hide: 'Hide',
        selTitle: 'Upload scope (optional)',
        selPlugins: 'Plugins',
        selData: 'Data files',
        selSecrets: 'Secret files',
        selectAll: 'Select all',
        selectNone: 'Select none',
        selEmpty: 'No selectable plugins',
        selHint: 'Check what to upload; unchecked are not packed. Upload is incremental and skips unchanged packs.',
        saveSel: 'Save selection',
        saveSelBusy: 'Saving…',
        pullScopeTitle: 'Download scope (optional)',
        fetchRemote: 'Fetch remote list',
        fetchRemoteBusy: 'Loading…',
        pullHint: 'Check what to download to staging; download only unpacks, never overwrites.',
        pullAll: 'Download all',
        pullChecked: 'Download checked',
        pullBusy2: 'Downloading…',
        pullLegacy: 'Remote is old format without group info; can only download all',
        pullEmpty: 'Nothing available on remote',
        pullPreviewTitle: 'Remote contents',
        pullPacks: 'Packs',
        pullBackupAt: 'Backup time',
        histTitle: 'Recent activity',
        histEmpty: 'No activity yet',
        histUp: 'Upload',
        histDown: 'Download',
      }

      function activeLang(locale) {
        try {
          if (locale && typeof locale.language === 'string') return locale.language
        } catch (error) { /* ignore */ }
        try {
          if (typeof navigator !== 'undefined' && navigator.language) return String(navigator.language)
        } catch (error) { /* ignore */ }
        return 'zh'
      }
      function interpolate(text, params) {
        if (!params) return text
        return String(text).replace(/\{(\w+)\}/g, (_m, k) => (k in params ? String(params[k]) : `{${k}}`))
      }
      function makeT(locale) {
        return function translate(key, params) {
          const table = activeLang(locale).toLowerCase().indexOf('en') === 0 ? EN : ZH
          let value = table[key]
          if (value === undefined) value = ZH[key]
          if (value === undefined) value = key
          return interpolate(value, params)
        }
      }
      function registerDictionary(locale) {
        if (!locale || typeof locale.register !== 'function') return
        try { locale.register(NS, { zh: ZH, en: EN }); return } catch (error) { /* next */ }
        try { locale.register(NS, 'zh', ZH); locale.register(NS, 'en', EN) } catch (error) { /* optional */ }
      }
      const fallbackT = makeT(null)
      function pickT(injected) {
        if (typeof injected === 'function') {
          let sample = null
          try { sample = injected('nav') } catch (error) { sample = null }
          if (typeof sample === 'string' && sample && sample !== 'nav') {
            return (key, params) => interpolate(injected(key), params)
          }
        }
        return fallbackT
      }

      const CSS = `
.at-root{box-sizing:border-box;height:100%;overflow:auto;padding:20px 22px 48px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:13.5px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,"PingFang SC","Microsoft YaHei",sans-serif}
.at-root *{box-sizing:border-box}
.at-shell{max-width:960px;margin:0 auto;display:flex;flex-direction:column;gap:14px}
.at-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}
.at-brand{display:flex;align-items:center;gap:11px}
.at-mark{flex:none;width:38px;height:38px;border-radius:10px;display:flex;align-items:center;justify-content:center;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-brand-primary)}
.at-h1{margin:0;font-size:17px;font-weight:650}
.at-sub{margin:1px 0 0;font-size:12px;color:var(--dsw-alias-label-secondary)}
.at-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;padding:0 12px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;cursor:pointer;white-space:nowrap;text-decoration:none}
.at-btn:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
.at-btn:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-alias-brand-primary)}
.at-btn:disabled{opacity:.5;cursor:not-allowed}
.at-btn[data-primary="1"]{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
.at-btn[data-danger="1"]{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
.at-btn[data-small="1"]{height:24px;padding:0 8px;font-size:11.5px}
.at-card{border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);padding:14px 16px 16px;display:flex;flex-direction:column;gap:10px}
.at-card-title{margin:0;font-size:13px;font-weight:650}
.at-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px;align-items:start}
.at-row{display:flex;align-items:baseline;gap:10px;padding:5px 0;border-bottom:1px dashed var(--dsw-alias-border-l2)}
.at-row:last-child{border-bottom:0}
.at-row-k{flex:none;width:96px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.at-row-v{flex:1 1 auto;min-width:0;font-size:12.5px;word-break:break-word}
.at-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.at-muted{color:var(--dsw-alias-label-secondary)}
.at-chip{display:inline-flex;align-items:center;gap:4px;padding:1px 7px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);font-size:11px}
.at-chip[data-tone="success"]{border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-state-success-primary)}
.at-chip[data-tone="warn"]{border-color:var(--dsw-alias-state-warn-primary);color:var(--dsw-alias-state-warn-primary)}
.at-label{font-size:12px;color:var(--dsw-alias-label-secondary)}
.at-input{width:100%;height:32px;padding:0 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;outline:none}
.at-input:focus{border-color:var(--dsw-alias-brand-primary)}
.at-hint{font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
.at-warn{border:1px solid var(--dsw-alias-state-warn-primary);border-radius:9px;padding:8px 10px;font-size:12px;line-height:1.5;color:var(--dsw-alias-state-warn-primary)}
.at-sec{border:1px solid var(--dsw-alias-state-error-primary);border-radius:9px;padding:9px 11px;font-size:12px;line-height:1.55;color:var(--dsw-alias-state-error-primary)}
.at-banner{padding:9px 11px;border-radius:9px;border:1px solid var(--dsw-alias-border-l1);font-size:12.5px}
.at-banner[data-tone="error"]{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
.at-banner[data-tone="success"]{border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-state-success-primary)}
.at-empty{padding:18px 10px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:12.5px}
.at-loading{padding:28px 10px;text-align:center;color:var(--dsw-alias-label-secondary)}
.at-sel-group{display:flex;flex-wrap:wrap;gap:8px;max-height:260px;overflow:auto;padding:4px 2px}
.at-check{display:inline-flex;align-items:center;gap:6px;padding:4px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);font-size:12px;cursor:pointer;user-select:none}
.at-check input{accent-color:var(--dsw-alias-brand-primary);width:14px;height:14px;margin:0;cursor:pointer}
.at-check:hover{border-color:var(--dsw-alias-brand-primary)}
.at-check[data-on="1"]{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary)}
.at-sel-switch{display:flex;align-items:center;gap:8px;margin:2px 0}
.at-sel-btns{display:flex;gap:8px;flex-wrap:wrap}
`

      let styleInjected = false
      function ensureStyles() {
        if (styleInjected) return
        styleInjected = true
        const el = document.createElement('style')
        el.setAttribute('data-at-style', NS)
        el.textContent = CSS
        document.head.appendChild(el)
      }

      function Icon({ size } = {}) {
        const s = size || 18
        return h('svg', { width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': true },
          h('path', { d: 'M4 7h16M4 12h10M4 17h16' }),
          h('circle', { cx: 18, cy: 12, r: 2.4 }),
        )
      }

      function asText(v) { return v == null ? '' : String(v) }

      function formatBytes(n) {
        const v = Number(n) || 0
        if (v < 1024) return v + ' B'
        if (v < 1024 * 1024) return (v / 1024).toFixed(1) + ' KB'
        if (v < 1024 * 1024 * 1024) return (v / (1024 * 1024)).toFixed(1) + ' MB'
        return (v / (1024 * 1024 * 1024)).toFixed(2) + ' GB'
      }

      function makeApiError(code, message) {
        const error = new Error(message)
        error.code = code || 'request-failed'
        return error
      }

      async function api(path, options, t) {
        const opts = options || {}
        const init = { method: opts.method || 'GET' }
        if (opts.body !== undefined) {
          init.headers = { 'content-type': 'application/json' }
          init.body = JSON.stringify(opts.body)
        }
        let response
        try {
          response = await fetch(API_BASE + String(path).replace(/^\//, ''), init)
        } catch (networkError) {
          throw makeApiError('network-error', t('loadFailed'))
        }
        let payload = null
        try { payload = await response.json() } catch (parseError) { payload = null }
        if (!payload || typeof payload !== 'object') {
          if (response.status === 401 || response.status === 403) throw makeApiError('unauthorized', asText(payload && payload.error && payload.error.message) || t('failed'))
          throw makeApiError('bad-response', t('loadFailed'))
        }
        if (payload.ok !== true) {
          const detail = payload.error && typeof payload.error === 'object' ? payload.error : {}
          throw makeApiError(asText(detail.code) || 'http-' + response.status, asText(detail.message) || t('failed'))
        }
        return payload.result
      }

      function Row({ label, children }) {
        return h('div', { className: 'at-row' },
          h('span', { className: 'at-row-k' }, label),
          h('span', { className: 'at-row-v' }, children),
        )
      }

      function StatusCard({ data, t, onRefresh, busy }) {
        const s = data || {}
        const state = s.state || {}
        const repoInfo = s.repoInfo || {}
        const last = state.lastPush
        return h('section', { className: 'at-card' },
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
            h('h3', { className: 'at-card-title' }, t('status')),
            h('button', { className: 'at-btn', type: 'button', onClick: onRefresh, disabled: busy, 'data-small': '1' }, busy ? t('refreshBusy') : t('refresh')),
          ),
          h(Row, { label: t('repo') }, h('span', { className: 'at-mono' }, state.repo || t('never'))),
          h(Row, { label: t('branch') }, h('span', { className: 'at-mono' }, state.branch || 'main')),
          h(Row, { label: t('token') }, h('span', { className: 'at-chip', 'data-tone': s.hasToken ? 'success' : 'warn' }, s.hasToken ? t('tokenSet') : t('tokenUnset'))),
          h(Row, { label: t('status') }, h('span', { className: 'at-chip', 'data-tone': repoInfo.valid ? 'success' : 'warn' }, repoInfo.valid ? t('statusValid') : t('statusInvalid'))),
          h(Row, { label: t('lastPush') }, last ? `${last.at} · ${last.summary?.plugins ?? 0} ${t('plugins')}` : t('never')),
        )
      }

      function SetupCard({ data, t, onSaved }) {
        const [repo, setRepo] = useState('')
        const [branch, setBranch] = useState('main')
        const [token, setToken] = useState('')
        const [busy, setBusy] = useState(false)
        const [autoBusy, setAutoBusy] = useState(false)
        const [error, setError] = useState(null)

        useEffect(() => {
          const s = data || {}
          setRepo(s.state?.repo || '')
          setBranch(s.state?.branch || 'main')
        }, [data])

        const save = useCallback(async () => {
          setBusy(true); setError(null)
          try {
            const body = { repo, branch }
            if (token.trim()) body.token = token.trim()
            await api('setup', { method: 'POST', body }, t)
            setToken('')
            onSaved()
          } catch (e) { setError(e.message) } finally { setBusy(false) }
        }, [repo, branch, token, t, onSaved])

        const auto = useCallback(async () => {
          setAutoBusy(true); setError(null)
          try {
            if (token.trim()) await api('setup', { method: 'POST', body: { token: token.trim() } }, t)
            const r = await api('repo/auto', { method: 'POST', body: {} }, t)
            setRepo(r.repo || '')
            setToken('')
            onSaved()
          } catch (e) { setError(e.message) } finally { setAutoBusy(false) }
        }, [token, t, onSaved])

        return h('section', { className: 'at-card' },
          h('h3', { className: 'at-card-title' }, t('save')),
          h('label', { className: 'at-label' }, t('repo')),
          h('input', { className: 'at-input at-mono', value: repo, onChange: (e) => setRepo(e.target.value), placeholder: 'owner/repo' }),
          h('label', { className: 'at-label' }, t('branch')),
          h('input', { className: 'at-input at-mono', value: branch, onChange: (e) => setBranch(e.target.value) }),
          h('label', { className: 'at-label' }, t('token')),
          h('input', { className: 'at-input', type: 'password', value: token, onChange: (e) => setToken(e.target.value), placeholder: 'ghp_…' }),
          h('div', { className: 'at-hint' }, t('tokenHint')),
          h('a', { className: 'at-btn', 'data-small': '1', href: TOKEN_URL, target: '_blank', rel: 'noopener noreferrer' }, t('openToken')),
          error && h('div', { className: 'at-banner', 'data-tone': 'error' }, error),
          h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
            h('button', { className: 'at-btn', 'data-primary': '1', type: 'button', onClick: save, disabled: busy }, busy ? t('saving') : t('save')),
            h('button', { className: 'at-btn', type: 'button', onClick: auto, disabled: autoBusy }, autoBusy ? t('autoBusy') : t('autoRepo')),
          ),
        )
      }

      function SyncCard({ t, onResult, selection, include, onIncludeChange }) {
        const [preview, setPreview] = useState(null)
        const [busy, setBusy] = useState(null)
        const [error, setError] = useState(null)
        const [savingSel, setSavingSel] = useState(false)

        const selPlugins = selection?.plugins || []
        const incPlugins = include && include.plugins ? new Set(include.plugins) : null
        const incData = include ? include.data !== false : true
        const incSecrets = include ? include.secrets !== false : true

        const togglePlugin = useCallback((name) => {
          onIncludeChange((prev) => {
            // prev 为空/null 表示"全量"（plugins:null），此时取消勾选要从完整清单开始
            const prevList = prev && prev.plugins ? [...prev.plugins] : null
            const cur = prevList !== null ? prevList : [...selPlugins]
            let next
            if (cur.includes(name)) next = cur.filter((n) => n !== name)
            else next = [...cur, name]
            return {
              plugins: next,
              data: prev ? prev.data !== false : true,
              secrets: prev ? prev.secrets !== false : true,
            }
          })
        }, [onIncludeChange, selPlugins])

        const toggleAll = useCallback((on) => {
          onIncludeChange((prev) => {
            const data = prev ? prev.data !== false : true
            const secrets = prev ? prev.secrets !== false : true
            return { plugins: on ? [...selPlugins] : [], data, secrets }
          })
        }, [onIncludeChange, selPlugins])

        const toggleData = useCallback(() => {
          onIncludeChange((prev) => ({
            plugins: prev && prev.plugins ? [...prev.plugins] : null,
            data: !(prev && prev.data !== false),
            secrets: !!(prev && prev.secrets !== false),
          }))
        }, [onIncludeChange])

        const toggleSecrets = useCallback(() => {
          onIncludeChange((prev) => ({
            plugins: prev && prev.plugins ? [...prev.plugins] : null,
            data: !!(prev && prev.data !== false),
            secrets: !(prev && prev.secrets !== false),
          }))
        }, [onIncludeChange])

        const doPreview = useCallback(async () => {
          setBusy('preview'); setError(null); setPreview(null)
          const inc = include && (include.plugins || include.data === false || include.secrets === false) ? include : undefined
          try { setPreview(await api('preview' + (inc ? '?include=' + encodeURIComponent(JSON.stringify(inc)) : ''), {}, t)) }
          catch (e) { setError(e.message) } finally { setBusy(null) }
        }, [t, include])

        const doPush = useCallback(async () => {
          if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
            if (!window.confirm(t('securityBody') + '\n\n' + t('confirmPush') + '?')) return
          }
          setBusy('push'); setError(null)
          try {
            const inc = include && (include.plugins || include.data === false || include.secrets === false) ? include : undefined
            const r = await api('push', { method: 'POST', body: inc ? { include: inc } : {} }, t)
            setPreview(null)
            onResult(t('success') + ': ' + (r.commitSha || ''))
          } catch (e) { setError(e.message) } finally { setBusy(null) }
        }, [t, onResult, include])

        const doPull = useCallback(async () => {
          setBusy('pull'); setError(null)
          try {
            const r = await api('pull', { method: 'POST', body: {} }, t)
            onResult(t('success') + ': ' + r.filesWritten + ' → ' + r.restoreDir)
          } catch (e) { setError(e.message) } finally { setBusy(null) }
        }, [t, onResult])

        const doSaveSel = useCallback(async () => {
          setSavingSel(true); setError(null)
          try {
            // null 全量用 { include: false } 表达清除；否则传 { include: {...} }
            const hasSel = include && (include.plugins || include.data === false || include.secrets === false)
            const body = hasSel ? { include: include } : { include: false }
            await api('setup', { method: 'POST', body }, t)
            onResult(t('saveSel') + (hasSel ? ' ✓' : '（全量）✓'))
          } catch (e) { setError(e.message) } finally { setSavingSel(false) }
        }, [t, onResult, include])

        return h('section', { className: 'at-card' },
          h('h3', { className: 'at-card-title' }, t('selTitle')),
          h('div', { className: 'at-hint' }, t('selHint')),
          h('div', { className: 'at-sel-switch' },
            h('label', { className: 'at-check' },
              h('input', { type: 'checkbox', checked: !!incData, onChange: toggleData }),
              t('selData'),
            ),
            h('label', { className: 'at-check' },
              h('input', { type: 'checkbox', checked: !!incSecrets, onChange: toggleSecrets }),
              t('selSecrets'),
            ),
          ),
          selPlugins.length > 0
            ? h('div', { className: 'at-sel-btns' },
                h('button', { className: 'at-btn', 'data-small': '1', type: 'button', onClick: () => toggleAll(true), disabled: !!busy }, t('selectAll')),
                h('button', { className: 'at-btn', 'data-small': '1', type: 'button', onClick: () => toggleAll(false), disabled: !!busy }, t('selectNone')),
              )
            : h('div', { className: 'at-hint' }, t('selEmpty')),
          selPlugins.length > 0 && h('div', { className: 'at-sel-group' },
            selPlugins.map((name) =>
              h('label', { key: name, className: 'at-check', 'data-on': (incPlugins ? incPlugins.has(name) : true) ? '1' : '0' },
                h('input', { type: 'checkbox', checked: incPlugins ? incPlugins.has(name) : true, onChange: () => togglePlugin(name) }),
                name,
              ),
            ),
          ),
          h('div', { className: 'at-sel-btns' },
            h('button', { className: 'at-btn', type: 'button', onClick: doSaveSel, disabled: !!busy || savingSel }, savingSel ? t('saveSelBusy') : t('saveSel')),
          ),
          h('div', { className: 'at-sel-btns' },
            h('button', { className: 'at-btn', type: 'button', onClick: doPreview, disabled: !!busy }, busy === 'preview' ? t('previewBusy') : t('preview')),
            h('button', { className: 'at-btn', 'data-primary': '1', type: 'button', onClick: doPush, disabled: !!busy }, busy === 'push' ? t('pushBusy') : t('push')),
            h('button', { className: 'at-btn', type: 'button', onClick: doPull, disabled: !!busy }, busy === 'pull' ? t('pullBusy') : t('pull')),
          ),
          error && h('div', { className: 'at-banner', 'data-tone': 'error' }, error),
          preview && h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
            h(Row, { label: t('plugins') }, preview.summary?.plugins ?? 0),
            h(Row, { label: t('dataFiles') }, preview.summary?.data ?? 0),
            h(Row, { label: t('secretFiles') }, preview.summary?.secrets ?? 0),
            h(Row, { label: t('files') }, preview.summary?.files ?? 0),
            h(Row, { label: t('packages') }, preview.packages?.length ?? 0),
            h(Row, { label: t('bytes') }, formatBytes(preview.summary?.bytes)),
            preview.pluginNames?.length > 0 && h('details', {},
              h('summary', { className: 'at-label' }, t('pluginList')),
              h('div', { className: 'at-hint' }, preview.pluginNames.join('、')),
            ),
            preview.skippedBuiltins?.length > 0 && h('details', {},
              h('summary', { className: 'at-label' }, t('skippedBuiltins')),
              h('div', { className: 'at-hint' }, preview.skippedBuiltins.join('、')),
            ),
            preview.warnings?.length > 0 && h('div', { className: 'at-warn' },
              t('warnings') + ': ' + preview.warnings.join('；')
            ),
          ),
        )
      }

      function PullScopeCard({ t, onResult }) {
        const [remote, setRemote] = useState(null)
        const [busy, setBusy] = useState(null)
        const [error, setError] = useState(null)
        const [checked, setChecked] = useState(null) // { plugins:Set|null, data:bool, secrets:bool }

        const fetchRemote = useCallback(async () => {
          setBusy('fetch'); setError(null)
          try {
            const r = await api('pull-preview', {}, t)
            setRemote(r)
            // 默认全选（plugins:null = 全选）
            setChecked((c) => c || { plugins: null, data: true, secrets: true })
          } catch (e) { setError(e.message) } finally { setBusy(null) }
        }, [t])

        const togglePlugin = useCallback((name) => {
          setChecked((prev) => {
            const pre = prev || { plugins: null, data: true, secrets: true }
            const lst = pre.plugins && pre.plugins.size ? [...pre.plugins] : [...(remote?.plugins || [])]
            const next = lst.includes(name) ? lst.filter((n) => n !== name) : [...lst, name]
            return { plugins: next, data: pre.data, secrets: pre.secrets }
          })
        }, [remote])

        const toggleAllPlugins = useCallback((on) => {
          setChecked((prev) => {
            const pre = prev || { plugins: null, data: true, secrets: true }
            return { plugins: on ? [...(remote?.plugins || [])] : [], data: pre.data, secrets: pre.secrets }
          })
        }, [remote])

        const toggleData = useCallback(() => {
          setChecked((prev) => {
            const pre = prev || { plugins: null, data: true, secrets: true }
            return { plugins: pre.plugins, data: !pre.data, secrets: pre.secrets }
          })
        }, [])

        const toggleSecrets = useCallback(() => {
          setChecked((prev) => {
            const pre = prev || { plugins: null, data: true, secrets: true }
            return { plugins: pre.plugins, data: pre.data, secrets: !pre.secrets }
          })
        }, [])

        const downAll = useCallback(async () => {
          setBusy('down'); setError(null)
          try {
            const r = await api('pull', { method: 'POST', body: {} }, t)
            onResult(t('success') + ': ' + r.filesWritten + ' → ' + r.restoreDir)
          } catch (e) { setError(e.message) } finally { setBusy(null) }
        }, [t, onResult])

        const downChecked = useCallback(async () => {
          setBusy('down'); setError(null)
          try {
            const inc = checked && (checked.plugins || checked.data === false || checked.secrets === false)
              ? { plugins: checked.plugins ? [...checked.plugins] : null, data: checked.data !== false, secrets: checked.secrets !== false } : undefined
            const r = await api('pull', { method: 'POST', body: inc ? { include: inc } : {} }, t)
            onResult(t('success') + ': ' + r.filesWritten + ' → ' + r.restoreDir)
          } catch (e) { setError(e.message) } finally { setBusy(null) }
        }, [t, onResult, checked])

        const incPlugins = checked && checked.plugins ? new Set(checked.plugins) : null
        const incData = checked ? checked.data !== false : true
        const incSecrets = checked ? checked.secrets !== false : true

        return h('section', { className: 'at-card' },
          h('h3', { className: 'at-card-title' }, t('pullScopeTitle')),
          h('div', { className: 'at-hint' }, t('pullHint')),
          !remote && h('div', { className: 'at-sel-btns' },
            h('button', { className: 'at-btn', type: 'button', onClick: fetchRemote, disabled: !!busy }, busy === 'fetch' ? t('fetchRemoteBusy') : t('fetchRemote')),
          ),
          remote && (
            remote.legacy
              ? h('div', { className: 'at-warn' }, t('pullLegacy'))
              : h('div', {},
                  h('div', { className: 'at-sel-switch' },
                    h('label', { className: 'at-check' },
                      h('input', { type: 'checkbox', checked: !!incData, onChange: toggleData, disabled: !remote.data }),
                      t('selData') + (remote.data ? '' : '（无）'),
                    ),
                    h('label', { className: 'at-check' },
                      h('input', { type: 'checkbox', checked: !!incSecrets, onChange: toggleSecrets, disabled: !remote.secrets }),
                      t('selSecrets') + (remote.secrets ? '' : '（无）'),
                    ),
                  ),
                  remote.plugins.length > 0
                    ? h('div', { className: 'at-sel-btns' },
                        h('button', { className: 'at-btn', 'data-small': '1', type: 'button', onClick: () => toggleAllPlugins(true), disabled: !!busy }, t('selectAll')),
                        h('button', { className: 'at-btn', 'data-small': '1', type: 'button', onClick: () => toggleAllPlugins(false), disabled: !!busy }, t('selectNone')),
                      )
                    : h('div', { className: 'at-hint' }, t('pullEmpty')),
                  remote.plugins.length > 0 && h('div', { className: 'at-sel-group' },
                    remote.plugins.map((name) =>
                      h('label', { key: name, className: 'at-check', 'data-on': (incPlugins ? incPlugins.has(name) : true) ? '1' : '0' },
                        h('input', { type: 'checkbox', checked: incPlugins ? incPlugins.has(name) : true, onChange: () => togglePlugin(name) }),
                        name,
                      ),
                    ),
                  ),
                  h('div', { className: 'at-sel-btns' },
                    h('button', { className: 'at-btn', 'data-primary': '1', type: 'button', onClick: downChecked, disabled: !!busy }, busy === 'down' ? t('pullBusy2') : t('pullChecked')),
                    h('button', { className: 'at-btn', type: 'button', onClick: downAll, disabled: !!busy }, t('pullAll')),
                  ),
                )
          ),
          error && h('div', { className: 'at-banner', 'data-tone': 'error' }, error),
          remote && !remote.legacy && h('div', { className: 'at-hint' },
            t('pullPacks') + ': ' + (remote.totalPackages ?? 0) + (remote.createdAt ? ' · ' + t('pullBackupAt') + ': ' + new Date(remote.createdAt).toLocaleString() : ''),
          ),
        )
      }

      function HistoryCard({ t, history }) {
        const hist = Array.isArray(history) ? history : []
        return h('section', { className: 'at-card' },
          h('h3', { className: 'at-card-title' }, t('histTitle')),
          hist.length === 0
            ? h('div', { className: 'at-hint' }, t('histEmpty'))
            : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
                hist.slice(0, 10).map((rec, i) => {
                  const at = rec.at ? new Date(rec.at).toLocaleString('zh-CN', { hour12: false }) : ''
                  const dir = rec.dir === 'push' ? t('histUp') : rec.dir === 'pull' ? t('histDown') : (rec.dir || '?')
                  const scope = rec.scope ? ` · ${rec.scope}` : ''
                  const device = rec.device ? ` · ${rec.device}` : ''
                  return h('div', { key: i, className: 'at-row' },
                    h('span', { className: 'at-row-k', style: { width: 120 } }, at),
                    h('span', { className: 'at-row-v' }, `${dir}${scope}${device} · ${rec.detail || ''}`),
                  )
                }),
              ),
        )
      }

      function Panel(props) {
        const t = pickT(props.t)
        const [data, setData] = useState(null)
        const [error, setError] = useState(null)
        const [busy, setBusy] = useState(false)
        const [toast, setToast] = useState(null)
        const [include, setInclude] = useState(null)

        const load = useCallback(async () => {
          setBusy(true); setError(null)
          try { setData(await api('status', {}, t)) }
          catch (e) { setError(e.message) } finally { setBusy(false) }
        }, [t])

        useEffect(() => { void load() }, [load])

        // 初始化 include：来自面板 state.json 里持久化的勾选（plugins 为数组），否则 null=全量
        useEffect(() => {
          const saved = data && data.state && data.state.include
          if (saved && saved !== true && saved !== false) {
            setInclude(prev => prev ? prev : ({
              plugins: Array.isArray(saved.plugins) ? saved.plugins : null,
              data: saved.data !== false,
              secrets: saved.secrets !== false,
            }))
          }
        }, [data])

        const onResult = useCallback((msg) => {
          setToast(msg)
          setTimeout(() => setToast(null), 6000)
          void load()
        }, [load])

        return h('div', { className: 'at-root' },
          h('div', { className: 'at-shell' },
            h('div', { className: 'at-head' },
              h('div', { className: 'at-brand' },
                h('span', { className: 'at-mark' }, h(Icon)),
                h('div', {}, h('h1', { className: 'at-h1' }, t('title')), h('p', { className: 'at-sub' }, t('subtitle'))),
              ),
            ),
            toast && h('div', { className: 'at-banner', 'data-tone': 'success' }, toast),
            error && h('div', { className: 'at-banner', 'data-tone': 'error' }, error),
            h('div', { className: 'at-grid' },
              h(StatusCard, { data, t, onRefresh: load, busy }),
              h(SetupCard, { data, t, onSaved: load }),
            ),
            h(SyncCard, { t, onResult, selection: data && data.selection, include, onIncludeChange: setInclude }),
            h(PullScopeCard, { t, onResult }),
            h(HistoryCard, { t, history: data && data.history }),
            h('div', { className: 'at-sec' }, h('strong', {}, t('securityTitle') + '：'), t('securityBody')),
            h('div', { className: 'at-hint' }, t('restoreHint')),
          ),
        )
      }

      const BoundaryBase = (React && React.Component) || class {
        constructor(props) { this.props = props || {} }
        setState(next) {
          this.state = Object.assign({}, this.state, typeof next === 'function' ? next(this.state, this.props) : next)
        }
      }
      class PanelBoundary extends BoundaryBase {
        constructor(props) {
          super(props)
          this.state = { error: null }
        }
        static getDerivedStateFromError(error) {
          return { error: (error && error.message) || String(error) }
        }
        render() {
          if (this.state.error) {
            const tt = this.props.t || fallbackT
            return h('div', { className: 'at-root' }, h('div', { className: 'at-banner', 'data-tone': 'error' }, tt('failed') + ': ' + this.state.error))
          }
          return this.props.children
        }
      }

      return {
        inject: ['slots', 'locale'],
        dictionaries: { zh: ZH, en: EN },
        apply(ctx) {
          if (typeof ctx.effect === 'function') ctx.effect(() => ensureStyles(), 'dsh-all-transfer: styles')
          let locale = null
          try { locale = ctx.locale ?? null } catch (error) { locale = null }
          if (locale) registerDictionary(locale)
          const t = makeT(locale)

          ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
            name: 'sidebar.panellist',
            id: 'all-transfer',
            order: 31,
            label: () => t('nav'),
            locale: NS,
            inject: () => ({ t }),
          }, Icon))

          ctx.slots.inject('main', () => ctx.slots.register({
            name: 'main',
            key: 'all-transfer',
            locale: NS,
            inject: () => ({ t }),
          }, (p) => h(PanelBoundary, { t: p.t }, h(Panel, p))))
        },
      }
    },
  })
} catch (error) {
  if (!/duplicate factory registration/i.test(String((error && error.message) || error))) throw error
}
