/**
 * email-blaster — 可视化操作台（客户端半边）。
 *
 * 面板调 Host 侧同源 HTTP 路由 /email-blaster-api，Host 侧把它直接接到插件自己的
 * 工具实现上，所以面板和会话里调用工具走的是同一套代码路径。
 */
window.__ModuleLoader__.load({
  id: '@local/email-blaster',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useMemo, useRef, useState } = React;

    const NS = 'email-blaster';
    const PANEL_ID = 'email-blaster';

    const ZH = {
      panel: '邮件群发',
      overview: '概览',
      accounts: '发送账号',
      recipients: '收件名单',
      macros: '宏素材',
      macroLib: '宏库',
      fields: '字段设置',
      editor: '邮件编辑',
      templates: '邮件模板',
      send: '发送队列',
      custom: '逐封定制',
      batches: '发送批次',
      records: '记录与回收',
      settings: '发送设置',
      domain: '域名限流',
      health: '账号健康',
      address: '地址体检',
      logs: '发送日志',
      trends: '发送趋势',
    };
    const EN = {
      panel: 'Email Blaster',
      overview: 'Overview',
      accounts: 'Accounts',
      recipients: 'Recipients',
      macros: 'Macros',
      macroLib: 'Macro Library',
      editor: 'Compose',
      templates: 'Templates',
      send: 'Queue',
      custom: 'Custom',
      batches: 'Batches',
      records: 'Records',
      settings: 'Settings',
      domain: 'Domain Limits',
      health: 'Account Health',
      address: 'Address Check',
      logs: 'Send Log',
      trends: 'Trends',
    };

    // ---------------------------------------------------------------- 传输层
    function dirBase(baseUrl) {
      try {
        const url = new URL(baseUrl || 'http://localhost/', 'http://localhost/');
        url.search = '';
        url.hash = '';
        if (!url.pathname.endsWith('/')) url.pathname += '/';
        return url.href;
      } catch {
        return 'http://localhost/';
      }
    }

    function apiUrl(method) {
      return new URL('email-blaster-api?method=' + encodeURIComponent(method), dirBase(document.baseURI));
    }

    async function api(method, payload) {
      const res = await fetch(apiUrl(method), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload || {}),
        credentials: 'same-origin',
      });
      const text = await res.text();
      let data;
      try { data = text ? JSON.parse(text) : {}; } catch { data = { ok: false, error: text.slice(0, 200) }; }
      if (!res.ok && data && data.ok === undefined) return { ok: false, error: data.error || ('HTTP ' + res.status) };
      return data;
    }

    // ---------------------------------------------------------------- 样式
    const CSS = `
.eb-root{height:100%;min-height:0;display:flex;flex-direction:column;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.5}
.eb-top{display:flex;align-items:center;gap:10px;padding:10px 16px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);flex:none}
.eb-title{display:flex;align-items:center;gap:8px;font-weight:600;font-size:14px}
.eb-ver{font-weight:400;font-size:11px;color:var(--dsw-alias-label-secondary);border:1px solid var(--dsw-alias-border-l2);border-radius:999px;padding:0 7px}
.eb-top-sp{flex:1}
.eb-body{flex:1;min-height:0;display:flex}
.eb-nav{width:136px;flex:none;border-right:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);padding:8px;display:flex;flex-direction:column;gap:2px}
.eb-nav-item{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;border-radius:8px;border:none;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;text-align:left;cursor:pointer}
.eb-nav-item:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.eb-nav-item[data-active="true"]{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-brand-primary);font-weight:600}
.eb-nav-count{font-size:10px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.eb-main{flex:1;min-width:0;overflow:auto;padding:14px 18px 48px}
.eb-grid{display:grid;gap:12px}
.eb-kpis{grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}
.eb-card{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:10px;overflow:hidden}
.eb-card-h{display:flex;align-items:center;gap:8px;padding:9px 12px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2)}
.eb-card-h h3{margin:0;font-size:12.5px;font-weight:600}
.eb-card-r{margin-left:auto;display:flex;align-items:center;gap:6px}
.eb-card-b{padding:12px}
.eb-stat{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:10px 12px}
.eb-stat-l{font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.eb-stat-v{font-size:21px;font-weight:650;font-variant-numeric:tabular-nums;letter-spacing:-0.02em}
.eb-stat-h{font-size:11px;color:var(--dsw-alias-label-secondary)}
.eb-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;padding:5px 11px;border-radius:7px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}
.eb-btn:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
.eb-btn:disabled{opacity:.45;cursor:not-allowed}
.eb-btn-primary{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:#fff}
.eb-btn-primary:hover:not(:disabled){color:#fff;filter:brightness(1.06)}
.eb-btn-danger:hover:not(:disabled){border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
.eb-btn-sm{padding:2px 8px;font-size:11.5px;border-radius:6px}
.eb-input,.eb-select,.eb-area{width:100%;box-sizing:border-box;padding:5px 8px;border-radius:7px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px}
.eb-input:focus,.eb-select:focus,.eb-area:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}
.eb-area{min-height:96px;resize:vertical;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;line-height:1.55}
.eb-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.eb-field{display:flex;flex-direction:column;gap:3px;min-width:120px}
.eb-field>span{font-size:11px;color:var(--dsw-alias-label-secondary)}
.eb-hint{font-size:11px;color:var(--dsw-alias-label-secondary)}
.eb-table{width:100%;border-collapse:collapse;font-size:12px}
.eb-table th{text-align:left;font-weight:600;font-size:11px;color:var(--dsw-alias-label-secondary);padding:6px 8px;border-bottom:1px solid var(--dsw-alias-border-l1);white-space:nowrap}
.eb-table td{padding:6px 8px;border-bottom:1px solid var(--dsw-alias-border-l1);vertical-align:middle}
.eb-table tr:last-child td{border-bottom:none}
.eb-table tbody tr:hover{background:var(--dsw-alias-bg-layer-2)}
.eb-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px}
.eb-badge{display:inline-flex;align-items:center;gap:4px;padding:0 7px;border-radius:999px;font-size:11px;line-height:18px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary)}
.eb-badge-ok{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 40%,transparent)}
.eb-badge-warn{color:var(--dsw-alias-state-warn-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 40%,transparent)}
.eb-badge-err{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 40%,transparent)}
.eb-badge-run{color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 40%,transparent)}
.eb-notice{margin-bottom:10px;padding:7px 11px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);font-size:12px;white-space:pre-wrap}
.eb-notice-ok{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 45%,transparent);color:var(--dsw-alias-state-success-primary)}
.eb-notice-err{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,transparent);color:var(--dsw-alias-state-error-primary)}
.eb-bar{height:6px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);overflow:hidden;border:1px solid var(--dsw-alias-border-l1)}
.eb-bar-fill{height:100%;background:var(--dsw-alias-brand-primary);border-radius:999px;transition:width .3s ease}
.eb-list{display:flex;flex-direction:column;gap:6px}
.eb-li{display:flex;align-items:center;gap:8px;padding:6px 9px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);font-size:12px}
.eb-li-sp{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.eb-empty{padding:18px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:12px}
.eb-pre{margin:0;padding:9px 11px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);white-space:pre-wrap;word-break:break-word;font-size:12px;max-height:230px;overflow:auto}
.eb-split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px}
@media (max-width:980px){.eb-split{grid-template-columns:minmax(0,1fr)}}
.eb-icon{width:16px;height:16px;display:block}
.eb-tabs{display:flex;gap:2px;padding:0 10px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);flex:none}
.eb-ed{display:grid;grid-template-columns:190px minmax(0,1fr) minmax(0,0.92fr);gap:12px;align-items:start}
@media (max-width:1180px){.eb-ed{grid-template-columns:190px minmax(0,1fr)}.eb-ed-preview{grid-column:1/-1}}
@media (max-width:820px){.eb-ed{grid-template-columns:minmax(0,1fr)}}
.eb-ed-outer{display:flex;flex-direction:column;gap:10px;min-height:0}
.eb-sendbar{display:flex;flex-direction:column;gap:6px;padding:9px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1)}
.eb-sendbar-row{display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap}
.eb-groups{display:flex;gap:4px;flex-wrap:wrap;max-height:64px;overflow:auto;padding:2px 0}
.eb-group-chip,.eb-acct-chip{display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1);font-size:11.5px;cursor:pointer;white-space:nowrap;background:var(--dsw-alias-bg-layer-2)}
.eb-group-chip[data-on="true"],.eb-acct-chip[data-on="true"]{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 55%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent);color:var(--dsw-alias-state-success-primary)}
.eb-group-chip input,.eb-acct-chip input{margin:0;width:11px;height:11px;accent-color:var(--dsw-alias-state-success-primary)}
.eb-group-delete,.eb-group-del{opacity:.55;font-weight:600;padding:0 1px;margin-left:1px}
.eb-group-move{opacity:.55;font-weight:600;padding:0 1px;margin-left:1px}
.eb-group-move:hover{opacity:1;color:var(--dsw-alias-state-success-primary)}
.eb-group-del:hover{opacity:1;color:var(--dsw-alias-state-error-primary, #d33)}
.eb-group-new{opacity:.75;border-style:dashed}
.eb-group-new:hover{opacity:1}
.eb-movebar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:10px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2)}
.eb-accts{display:flex;gap:4px;flex-wrap:wrap;max-height:58px;overflow:auto;padding:2px 0}
.eb-wb-list{display:flex;flex-direction:column;gap:6px}
.eb-wb-item{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:7px 9px;background:var(--dsw-alias-bg-layer-1)}
.eb-wb-item[data-on="true"]{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 45%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 7%,transparent)}
.eb-wb-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px}
.eb-wb-name{font-size:14px;line-height:1.3}
.eb-group-edit{margin-left:4px;font-size:10.5px;opacity:.5;cursor:pointer}
.eb-group-edit:hover{opacity:1;color:var(--dsw-alias-state-success-primary)}
.eb-sendbar-res{display:flex;flex-direction:column;gap:5px;border-top:1px dashed var(--dsw-alias-border-l1);padding-top:6px}
.eb-sendbar-samples{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:6px}
.eb-sendbar-sample{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:6px 8px;background:var(--dsw-alias-bg-layer-2);min-width:0}
.eb-sendbar-subj{font-size:11.5px;font-weight:600;margin:2px 0 3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.eb-sendbar-text{margin:0;font-size:11px;line-height:1.5;max-height:96px;overflow:auto;white-space:pre-wrap;word-break:break-word;color:var(--dsw-alias-text-secondary)}
.eb-chip-bad{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 60%,transparent)!important;color:var(--dsw-alias-state-error-primary)!important;background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)!important}
.eb-ed-side{display:flex;flex-direction:column;gap:6px;min-width:0}
.eb-ed-item{display:flex;flex-direction:column;gap:2px;text-align:left;padding:7px 9px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);cursor:pointer;font:inherit;color:inherit;min-width:0}
.eb-ed-item:hover{border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}
.eb-ed-item[data-active="true"]{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2)}
.eb-ed-item b{font-size:12px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.eb-ed-item small{font-size:10.5px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.eb-ed-toolbar{display:flex;align-items:center;gap:2px;flex-wrap:wrap;padding:5px 6px;border:1px solid var(--dsw-alias-border-l1);border-bottom:none;border-radius:8px 8px 0 0;background:var(--dsw-alias-bg-layer-2)}
.eb-tool{min-width:25px;height:24px;padding:0 6px;border-radius:5px;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-primary);cursor:pointer;font-size:12px;line-height:1;display:inline-flex;align-items:center;justify-content:center}
.eb-tool:hover{background:var(--dsw-alias-bg-layer-3,var(--dsw-alias-bg-layer-2));border-color:var(--dsw-alias-border-l2)}
.eb-tool[data-strong="true"]{font-weight:700}
.eb-tool-sep{width:1px;height:16px;background:var(--dsw-alias-border-l2);margin:0 4px}
.eb-chips{display:flex;gap:4px;flex-wrap:wrap;align-items:center;padding:6px;border:1px solid var(--dsw-alias-border-l1);border-top:none;background:var(--dsw-alias-bg-layer-1)}
.eb-chips-label{font-size:10.5px;color:var(--dsw-alias-label-secondary);margin-right:2px}
.eb-chip-rep{display:inline-flex;align-items:center;padding:0 7px;border-radius:999px;font-size:11px;line-height:18px;border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 35%,transparent);color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,transparent);cursor:pointer;font:inherit}
.eb-chip-rep:hover{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent)}
.eb-chip-rep[data-kind="var"]{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 38%,transparent);color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 8%,transparent)}
.eb-ed-canvas{min-height:300px;padding:14px 16px;border:1px solid var(--dsw-alias-border-l1);border-radius:0 0 8px 8px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.72;outline:none;overflow:auto;max-height:540px}
.eb-ed-canvas:focus{border-color:var(--dsw-alias-brand-primary)}
.eb-ed-canvas p{margin:0 0 10px}
.eb-ed-canvas img{max-width:100%;height:auto;border-radius:6px}
.eb-ed-wrap{position:relative}
.eb-imgsize{position:absolute;border:1px solid #2f6fed;border-radius:2px;pointer-events:none;box-shadow:0 0 0 2px rgba(47,111,237,.14)}
.eb-imgsize-h{position:absolute;width:9px;height:9px;background:var(--dsw-alias-bg-base);border:1.5px solid #2f6fed;border-radius:2px;pointer-events:auto}
.eb-h-nw{left:-5px;top:-5px;cursor:nwse-resize}
.eb-h-n{left:50%;top:-5px;margin-left:-5px;cursor:ns-resize}
.eb-h-ne{right:-5px;top:-5px;cursor:nesw-resize}
.eb-h-e{right:-5px;top:50%;margin-top:-5px;cursor:ew-resize}
.eb-h-se{right:-5px;bottom:-5px;cursor:nwse-resize}
.eb-h-s{left:50%;bottom:-5px;margin-left:-5px;cursor:ns-resize}
.eb-h-sw{left:-5px;bottom:-5px;cursor:nesw-resize}
.eb-h-w{left:-5px;top:50%;margin-top:-5px;cursor:ew-resize}
.eb-dropmarker{position:absolute;left:0;right:0;height:2px;background:#2f6fed;pointer-events:none;box-shadow:0 0 0 1px rgba(47,111,237,.3)}
.eb-dropmarker::before{content:'';position:absolute;left:-3px;top:-3px;width:8px;height:8px;border-radius:50%;background:#2f6fed}
.eb-chip{display:inline-flex;align-items:center;padding:0 6px;margin:0 1px;border-radius:999px;font-size:11.5px;line-height:19px;font-weight:500;border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 40%,transparent);color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent);white-space:nowrap;user-select:none}
.eb-chip[data-kind="var"]{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 40%,transparent);color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent)}
.eb-chip[data-kind="named"]{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary, #d89614) 55%,transparent);color:var(--dsw-alias-state-warn-primary, #8a5a00);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary, #d89614) 14%,transparent);font-style:italic}
.eb-chip-rep[data-kind="named"]{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary, #d89614) 45%,transparent);color:var(--dsw-alias-state-warn-primary, #8a5a00)}
.eb-ed-preview{border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);overflow:hidden;min-width:0}
.eb-ed-preview-head{display:flex;align-items:center;gap:8px;padding:6px 10px;border-bottom:1px solid var(--dsw-alias-border-l1);font-size:12px}
.eb-ed-preview-subject{padding:8px 12px;border-bottom:1px dashed var(--dsw-alias-border-l1);font-size:12px;font-weight:600;background:var(--dsw-alias-bg-layer-2);word-break:break-word}
.eb-ed-preview-body{padding:14px 16px;background:#fff;color:#1a1a1a;font-size:13px;line-height:1.66;max-height:430px;overflow:auto;word-break:break-word}
.eb-ed-preview-body p{margin:0 0 10px}
.eb-mail-list{max-height:520px;overflow:auto;padding:8px 10px;display:flex;flex-direction:column;gap:8px}
.eb-mail-note{font-size:11px;color:var(--dsw-alias-label-secondary);padding:2px 0 4px}
.eb-mail-item{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:8px 10px;background:var(--dsw-alias-bg-layer-2)}
.eb-mail-head{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--dsw-alias-label-secondary)}
.eb-mail-idx{font-weight:700;color:var(--dsw-alias-label-primary)}
.eb-mail-to{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.eb-mail-group{opacity:.8}
.eb-mail-subj{font-weight:600;font-size:12px;margin:4px 0 6px;word-break:break-word}
.eb-mail-text{margin:0;font-size:11.5px;line-height:1.55;white-space:pre-wrap;word-break:break-word;color:var(--dsw-alias-label-primary);max-height:150px;overflow:auto}
.eb-ed-preview-body img{max-width:100%;height:auto}
.eb-ed-preview-body a{color:#1a5fd0}
.eb-ed-preview-text{margin:0;padding:12px 14px;max-height:430px;overflow:auto;white-space:pre-wrap;word-break:break-word;font-size:12px;line-height:1.6;background:var(--dsw-alias-bg-layer-2)}
.eb-ed-checks{padding:8px 12px;border-top:1px solid var(--dsw-alias-border-l1);display:flex;flex-direction:column;gap:3px;background:var(--dsw-alias-bg-layer-1)}
.eb-check{display:flex;gap:6px;align-items:baseline;font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.eb-check-err{color:var(--dsw-alias-state-error-primary)}
.eb-check-warn{color:var(--dsw-alias-state-warn-primary)}
.eb-sec-t{font-weight:600;font-size:13px;color:var(--dsw-alias-label-primary)}
.eb-source{width:100%;box-sizing:border-box;min-height:320px;padding:12px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;line-height:1.6;resize:vertical}
.eb-tpl{flex:1;min-width:0;min-height:0;display:flex}
.eb-tpl-list{width:252px;flex:none;border-right:1px solid var(--dsw-alias-border-l1);display:flex;flex-direction:column;gap:3px;padding:10px;overflow:auto;background:var(--dsw-alias-bg-layer-1)}
.eb-tpl-search{padding-bottom:4px}
.eb-tpl-item{text-align:left;border:1px solid transparent;background:transparent;border-radius:6px;padding:7px 9px;display:flex;flex-direction:column;gap:2px;cursor:pointer;color:var(--dsw-alias-label-primary);font:inherit}
.eb-tpl-item:hover{background:var(--dsw-alias-bg-layer-2)}
.eb-tpl-item[data-active="true"]{border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}
.eb-tpl-item b{font-size:12.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.eb-tpl-item small{font-size:11px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.eb-tpl-meta{font-size:10.5px;color:var(--dsw-alias-label-secondary)}
.eb-tpl-detail{flex:1;min-width:0;display:flex;overflow:auto}
.eb-tpl-detail-in{flex:1;display:flex;flex-direction:column;gap:9px;padding:12px 16px}
.eb-tpl-head{display:flex;gap:10px;align-items:flex-start}
.eb-tpl-name{font-size:14px;font-weight:600}
.eb-tpl-facts{display:flex;gap:14px;flex-wrap:wrap;font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.eb-tpl-tags{display:flex;gap:5px;flex-wrap:wrap;align-items:center}
.eb-tpl-preview-head{display:flex;align-items:center;gap:8px;margin-top:2px}
.eb-tpl-preview{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:16px;background:#fff;color:#222;overflow:auto}
.eb-tpl-preview img{max-width:100%;height:auto}
.eb-chip-sm{padding:1px 7px;font-size:11px}
.eb-chip-sel{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 18%,transparent)}
.eb-ov{position:fixed;inset:0;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;z-index:60;padding:24px}
.eb-modal{width:min(780px,100%);max-height:88vh;display:flex;flex-direction:column;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);border-radius:12px;overflow:hidden;box-shadow:0 18px 48px rgba(0,0,0,.28)}
.eb-modal-h{display:flex;align-items:center;gap:8px;padding:10px 14px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.eb-modal-b{padding:12px 14px;overflow:auto;display:flex;flex-direction:column;gap:10px}
.eb-modal-f{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 14px;border-top:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.eb-lib-ta{min-height:250px}
.eb-custom-list{display:flex;flex-direction:column;gap:10px}
.eb-custom-item{border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:10px 12px;background:var(--dsw-alias-bg-layer-1)}
.eb-custom-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.eb-textarea{min-height:120px;resize:vertical;font-family:inherit;line-height:1.55}
.eb-ind-chip{display:inline-flex;align-items:center;gap:4px;padding:2px 9px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);font:inherit;font-size:11.5px;cursor:pointer;color:inherit}
.eb-ind-chip[data-on="true"]{border-color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent)}
.eb-ind-chip small{color:var(--dsw-alias-text-tertiary)}
`;

    function ensureStyles() {
      const el = document.querySelector('style[data-plugin-css="dsh-email-blaster"]');
      if (el) {
        if (el.textContent !== CSS) el.textContent = CSS;
        return () => el.remove();
      }
      const style = document.createElement('style');
      style.setAttribute('data-plugin-css', 'dsh-email-blaster');
      style.textContent = CSS;
      document.head.appendChild(style);
      return () => style.remove();
    }

    // ---------------------------------------------------------------- 基础控件
    function Icon(props) {
      const paths = [
        h('path', { key: 'a', d: 'M3 6.2 12 12l9-5.8' }),
        h('rect', { key: 'b', x: 3, y: 5, width: 18, height: 14, rx: 2 }),
      ];
      return h('svg', {
        className: props.className || 'eb-icon',
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: props.strokeWidth || 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
      }, props.dot ? h('circle', { cx: 18.5, cy: 5.5, r: 2.6, fill: 'currentColor', stroke: 'none' }) : null, paths);
    }

    function Btn(props) {
      const cls = 'eb-btn' + (props.kind ? ' eb-btn-' + props.kind : '') + (props.size === 'sm' ? ' eb-btn-sm' : '');
      return h('button', {
        type: 'button',
        className: cls,
        title: props.title,
        disabled: props.disabled,
        onClick: props.onClick,
      }, props.children);
    }

    function Badge(props) {
      return h('span', { className: 'eb-badge' + (props.tone ? ' eb-badge-' + props.tone : '') }, props.children);
    }

    function Field(props) {
      return h('label', { className: 'eb-field' },
        h('span', null, props.label),
        props.children);
    }

    function Card(props) {
      const right = Array.isArray(props.right)
        ? props.right.map((node, i) => (node ? h('span', { key: i, style: { display: 'inline-flex' } }, node) : null))
        : props.right;
      const head = props.title || props.right
        ? h('header', { className: 'eb-card-h' },
            h('h3', null, props.title || ''),
            right ? h('div', { className: 'eb-card-r' }, right) : null)
        : null;
      return h('section', { className: 'eb-card' }, head, h('div', { className: 'eb-card-b' }, props.children));
    }

    function Stat(props) {
      return h('div', { className: 'eb-stat' },
        h('div', { className: 'eb-stat-l' }, props.label),
        h('div', { className: 'eb-stat-v' }, props.value),
        props.hint ? h('div', { className: 'eb-stat-h' }, props.hint) : null);
    }

    function Tbl(props) {
      const rows = props.rows || [];
      if (!rows.length) return h('div', { className: 'eb-empty' }, props.empty || '暂无数据');
      return h('table', { className: 'eb-table' },
        h('thead', null, h('tr', null, props.head.map((c, i) => h('th', { key: i }, c)))),
        h('tbody', null, rows.map((r, i) => h('tr', { key: i }, r.map((c, j) => h('td', { key: j }, c))))));
    }

    function Progress(props) {
      const pct = props.total > 0 ? Math.round((props.done / props.total) * 100) : 0;
      return h('div', { className: 'eb-bar', title: props.done + '/' + props.total },
        h('div', { className: 'eb-bar-fill', style: { width: pct + '%' } }));
    }

    function Section(props) {
      return h('div', { className: 'eb-grid', style: { gap: 12 } }, props.children);
    }

    function Empty(props) {
      return h('div', { className: 'eb-empty' }, props.children);
    }

    // ---------------------------------------------------------------- 概览
    function OverviewTab(props) {
      const st = props.st;
      const q = st.queue || {};
      const risk = [];
      for (const c of q.activeDomainCircuits || []) risk.push(h('div', { className: 'eb-li', key: 'c' + c.domain },
        Badge({ tone: 'warn', children: '熔断' }), h('span', { className: 'eb-li-sp' }, c.domain),
        h('span', { className: 'eb-hint' }, '约 ' + c.minutesLeft + ' 分钟后解除')));
      for (const a of q.accountHealth || []) risk.push(h('div', { className: 'eb-li', key: 'h' + a.email },
        Badge({ tone: 'err', children: '停用' }), h('span', { className: 'eb-li-sp' }, a.email + ' · ' + a.category),
        Btn({ size: 'sm', onClick: () => props.run('errorsResume', { email: a.email }), children: '恢复' })));
      for (const d of q.domainThrottled || []) risk.push(h('div', { className: 'eb-li', key: 't' + d },
        Badge({ tone: 'warn', children: '限速' }), h('span', { className: 'eb-li-sp' }, d)));

      const statusTone = q.running ? (q.paused ? 'warn' : 'run') : 'idle';
      const statusText = q.running ? (q.paused ? '已暂停' : '发送中') : '未运行';

      return h(Section, null,
        h('div', { className: 'eb-grid eb-kpis' },
          h(Stat, { label: '发送账号', value: (st.accounts || []).filter((a) => a.enabled).length + '/' + (st.accounts || []).length, hint: '已启用 / 全部' }),
          h(Stat, { label: '素材变体', value: st.macros.counts ? Object.values(st.macros.counts).reduce((a, b) => a + b, 0) : 0, hint: st.macros.loaded ? '7 槽已就绪' : '尚未导入' }),
          h(Stat, { label: '收件名单', value: (st.recipients.count || 0).toLocaleString(), hint: st.recipients.stats && st.recipients.stats.valid ? '清洗后有效 ' + st.recipients.stats.valid : '' }),
          h(Stat, { label: '队列剩余', value: q.remaining || 0, hint: '已发 ' + (q.sentTotal || 0) + ' · 失败 ' + (q.failedTotal || 0) })),
        h(Card, {
          title: '调度状态',
          right: [
            Badge({ tone: statusTone, children: statusText }),
            q.running && !q.paused ? Btn({ size: 'sm', onClick: () => props.run('control', { action: 'pause' }), children: '暂停' }) : null,
            q.paused ? Btn({ size: 'sm', kind: 'primary', onClick: () => props.run('control', { action: 'resume' }), children: '继续' }) : null,
            q.running ? Btn({ size: 'sm', kind: 'danger', onClick: () => props.run('control', { action: 'stop' }), children: '停止' }) : null,
          ],
        },
          (q.perAccount || []).length
            ? h('div', { className: 'eb-list' }, (q.perAccount || []).map((a) => h('div', { className: 'eb-li', key: a.email },
                h('span', { className: 'eb-li-sp eb-mono' }, a.email),
                h('span', { className: 'eb-hint', style: { width: 92, textAlign: 'right' } }, a.done + ' / ' + a.queued),
                h('div', { style: { width: 160 } }, h(Progress, { done: a.done, total: a.queued })))))
            : h(Empty, null, '队列为空。到「素材」「名单」准备好，再到「发送队列」构建。')),
        risk.length ? h(Card, { title: '需要处理' }, h('div', { className: 'eb-list' }, risk)) : null,
        h('div', { className: 'eb-split' },
          h(Card, { title: '发送防护' },
            h('div', { className: 'eb-list' },
              h('div', { className: 'eb-li' }, h('span', { className: 'eb-li-sp' }, '冷却跳过'), h('b', null, q.cooldownSkipped || 0)),
              h('div', { className: 'eb-li' }, h('span', { className: 'eb-li-sp' }, '域名熔断'), h('b', null, q.domainCircuitSkipped || 0)),
              h('div', { className: 'eb-li' }, h('span', { className: 'eb-li-sp' }, '黑名单拦截'), h('b', null, q.blocklistSkipped || 0)),
              h('div', { className: 'eb-li' }, h('span', { className: 'eb-li-sp' }, '已联系跳过'), h('b', null, q.contactedSkipped || 0)),
              h('div', { className: 'eb-li' }, h('span', { className: 'eb-li-sp' }, '垃圾词自检拦截'), h('b', null, q.spamBlocked || 0)),
              h('div', { className: 'eb-li' }, h('span', { className: 'eb-li-sp' }, '永久黑名单规模'), h('b', null, q.blocklistSize || 0)))),
          h(Card, { title: '最近失败' },
            (st.errors.recent || []).length
              ? h('div', { className: 'eb-list' }, (st.errors.recent || []).slice(0, 6).map((e, i) => h('div', { className: 'eb-li', key: i },
                  h('span', { className: 'eb-li-sp eb-mono' }, (e.to || e.account || '') + ' · ' + (e.category || '')),
                  h('span', { className: 'eb-hint' }, String(e.error || '').slice(0, 40)))))
              : h(Empty, null, '没有失败记录'))));
    }

    // ---------------------------------------------------------------- 账号
    function AccountsTab(props) {
      const [draft, setDraft] = useState([]);
      const [pwFor, setPwFor] = useState('');
      const [pwValue, setPwValue] = useState('');
      const [testFor, setTestFor] = useState(null);
      const [testTo, setTestTo] = useState('');

      // 只在账号集合/密码/今日计数变化时同步，避免轮询把正在编辑的表单冲掉
      const sig = (props.st.accounts || [])
        .map((a) => [a.email, a.hasPassword ? 1 : 0, a.sentToday, a.enabled ? 1 : 0].join('|'))
        .join(';');
      useEffect(() => {
        setDraft((props.st.accounts || []).map((a) => ({ ...a })));
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [sig]);

      const patch = (index, key, value) => {
        setDraft((prev) => prev.map((row, i) => (i === index ? { ...row, [key]: value } : row)));
      };

      const rows = draft.map((a, i) => [
        h('input', { className: 'eb-input eb-mono', value: a.email, onChange: (e) => patch(i, 'email', e.target.value), placeholder: 'sale@domain.com' }),
        h('select', { className: 'eb-select', value: a.zone, onChange: (e) => patch(i, 'zone', e.target.value) },
          h('option', { value: 'gz' }, '广州 gz'),
          h('option', { value: 'hk' }, '香港 hk')),
        h('input', { className: 'eb-input', type: 'number', value: a.dailyLimit, onChange: (e) => patch(i, 'dailyLimit', Number(e.target.value)), style: { width: 84 } }),
        h('input', { className: 'eb-input', type: 'number', value: a.smtpPort, onChange: (e) => patch(i, 'smtpPort', Number(e.target.value)), style: { width: 76 } }),
        h('input', { type: 'checkbox', checked: !!a.enabled, onChange: (e) => patch(i, 'enabled', e.target.checked) }),
        a.hasPassword ? Badge({ tone: 'ok', children: '已存' }) : Badge({ tone: 'warn', children: '未存' }),
        h('span', { className: 'eb-hint' }, (a.sentToday || 0) + ' 封'),
        h('div', { className: 'eb-row' },
          Btn({ size: 'sm', onClick: () => { setPwFor(a.email); setPwValue(''); }, children: a.hasPassword ? '改密码' : '存密码' }),
          a.hasPassword ? Btn({ size: 'sm', kind: 'danger', onClick: () => props.run('accountsPasswordDelete', { email: a.email }), children: '删密码' }) : null,
          Btn({ size: 'sm', onClick: () => { setTestFor(a.email); setTestTo(''); }, children: '测试' })),
      ]);

      return h(Section, null,
        h(Card, {
          title: '发送账号池',
          right: [
            Btn({ size: 'sm', onClick: () => setDraft((prev) => [...prev, { email: '', zone: 'gz', dailyLimit: 1000, smtpPort: 465, enabled: true, hasPassword: false, sentToday: 0 }]), children: '+ 添加账号' }),
            Btn({ size: 'sm', kind: 'primary', disabled: props.busy, onClick: () => props.run('accountsSave', { accounts: draft.map((a) => ({ email: a.email, zone: a.zone, dailyLimit: a.dailyLimit, smtpPort: a.smtpPort, enabled: a.enabled })) }), children: '保存账号池' }),
          ],
        },
          h(Tbl, {
            head: ['邮箱', '区域', '日上限', '端口', '启用', 'SMTP 密码', '今日已发', '操作'],
            rows,
            empty: '还没有发送账号，先添加一个。',
          }),
          h('p', { className: 'eb-hint', style: { marginBottom: 0 } },
            '保存账号池会写入插件配置并重载插件；素材与名单已落盘，不会丢。SMTP 密码单独存进凭据保险箱，不写配置文件。')),

        pwFor ? h(Card, {
          title: 'SMTP 密码 · ' + pwFor,
          right: Btn({ size: 'sm', onClick: () => setPwFor(''), children: '关闭' }),
        },
          h('div', { className: 'eb-row' },
            h('div', { style: { flex: 1 } }, h('input', {
              className: 'eb-input', type: 'password', value: pwValue, placeholder: '邮箱授权码 / SMTP 密码',
              onChange: (e) => setPwValue(e.target.value),
            })),
            Btn({ kind: 'primary', disabled: !pwValue, onClick: async () => { await props.run('accountsPasswordSave', { email: pwFor, password: pwValue }); setPwFor(''); setPwValue(''); }, children: '存入保险箱' }))) : null,

        testFor ? h(Card, {
          title: '测试发信 · ' + testFor,
          right: Btn({ size: 'sm', onClick: () => setTestFor(null), children: '关闭' }),
        },
          h('div', { className: 'eb-row' },
            h('div', { style: { flex: 1 } }, h('input', {
              className: 'eb-input', value: testTo, placeholder: '收件邮箱，例如自己的 QQ 邮箱',
              onChange: (e) => setTestTo(e.target.value),
            })),
            Btn({ kind: 'primary', disabled: !testTo, onClick: () => props.run('accountsTest', { email: testFor, to: testTo, subject: 'email-blaster 测试', body: '这是一封 email-blaster 的测试邮件。' }), children: '发送测试' }))) : null);
    }

    // 收件名单页的「正在看什么」存浏览器本地：切页签、刷新页面回来都还是原样，
    // 除非用户主动换工作簿/换分组（那是一次新的选择，旧筛选条件自动作废）。
    const RECIP_UI_KEY = 'email-blaster.recipients-ui.v1';
    const loadRecipUi = () => {
      try { return JSON.parse(window.localStorage.getItem(RECIP_UI_KEY)) || {}; } catch { return {}; }
    };

    // ---------------------------------------------------------------- 名单
    function RecipientsTab(props) {
      const uiRef = useRef(null);
      if (uiRef.current === null) uiRef.current = loadRecipUi();
      const ui0 = uiRef.current;
      const [filePath, setFilePath] = useState('');
      const [industry, setIndustry] = useState('');
      const [page, setPage] = useState(0);
      const [rows, setRows] = useState([]);
      const [total, setTotal] = useState(0);
      // 正在预览哪个工作簿的哪个分组（null=跟随「当前」工作簿）
      const [preview, setPreview] = useState(ui0.preview || null);
      // 正在重命名：{kind:'wb'|'group'|'newgroup', wbId, from, value}
      const [edit, setEdit] = useState(null);
      // 勾选的收件人 + 移动/复制目标
      const [picked, setPicked] = useState(ui0.picked || []);
      const [toWb, setToWb] = useState('');
      const [toGroup, setToGroup] = useState('');
      // 整组移动：{wbId, name, toWb, toName}
      const [grpMove, setGrpMove] = useState(null);
      const limit = 50;
      // 字段驱动视图：列来自「字段设置」，可按字段多选筛选、搜索、排序
      const [filters, setFilters] = useState(ui0.filters || {});
      const [kw, setKw] = useState(ui0.kw || '');
      const [sortKey, setSortKey] = useState(ui0.sortKey || '');
      const [sortDir, setSortDir] = useState(ui0.sortDir || 'asc');
      const [facets, setFacets] = useState([]);
      const [hiddenCols, setHiddenCols] = useState({});

      const wbs = (props.st.recipients || {}).workbooks || [];
      const activeId = ((props.st.recipients || {}).active || {}).workbookId || '';
      const curWbId = preview ? preview.workbookId : activeId;
      const curGroup = preview ? preview.group : '';
      const curWb = wbs.find((w) => w.id === curWbId) || null;

      const fieldDefs = (props.st.recipients || {}).fields || [];
      const colKeyOf = (f) => (f.builtin === 'fullname' ? 'name' : (f.builtin || f.key));
      const columns = fieldDefs.filter((f) => f.show !== false && !hiddenCols[f.key])
        .map((f) => ({ key: colKeyOf(f), label: f.name, id: f.key }));
      const filterCount = Object.values(filters).reduce((n, arr) => n + (Array.isArray(arr) ? arr.length : 0), 0);

      const loadPage = useCallback(async (nextPage, sel) => {
        setPage(nextPage);
        const o = sel || {};
        const r = await api('recipientsPage', {
          offset: nextPage * limit, limit,
          workbookId: o.workbookId === undefined ? curWbId : o.workbookId,
          group: o.group === undefined ? curGroup : o.group,
          filters: o.filters === undefined ? filters : o.filters,
          q: o.q === undefined ? kw : o.q,
          sortKey: o.sortKey === undefined ? sortKey : o.sortKey,
          sortDir: o.sortDir === undefined ? sortDir : o.sortDir,
        });
        if (r.ok) { setRows(r.rows || []); setTotal(r.total || 0); }
      }, [curWbId, curGroup, filters, kw, sortKey, sortDir]);

      const loadFacets = useCallback(async () => {
        const r = await api('recipientsFacets', { workbookId: curWbId, group: curGroup });
        if (r && r.ok) setFacets(r.facets || []);
      }, [curWbId, curGroup]);

      useEffect(() => { loadPage(0, { workbookId: curWbId, group: curGroup }); loadFacets(); },
        [props.st.recipients.count, curWbId, curGroup, loadFacets]);

      // 筛选 / 搜索 / 排序变化后重新取第一页
      useEffect(() => {
        const t = setTimeout(() => { loadPage(0, { workbookId: curWbId, group: curGroup }); }, 120);
        return () => clearTimeout(t);
      }, [filters, kw, sortKey, sortDir]);

      const toggleFilter = (key, value) => setFilters((prev) => {
        const cur = (prev && prev[key]) || [];
        const next = cur.indexOf(value) >= 0 ? cur.filter((x) => x !== value) : cur.concat([value]);
        const out = { ...prev };
        if (next.length) out[key] = next; else delete out[key];
        return out;
      });

      const clearFilters = () => { setFilters({}); setKw(''); setSortKey(''); setSortDir('asc'); };

      // 把「正在看什么」写进浏览器本地：切页签、F5 回来都还是原样
      useEffect(() => {
        try {
          window.localStorage.setItem(RECIP_UI_KEY, JSON.stringify({ preview, filters, kw, sortKey, sortDir, picked }));
        } catch { /* 隐私模式可能不可写，忽略即可 */ }
      }, [preview, filters, kw, sortKey, sortDir, picked]);

      // 换工作簿 / 换分组 = 一次新的选择：上一次的字段筛选、搜索词、勾选全部作废
      const pickView = (workbookId, group) => {
        setPreview(workbookId ? { workbookId, group: group || '' } : null);
        setFilters({});
        setKw('');
        setSortKey('');
        setSortDir('asc');
        setPicked([]);
        setPage(0);
        loadPage(0, { workbookId: workbookId || '', group: group || '', filters: {}, q: '' });
      };

      const saveFilterGroup = async () => {
        if (!filterCount && !kw.trim()) { props.notify('先选几个筛选条件或输入搜索词，再固化成分组', 'err'); return; }
        const name = window.prompt('把当前筛选结果存成一个分组（这些人会从原分组移入新分组），分组名：', curGroup ? curGroup + '-筛选' : '筛选分组');
        if (name === null) return;
        const r = await api('recipientsSaveFilterAsGroup', { workbookId: curWbId, name, filters, q: kw });
        props.notify((r && (r.message || r.error)) || '已保存', r && r.ok ? 'ok' : 'err');
        if (r && r.ok) { clearFilters(); if (props.refresh) props.refresh(); loadFacets(); loadPage(0); }
      };


      const saveEdit = useCallback(async () => {
        if (!edit) return;
        const name = String(edit.value || '').trim();
        if (!name) { props.notify('名字不能为空', 'err'); return; }
        let r;
        if (edit.kind === 'wb') {
          r = await api('recipientsRenameWorkbook', { workbookId: edit.wbId, name });
        } else if (edit.kind === 'newwb') {
          r = await api('recipientsCreateWorkbook', { name });
        } else if (edit.kind === 'newgroup') {
          r = await api('recipientsCreateGroup', { workbookId: edit.wbId, name });
        } else {
          r = await api('recipientsRenameGroup', { workbookId: edit.wbId, from: edit.from, to: name });
        }
        props.notify((r && (r.message || r.error)) || '已保存', r && r.ok ? 'ok' : 'err');
        if (r && r.ok) { setEdit(null); if (props.refresh) props.refresh(); }
      }, [edit]);

      const deleteGroup = useCallback(async (wbId, g) => {
        const how = window.prompt(`删除分组「${g.name}」（${g.count} 人）：\n\n输入 move = 人移到「未分组」（推荐）\n输入 delete = 连同收件人一起删除\n\n留空取消`, 'move');
        if (how === null) return;
        const mode = String(how).trim().toLowerCase() === 'delete' ? 'delete' : 'move';
        const r = await api('recipientsDeleteGroup', { workbookId: wbId, name: g.name, mode });
        props.notify((r && (r.message || r.error)) || '已删除', r && r.ok ? 'ok' : 'err');
        if (r && r.ok) { setPicked([]); if (props.refresh) props.refresh(); }
      }, []);

      const moveCopy = useCallback(async (mode, opts) => {
        const target = String(toGroup || '').trim();
        if (!target) { props.notify('先在右边填目标分组名（新建填个新名字即可）', 'err'); return; }
        const payload = {
          workbookId: (opts && opts.workbookId) || curWbId,
          toWorkbookId: toWb || curWbId,
          toGroup: target,
          mode,
        };
        if (opts && opts.fromGroup) payload.fromGroup = opts.fromGroup;
        else payload.emails = picked;
        const r = await api('recipientsMoveCopy', payload);
        props.notify((r && (r.message || r.error)) || '已处理', r && r.ok ? 'ok' : 'err');
        if (r && r.ok) { setPicked([]); if (props.refresh) props.refresh(); }
      }, [toGroup, toWb, curWbId, picked]);

      const doMoveGroup = useCallback(async (m) => {
        const toName = String(m.toName || '').trim();
        if (!toName) { props.notify('填一个目标分组名（写新名字就是新建一个组）', 'err'); return; }
        const r = await api('recipientsMoveCopy', {
          workbookId: m.wbId, fromGroup: m.name,
          toWorkbookId: m.toWb || m.wbId, toGroup: toName, mode: 'move',
        });
        props.notify((r && (r.message || r.error)) || '已移动', r && r.ok ? 'ok' : 'err');
        if (r && r.ok) { setGrpMove(null); setPreview(null); setPicked([]); if (props.refresh) props.refresh(); }
      }, []);

      const stats = props.st.recipients.stats || {};
      const pages = Math.max(1, Math.ceil(total / limit));

      return h(Section, null,
        h(Card, { title: '导入名单' },
          h('div', { className: 'eb-row' },
            h('div', { style: { flex: 2, minWidth: 260 } }, h('input', {
              className: 'eb-input eb-mono', value: filePath, placeholder: 'CSV / TXT / XLSX 绝对路径（含 email 列）',
              onChange: (e) => setFilePath(e.target.value),
            })),
            h('div', { style: { width: 190 } }, h('input', {
              className: 'eb-input', value: industry, placeholder: '领域筛选（可选）',
              onChange: (e) => setIndustry(e.target.value),
            })),
            Btn({
              kind: 'primary', disabled: !filePath || props.busy,
              onClick: async () => {
                const q = industry.split(/[,，、\s]+/).map((s) => s.trim()).filter(Boolean);
                await props.run('recipientsImport', { filePath, industryQuery: q.length ? q : undefined });
                loadPage(0);
              },
              children: '导入',
            })),
          h('p', { className: 'eb-hint' }, '导入规则：表里有「地址簿」列（1&1 导出就是这样）→ 每个地址簿名自己一本工作簿；没有就整份文件一本，用文件名做名字。表里有「分组」列 → 那就是工作簿里的分组，没有就全落在「未分组」，导入后可以点 ✎ 改名。一个单元格里写了多个邮箱（a@x.com;b@y.com）会自动拆成两条。')),

        h(Card, {
          title: '工作簿与分组',
          right: [
            Btn({ size: 'sm', onClick: () => setEdit({ kind: 'newwb', value: '' }), children: '+ 新建地址簿' }),
            Btn({ size: 'sm', kind: 'ghost', onClick: () => props.refresh && props.refresh(), children: '刷新' }),
          ],
        },
          edit && edit.kind === 'newwb'
            ? h('div', { className: 'eb-row', style: { marginBottom: 10, gap: 6 } },
              h('input', {
                className: 'eb-input', style: { maxWidth: 260 }, value: edit.value, autoFocus: true,
                placeholder: '新地址簿名字，例如：2026德国展 / 同事同学',
                onChange: (e) => setEdit({ ...edit, value: e.target.value }),
                onKeyDown: (e) => { if (e.key === 'Enter') saveEdit(); if (e.key === 'Escape') setEdit(null); },
              }),
              Btn({ size: 'sm', kind: 'primary', onClick: saveEdit, children: '创建' }),
              Btn({ size: 'sm', kind: 'ghost', onClick: () => setEdit(null), children: '取消' }))
            : null,
          wbs.length
            ? h('div', { className: 'eb-wb-list' }, wbs.map((w) => {
              const isActive = w.id === activeId;
              const renaming = edit && edit.kind === 'wb' && edit.wbId === w.id;
              return h('div', { key: w.id, className: 'eb-wb-item', 'data-on': String(isActive) },
                h('div', { className: 'eb-wb-head' },
                  renaming
                    ? h('div', { className: 'eb-row', style: { flex: 1, gap: 6 } },
                      h('input', {
                        className: 'eb-input', value: edit.value, autoFocus: true,
                        onChange: (e) => setEdit({ ...edit, value: e.target.value }),
                        onKeyDown: (e) => { if (e.key === 'Enter') saveEdit(); if (e.key === 'Escape') setEdit(null); },
                      }),
                      Btn({ size: 'sm', kind: 'primary', onClick: saveEdit, children: '保存' }),
                      Btn({ size: 'sm', kind: 'ghost', onClick: () => setEdit(null), children: '取消' }))
                    : h('b', { className: 'eb-wb-name' }, w.name),
                  isActive ? Badge({ tone: 'ok', children: '当前' }) : null,
                  h('span', { className: 'eb-hint' }, (w.valid || 0) + ' 人 · ' + (w.groups || []).length + ' 组'),
                  h('div', { className: 'eb-row', style: { gap: 6 } },
                    Btn({
                      size: 'sm', kind: isActive ? 'ghost' : 'primary', disabled: isActive || props.busy,
                      onClick: async () => {
                        await props.run('recipientsSelect', { workbookId: w.id, groups: [] });
                        setPreview(null);
                        loadPage(0, { workbookId: w.id, group: '' });
                      },
                      children: isActive ? '已选中' : '设为当前',
                    }),
                    Btn({
                      size: 'sm', kind: 'ghost', disabled: renaming,
                      onClick: () => setEdit({ kind: 'wb', wbId: w.id, from: w.name, value: w.name }),
                      children: '重命名',
                    }),
                    Btn({
                      size: 'sm', kind: 'danger', disabled: props.busy,
                      onClick: async () => {
                        if (!window.confirm(`删除工作簿「${w.name}」（${w.valid || 0} 人）？只删插件里的这一份，不动原始 Excel。`)) return;
                        await props.run('recipientsDeleteWorkbook', { workbookId: w.id });
                        if (preview && preview.workbookId === w.id) setPreview(null);
                        loadPage(0, { workbookId: '', group: '' });
                      },
                      children: '删除',
                    }))),
                h('div', { className: 'eb-groups', style: { maxHeight: 'none' } },
                  h('span', {
                    className: 'eb-group-chip', 'data-on': String(curWbId === w.id && !curGroup),
                    onClick: () => pickView(w.id, ''), title: '看这本工作簿的全部',
                  }, '全部 ' + (w.valid || 0)),
                  (w.groups || []).map((g) => {
                    const gRen = edit && edit.kind === 'group' && edit.wbId === w.id && edit.from === g.name;
                    const on = curWbId === w.id && curGroup === g.name;
                    if (gRen) {
                      return h('span', { key: g.name, className: 'eb-group-chip', style: { display: 'inline-flex', gap: 4, alignItems: 'center' } },
                        h('input', {
                          className: 'eb-input', style: { width: 130, padding: '2px 6px' }, value: edit.value, autoFocus: true,
                          onChange: (e) => setEdit({ ...edit, value: e.target.value }),
                          onKeyDown: (e) => { if (e.key === 'Enter') saveEdit(); if (e.key === 'Escape') setEdit(null); },
                        }),
                        Btn({ size: 'sm', kind: 'primary', onClick: saveEdit, children: '存' }),
                        Btn({ size: 'sm', kind: 'ghost', onClick: () => setEdit(null), children: '×' }));
                    }
                    return h('span', {
                      key: g.name, className: 'eb-group-chip', 'data-on': String(on),
                      onClick: () => pickView(w.id, g.name), title: '点一下看这个分组',
                    }, g.name + ' ' + g.count,
                    h('span', {
                      className: 'eb-group-edit', title: '重命名这个分组',
                      onClick: (e) => { e.stopPropagation(); setEdit({ kind: 'group', wbId: w.id, from: g.name, value: g.name }); },
                    }, '✎'),
                    h('span', {
                      className: 'eb-group-move', title: '把这个分组整体移到别的地址簿 / 换个组名',
                      onClick: (e) => { e.stopPropagation(); setGrpMove({ wbId: w.id, name: g.name, toWb: w.id, toName: g.name }); },
                    }, '⇄'),
                    h('span', {
                      className: 'eb-group-del', title: '删除这个分组',
                      onClick: (e) => { e.stopPropagation(); deleteGroup(w.id, g); },
                    }, '×'));
                  }),
                  edit && edit.kind === 'newgroup' && edit.wbId === w.id
                    ? h('span', { className: 'eb-group-chip', style: { display: 'inline-flex', gap: 4, alignItems: 'center' } },
                      h('input', {
                        className: 'eb-input', style: { width: 130, padding: '2px 6px' }, value: edit.value, autoFocus: true,
                        placeholder: '新分组名',
                        onChange: (e) => setEdit({ ...edit, value: e.target.value }),
                        onKeyDown: (e) => { if (e.key === 'Enter') saveEdit(); if (e.key === 'Escape') setEdit(null); },
                      }),
                      Btn({ size: 'sm', kind: 'primary', onClick: saveEdit, children: '存' }),
                      Btn({ size: 'sm', kind: 'ghost', onClick: () => setEdit(null), children: '×' }))
                    : h('span', {
                      className: 'eb-group-chip eb-group-new', title: '在这本工作簿里新建一个空分组',
                      onClick: () => setEdit({ kind: 'newgroup', wbId: w.id, value: '' }),
                    }, '+ 新建分组'),
                  grpMove && grpMove.wbId === w.id ? h('div', { className: 'eb-movebar', style: { flexBasis: '100%', marginTop: 6, marginBottom: 0 } },
                    h('span', { className: 'eb-hint' }, `整组移动「${grpMove.name}」到：`),
                    h('select', {
                      className: 'eb-input', style: { width: 160 }, value: grpMove.toWb,
                      onChange: (e) => setGrpMove({ ...grpMove, toWb: e.target.value }),
                    }, wbs.map((x) => h('option', { key: x.id, value: x.id }, x.name))),
                    h('input', {
                      className: 'eb-input', style: { width: 170 }, value: grpMove.toName,
                      placeholder: '目标分组名（可改名）',
                      onChange: (e) => setGrpMove({ ...grpMove, toName: e.target.value }),
                      onKeyDown: (e) => { if (e.key === 'Enter') doMoveGroup(grpMove); if (e.key === 'Escape') setGrpMove(null); },
                    }),
                    Btn({ size: 'sm', kind: 'primary', disabled: props.busy, onClick: () => doMoveGroup(grpMove), children: '移动整组' }),
                    Btn({ size: 'sm', kind: 'ghost', onClick: () => setGrpMove(null), children: '取消' })) : null),
                h('div', { className: 'eb-hint' }, '导入时间 ' + (w.importedAt ? new Date(w.importedAt).toLocaleString() : '未知')));
            }))
            : h('p', { className: 'eb-hint' }, '还没有工作簿。上面导入一个 Excel/CSV 就会出现在这里；分组建在表格的「分组」列。')),

        h(Card, {
          title: '按字段筛选（多选 = 且）' + (filterCount || kw.trim() ? ' · 已选 ' + filterCount + ' 项' : ''),
          right: [
            Btn({ size: 'sm', disabled: (!filterCount && !kw.trim()) || props.busy, onClick: saveFilterGroup, children: '筛选结果存为分组' }),
            Btn({ size: 'sm', kind: 'ghost', disabled: !filterCount && !kw.trim() && !sortKey, onClick: clearFilters, children: '清空筛选' }),
          ],
        },
          h('div', { className: 'eb-row', style: { marginBottom: 8, flexWrap: 'wrap' } },
            h('input', {
              className: 'eb-input', value: kw, style: { maxWidth: 320 },
              placeholder: '搜索 邮箱 / 姓名 / 公司 / 任意字段值…',
              onChange: (e) => setKw(e.target.value),
            }),
            h('select', {
              className: 'eb-input', style: { width: 170 }, value: sortKey,
              onChange: (e) => setSortKey(e.target.value),
            },
              h('option', { value: '' }, '排序：不排序'),
              columns.map((c) => h('option', { key: c.key, value: c.key }, '按 ' + c.label))),
            Btn({ size: 'sm', onClick: () => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc')), children: sortDir === 'asc' ? '↑ 升序' : '↓ 降序' }),
            h('div', { style: { flex: 1 } }),
            h('select', {
              className: 'eb-input', style: { width: 168 }, value: '__cols',
              onChange: (e) => {
                const id = e.target.value;
                if (!id || id === '__cols') return;
                setHiddenCols((prev) => ({ ...prev, [id]: !prev[id] }));
                e.target.value = '__cols';
              },
            },
              h('option', { value: '__cols' }, '显示哪些列…'),
              fieldDefs.map((f) => h('option', { key: f.key, value: f.key }, (hiddenCols[f.key] ? '＋ ' : '✓ ') + f.name)))),
          facets.length
            ? facets.map((fa) => (fa.distinct || fa.empty) ? h('div', { key: fa.key, style: { marginBottom: 6 } },
              h('div', { className: 'eb-row', style: { gap: 6, marginBottom: 4 } },
                h('b', { style: { fontSize: 12 } }, fa.label),
                h('span', { className: 'eb-hint', style: { fontSize: 11 } }, fa.distinct + ' 种取值')),
              h('div', { className: 'eb-groups', style: { maxHeight: 96, overflow: 'auto' } },
                (fa.values || []).slice(0, 30).map((v) => h('span', {
                  key: fa.key + ':' + v.value,
                  className: 'eb-group-chip',
                  'data-on': (filters[fa.key] || []).indexOf(v.value) >= 0 ? 'true' : 'false',
                  onClick: () => toggleFilter(fa.key, v.value),
                  title: '点一下选中 / 再点取消',
                }, v.value + ' ' + v.count)),
                fa.empty ? h('span', {
                  key: fa.key + ':empty',
                  className: 'eb-group-chip',
                  'data-on': (filters[fa.key] || []).indexOf('(空)') >= 0 ? 'true' : 'false',
                  onClick: () => toggleFilter(fa.key, '(空)'),
                  title: '这些收件人这个字段是空的',
                }, '（空） ' + fa.empty) : null))
            : null)
            : h('p', { className: 'eb-hint' }, '当前名单没有可筛选的字段值（导入带这些列的表格后会出现）。'),
          h('p', { className: 'eb-hint' }, '多个字段之间是「且」。全名 / 公司名 / 网址 / 公司简称 这些一人一个取值的长文本字段不在下面做按钮，直接用上面的搜索框查（比如输公司名，就只剩这家公司的人）。筛选只影响预览、不改 Excel；**这里筛成什么样，邮件编辑页底部「收件来源」的第一项「当前筛选」就是这同一批人**，切过去直接写、直接发，不用再点什么按钮。想把这批人固定下来，就用「筛选结果存为分组」。')),

        h(Card, {
          title: '名单预览' + (curWb ? ' · ' + curWb.name : '') + (curGroup ? ' · ' + curGroup : '') + ((filterCount || kw.trim()) ? ' · 已筛选' : ''),
          right: [
            Btn({
              size: 'sm', kind: 'ghost',
              onClick: () => pickView('', ''),
              children: '回到当前工作簿',
            }),
            Btn({
              size: 'sm', kind: 'danger', disabled: props.busy,
              onClick: async () => {
                if (!window.confirm('清空全部工作簿？（原始 Excel 不受影响，可重新导入）')) return;
                await props.run('recipientsClear', {});
                setPreview(null);
                loadPage(0, { workbookId: '', group: '' });
              },
              children: '全部清空',
            }),
          ],
        },
          h('div', { className: 'eb-row', style: { marginBottom: 10 } },
            Badge({ children: curWb ? '这本 ' + (curWb.valid || 0) + ' 人' : '全部 ' + (stats.total || 0) }),
            curGroup ? Badge({ tone: 'ok', children: '分组 ' + curGroup + ' · ' + total }) : null,
            Badge({ children: '当前选中（发送用） ' + ((props.st.recipients || {}).count || 0) + ' 人' }),
            Badge({ tone: 'warn', children: '格式无效 ' + (stats.invalid || 0) }),
            Badge({ tone: 'err', children: '黑名单 ' + (stats.blacklisted || 0) })),
          curWbId ? h('div', { className: 'eb-movebar' },
            h('span', { className: 'eb-hint' }, '勾选收件人后可批量处理：'),
            Btn({
              size: 'sm', kind: 'ghost',
              onClick: () => {
                const pageEmails = rows.map((r) => r.email).filter(Boolean);
                const allOn = pageEmails.length && pageEmails.every((e) => picked.indexOf(e) >= 0);
                setPicked((prev) => (allOn ? prev.filter((e) => pageEmails.indexOf(e) < 0) : Array.from(new Set(prev.concat(pageEmails)))));
              },
              children: '全选本页',
            }),
            h('select', {
              className: 'eb-input', style: { width: 160 }, value: toWb || curWbId,
              onChange: (e) => setToWb(e.target.value),
            }, wbs.map((w) => h('option', { key: w.id, value: w.id }, w.name))),
            h('input', {
              className: 'eb-input', style: { width: 170 }, value: toGroup, list: 'eb-group-targets',
              placeholder: '目标分组（写新名字=新建）',
              onChange: (e) => setToGroup(e.target.value),
            }),
            h('datalist', { id: 'eb-group-targets' },
              ((wbs.find((w) => w.id === (toWb || curWbId)) || {}).groups || []).map((g) => h('option', { key: g.name, value: g.name }))),
            Btn({ size: 'sm', kind: 'primary', disabled: !picked.length || props.busy, onClick: () => moveCopy('move'), children: '移动到' + (picked.length ? ' (' + picked.length + ')' : '') }),
            Btn({ size: 'sm', disabled: !picked.length || props.busy, onClick: () => moveCopy('copy'), children: '复制到' }),
            curGroup ? Btn({
              size: 'sm', kind: 'ghost', disabled: props.busy,
              onClick: () => { if (window.confirm(`把分组「${curGroup}」的 ${total} 人整体处理到目标分组？`)) moveCopy('move', { fromGroup: curGroup }); },
              children: '整组移动（' + total + ' 人）',
            }) : null,
            picked.length ? Btn({ size: 'sm', kind: 'ghost', onClick: () => setPicked([]), children: '清空勾选' }) : null)
            : null,
          h(Tbl, {
            head: ['', ...columns.map((c) => c.label)],
            rows: rows.map((r) => [
              h('input', {
                type: 'checkbox', checked: picked.indexOf(r.email) >= 0,
                onChange: () => setPicked((prev) => (prev.indexOf(r.email) >= 0 ? prev.filter((x) => x !== r.email) : prev.concat([r.email]))),
              }),
              ...columns.map((c, ci) => {
                const v = ((r.values || {})[c.key] !== undefined ? (r.values || {})[c.key] : (c.key === 'email' ? r.email : ''));
                return h('span', {
                  key: ci,
                  className: c.key === 'email' ? 'eb-mono' : '',
                  title: String(v || ''),
                  style: { display: 'inline-block', maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', verticalAlign: 'bottom' },
                }, String(v || ''));
              }),
            ]),
            empty: (filterCount || kw.trim()) ? '这个筛选条件下没有人。' : '这个工作簿/分组是空的。',
          }),
          total > limit ? h('div', { className: 'eb-row', style: { marginTop: 10, justifyContent: 'flex-end' } },
            Btn({ size: 'sm', disabled: page <= 0, onClick: () => loadPage(page - 1), children: '上一页' }),
            h('span', { className: 'eb-hint' }, (page + 1) + ' / ' + pages),
            Btn({ size: 'sm', disabled: page >= pages - 1, onClick: () => loadPage(page + 1), children: '下一页' })) : null));
    }

    // ---------------------------------------------------------------- 素材
    const SLOT_KEYS = ['title', 'opening', 'line1', 'line2', 'line3', 'line4', 'closing'];
    const SLOT_LABEL = {
      title: '主题 Title', opening: '开场 Opening', line1: '正文 1', line2: '正文 2',
      line3: '正文 3', line4: '正文 4', closing: '结尾 Closing',
    };

    function MacrosTab(props) {
      const [slots, setSlots] = useState(null);
      const [filePath, setFilePath] = useState('');
      const [preview, setPreview] = useState(null);
      const counts = props.st.macros.counts || {};

      useEffect(() => {
        let alive = true;
        api('macrosSlots').then((r) => { if (alive && r.ok) setSlots(r.slots || {}); });
        return () => { alive = false; };
      }, [props.st.macros.loaded, JSON.stringify(counts)]);

      const textOf = (key) => (slots && Array.isArray(slots[key]) ? slots[key].join('\n') : '');

      const countOf = (k) => (counts[k] || 0);
      const [rowSlot, setRowSlot] = useState('');
      const [rowText, setRowText] = useState('');
      const [rowBusy, setRowBusy] = useState(false);
      const rowArr = rowSlot && slots && Array.isArray(slots[rowSlot]) ? slots[rowSlot] : [];
      const doRow = async (payload) => {
        setRowBusy(true);
        const r = await api('macrosSlotUpdate', payload);
        setRowBusy(false);
        if (r && r.ok) {
          setSlots(r.slots || {});
          setRowText('');
          props.notify(r.message || '已更新', 'ok');
          if (props.refresh) props.refresh();
        } else props.notify((r && r.error) || '更新失败', 'err');
      };

      const editor = SLOT_KEYS.map((key) => h('div', { key, style: { marginBottom: 10 } },
        h('div', { className: 'eb-row', style: { marginBottom: 4 } },
          h('b', { style: { fontSize: 12 } }, SLOT_LABEL[key]),
          Badge({ children: (counts[key] || 0) + ' 条' })),
        h('textarea', {
          className: 'eb-area',
          value: textOf(key),
          placeholder: SLOT_LABEL[key] + '：每行一条变体',
          onChange: (e) => {
            const lines = e.target.value.split('\n');
            setSlots((prev) => ({ ...(prev || {}), [key]: lines }));
          },
        })));

      return h(Section, null,
        h(Card, {
          title: '宏素材 · 生成/整理（成品导入「宏库」使用）',
          right: [
            Btn({ size: 'sm', kind: 'primary', disabled: props.busy, onClick: async () => {
              const r = await api('macrosToLibrary', {});
              props.notify((r && (r.message || r.error)) || '导入失败', r && r.ok ? 'ok' : 'err');
              if (props.refresh) props.refresh();
            }, children: '导入到宏库' }),
            Btn({ size: 'sm', disabled: props.busy, onClick: async () => {
              const r = await props.run('macrosSave', { slots: slots || {} });
              if (r && r.ok) setSlots((prev) => (prev ? { ...prev } : prev));
            }, children: '保存素材' }),
            Btn({ size: 'sm', onClick: async () => {
              const r = await api('macrosPreview', { count: 3 });
              setPreview(r.ok ? r.samples || [] : null);
              props.notify(r.ok ? '已随机组合 3 封样例' : (r.error || '生成失败'), r.ok ? 'ok' : 'err');
            }, children: '预览组合' }),
          ],
        },
          h('p', { className: 'eb-hint', style: { marginTop: 0 } },
            '这里只负责「生成 / 整理」：从 Excel 导入、AI 生成、单句编辑都在这一页；整理好以后点右上角「导入到宏库」，邮件编辑页只用「宏库」里的宏，不再直接读这里的 7 个槽。'),
          h('div', { className: 'eb-row', style: { marginBottom: 10 } },
            Badge({ tone: props.st.macros.loaded ? 'ok' : 'warn', children: props.st.macros.loaded ? '已加载' : '未加载' }),
            h('div', { style: { flex: 1, minWidth: 220 } }, h('input', {
              className: 'eb-input eb-mono', value: filePath, placeholder: 'Excel 路径（多 sheet，每个 sheet 一个槽位）',
              onChange: (e) => setFilePath(e.target.value),
            })),
            Btn({ size: 'sm', disabled: !filePath || props.busy, onClick: async () => { await props.run('macrosImport', { filePath }); }, children: '从 Excel 导入' })),
          editor,
          h('div', { className: 'eb-row', style: { flexWrap: 'wrap', gap: 6, marginTop: 2 } },
            h('b', { style: { fontSize: 12 } }, '单句编辑：'),
            SLOT_KEYS.map((k) => Btn({ key: k, size: 'sm', kind: rowSlot === k ? 'primary' : 'ghost', onClick: () => { setRowSlot(rowSlot === k ? '' : k); setRowText(''); }, children: SLOT_LABEL[k] }))),
          rowSlot ? h('div', { style: { marginTop: 8, padding: 10, border: '1px dashed var(--dsw-alias-border-l1)', borderRadius: 8 } },
            h('div', { className: 'eb-list', style: { maxHeight: 220, overflow: 'auto' } },
              rowArr.length
                ? rowArr.map((s, i) => h('div', { className: 'eb-li', key: i, style: { gap: 8 } },
                  h('span', { className: 'eb-li-sp', style: { fontSize: 12 } }, (i + 1) + '. ' + s),
                  Btn({ size: 'sm', kind: 'danger', disabled: rowBusy, onClick: () => doRow({ slot: rowSlot, index: i, remove: true }), children: '删' })))
                : h('div', { className: 'eb-hint' }, '这个槽位还没有句子。')),
            h('div', { className: 'eb-row', style: { marginTop: 8 } },
              h('input', { className: 'eb-input', style: { flex: 1 }, value: rowText, placeholder: '追加一句到「' + SLOT_LABEL[rowSlot] + '」', onChange: (e) => setRowText(e.target.value) }),
              Btn({ size: 'sm', disabled: rowBusy || !rowText.trim(), onClick: () => doRow({ slot: rowSlot, text: rowText }), children: '追加' }))) : null,
          (props.st.macros.files || []).length ? h('div', null,
            h('div', { className: 'eb-hint', style: { margin: '6px 0 4px' } }, '最近写入的素材文件（点击填入路径）'),
            h('div', { className: 'eb-list' }, (props.st.macros.files || []).slice(0, 5).map((f) => h('div', { className: 'eb-li', key: f.path },
              h('span', { className: 'eb-li-sp eb-mono', title: f.path }, f.name),
              Btn({ size: 'sm', onClick: () => setFilePath(f.path), children: '选用' }))))) : null),

        preview ? h(Card, { title: '组合预览', right: Btn({ size: 'sm', onClick: () => setPreview(null), children: '收起' }) },
          h('div', { className: 'eb-list' }, preview.map((s, i) => h('div', { key: i, style: { borderBottom: i < preview.length - 1 ? '1px dashed var(--dsw-alias-border-l1)' : 'none', paddingBottom: 8 } },
            h('div', { style: { fontWeight: 600, marginBottom: 4 } }, s.subject),
            h('pre', { className: 'eb-pre' }, String(s.text || '')))))) : null);
    }

    // ---------------------------------------------------------------- 宏库（1&1 风格）
    // ---------------------------------------------------------------- 字段设置（对照 1&1 地址簿字段）
    function FieldsTab(props) {
      const [items, setItems] = useState(null);
      const [path, setPath] = useState('');
      const [saving, setSaving] = useState(false);

      const load = useCallback(async () => {
        const r = await api('fieldsList');
        if (r && r.ok) { setItems(r.fields || []); setPath(r.path || ''); }
        else props.notify((r && r.error) || '读取字段表失败', 'err');
      }, [props]);
      useEffect(() => { load(); }, [load]);

      const patch = (i, key, value) => setItems((list) => (list || []).map((f, j) => (j === i ? { ...f, [key]: value } : f)));
      const addRow = () => setItems((list) => {
        const cur = list || [];
        if (cur.length >= 18) { props.notify('最多 18 个字段', 'err'); return cur; }
        return cur.concat([{ slot: cur.length + 1, name: '', key: '', length: 254, show: true, builtin: null }]);
      });
      const delRow = (i) => setItems((list) => (list || []).filter((f, j) => j !== i).map((f, j) => ({ ...f, slot: j + 1 })));
      const move = (i, dir) => setItems((list) => {
        const arr = (list || []).slice();
        const j = i + dir;
        if (j < 0 || j >= arr.length) return arr;
        const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
        return arr.map((f, k) => ({ ...f, slot: k + 1 }));
      });

      const save = async () => {
        setSaving(true);
        const r = await api('fieldsSave', { fields: items || [] });
        setSaving(false);
        if (r && r.ok) { setItems(r.fields || items || []); props.notify(r.message || '字段表已保存', 'ok'); if (props.refresh) props.refresh(); }
        else props.notify(((r && r.errors) || []).join('；') || (r && (r.error || r.message)) || '保存失败', 'err');
      };
      const reset = async () => {
        if (!window.confirm('恢复默认字段表？当前设置会被覆盖（名单数据不受影响）。')) return;
        const r = await api('fieldsReset');
        if (r && r.ok) { setItems(r.fields || []); props.notify(r.message || '已恢复默认', 'ok'); }
        else props.notify((r && r.error) || '恢复失败', 'err');
      };

      const rows = (items || []).map((f, i) => [
        h('span', { className: 'eb-mono' }, f.slot),
        h('input', { className: 'eb-input', value: f.name, placeholder: '如 全名 / 网址 / 联系人职位', onChange: (e) => patch(i, 'name', e.target.value) }),
        h('div', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
          h('input', { className: 'eb-input eb-mono', value: f.key, placeholder: '如 FullName / HomePage / Other4', onChange: (e) => patch(i, 'key', e.target.value) }),
          f.builtin ? Badge({ tone: 'ok', children: '固定' }) : null),
        h('input', { className: 'eb-input', type: 'number', min: 1, max: 4000, value: f.length, style: { maxWidth: 96 }, onChange: (e) => patch(i, 'length', e.target.value) }),
        h('input', { type: 'checkbox', checked: f.show !== false, onChange: (e) => patch(i, 'show', e.target.checked) }),
        h('div', { style: { display: 'flex', gap: 4, alignItems: 'center' } },
          Btn({ size: 'sm', onClick: () => move(i, -1), children: '↑', title: '上移' }),
          Btn({ size: 'sm', onClick: () => move(i, 1), children: '↓', title: '下移' }),
          f.builtin
            ? h('span', { className: 'eb-hint', style: { fontSize: 11 } }, '不可删')
            : Btn({ size: 'sm', onClick: () => delRow(i), children: '删除' })),
      ]);

      return h(Section, null,
        h(Card, {
          title: '收件人字段 · 字段名 ↔ 字段标识（字母） · 模板里写 {{字段标识}}',
          right: [
            Btn({ size: 'sm', onClick: addRow, children: '+ 新增字段' }),
            Btn({ size: 'sm', onClick: reset, children: '恢复默认' }),
            Btn({ size: 'sm', kind: 'primary', disabled: saving, onClick: save, children: saving ? '保存中 …' : '保存字段表' }),
          ],
        },
          items === null
            ? h(Empty, null, '正在读取字段表 …')
            : h(Tbl, {
              head: ['#', '地址簿字段名', '字段标识（字母）', '长度', '显示', '操作'],
              rows,
              empty: '还没有字段，点右上「+ 新增字段」。',
            }),
          h('p', { className: 'eb-hint', style: { marginBottom: 0 } },
            '模板里用 {{字段标识}} 取这一列的值，例如 {{FullName}}、{{HomePage}}、{{Other4}}。',
            '前 6 个固定字段（email / FullName / Company / Country / Industry / Group）是发信必需，可以改名、可以隐藏，但不能删除。',
            '导入 Excel 时，表头命中「字段名」或「字段标识」都会收进对应字段；没命中的列仍按原列名保留，也能用 {{列名}} 引用。',
            path ? ' 配置文件：' + path : '')),
        h(Card, { title: '字段与 1&1 的对应关系' },
          h('div', { className: 'eb-hint' },
            '1&1 的「字段标识(字母)」就是这里的字段标识；「显示」勾掉只是界面上不展示这一列，数据还在。',
            '当前默认：FullName=全名、Company=公司名、Country=国别、Industry=应用领域、Group=分组、HomePage=网址、Other1=公司简称、Business-Type=客户类型、Other4=联系人职位、Other5=层级。')));
    }

    function MacroLibTab(props) {
      const [items, setItems] = useState(null);
      const [q, setQ] = useState('');
      const [libPath, setLibPath] = useState('');
      const [draft, setDraft] = useState(null);
      const [saving, setSaving] = useState(false);
      const [importPath, setImportPath] = useState('');

      const load = useCallback(async (keyword) => {
        const r = await api('macroLibList', { q: keyword === undefined ? q : keyword });
        if (r && r.ok) { setItems(r.items || []); setLibPath(r.path || ''); }
        else props.notify((r && r.error) || '读取宏库失败', 'err');
      }, [q, props]);

      useEffect(() => { load(); }, [load]);

      const openEdit = async (id) => {
        if (!id) { setDraft({ mode: 'new', origId: '', id: '', name: '', hidden: false, text: '' }); return; }
        const r = await api('macroLibGet', { id });
        if (!r || !r.ok) { props.notify((r && r.error) || '读取失败', 'err'); return; }
        const m = r.macro || {};
        setDraft({ mode: 'edit', origId: m.id, id: m.id, name: m.name || m.id, hidden: !!m.hidden, text: (m.rows || []).join('\n') });
      };

      const patchDraft = (key, value) => setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
      const lineCount = draft ? draft.text.split('\n').filter((s) => s.trim()).length : 0;

      const save = async () => {
        if (!draft) return;
        setSaving(true);
        const r = await api('macroLibSave', { id: draft.id.trim(), origId: draft.origId || undefined, name: draft.name, hidden: draft.hidden, text: draft.text });
        setSaving(false);
        if (r && r.ok) { setDraft(null); await load(); props.notify(r.message || '已保存', 'ok'); }
        else props.notify((r && (r.error || r.message)) || '保存失败', 'err');
      };

      const del = async (id) => {
        if (!window.confirm('确定删除宏「' + id + '」？删除后模板里对它的引用就没有内容了。')) return;
        const r = await api('macroLibDelete', { id });
        if (r && r.ok) { await load(); props.notify(r.message || '已删除', 'ok'); }
        else props.notify((r && r.error) || '删除失败', 'err');
      };

      const toggleHidden = async (m) => {
        const g = await api('macroLibGet', { id: m.id });
        if (!g || !g.ok) { props.notify('读取失败', 'err'); return; }
        const r = await api('macroLibSave', { id: m.id, origId: m.id, name: g.macro.name, hidden: !g.macro.hidden, text: (g.macro.rows || []).join('\n') });
        if (r && r.ok) { await load(); props.notify(g.macro.hidden ? '已取消隐藏' : '已隐藏（不参与发送）', 'ok'); }
        else props.notify((r && (r.error || r.message)) || '操作失败', 'err');
      };

      const exportCsv = async () => {
        const r = await api('macroLibExport');
        if (!r || !r.ok) { props.notify((r && r.error) || '导出失败', 'err'); return; }
        const head = ['宏名称', '宏标识', '类型', '隐藏', '排序', '行号', '内容'];
        const esc = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
        const lines = [head.join(',')].concat((r.rows || []).map((row) => head.map((k) => esc(row[k])).join(',')));
        const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'email-blaster-宏库-' + new Date().toISOString().slice(0, 10) + '.csv';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 3000);
        props.notify('已导出 ' + (r.rows || []).length + ' 行（Excel 直接打开）', 'ok');
      };

      const validate = async () => {
        const r = await api('macroLibValidate');
        if (r && r.ok) props.notify('宏库体检通过：' + (r.total || 0) + ' 个宏' + (r.warnings && r.warnings.length ? '\n提示：' + r.warnings.slice(0, 5).join('；') : ''), 'ok');
        else props.notify('发现 ' + (((r && r.errors) || []).length) + ' 个问题：\n' + ((r && r.errors) || []).slice(0, 6).join('\n'), 'err');
      };

      const doImport = async () => {
        const filePath = importPath.trim();
        if (!filePath) return;
        const r = await api('macroLibImport', { filePath });
        if (r && r.ok) { setImportPath(''); await load(); props.notify(r.message || '已导入', 'ok'); }
        else props.notify((r && r.error) || '导入失败', 'err');
      };

      const spam = async () => {
        if (!draft || !draft.text.trim()) { props.notify('先把句子填上再检查', 'err'); return; }
        const r = await api('spamCheck', { text: draft.text });
        if (r && r.ok) props.notify(r.message || '检查完成', r.level === 'block' ? 'err' : r.level === 'warn' ? 'warn' : 'ok');
        else props.notify((r && (r.message || r.error)) || '检查失败', 'err');
      };

      const rows = (items || []).map((m) => [
        h('b', { style: { fontSize: 12 } }, m.name || m.id),
        h('span', { className: 'eb-mono' }, '%' + m.id + '%'),
        Badge({ children: m.type === 'random' ? '随机使用' : m.type }),
        h('span', null, String(m.rows)),
        h('span', { className: 'eb-hint', title: m.first, style: { display: 'block', maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, m.first || '（空）'),
        h('div', { className: 'eb-row' },
          m.hidden ? Badge({ tone: 'warn', children: '已隐藏' }) : null,
          Btn({ size: 'sm', onClick: () => openEdit(m.id), children: '编辑' }),
          Btn({ size: 'sm', onClick: () => toggleHidden(m), children: m.hidden ? '取消隐藏' : '隐藏' }),
          Btn({ size: 'sm', kind: 'danger', onClick: () => del(m.id), children: '删除' })),
      ]);

      return h(Section, null,
        h(Card, {
          title: '宏库 · 每个宏是一池句子，模板里用 宏标识 引用',
          right: [
            Btn({ size: 'sm', kind: 'primary', onClick: () => openEdit(''), children: '+ 新建宏' }),
            Btn({ size: 'sm', onClick: validate, children: '体检' }),
            Btn({ size: 'sm', onClick: exportCsv, children: '导出 Excel' }),
          ],
        },
          h('div', { className: 'eb-row', style: { marginBottom: 10 } },
            h('input', { className: 'eb-input', value: q, placeholder: '搜宏名称 / 宏标识…', onChange: (e) => setQ(e.target.value), style: { maxWidth: 260 } }),
            Btn({ size: 'sm', onClick: () => load(), children: '刷新' }),
            h('div', { style: { flex: 1 } }),
            h('input', { className: 'eb-input eb-mono', value: importPath, placeholder: '导入 JSON 完整路径（1&1 宏库导出）', onChange: (e) => setImportPath(e.target.value), style: { maxWidth: 340 } }),
            Btn({ size: 'sm', disabled: !importPath.trim(), onClick: doImport, children: '导入' })),
          h(Tbl, {
            head: ['宏名称', '宏标识', '类型', '句数', '内容摘要', '操作'],
            rows,
            empty: '宏库还是空的。点右上「+ 新建宏」，或在右边填入 1&1 导出的 JSON 路径再点「导入」。',
          }),
          libPath ? h('p', { className: 'eb-hint', style: { marginBottom: 0 } }, '库文件：' + libPath) : null),

        draft ? h('div', { className: 'eb-ov', onClick: (e) => { if (e.target === e.currentTarget) setDraft(null); } },
          h('div', { className: 'eb-modal' },
            h('div', { className: 'eb-modal-h' },
              h('b', null, draft.mode === 'new' ? '新建宏' : '编辑宏'),
              h('div', { style: { flex: 1 } }),
              Btn({ size: 'sm', onClick: () => setDraft(null), children: '关闭' })),
            h('div', { className: 'eb-modal-b' },
              h('div', { className: 'eb-row' },
                h('div', { className: 'eb-field', style: { flex: 1 } },
                  h('span', null, '宏名称'), h('input', { className: 'eb-input', value: draft.name, placeholder: '开头问候 英文', onChange: (e) => patchDraft('name', e.target.value) })),
                h('div', { className: 'eb-field', style: { flex: 1 } },
                  h('span', null, '宏标识（模板里写 %标识%）'), h('input', { className: 'eb-input eb-mono', value: draft.id, placeholder: 'Greeting-50', onChange: (e) => patchDraft('id', e.target.value) }))),
              h('div', { className: 'eb-row' },
                h('label', { className: 'eb-row', style: { gap: 6, cursor: 'pointer' } },
                  h('input', { type: 'checkbox', checked: !!draft.hidden, onChange: (e) => patchDraft('hidden', e.target.checked) }),
                  h('span', null, '隐藏（保留但不参与发送）')),
                h('div', { className: 'eb-field', style: { minWidth: 140 } },
                  h('span', null, '类型'), h('select', { className: 'eb-select', value: 'random', disabled: true }, h('option', { value: 'random' }, '随机使用')))),
              h('div', { className: 'eb-field' },
                h('span', null, '内容（一行一句，发送时随机抽一行）'),
                h('textarea', { className: 'eb-area eb-lib-ta', value: draft.text, placeholder: 'Dear %name%,\nHello %name%,\n…', onChange: (e) => patchDraft('text', e.target.value) }))),
            h('div', { className: 'eb-modal-f' },
              Badge({ children: '句子数：' + lineCount + ' / 20000' }),
              Badge({ children: '引用写法：%' + (draft.id || '标识') + '%' }),
              h('div', { style: { flex: 1 } }),
              Btn({ size: 'sm', onClick: spam, children: '垃圾词检查' }),
              Btn({ size: 'sm', onClick: () => setDraft(null), children: '取消' }),
              Btn({ size: 'sm', kind: 'primary', disabled: saving || !draft.id.trim() || !lineCount, onClick: save, children: saving ? '保存中…' : '保存' })))) : null);
    }

    // ---------------------------------------------------------------- 发送
    function SendTab(props) {
      const [tasks, setTasks] = useState(props.st.tasks || []);
      const [busy, setBusy] = useState(false);
      const [logTask, setLogTask] = useState(null);
      const [logKind, setLogKind] = useState('pending');
      const [logOff, setLogOff] = useState(0);
      const [logQ, setLogQ] = useState('');
      const [logData, setLogData] = useState(null);
      const [logBusy, setLogBusy] = useState(false);

      const load = useCallback(async () => {
        const r = await api('tasksList', {});
        if (r && r.ok) setTasks(r.tasks || []);
      }, []);

      useEffect(() => { load(); }, [load, props.st.queue ? props.st.queue.totalDone : 0]);

      const loadLog = useCallback(async (id, kind, off, kw) => {
        setLogBusy(true);
        try {
          const r = await api('queueDetail', { taskId: id, kind, offset: off, limit: 50, q: kw || '' });
          setLogData(r && r.ok ? r : { rows: [], total: 0 });
        } finally { setLogBusy(false); }
      }, []);

      useEffect(() => { if (logTask) loadLog(logTask.id, logKind, logOff, logQ); }, [loadLog, logTask, logKind, logOff, logQ]);

      const act = async (t, action) => {
        if (action === 'delete' && !window.confirm('删除任务「' + t.name + '」？发送记录不会删。')) return;
        if (action === 'stop' && !window.confirm('停止任务「' + t.name + '」？没发的都不会再自动发了。')) return;
        setBusy(true);
        try {
          const r = await api('taskControl', { id: t.id, action });
          props.notify((r && (r.message || r.error)) || '已执行', r && r.ok ? 'ok' : 'err');
          await load();
        } finally { setBusy(false); }
      };

      const dt = (iso) => {
        if (!iso) return '—';
        const d = new Date(iso);
        if (isNaN(d.getTime())) return '—';
        const p = (n) => String(n).padStart(2, '0');
        return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
      };
      const tone = (s) => (s === 'running' ? 'ok' : s === 'paused' ? 'warn' : s === 'stopped' ? 'err' : '');
      const rows = (tasks || []).map((t) => [
        h('div', { style: { minWidth: 90 } }, h('b', null, t.name)),
        Badge({ tone: tone(t.status), children: t.statusText || t.status }),
        h('span', { className: 'eb-hint', style: { display: 'block', maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: t.subject }, t.subject || '（无主题）'),
        h('span', { className: 'eb-hint', style: { display: 'block', maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: t.bodyPreview }, (t.bodyPreview || '—') + (t.macroCount ? '  · 宏 ' + t.macroCount + ' 处' : '')),
        h('span', { className: 'eb-hint' }, '[' + (t.workbookName || '—') + '] ' + ((t.groups && t.groups.length) ? t.groups.join('、') : '全部') + ' · ' + (t.total || 0) + ' 人'),
        h('span', { className: 'eb-hint' }, (t.accounts || []).length + ' 个'),
        h('span', { className: 'eb-hint' }, dt(t.startedAt)),
        h('span', { className: 'eb-hint' }, dt(t.stoppedAt || t.finishedAt)),
        h('span', { className: 'eb-mono', style: { whiteSpace: 'nowrap' } },
          h('b', { style: { color: '#15803d' } }, t.sent || 0), ' / ',
          h('b', { style: { color: '#b91c1c' } }, t.failed || 0), ' / ',
          h('b', { style: { color: '#a16207' } }, t.skipped || 0), ' / ',
          h('b', null, t.total || 0)),
        h('div', { className: 'eb-row', style: { gap: 4, flexWrap: 'wrap' } },
          t.status === 'running'
            ? Btn({ size: 'sm', disabled: busy, onClick: () => act(t, 'pause'), children: '暂停' })
            : (t.status === 'paused' ? Btn({ size: 'sm', disabled: busy, onClick: () => act(t, 'resume'), children: '继续' }) : null),
          (t.status === 'ready' || t.status === 'stopped')
            ? Btn({ size: 'sm', kind: 'primary', disabled: busy, onClick: () => act(t, 'start'), children: '开始' }) : null,
          (t.status === 'running' || t.status === 'paused')
            ? Btn({ size: 'sm', kind: 'danger', disabled: busy, onClick: () => act(t, 'stop'), children: '停止' }) : null,
          Btn({ size: 'sm', onClick: () => { setLogTask(t); setLogKind('pending'); setLogOff(0); setLogQ(''); }, children: '查看日志' }),
          Btn({ size: 'sm', kind: 'danger', disabled: busy, onClick: () => act(t, 'delete'), children: '删除' })),
      ]);

      const logRows = ((logData && logData.rows) || []).map((r) => [
        h('span', { className: 'eb-mono', title: r.to }, r.to || ''),
        h('span', { className: 'eb-mono eb-hint', title: r.account }, r.account || ''),
        h('span', { className: 'eb-hint' }, [r.company || '', r.group ? '· ' + r.group : ''].join(' ').trim() || '—'),
        logKind === 'pending' ? Badge({ children: '第 ' + (r.batch || 1) + ' 批' })
          : (r.category ? Badge({ tone: 'warn', children: r.category }) : Badge({ children: r.status || '' })),
        h('span', { className: 'eb-hint' }, logKind === 'pending' ? '排队中' : dt(r.at ? new Date(r.at).toISOString() : '')),
        h('span', { className: 'eb-hint', style: { display: 'block', maxWidth: 300, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: r.error || r.subject || '' }, String(r.error || r.subject || '').slice(0, 70)),
      ]);

      return h(Section, null,
        h(Card, {
          title: '发送任务（一个任务占一组账号，可同时跑多个任务）',
          right: [
            Badge({ children: '共 ' + (tasks || []).length + ' 个' }),
            Btn({ size: 'sm', disabled: busy, onClick: load, children: '刷新' }),
            Btn({ size: 'sm', kind: 'danger', disabled: busy, onClick: async () => {
              if (!window.confirm('清掉所有「已完成 / 已停止」的任务记录？（发送记录不删）')) return;
              const r = await api('tasksClearFinished', {});
              props.notify((r && r.message) || '', 'ok');
              await load();
            }, children: '清空已结束' }),
          ],
        },
          h(Tbl, {
            head: ['发送任务', '状态', '主题', '内容', '收件人', '发件人', '开始时间', '停止时间', '成功/失败/跳过/总', '操作'],
            rows,
            empty: '还没有任务。去「邮件编辑」页底部发送栏勾好名单和账号，点「确认发送」就会生成一个任务。',
          }),
          h('p', { className: 'eb-hint', style: { marginBottom: 0 } }, '点「查看日志」看这个任务的已发 / 未发 / 失败明细；要导出到 Excel 去「记录与回收」页。')),

        logTask ? h(Card, {
          title: '日志 · ' + logTask.name + '（' + (logTask.workbookName || '') + (logTask.groups && logTask.groups.length ? ' · ' + logTask.groups.join('、') : '') + '）',
          right: [
            Btn({ size: 'sm', kind: logKind === 'pending' ? 'primary' : '', onClick: () => { setLogKind('pending'); setLogOff(0); }, children: '待发 ' + (logTask.left || 0) }),
            Btn({ size: 'sm', kind: logKind === 'sent' ? 'primary' : '', onClick: () => { setLogKind('sent'); setLogOff(0); }, children: '已发 ' + (logTask.sent || 0) }),
            Btn({ size: 'sm', kind: logKind === 'failed' ? 'primary' : '', onClick: () => { setLogKind('failed'); setLogOff(0); }, children: '失败 ' + (logTask.failed || 0) }),
            Btn({ size: 'sm', kind: logKind === 'skipped' ? 'primary' : '', onClick: () => { setLogKind('skipped'); setLogOff(0); }, children: '跳过 ' + (logTask.skipped || 0) }),
            Btn({ size: 'sm', disabled: logBusy, onClick: () => loadLog(logTask.id, logKind, logOff, logQ), children: logBusy ? '读取中…' : '刷新' }),
            Btn({ size: 'sm', onClick: () => setLogTask(null), children: '关闭' }),
          ],
        },
          h('div', { className: 'eb-row', style: { marginBottom: 8 } },
            h('input', {
              className: 'eb-input', value: logQ, placeholder: '按收件人 / 公司 / 账号 / 错误搜…', style: { maxWidth: 320 },
              onChange: (e) => { setLogQ(e.target.value); setLogOff(0); },
            })),
          h(Tbl, {
            head: ['收件人', '发件账号', '公司 · 分组', logKind === 'pending' ? '批次' : '状态/错误类', logKind === 'pending' ? '进度' : '时间', '主题 / 错误'],
            rows: logRows,
            empty: '这个分类下没有记录',
          }),
          h('div', { className: 'eb-row', style: { marginTop: 8 } },
            Btn({ size: 'sm', disabled: logOff <= 0 || logBusy, onClick: () => setLogOff(Math.max(0, logOff - 50)), children: '上一页' }),
            h('span', { className: 'eb-hint' }, '第 ' + (Math.floor(logOff / 50) + 1) + ' 页 · 共 ' + ((logData && logData.total) || 0) + ' 条'),
            Btn({ size: 'sm', disabled: logBusy || !logData || logOff + 50 >= (logData.total || 0), onClick: () => setLogOff(logOff + 50), children: '下一页' }))) : null);
    }

    // ---------------------------------------------------------------- 记录
    const fmtAt = (ms) => {
      if (!ms) return '';
      const d = new Date(ms);
      const p = (n) => String(n).padStart(2, '0');
      return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    };

    // ---------------------------------------------------------------- 域名限流台
    function DomainTab(props) {
      const [data, setData] = useState(null);
      const [busy, setBusy] = useState(false);
      const load = useCallback(async () => {
        setBusy(true);
        try {
          const r = await api('domainConsole', {});
          setData(r && r.ok ? r : { rows: [], cap: 0, windowHours: 24 });
        } finally { setBusy(false); }
      }, []);
      useEffect(() => { load(); }, [load]);
      const rows = (data && data.rows) || [];
      const circuits = rows.filter((r) => r.circuitMinutes > 0);
      const throttled = rows.filter((r) => r.throttled);
      return h(Section, null,
        h('div', { className: 'eb-grid eb-kpis' },
          h(Stat, { label: '窗口上限', value: (data ? data.cap : 0) + ' 封', hint: '每域名 / ' + (data ? data.windowHours : 24) + ' 小时' }),
          h(Stat, { label: '已限速域名', value: throttled.length, hint: throttled.length ? throttled.slice(0, 3).map((r) => r.domain).join('、') : '无' }),
          h(Stat, { label: '熔断中', value: circuits.length, hint: circuits.length ? circuits[0].domain + ' 还需 ' + circuits[0].circuitMinutes + ' 分钟' : '无' }),
          h(Stat, { label: '活跃域名', value: rows.length })),
        h(Card, {
          title: '按收件域名统计',
          right: [
            Btn({ size: 'sm', disabled: busy, onClick: load, children: '刷新' }),
            Btn({ size: 'sm', kind: 'danger', disabled: busy, onClick: async () => { await props.run('domainReset', {}); load(); }, children: '全部重置' }),
          ],
        },
          h(Tbl, {
            head: ['域名', '窗口内已发', '状态', '最后发送', '操作'],
            rows: rows.map((r) => [
              h('span', { className: 'eb-mono' }, r.domain),
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
                h('b', null, r.count + ' / ' + r.cap),
                h('div', { className: 'eb-bar', style: { width: 90 } },
                  h('div', { className: 'eb-bar-fill', style: { width: Math.min(100, Math.round((r.count / Math.max(1, r.cap)) * 100)) + '%' } }))),
              r.circuitMinutes > 0 ? Badge({ tone: 'err', children: '熔断 ' + r.circuitMinutes + 'm' })
                : r.anomaly ? Badge({ tone: 'warn', children: '异常' })
                : r.throttled ? Badge({ tone: 'warn', children: '已限速' }) : Badge({ tone: 'ok', children: '可发' }),
              h('span', { className: 'eb-hint' }, fmtAt(r.lastAt) || '—'),
              Btn({ size: 'sm', disabled: busy, onClick: async () => { await props.run('domainReset', { domain: r.domain }); load(); }, children: '重置' }),
            ]),
            empty: '窗口内还没有发往企业域名的记录',
          }),
          h('p', { className: 'eb-hint' }, '窗口内发满后该域名会被自动推迟到下一窗口，不会丢信；熔断是 SES 对同一收件域连发后的临时封禁，10 分钟内不再发。')));
    }

    // ---------------------------------------------------------------- 账号健康
    function HealthTab(props) {
      const [data, setData] = useState(null);
      const [busy, setBusy] = useState(false);
      const load = useCallback(async () => {
        setBusy(true);
        try {
          const r = await api('accountHealthPage', {});
          setData(r && r.ok ? r : { rows: [], byCategory: {}, recentErrors: [] });
        } finally { setBusy(false); }
      }, []);
      useEffect(() => { load(); }, [load]);
      const rows = (data && data.rows) || [];
      const cats = Object.entries((data && data.byCategory) || {}).sort((a, b) => b[1] - a[1]);
      const halted = rows.filter((r) => r.halted).length;
      const sentToday = rows.reduce((n, r) => n + (r.sentToday || 0), 0);
      return h(Section, null,
        h('div', { className: 'eb-grid eb-kpis' },
          h(Stat, { label: '发件账号', value: rows.length }),
          h(Stat, { label: '被停用', value: halted, hint: halted ? '错误达阈值自动停' : '正常' }),
          h(Stat, { label: '今日已发', value: sentToday }),
          h(Stat, { label: '错误类别', value: cats.length })),
        h(Card, {
          title: '账号状态与配额',
          right: Btn({ size: 'sm', disabled: busy, onClick: load, children: '刷新' }),
        },
          h(Tbl, {
            head: ['账号', '分区', '今日 / 配额', '最后发送', '状态', '操作'],
            rows: rows.map((r) => [
              h('span', { className: 'eb-mono' }, r.email),
              Badge({ children: r.zone === 'hk' ? '香港' : '广州' }),
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
                h('span', null, (r.sentToday || 0) + ' / ' + (r.dailyLimit || 0)),
                h('div', { className: 'eb-bar', style: { width: 80 } },
                  h('div', { className: 'eb-bar-fill', style: { width: Math.min(100, Math.round(((r.sentToday || 0) / Math.max(1, r.dailyLimit || 1)) * 100)) + '%' } }))),
              h('span', { className: 'eb-hint' }, fmtAt(r.lastSentAt) || '—'),
              r.halted ? Badge({ tone: 'err', children: r.category || '停用' })
                : (!r.enabled ? Badge({ tone: 'warn', children: '未启用' }) : Badge({ tone: 'ok', children: '正常' })),
              r.halted ? Btn({ size: 'sm', disabled: busy, onClick: async () => { await props.run('errorsResume', { email: r.email }); load(); }, children: '恢复' }) : h('span', { className: 'eb-hint' }, r.slowed ? '降速中' : ''),
            ]),
            empty: '还没有发件账号',
          })),
        h('div', { className: 'eb-split' },
          h(Card, { title: '错误分类累计' },
            cats.length
              ? h('div', { className: 'eb-list' }, cats.map(([k, v]) => h('div', { className: 'eb-li', key: k },
                  h('span', { className: 'eb-li-sp' }, k), h('b', null, v))))
              : Empty({ children: '暂无错误' })),
          h(Card, { title: '最近错误（会话内）' },
            (data && data.recentErrors && data.recentErrors.length)
              ? h('div', { className: 'eb-list' }, data.recentErrors.slice(0, 10).map((e, i) => h('div', { className: 'eb-li', key: i },
                  h('span', { className: 'eb-li-sp' },
                    h('span', { className: 'eb-mono' }, e.account || '') + ' → ' + (e.to || '') + ' ',
                    Badge({ tone: 'warn', children: e.category || '?' })),
                  h('span', { className: 'eb-hint' }, String(e.error || '').slice(0, 70)))))
              : Empty({ children: '本次运行没有错误' }))));
    }

    // ---------------------------------------------------------------- 地址体检
    function AddressTab(props) {
      const [q, setQ] = useState('');
      const [r, setR] = useState(null);
      const [busy, setBusy] = useState(false);
      const check = async () => {
        if (!q.trim()) return;
        setBusy(true);
        try {
          const v = await api('addressCheck', { email: q.trim() });
          setR(v);
          if (v && v.ok === false) props.notify(v.error || '查询失败', 'err');
        } finally { setBusy(false); }
      };
      const tone = !r ? null
        : r.verdict === 'blocked' ? { t: 'err', s: '永久黑名单' }
        : r.verdict === 'circuit' ? { t: 'err', s: '域名熔断中' }
        : r.verdict === 'cooling' ? { t: 'warn', s: '收件冷却中' }
        : r.verdict === 'contacted' ? { t: 'run', s: '历史上已联系过' }
        : { t: 'ok', s: '可以发送' };
      return h(Section, null,
        h(Card, { title: '地址体检：发之前先查一下' },
          h('div', { className: 'eb-row' },
            h('input', {
              className: 'eb-input eb-mono', style: { flex: 1 }, value: q,
              placeholder: 'customer@company.com', onChange: (e) => setQ(e.target.value),
              onKeyDown: (e) => { if (e.key === 'Enter') check(); },
            }),
            Btn({ kind: 'primary', disabled: busy || !q.trim(), onClick: check, children: '体检' })),
          h('p', { className: 'eb-hint' }, '检查：是否已联系过、是否在冷却期、是否永久黑名单、收件域名是否熔断/限速。')),
        r && r.ok ? h(Card, { title: '体检结果', right: Badge({ tone: tone.t, children: tone.s }) },
          h('div', { className: 'eb-list' },
            h('div', { className: 'eb-li' }, h('span', { className: 'eb-li-sp' }, '收件域名'), h('span', { className: 'eb-mono' }, r.domain)),
            h('div', { className: 'eb-li' }, h('span', { className: 'eb-li-sp' }, '历史联系'),
              h('span', null, r.contactedAt ? '是 · ' + fmtAt(r.contactedAt) : '否（首次联系）')),
            h('div', { className: 'eb-li' }, h('span', { className: 'eb-li-sp' }, '上次发送'),
              h('span', null, r.lastSent ? fmtAt(r.lastSent) + '（冷却 ' + r.cooldownHours + 'h' + (r.coolingMinutes ? '，还剩 ' + r.coolingMinutes + ' 分钟' : '，已过冷却') + '）' : '从未发送')),
            h('div', { className: 'eb-li' }, h('span', { className: 'eb-li-sp' }, '永久黑名单'),
              r.blocked ? Badge({ tone: 'err', children: (r.blocked.sesCode || 'SES 拒收') + ' · ' + (r.blocked.reason || '') }) : h('span', null, '不在黑名单')),
            h('div', { className: 'eb-li' }, h('span', { className: 'eb-li-sp' }, '域名窗口'),
              h('span', null, r.domainCount + ' / ' + r.domainCap + '（' + r.windowHours + 'h）' + (r.circuitMinutes ? ' · 熔断还需 ' + r.circuitMinutes + ' 分钟' : ''))))) : null);
    }

    // ---------------------------------------------------------------- 发送日志
    function LogTab(props) {
      const [kind, setKind] = useState('sent');
      const [q, setQ] = useState('');
      const [account, setAccount] = useState('');
      const [from, setFrom] = useState('');
      const [to, setTo] = useState('');
      const [data, setData] = useState(null);
      const [busy, setBusy] = useState(false);
      const search = useCallback(async () => {
        setBusy(true);
        try {
          const r = await api('logQuery', { kind, q, account, from, to, limit: 300 });
          setData(r && r.ok ? r : { rows: [], total: 0 });
        } finally { setBusy(false); }
      }, [kind, q, account, from, to]);
      useEffect(() => { search(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
      const rows = (data && data.rows) || [];
      const accounts = (props.st.accounts || []).map((a) => a.email);
      return h(Section, null,
        h(Card, { title: '检索发送台账' },
          h('div', { className: 'eb-row' },
            h('select', { className: 'eb-input', value: kind, onChange: (e) => setKind(e.target.value), style: { width: 110 } },
              h('option', { value: 'sent' }, '已发送'), h('option', { value: 'failed' }, '失败/跳过')),
            h('input', { className: 'eb-input', style: { flex: 1 }, value: q, placeholder: '收件人 / 主题 / 错误关键词', onChange: (e) => setQ(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter') search(); } }),
            h('select', { className: 'eb-input', value: account, onChange: (e) => setAccount(e.target.value), style: { width: 210 } },
              h('option', { value: '' }, '全部账号'), accounts.map((a) => h('option', { key: a, value: a }, a))),
            h('input', { className: 'eb-input', type: 'date', value: from, style: { width: 140 }, onChange: (e) => setFrom(e.target.value) }),
            h('span', { className: 'eb-hint' }, '→'),
            h('input', { className: 'eb-input', type: 'date', value: to, style: { width: 140 }, onChange: (e) => setTo(e.target.value) }),
            Btn({ kind: 'primary', size: 'sm', disabled: busy, onClick: search, children: '搜索' })),
          h('p', { className: 'eb-hint' }, data ? `命中 ${data.total} 条，显示最近 ${rows.length} 条` : '')),
        h(Card, null,
          h(Tbl, {
            head: ['时间', '收件人', '账号', '主题 / 错误', '状态'],
            rows: rows.map((r, i) => [
              h('span', { className: 'eb-hint' }, fmtAt(r.at) || '—'),
              h('span', { className: 'eb-mono' }, r.to || ''),
              h('span', { className: 'eb-mono eb-hint' }, String(r.account || '').replace(/@.*/, '')),
              h('span', { className: 'eb-hint', title: r.error || '' }, String(r.error || r.subject || '').slice(0, 80)),
              r.category ? Badge({ tone: kind === 'failed' ? 'warn' : 'ok', children: r.category })
                : Badge({ tone: kind === 'failed' ? 'warn' : 'ok', children: r.status || kind }),
            ]),
            empty: '没有匹配的记录',
          })));
    }

    // ---------------------------------------------------------------- 趋势
    function TrendTab(props) {
      const [days, setDays] = useState(30);
      const [data, setData] = useState(null);
      const [busy, setBusy] = useState(false);
      const load = useCallback(async () => {
        setBusy(true);
        try {
          const r = await api('trendStats', { days });
          setData(r && r.ok ? r : { rows: [], totals: { sent: 0, failed: 0 } });
        } finally { setBusy(false); }
      }, [days]);
      useEffect(() => { load(); }, [load]);
      const rows = (data && data.rows) || [];
      const totals = (data && data.totals) || { sent: 0, failed: 0 };
      const max = Math.max(1, ...rows.map((r) => Math.max(r.sent, r.failed)));
      const W = 660; const H = 150; const pad = 24;
      const bw = rows.length ? (W - pad * 2) / rows.length : 30;
      const y = (v) => H - pad - Math.round((v / max) * (H - pad * 2));
      const rate = totals.sent + totals.failed ? Math.round((totals.failed / (totals.sent + totals.failed)) * 100) : 0;
      return h(Section, null,
        h('div', { className: 'eb-grid eb-kpis' },
          h(Stat, { label: '区间内已发', value: totals.sent }),
          h(Stat, { label: '区间内失败', value: totals.failed }),
          h(Stat, { label: '失败率', value: rate + '%' }),
          h('div', { className: 'eb-row', style: { gridColumn: 'span 1', alignSelf: 'end' } },
            h('select', { className: 'eb-input', value: days, onChange: (e) => setDays(Number(e.target.value)) },
              [7, 14, 30, 60, 90].map((d) => h('option', { key: d, value: d }, '近 ' + d + ' 天'))),
            Btn({ size: 'sm', disabled: busy, onClick: load, children: '刷新' }))),
        h(Card, { title: '每日发送 / 失败' },
          rows.length
            ? h('div', null,
                h('svg', { viewBox: `0 0 ${W} ${H}`, style: { width: '100%', height: 170 } },
                  h('line', { x1: pad, y1: H - pad, x2: W - pad, y2: H - pad, stroke: 'var(--dsw-alias-border-2)', strokeWidth: 1 }),
                  rows.map((r, i) => {
                    const x = pad + i * bw;
                    const hs = H - pad - y(r.sent);
                    const hf = r.failed ? Math.max(2, H - pad - y(r.failed)) : 0;
                    return h('g', { key: r.day },
                      h('rect', { x: x + bw * 0.12, y: y(r.sent), width: bw * 0.4, height: Math.max(hs, r.sent ? 2 : 0), rx: 2, fill: 'var(--dsw-alias-brand, #d97757)' }),
                      r.failed ? h('rect', { x: x + bw * 0.52, y: H - pad - hf, width: bw * 0.36, height: hf, rx: 2, fill: 'var(--dsw-alias-danger, #e5484d)' }) : null,
                      (i % Math.max(1, Math.floor(rows.length / 8)) === 0) ? h('text', { x: x + bw / 2, y: H - 6, fill: 'var(--dsw-alias-text-3)', fontSize: 9, textAnchor: 'middle' }, r.day.slice(5)) : null);
                  })),
                h('div', { className: 'eb-row', style: { marginTop: 6 } },
                  h('span', { className: 'eb-hint' }, '■ 已发送'), h('span', { className: 'eb-hint' }, '■ 失败')))
            : Empty({ children: '这段时间还没有发送记录' })),
        h(Card, { title: '按天明细' },
          h(Tbl, {
            head: ['日期', '已发送', '失败'],
            rows: rows.slice().reverse().map((r) => [r.day, r.sent, r.failed]),
            empty: '暂无数据',
          })));
    }

    function RecordsTab(props) {
      const [imapUser, setImapUser] = useState('');
      const [imapPass, setImapPass] = useState('');
      const st = props.st;
      const es = st.errors || {};

      const cats = Object.entries(es.byCategory || {}).sort((a, b) => b[1] - a[1]).slice(0, 8);

      return h(Section, null,
        h('div', { className: 'eb-grid eb-kpis' },
          h(Stat, { label: '失败总数', value: es.total || 0 }),
          h(Stat, { label: '永久黑名单', value: st.blocklistSize || 0, hint: '退信/退订自动写入' }),
          h(Stat, { label: '停用账号', value: (st.queue.accountHealth || []).length }),
          cats.length ? h(Stat, { label: '主因', value: cats[0][0], hint: '×' + cats[0][1] }) : null),

        h('div', { className: 'eb-split' },
          h(Card, { title: '错误分类', right: Btn({ size: 'sm', disabled: props.busy, onClick: () => props.run('errorsStatus', {}), children: '刷新统计' }) },
            cats.length
              ? h('div', { className: 'eb-list' }, cats.map(([k, v]) => h('div', { className: 'eb-li', key: k },
                  h('span', { className: 'eb-li-sp' }, k), h('b', null, v))))
              : h(Empty, null, '还没有失败记录')),
          h(Card, { title: '停用账号' },
            (st.queue.accountHealth || []).length
              ? h('div', { className: 'eb-list' }, (st.queue.accountHealth || []).map((a) => h('div', { className: 'eb-li', key: a.email },
                  h('span', { className: 'eb-li-sp' }, a.email + ' · ' + a.category),
                  Btn({ size: 'sm', onClick: () => props.run('errorsResume', { email: a.email }), children: '恢复' }))))
              : h(Empty, null, '没有停用账号'))),

        h(Card, {
          title: '导出记录',
          right: [
            Btn({ size: 'sm', disabled: props.busy, onClick: () => props.run('exportRecords', { kind: 'sent', format: 'csv' }), children: '发送记录 CSV' }),
            Btn({ size: 'sm', disabled: props.busy, onClick: () => props.run('exportRecords', { kind: 'sent', format: 'xlsx' }), children: '发送记录 Excel' }),
            Btn({ size: 'sm', disabled: props.busy, onClick: () => props.run('exportRecords', { kind: 'failed', format: 'csv' }), children: '失败记录 CSV' }),
            Btn({ size: 'sm', disabled: props.busy, onClick: () => props.run('exportRecords', { kind: 'failed', format: 'xlsx' }), children: '失败记录 Excel' }),
          ],
        },
          h('p', { className: 'eb-hint' }, '导出到工作目录 exports/ 下（发送台账 sent.ndjson、失败 failed.ndjson 全量导出）。CSV 带 UTF-8 BOM，Excel 可直接打开。')),

        h(Card, { title: '最近失败明细' },
          h(Tbl, {
            head: ['时间', '账号', '收件人', '类别', '错误'],
            rows: (es.recent || []).slice(0, 15).map((e) => [
              h('span', { className: 'eb-hint' }, (e.at || '').slice(5, 16).replace('T', ' ')),
              h('span', { className: 'eb-mono' }, e.account || ''),
              h('span', { className: 'eb-mono' }, e.to || ''),
              Badge({ tone: 'warn', children: e.category || '' }),
              h('span', { className: 'eb-hint' }, String(e.error || '').slice(0, 90)),
            ]),
            empty: '暂无失败',
          })),

        h(Card, {
          title: '永久黑名单',
          right: [
            h('input', { className: 'eb-input', style: { width: 200 }, id: 'eb-unblock', placeholder: '解除某个地址', onKeyDown: (e) => { if (e.key === 'Enter') props.run('blocklistUnblock', { email: e.target.value }); } }),
            Btn({ size: 'sm', kind: 'danger', onClick: () => props.run('blocklistUnblock', {}), children: '全部解除' }),
          ],
        },
          h(Tbl, {
            head: ['地址', 'SES 代码', '原因', '解除'],
            rows: (st.blocklist || []).slice(0, 40).map((b) => [
              h('span', { className: 'eb-mono' }, b.email),
              b.code || '', h('span', { className: 'eb-hint' }, b.reason || ''),
              Btn({ size: 'sm', onClick: () => props.run('blocklistUnblock', { email: b.email }), children: '解除' }),
            ]),
            empty: '黑名单为空',
          })),

        h('div', { className: 'eb-split' },
          h(Card, {
            title: '退信 / 退订回收',
            right: Btn({ size: 'sm', disabled: props.busy, onClick: async () => { const r = await api('recycle', { action: 'status' }); props.notify(r.message || r.error || '', r.ok ? 'ok' : 'err'); }, children: '查看通道状态' }),
          },
            h('div', { className: 'eb-row', style: { marginBottom: 8 } },
              Btn({ size: 'sm', disabled: props.busy, onClick: async () => { const r = await api('recycle', { action: 'scan' }); props.notify(r.message || r.error || '', r.ok ? 'ok' : 'err'); props.refresh(); }, children: '扫描 IMAP 未读' }),
              Btn({ size: 'sm', disabled: props.busy, onClick: async () => { const r = await api('recycle', { action: 'scan', dryRun: true }); props.notify(r.message || r.error || '', r.ok ? 'ok' : 'err'); }, children: '只看不写（试跑）' })),
            h('div', { className: 'eb-row' },
              h('div', { style: { flex: 1 } }, h('input', { className: 'eb-input', value: imapUser, placeholder: 'IMAP 账号', onChange: (e) => setImapUser(e.target.value) })),
              h('div', { style: { flex: 1 } }, h('input', { className: 'eb-input', type: 'password', value: imapPass, placeholder: 'IMAP 授权码', onChange: (e) => setImapPass(e.target.value) })),
              Btn({ size: 'sm', disabled: !imapUser || !imapPass, onClick: async () => { await props.run('recycle', { action: 'save-password', user: imapUser, password: imapPass }); setImapPass(''); }, children: '存密码' }))),

          h(Card, { title: '发件身份（配置）' },
            h('div', { className: 'eb-list' },
              h('div', { className: 'eb-li' }, h('span', { className: 'eb-li-sp' }, 'Reply-To'), h('span', { className: 'eb-mono' }, st.settings.replyTo || '(未设置)')),
              h('div', { className: 'eb-li' }, h('span', { className: 'eb-li-sp' }, 'One-Click 退订头'), h('span', { className: 'eb-mono' }, st.settings.listUnsubscribe ? '已设置' : '(未设置)')),
              h('div', { className: 'eb-li' }, h('span', { className: 'eb-li-sp' }, '签名'), h('span', null, st.settings.hasSignature ? '已设置' : '(未设置)')),
              h('div', { className: 'eb-li' }, h('span', { className: 'eb-li-sp' }, '重复策略'), h('span', null, st.settings.scheduling.repeatPolicy === 'forever' ? '永不重复联系' : '冷却窗内去重')),
              h('p', { className: 'eb-hint' }, '这些都在「发送设置」里改，保存后重载插件生效。')))));
    }

    // ---------------------------------------------------------------- 设置
    function SettingsTab(props) {
      const s = props.st.settings || {};
      const sch = s.scheduling || {};
      const spam = s.spamCheck || {};
      const [form, setForm] = useState({});
      const [advanced, setAdvanced] = useState(false);

      useEffect(() => {
        setForm({
          replyTo: s.replyTo || '',
          listUnsubscribe: s.listUnsubscribe || '',
          signatureText: s.signatureText || '',
          signatureHtml: s.signatureHtml || '',
          sendWindow: sch.sendWindow || '09:00-18:00',
          minIntervalSec: sch.minIntervalSec ?? 20,
          maxIntervalSec: sch.maxIntervalSec ?? 60,
          batchSize: sch.batchSize ?? 15,
          batchPauseSec: sch.batchPauseSec ?? 90,
          globalRatePerSec: sch.globalRatePerSec ?? 15,
          recipientCooldownHours: sch.recipientCooldownHours ?? 24,
          domainMaxPerWindow: sch.domainMaxPerWindow ?? 5,
          domainWindowMinutes: sch.domainWindowMinutes ?? 10,
          domainCircuitMinutes: sch.domainCircuitMinutes ?? 10,
          repeatPolicy: sch.repeatPolicy || 'cooldown',
          workdays: (sch.workdays || [1, 2, 3, 4, 5]).join(','),
          spamCheckEnabled: (spam.enabled !== false),
          spamBlockThreshold: spam.blockThreshold ?? 8,
          spamWarnThreshold: spam.warnThreshold ?? 4,
          spamBlockOnFail: (spam.blockOnFail !== false),
        });
      }, [JSON.stringify(s)]);

      const set = (k, v) => setForm((prev) => ({ ...prev, [k]: v }));
      const num = (k) => h('input', { className: 'eb-input', type: 'number', value: form[k] ?? '', onChange: (e) => set(k, Number(e.target.value)) });

      const SIG_TEXT = [
        'Bruce Wan',
        'Sales Manager | Marketing',
        'Taizhou Eternal Hydraulic Machine Co.,Ltd.',
        '+86-15067697502',
        'sale11@xjetl.com',
        'www.etlhyd.com',
        'No.11 Xiquan Road, Anzhou Street, Xianju County, Taizhou City, Zhejiang, China',
      ].join('\n');

      const SIG_HTML = [
        '<table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;font-family:Arial,Helvetica,\'Microsoft YaHei\',sans-serif;font-size:13px;line-height:1.6;color:#333333;margin-top:20px;max-width:520px">',
        '<tr><td style="padding-top:14px;border-top:1px solid #dcdcdc">',
        '<div style="font-size:16px;font-weight:bold;color:#111111;letter-spacing:.3px">Bruce Wan</div>',
        '<div style="color:#6a6a6a;padding:1px 0 8px">Sales Manager&nbsp;|&nbsp;Marketing</div>',
        '<div style="color:#333333;padding-bottom:10px;font-weight:600">Taizhou Eternal Hydraulic Machine Co.,Ltd.</div>',
        '<table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;font-size:13px">',
        '<tr><td style="padding:1px 10px 1px 0;color:#888888;white-space:nowrap">Tel / WhatsApp</td><td style="padding:1px 0"><a href="tel:+8615067697502" style="color:#1a6bb5;text-decoration:none">+86-15067697502</a></td></tr>',
        '<tr><td style="padding:1px 10px 1px 0;color:#888888">Email</td><td style="padding:1px 0"><a href="mailto:sale11@xjetl.com" style="color:#1a6bb5;text-decoration:none">sale11@xjetl.com</a></td></tr>',
        '<tr><td style="padding:1px 10px 1px 0;color:#888888">Website</td><td style="padding:1px 0"><a href="https://www.etlhyd.com" style="color:#1a6bb5;text-decoration:none">www.etlhyd.com</a></td></tr>',
        '</table>',
        '<div style="color:#8a8a8a;font-size:12px;padding-top:10px;line-height:1.5">No.11 Xiquan Road, Anzhou Street, Xianju County,<br>Taizhou City, Zhejiang, China</div>',
        '</td></tr></table>',
      ].join('');

      return h(Section, null,
        h(Card, {
          title: '发件身份与合规',
          right: Btn({ kind: 'primary', disabled: props.busy, onClick: () => props.run('settingsSave', {
            replyTo: form.replyTo, listUnsubscribe: form.listUnsubscribe,
          }), children: '保存' }),
        },
          h('div', { className: 'eb-row' },
            h(Field, { label: 'Reply-To' }, h('input', { className: 'eb-input eb-mono', value: form.replyTo || '', placeholder: 'reply@domain.com', onChange: (e) => set('replyTo', e.target.value) })),
            h(Field, { label: 'List-Unsubscribe' }, h('input', { className: 'eb-input eb-mono', value: form.listUnsubscribe || '', placeholder: '<mailto:unsub@domain.com>', onChange: (e) => set('listUnsubscribe', e.target.value) }))),
          h('p', { className: 'eb-hint' }, '批量发件建议带上 One-Click 退订头与真实 Reply-To，能明显降低进垃圾箱概率。')),

        h(Card, {
          title: '签名档（自动追加在每封邮件末尾）',
          right: [
            Btn({
              size: 'sm',
              onClick: () => { set('signatureText', SIG_TEXT); set('signatureHtml', SIG_HTML); },
              children: '套用推荐排版',
            }),
            Btn({
              kind: 'primary', disabled: props.busy,
              onClick: () => props.run('settingsSave', {
                signatureText: form.signatureText,
                signatureHtml: form.signatureHtml,
              }),
              children: '保存签名',
            }),
          ],
        },
          h('div', { className: 'eb-row', style: { alignItems: 'flex-start' } },
            h(Field, { label: '签名档（纯文本，纯文本邮件用这一份）' },
              h('textarea', {
                className: 'eb-input eb-mono',
                rows: 8,
                value: form.signatureText || '',
                onChange: (e) => set('signatureText', e.target.value),
                style: { width: 360, resize: 'vertical', lineHeight: 1.5 },
              })),
            h(Field, { label: '签名档（HTML，HTML 邮件用这一份）' },
              h('textarea', {
                className: 'eb-input eb-mono',
                rows: 8,
                value: form.signatureHtml || '',
                onChange: (e) => set('signatureHtml', e.target.value),
                style: { width: 620, resize: 'vertical', lineHeight: 1.4, fontSize: 11.5 },
              }))),
          form.signatureHtml
            ? h('div', {
              style: { marginTop: 10, padding: '14px 16px', border: '1px dashed var(--dsw-alias-border-l1)', borderRadius: 8, background: '#ffffff' },
              dangerouslySetInnerHTML: { __html: sanitizeHtml(form.signatureHtml) },
            })
            : h('p', { className: 'eb-hint' }, '还没设置签名。点右上「套用推荐排版」→ 改成你自己的 →「保存签名」。'),
          h('p', { className: 'eb-hint', style: { marginBottom: 0 } },
            '发送时：HTML 邮件追加「签名档（HTML）」，纯文本邮件追加「签名档（纯文本）」。两份都留空 = 不加签名。')),

        h(Card, { title: '发送节奏' },
          h('div', { className: 'eb-row' },
            h(Field, { label: '发送时间窗' }, h('input', { className: 'eb-input', value: form.sendWindow || '', onChange: (e) => set('sendWindow', e.target.value), style: { width: 130 } })),
            h(Field, { label: '最小间隔（秒）' }, num('minIntervalSec')),
            h(Field, { label: '最大间隔（秒）' }, num('maxIntervalSec')),
            h(Field, { label: '每批封数' }, num('batchSize')),
            h(Field, { label: '批间休息（秒）' }, num('batchPauseSec'))),
          h('div', { className: 'eb-row', style: { marginTop: 8 } },
            h(Field, { label: '全局速率（封/秒）' }, num('globalRatePerSec')),
            h(Field, { label: '工作日（1=周一）' }, h('input', { className: 'eb-input', value: form.workdays || '', onChange: (e) => set('workdays', e.target.value), style: { width: 120 } })),
            h(Field, { label: '同收件人冷却（小时）' }, num('recipientCooldownHours')),
            h(Field, { label: '重复策略' },
              h('select', { className: 'eb-select', value: form.repeatPolicy, onChange: (e) => set('repeatPolicy', e.target.value) },
                h('option', { value: 'cooldown' }, '冷却窗内去重'),
                h('option', { value: 'forever' }, '永不重复联系')))),
          h('div', { className: 'eb-row', style: { marginTop: 10 } },
            Btn({ kind: 'primary', disabled: props.busy, onClick: () => props.run('settingsSave', {
              scheduling: {
                sendWindow: form.sendWindow,
                minIntervalSec: form.minIntervalSec, maxIntervalSec: form.maxIntervalSec,
                batchSize: form.batchSize, batchPauseSec: form.batchPauseSec,
                globalRatePerSec: form.globalRatePerSec, recipientCooldownHours: form.recipientCooldownHours,
                domainMaxPerWindow: form.domainMaxPerWindow, domainWindowMinutes: form.domainWindowMinutes,
                domainCircuitMinutes: form.domainCircuitMinutes, repeatPolicy: form.repeatPolicy,
                workdays: String(form.workdays || '').split(/[,，\s]+/).map((x) => Number(x)).filter((n) => n >= 1 && n <= 7),
              },
            }), children: '保存节奏' }),
            Btn({ size: 'sm', onClick: () => setAdvanced((v) => !v), children: advanced ? '收起域名保护' : '域名保护' }))),

        advanced ? h(Card, { title: '域名级防护' },
          h('div', { className: 'eb-row' },
            h(Field, { label: '同域名窗口（分钟）' }, num('domainWindowMinutes')),
            h(Field, { label: '窗口内上限（封）' }, num('domainMaxPerWindow')),
            h(Field, { label: '熔断时长（分钟）' }, num('domainCircuitMinutes'))),
          h('p', { className: 'eb-hint' }, '同一收件域名短时间大量投递最容易触发 SES 限流；这里的窗口与熔断是主动刹车。')) : null,

        h(Card, { title: '垃圾词自检' },
          h('div', { className: 'eb-row' },
            h(Field, { label: '启用' },
              h('select', { className: 'eb-select', value: form.spamCheckEnabled ? '1' : '0', onChange: (e) => set('spamCheckEnabled', e.target.value === '1') },
                h('option', { value: '1' }, '开启'),
                h('option', { value: '0' }, '关闭'))),
            h(Field, { label: 'Block 阈值' }, num('spamBlockThreshold')),
            h(Field, { label: 'Warn 阈值' }, num('spamWarnThreshold')),
            h(Field, { label: '超阈值处理' },
              h('select', { className: 'eb-select', value: form.spamBlockOnFail ? '1' : '0', onChange: (e) => set('spamBlockOnFail', e.target.value === '1') },
                h('option', { value: '1' }, '拦截不发'),
                h('option', { value: '0' }, '只告警'))),
            h('div', { style: { flex: 1 } }),
            Btn({ kind: 'primary', disabled: props.busy, onClick: () => props.run('settingsSave', {
              spamCheck: {
                enabled: form.spamCheckEnabled,
                blockThreshold: form.spamBlockThreshold,
                warnThreshold: form.spamWarnThreshold,
                blockOnFail: form.spamBlockOnFail,
              },
            }), children: '保存自检设置' }))));
    }

    // ---------------------------------------------------------------- 邮件编辑（草稿）
    const MACRO_TAGS = [
      { key: 'title', tag: '%Title%', label: '主题' },
      { key: 'opening', tag: '%Opening%', label: '开场' },
      { key: 'line1', tag: '%Line1%', label: '正文1' },
      { key: 'line2', tag: '%Line2%', label: '正文2' },
      { key: 'line3', tag: '%Line3%', label: '正文3' },
      { key: 'line4', tag: '%Line4%', label: '正文4' },
      { key: 'closing', tag: '%Closing%', label: '结尾' },
    ];
    const VAR_TAGS = [
      { key: 'name', tag: '{{name}}', label: '姓名' },
      { key: 'company', tag: '{{company}}', label: '公司' },
      { key: 'country', tag: '{{country}}', label: '国家' },
      { key: 'email', tag: '{{email}}', label: '邮箱' },
    ];
    // 当前名单可用的变量：默认 4 个，服务端会根据名单实际列（网址/职位/层级…）补全
    let VAR_META = VAR_TAGS.slice();
    function applyVarMeta(smp) {
      const meta = smp && Array.isArray(smp.varMeta) && smp.varMeta.length ? smp.varMeta : null;
      if (!meta) { VAR_META = VAR_TAGS.slice(); return; }
      const seen = new Set();
      const out = [];
      for (const v of meta) {
        const key = String(v.key || '').trim();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push({ key, tag: '{{' + key + '}}', label: String(v.label || key) });
      }
      if (!seen.has('email')) out.push({ key: 'email', tag: '{{email}}', label: '邮箱' });
      VAR_META = out;
    }
    // 命名宏（宏库里的 %Greeting-50% 这类）：id -> { name, rows, sample }
    let NAMED_META = {};
    function applyNamedMeta(smp) {
      const next = {};
      for (const m of ((smp && smp.namedMeta) || [])) next[m.id] = m;
      NAMED_META = next;
      applyVarMeta(smp);
    }
    function namedIdOf(tag) {
      const s = String(tag || '');
      return s.length > 2 && s.charAt(0) === '%' && s.charAt(s.length - 1) === '%' ? s.slice(1, -1) : '';
    }

    // 认三种记号：7 个固定槽 %Title%，命名宏 %Greeting-50%（标识至少含一个字母，避免误伤 "50%-60%"），{{变量}}
    const CHIP_RE = /%(?=[A-Za-z0-9_\-\u4e00-\u9fa5]*[A-Za-z\u4e00-\u9fa5])[A-Za-z0-9_\-\u4e00-\u9fa5]{2,64}%|\{\{[A-Za-z0-9_\-\u4e00-\u9fa5]{1,32}\}\}/g;
    const SKELETON = '<p>Dear {{name}},</p>\n<p></p>\n<p>（在这里插入「宏库」里的宏：正文框上方「宏库：」选一个 → 插入）</p>\n<p></p>';

    function tagMeta(tag) {
      const slot = MACRO_TAGS.find((t) => t.tag === tag);
      if (slot) return { ...slot, kind: 'slot' };
      const v = VAR_META.find((t) => t.tag === tag);
      if (v) return { ...v, kind: 'var' };
      const id = namedIdOf(tag);
      const nm = id && NAMED_META[id];
      return { key: id || tag, tag, label: nm ? nm.name : (id || tag), kind: nm ? 'named' : 'slot' };
    }

    function escHtml(s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function chipKind(tag) {
      const s = String(tag);
      if (s.indexOf('{{') === 0) return 'var';
      const id = namedIdOf(s);
      if (id && NAMED_META[id] && !MACRO_TAGS.some((t) => t.tag === s)) return 'named';
      return 'slot';
    }

    function sanitizeHtml(html) {
      return String(html || '')
        .replace(/<\s*(script|style|iframe|object|embed|form|input)\b[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
        .replace(/<\s*(script|style|iframe|object|embed|form|input)\b[^>]*\/?>/gi, '')
        .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
        .replace(/javascript:/gi, '');
    }

    function htmlToPlain(html) {
      return String(html || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|tr|h[1-6])>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    }

    /** 把 %Title% / {{name}} 这类记号变成编辑器里的可视胶囊（可带样式） */
    function mkChipEl(tag, styleAttr) {
      const meta = tagMeta(tag);
      const chip = document.createElement('span');
      chip.className = 'eb-chip';
      chip.setAttribute('contenteditable', 'false');
      chip.setAttribute('data-tag', tag);
      chip.setAttribute('data-kind', chipKind(tag));
      chip.setAttribute('title', styleAttr ? tag + '（已设样式）' : tag);
      if (styleAttr) chip.setAttribute('style', styleAttr);
      chip.textContent = meta.label;
      return chip;
    }

    function paintChips(root, html) {
      if (!root) return;
      root.innerHTML = html || '';
      // 先把「带样式的记号」（<span style="...">%Title%</span>）还原成带样式的胶囊
      Array.prototype.forEach.call(Array.from(root.querySelectorAll('span[style]')), (span) => {
        if (span.querySelector('*')) return;
        const txt = String(span.textContent || '').trim();
        if (!/^%[^%]{1,64}%$/.test(txt) && !/^\{\{[^}]{1,32}\}\}$/.test(txt)) return;
        const chip = mkChipEl(txt, span.getAttribute('style') || '');
        span.parentNode.replaceChild(chip, span);
      });
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      for (const node of nodes) {
        const text = node.nodeValue || '';
        if (!text) continue;
        CHIP_RE.lastIndex = 0;
        if (!CHIP_RE.test(text)) { CHIP_RE.lastIndex = 0; continue; }
        CHIP_RE.lastIndex = 0;
        const frag = document.createDocumentFragment();
        let last = 0;
        let m;
        while ((m = CHIP_RE.exec(text))) {
          if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
          frag.appendChild(mkChipEl(m[0], ''));
          last = m.index + m[0].length;
        }
        if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
        node.parentNode.replaceChild(frag, node);
      }
    }

    /** 胶囊还原成记号，得到要存盘的 HTML（保留胶囊上的样式） */
    function stripChips(root) {
      if (!root) return '';
      const clone = root.cloneNode(true);
      Array.prototype.forEach.call(clone.querySelectorAll('.eb-chip'), (chip) => {
        const tag = chip.getAttribute('data-tag') || '';
        const st = String(chip.getAttribute('style') || '').trim();
        if (st) {
          const span = document.createElement('span');
          span.setAttribute('style', st);
          span.appendChild(document.createTextNode(tag));
          chip.parentNode.replaceChild(span, chip);
        } else {
          chip.parentNode.replaceChild(document.createTextNode(tag), chip);
        }
      });
      return clone.innerHTML;
    }

    function fillTemplate(html, sample, withSig) {
      if (sample) applyNamedMeta(sample);
      let out = String(html || '');
      const macros = (sample && sample.macros) || {};
      for (const t of MACRO_TAGS) out = out.split(t.tag).join(macros[t.key] || '');
      // 命名宏：预览时每个宏随机抽一句（发送时由服务端逐封重新抽）
      for (const id of Object.keys(NAMED_META)) out = out.split('%' + id + '%').join(NAMED_META[id].sample || '');
      const rec = (sample && sample.recipient) || {};
      const vals = (sample && sample.sampleVars) || {};
      for (const v of VAR_META) {
        let value = vals[v.key] !== undefined && vals[v.key] !== null && String(vals[v.key]).length
          ? vals[v.key]
          : (rec[v.key] || '');
        // 姓名类变量为空 → 兜底「Sir or Madam」（与服务端 fillVariables 一致）
        if (!String(value).trim() && ['name', 'fullname', 'FullName', 'Name', 'contact'].indexOf(v.key) >= 0) value = 'Sir or Madam';
        out = out.split(v.tag).join(String(value));
      }
      const body = sanitizeHtml(out);
      // 主题行等其他地方复用时不要拼签名
      if (withSig === false) return body;
      const sig = sample && sample.signatureHtml ? sanitizeHtml(sample.signatureHtml) : '';
      return body + (sig ? '<div class="eb-sig">' + sig + '</div>' : '');
    }

    function EditorTab(props) {
      const { notify, refresh, busy } = props;
      const [templates, setTemplates] = useState([]);
      const [sample, setSample] = useState(null);
      const [activeId, setActiveId] = useState('');
      const [name, setName] = useState('');
      const [subject, setSubject] = useState('%Title%');
      const [mode, setMode] = useState('design');
      const [source, setSource] = useState('');
      const [preview, setPreview] = useState({ html: '', text: '', subject: '' });
      const [dirty, setDirty] = useState(false);
      const [imgUrl, setImgUrl] = useState('');
      const [linkUrl, setLinkUrl] = useState('');
      const [seq, setSeq] = useState(0);
      const [namedPick, setNamedPick] = useState('');
      const [subjPick, setSubjPick] = useState('');
      const [booted, setBooted] = useState(false);
      // ---- 底部发送栏：工作簿 → 分组 → 勾选账号 ----
      const [wbs, setWbs] = useState([]);
      const [wbId, setWbId] = useState('');
      const [viewLocal, setViewLocal] = useState(null);
      const [grps, setGrps] = useState([]);
      const [sendAccts, setSendAccts] = useState([]);
      const [sendLimit, setSendLimit] = useState('');
      const [sendRes, setSendRes] = useState(null);
      const [sending, setSending] = useState(false);
      const [testTo, setTestTo] = useState('wx714713712a@gmail.com');
      const [testBusy, setTestBusy] = useState(false);
      const [testMsg, setTestMsg] = useState('');
      const [previewList, setPreviewList] = useState(null);
      const [previewBusy, setPreviewBusy] = useState(false);
      const editorRef = useRef(null);

      const readCanonical = useCallback(() => {
        if (mode === 'source') return source;
        return stripChips(editorRef.current);
      }, [mode, source]);

      const runPreview = useCallback(() => {
        const canon = readCanonical();
        const html = fillTemplate(canon, sample);
        const filledSubject = fillTemplate(String(subject || ''), sample, false).replace(/<[^>]+>/g, '');
        setPreview({ html, text: htmlToPlain(html), subject: filledSubject });
      }, [readCanonical, sample, subject]);

      const doPreviewBatch = useCallback(async (silent) => {
        setPreviewBusy(true);
        try {
          const r = await api('editorPreviewBatch', {
            subject: String(subject || ''),
            html: readCanonical(),
            workbookId: wbId,
            groups: grps,
            count: 20,
          });
          if (r && r.ok) {
            setPreviewList(r);
            if (!silent) notify(r.message || ('已生成 ' + r.count + ' 封预览'), 'ok');
          } else {
            setPreviewList(null);
            if (!silent) notify((r && r.error) || '批量预览失败', 'err');
          }
        } finally {
          setPreviewBusy(false);
        }
      }, [readCanonical, subject, wbId, grps, notify]);

      const batchKeyRef = useRef('');
      useEffect(() => {
        if (!activeId) return;
        const key = activeId + '|' + wbId + '|' + (grps || []).join(',');
        const t = setTimeout(() => {
          batchKeyRef.current = key;
          doPreviewBatch(true);
        }, 600);
        return () => clearTimeout(t);
      }, [activeId, wbId, grps, doPreviewBatch]);

      const openTemplate = useCallback(async (id) => {
        if (!id) return;
        const r = await api('templateGet', { id });
        if (!r || !r.ok) { notify((r && r.error) || '模板读取失败', 'err'); return; }
        const tp = r.template || {};
        setActiveId(id);
        setName(tp.name || '');
        setSubject(tp.subject || '');
        setSource(tp.html || '');
        setMode('design');
        setDirty(false);
        setSeq((n) => n + 1);
      }, [notify]);

      useEffect(() => {
        (async () => {
          const [list, smp] = await Promise.all([api('templatesList'), api('editorSample')]);
          if (smp && smp.ok) { applyNamedMeta(smp); setSample(smp); }
          else if (smp && smp.error) notify('编辑器初始化失败：' + smp.error, 'err');
          if (list && list.ok) {
            setTemplates(list.templates || []);
            setBooted(true);
            const first = (list.templates || [])[0];
            if (first) await openTemplate(first.id);
            else {
              setName('新模板 1');
              setSubject('');
              setSource(SKELETON);
              setSeq((n) => n + 1);
            }
          } else {
            setBooted(true);
          }
        })();
      }, [openTemplate]);

      // 画布只在「切换模板 / 新建 / 从源码切回设计」时重绘，避免打断输入光标
      useEffect(() => {
        if (mode !== 'design') return;
        paintChips(editorRef.current, source || '');
        if (source && editorRef.current) runPreview();
      }, [seq, mode]);

      useEffect(() => {
        if (!sample) return;
        // 宏库加载完成后重绘一次，让 %标识% 显示成宏名称（用当前正文，不覆盖用户的输入）
        if (mode === 'design' && editorRef.current) {
          try { paintChips(editorRef.current, stripChips(editorRef.current)); } catch (err) { /* ignore */ }
        }
        runPreview();
      }, [sample]);

      // 从「邮件模板」页点「编辑」进来时，自动打开指定模板
      useEffect(() => {
        if (props.initialId && props.initialId !== activeId) openTemplate(props.initialId);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [props.initialId]);

      // ---- 发送栏数据：工作簿列表 + 默认勾选全部启用账号 ----
      const loadWbs = useCallback(async () => {
        const r = await api('recipientsWorkbooks');
        if (!r || !r.ok) return;
        const list = r.workbooks || [];
        setWbs(list);
        setViewLocal(r.view || null);
        setWbId((cur) => {
          if (cur && cur !== '__view' && list.some((w) => w.id === cur)) return cur;
          const v = r.view;
          if (v && v.count) return '__view';
          const act = (r.active && r.active.workbookId) || '';
          return list.some((w) => w.id === act) ? act : (list[0] ? list[0].id : '');
        });
        setGrps((cur) => {
          const act = (r.active && r.active.workbookId === ((r.workbooks || [])[0] || {}).id && r.active.groups) || [];
          return cur && cur.length ? cur : act;
        });
      }, []);

      useEffect(() => { loadWbs(); }, [loadWbs]);

      useEffect(() => {
        const accts = ((props.st && props.st.accounts) || []).filter((a) => a.enabled !== false);
        setSendAccts((cur) => (cur && cur.length ? cur.filter((e) => accts.some((a) => a.email === e)) : accts.map((a) => a.email)));
      }, [props.st]);

      const curWb = wbs.find((w) => w.id === wbId) || null;
      const view = viewLocal || ((props.st.recipients || {}).view) || null;
      const isView = wbId === '__view';

      const sendPayload = () => ({
        templateId: activeId || undefined,
        subject: String(subject || ''),
        html: readCanonical(),
        workbookId: isView ? '__view' : (wbId || undefined),
        source: isView ? 'view' : 'workbook',
        groups: isView ? [] : grps,
        accountEmails: sendAccts,
        limit: Number(sendLimit) || undefined,
      });

      const doTestSend = async () => {
        if (!String(testTo || '').trim()) { notify('先填测试邮箱', 'warn'); return; }
        setTestBusy(true);
        setTestMsg('');
        try {
          const r = await api('editorTestSend', Object.assign(sendPayload(), { to: String(testTo).trim() }));
          if (r && r.ok) { setTestMsg(r.message || '测试邮件已发出'); notify(r.message || '测试邮件已发出', 'ok'); }
          else { setTestMsg((r && r.error) || '发送失败'); notify((r && r.error) || '发送失败', 'err'); }
        } finally { setTestBusy(false); }
      };

      const doPreviewSend = async () => {
        setSending(true);
        try {
          const r = await api('editorSendPreview', sendPayload());
          setSendRes(r || null);
          if (!r || !r.ok) notify((r && r.error) || '预览失败', 'err');
          else await loadWbs();
        } finally { setSending(false); }
      };

      const doConfirmSend = async () => {
        setSending(true);
        try {
          const r = await api('editorSendStart', sendPayload());
          setSendRes(r || null);
          if (!r || !r.ok) { notify((r && r.error) || '发送失败', 'err'); return; }
          notify('已放行，后台开始发送', 'ok');
          if (props.refresh) props.refresh();
        } finally { setSending(false); }
      };

      const newTemplate = () => {
        setActiveId('');
        setName('新模板 ' + (templates.length + 1));
        setSubject('%Title%');
        setSource(SKELETON);
        setMode('design');
        setDirty(true);
        setSeq((n) => n + 1);
      };

      const save = async () => {
        const html = readCanonical();
        if (!String(html || '').trim()) { notify('正文是空的', 'err'); return; }
        const r = await api('templateSave', { id: activeId || undefined, name, subject, html });
        if (!r || !r.ok) { notify((r && r.error) || '保存失败', 'err'); return; }
        setActiveId(r.id || activeId);
        setTemplates(r.templates || templates);
        setDirty(false);
        notify(r.message || '已保存', 'ok');
      };

      const saveAs = async () => {
        const html = readCanonical();
        if (!String(html || '').trim()) { notify('正文是空的', 'err'); return; }
        const r = await api('templateSave', { name: (name || '模板') + ' 副本 ' + new Date().toLocaleTimeString().replace(/:/g, ''), subject, html });
        if (!r || !r.ok) { notify((r && r.error) || '保存失败', 'err'); return; }
        setActiveId(r.id || '');
        setTemplates(r.templates || templates);
        setDirty(false);
        notify('已另存为新模板', 'ok');
      };

      const remove = async () => {
        if (!activeId) { notify('当前是未保存的新模板', 'err'); return; }
        const r = await api('templateDelete', { id: activeId });
        if (!r || !r.ok) { notify((r && r.error) || '删除失败', 'err'); return; }
        setTemplates(r.templates || []);
        setActiveId('');
        setName('新模板');
        setSource(SKELETON);
        setDirty(false);
        setSeq((n) => n + 1);
        notify(r.message || '已删除', 'ok');
      };

      const switchMode = () => {
        if (mode === 'design') {
          setSource(stripChips(editorRef.current));
          setMode('source');
          return;
        }
        setMode('design');
        setSeq((n) => n + 1);
      };

      const FONT_PX = { 1: '10px', 2: '13px', 3: '16px', 4: '18px', 5: '24px', 6: '32px', 7: '48px' };
      /** 把工具栏的格式化命令作用在「选中的宏胶囊」上 */
      const styleChip = (chip, cmd, val) => {
        if (!chip) return false;
        const s = chip.style;
        if (cmd === 'bold') { s.fontWeight = (s.fontWeight === '700' || s.fontWeight === 'bold') ? 'normal' : '700'; return true; }
        if (cmd === 'italic') { s.fontStyle = s.fontStyle === 'italic' ? 'normal' : 'italic'; return true; }
        if (cmd === 'underline') { s.textDecoration = String(s.textDecoration || '').indexOf('underline') >= 0 ? 'none' : 'underline'; return true; }
        if (cmd === 'strikeThrough') { s.textDecoration = String(s.textDecoration || '').indexOf('line-through') >= 0 ? 'none' : 'line-through'; return true; }
        if (cmd === 'foreColor') { s.color = val; return true; }
        if (cmd === 'hiliteColor' || cmd === 'backColor') { s.backgroundColor = val; return true; }
        if (cmd === 'fontSize') { s.fontSize = FONT_PX[String(val)] || (String(val).indexOf('px') > 0 ? String(val) : '16px'); return true; }
        if (cmd === 'removeFormat') { chip.removeAttribute('style'); return true; }
        return false;
      };

      const exec = (cmd, val) => {
        if (mode !== 'design') { notify('源码模式下不能格式化，先切回设计视图', 'err'); return; }
        const el = editorRef.current;
        if (!el) return;
        // 选中了某个宏胶囊：样式直接加在记号上（发给客户时也带着这个样式）
        const chip = selChipRef.current;
        if (chip && el.contains(chip) && styleChip(chip, cmd, val)) {
          setDirty(true);
          runPreview();
          return;
        }
        el.focus();
        try {
          document.execCommand('styleWithCSS', false, true);
          document.execCommand(cmd, false, val);
        } catch (err) { /* ignore */ }
        setDirty(true);
        runPreview();
      };

      const insertTag = (tag, label) => {
        if (mode !== 'design') { notify('源码模式下请直接输入 ' + tag, 'err'); return; }
        const el = editorRef.current;
        if (!el) return;
        el.focus();
        const html = '<span class="eb-chip" contenteditable="false" data-tag="' + escHtml(tag)
          + '" data-kind="' + chipKind(tag) + '" title="' + escHtml(tag) + '">' + escHtml(label) + '</span>&nbsp;';
        try { document.execCommand('insertHTML', false, html); } catch (err) { /* ignore */ }
        setDirty(true);
        runPreview();
      };

      // 替换正文里已选中的那张图（比"删掉再插一张"更直观，也避免旧图残留）
      const replaceImage = () => {
        const url = String(imgUrl || '').trim();
        if (!url) { notify('先在上面的输入框填新的图片地址', 'err'); return; }
        if (!/^https?:\/\//i.test(url)) { notify('图片地址要以 http(s):// 开头', 'err'); return; }
        const el = editorRef.current;
        const img = selImgRef.current;
        if (!el || !img || !el.contains(img)) { notify('先在正文里点一下那张图，选中它，再点"换图"', 'warn'); return; }
        img.setAttribute('src', url);
        img.removeAttribute('srcset');
        img.style.width = '';
        img.style.height = '';
        img.style.maxWidth = '100%';
        setDirty(true);
        clearImg();
        runPreview();
        notify('已换成新图片', 'ok');
      };

      const insertImage = () => {
        const url = String(imgUrl || '').trim();
        if (!url) { notify('先填图片地址', 'err'); return; }
        if (!/^https?:\/\//i.test(url)) { notify('图片地址要以 http(s):// 开头', 'err'); return; }
        if (mode !== 'design') { notify('先在设计视图里插图', 'err'); return; }
        const el = editorRef.current;
        if (!el) return;
        el.focus();
        const html = '<p style="margin:12px 0"><img src="' + escHtml(url) + '" alt="" style="max-width:100%;height:auto;border-radius:6px"></p>';
        try { document.execCommand('insertHTML', false, html); } catch (err) { /* ignore */ }
        setDirty(true);
        runPreview();
      };

      const insertLink = () => {
        const url = String(linkUrl || '').trim();
        if (!url) { notify('先填链接地址', 'err'); return; }
        exec('createLink', url);
      };

      const activeSendId = (props.st && props.st.activeTemplate && props.st.activeTemplate.id) || '';
      const activateSend = async () => {
        if (!activeId) { notify('先保存模板，再设为发送模板', 'err'); return; }
        const r = await api('templateActivate', { id: activeId });
        notify((r && (r.message || r.error)) || '已更新', r && r.ok ? 'ok' : 'err');
        if (props.refresh) props.refresh();
      };

      // ---- 图片：点选后 8 向缩放；从外部拖入图片地址显示插入位置 ----
      const wrapRef = useRef(null);
      const selImgRef = useRef(null);
      const selChipRef = useRef(null);
      const dragRef = useRef(null);
      const [selBox, setSelBox] = useState(null);
      const [dropTop, setDropTop] = useState(null);

      const measureImg = useCallback(() => {
        const el = editorRef.current;
        const wrap = wrapRef.current;
        const img = selImgRef.current;
        if (!el || !wrap || !img || !el.contains(img)) { setSelBox(null); return; }
        const r = img.getBoundingClientRect();
        const c = wrap.getBoundingClientRect();
        setSelBox({ left: r.left - c.left, top: r.top - c.top, width: r.width, height: r.height });
      }, []);

      const clearImg = useCallback(() => { selImgRef.current = null; setSelBox(null); }, []);

      useEffect(() => {
        const el = editorRef.current;
        if (!el) return undefined;
        const onScroll = () => { if (selImgRef.current) measureImg(); };
        el.addEventListener('scroll', onScroll);
        window.addEventListener('resize', onScroll);
        return () => { el.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onScroll); };
      }, [measureImg, seq, mode]);

      useEffect(() => { clearImg(); }, [seq, mode, clearImg]);

      const pickImg = (target) => {
        const el = editorRef.current;
        if (!el) return false;
        const img = target && target.closest ? target.closest('img') : null;
        if (img && el.contains(img)) { selImgRef.current = img; measureImg(); return true; }
        return false;
      };

      const startResize = (e, dir) => {
        const img = selImgRef.current;
        if (!img) return;
        e.preventDefault();
        e.stopPropagation();
        const start = { x: e.clientX, y: e.clientY, w: img.getBoundingClientRect().width, h: img.getBoundingClientRect().height };
        dragRef.current = { dir, start, img };
        const move = (ev) => {
          const d = dragRef.current;
          if (!d) return;
          const dx = ev.clientX - d.start.x;
          const dy = ev.clientY - d.start.y;
          let w = d.start.w;
          let h = d.start.h;
          const ratio = d.start.h / Math.max(1, d.start.w);
          if (dir.indexOf('e') >= 0) w = d.start.w + dx;
          if (dir.indexOf('w') >= 0) w = d.start.w - dx;
          if (dir.indexOf('s') >= 0) h = d.start.h + dy;
          if (dir.indexOf('n') >= 0) h = d.start.h - dy;
          w = Math.max(32, Math.min(1200, w));
          h = Math.max(20, Math.min(1200, h));
          if (dir.length === 1) {
            if (dir === 'e' || dir === 'w') h = Math.round(w * ratio);
            else w = Math.round(h / ratio);
          }
          d.img.style.width = Math.round(w) + 'px';
          d.img.style.height = Math.round(h) + 'px';
          d.img.style.maxWidth = 'none';
          measureImg();
        };
        const up = () => {
          dragRef.current = null;
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          setDirty(true);
          runPreview();
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      };

      const onCanvasMouseDown = (e) => { if (pickImg(e.target)) e.preventDefault(); };
      const clearChip = useCallback(() => {
        const c = selChipRef.current;
        if (c && c.parentNode) c.classList.remove('eb-chip-sel');
        selChipRef.current = null;
      }, []);
      const selectChip = (chip) => {
        if (!chip) return;
        if (selChipRef.current && selChipRef.current !== chip) selChipRef.current.classList.remove('eb-chip-sel');
        selChipRef.current = chip;
        chip.classList.add('eb-chip-sel');
      };
      const onCanvasClick = (e) => {
        const chip = e.target && e.target.closest ? e.target.closest('.eb-chip') : null;
        if (chip) { selectChip(chip); clearImg(); return; }
        clearChip();
        if (!pickImg(e.target)) clearImg();
      };
      const onCanvasKeyDown = (e) => {
        const img = selImgRef.current;
        if (!img) return;
        if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          img.remove();
          clearImg();
          setDirty(true);
          runPreview();
        } else if (e.key === 'Escape') {
          clearImg();
        }
      };
      const onDragOver = (e) => {
        const dt = e.dataTransfer;
        const types = dt ? Array.from(dt.types || []) : [];
        if (!types.some((t) => t === 'text/uri-list' || t === 'text/plain' || t === 'Files')) return;
        e.preventDefault();
        dt.dropEffect = 'copy';
        const wrap = wrapRef.current;
        const el = editorRef.current;
        if (!wrap || !el) return;
        const c = wrap.getBoundingClientRect();
        setDropTop(Math.max(0, Math.min(el.scrollHeight, e.clientY - c.top)));
      };
      const onDragLeave = () => setDropTop(null);
      const onDrop = (e) => {
        setDropTop(null);
        const dt = e.dataTransfer;
        if (!dt) return;
        const raw = String(dt.getData('text/uri-list') || dt.getData('text/plain') || '');
        const url = (raw.split(/[\r\n]+/).find((u) => /^https?:\/\//i.test(String(u).trim())) || '').trim();
        if (!url) { notify('只支持拖入图片地址（http/https 链接）', 'err'); return; }
        e.preventDefault();
        const el = editorRef.current;
        if (!el) return;
        try {
          let rng = null;
          if (document.caretRangeFromPoint) rng = document.caretRangeFromPoint(e.clientX, e.clientY);
          else if (document.caretPositionFromPoint) {
            const p = document.caretPositionFromPoint(e.clientX, e.clientY);
            if (p) { rng = document.createRange(); rng.setStart(p.offsetNode, p.offset); rng.collapse(true); }
          }
          const sel = window.getSelection();
          if (rng) { sel.removeAllRanges(); sel.addRange(rng); }
          el.focus();
          document.execCommand('insertHTML', false, '<p style="margin:12px 0"><img src="' + escHtml(url) + '" alt="" style="max-width:100%;height:auto;border-radius:6px"></p>');
          setDirty(true);
          runPreview();
        } catch (err) {
          notify('插入失败：' + (err && err.message ? err.message : err), 'err');
        }
      };

      const checks = useMemo(() => {
        const out = [];
        const html = preview.html || '';
        const allMacros = Array.from(new Set(html.match(/%[A-Za-z0-9_\-\u4e00-\u9fa5]{2,64}%/g) || []));
        const slotTags = allMacros.filter((t) => MACRO_TAGS.some((x) => x.tag === t));
        const unknown = allMacros.filter((t) => !MACRO_TAGS.some((x) => x.tag === t) && !NAMED_META[namedIdOf(t)]);
        out.push(slotTags.length
          ? { tone: 'err', text: '模板里还有 7 槽记号（已停用）：' + slotTags.slice(0, 3).join(' ') + '，请换成「宏库」里的宏' }
          : unknown.length
            ? { tone: 'err', text: '有 ' + unknown.length + ' 个宏没被替换：' + unknown.slice(0, 3).join(' ') + '（宏库里没这个标识？）' }
            : { tone: 'ok', text: '宏全部已替换（预览用的是随机样本）' });
        const subjTags = Array.from(new Set(String(subject || '').match(/%[A-Za-z0-9_\-\u4e00-\u9fa5]{2,64}%/g) || []));
        const subjSlot = subjTags.filter((t) => MACRO_TAGS.some((x) => x.tag === t));
        const subjUnknown = subjTags.filter((t) => !MACRO_TAGS.some((x) => x.tag === t) && !NAMED_META[namedIdOf(t)]);
        if (subjSlot.length) {
          out.push({ tone: 'err', text: '邮件标题里有 7 槽记号（已停用）：' + subjSlot.join(' ') + '，请换成标题宏' });
        } else if (subjUnknown.length) {
          out.push({ tone: 'err', text: '邮件标题里的宏没被替换：' + subjUnknown.join(' ') + '（宏库里没这个标识？）' });
        }
        const usedVars = Array.from(new Set(html.match(/\{\{[A-Za-z0-9_\-\u4e00-\u9fa5]{1,32}\}\}/g) || []));        const missingVars = usedVars.filter((t) => !VAR_META.some((v) => v.tag === t));
        out.push(missingVars.length
          ? { tone: 'warn', text: '模板里有 ' + missingVars.length + ' 个变量名单里没有：' + missingVars.slice(0, 3).join(' ') + '（会发成空白）' }
          : { tone: 'ok', text: '变量：' + VAR_META.map((v) => v.label).join('、') + '（名单里都有）' });
        const imgs = (html.match(/<img\b/gi) || []).length;
        out.push({ tone: imgs > 1 ? 'warn' : 'ok', text: '正文图片 ' + imgs + ' 张' + (imgs > 1 ? '（建议 ≤ 1 张，图片多容易进垃圾箱）' : '') });
        const words = preview.text ? preview.text.split(/\s+/).filter(Boolean).length : 0;
        out.push({ tone: words > 180 ? 'warn' : 'ok', text: '纯文本 ' + words + ' 词 / ' + preview.text.length + ' 字符' + (words > 180 ? '（偏长，50–125 词最稳）' : '') });
        out.push({ tone: sample && sample.signatureHtml ? 'ok' : 'warn', text: sample && sample.signatureHtml ? '签名：已配置，发送时自动追加' : '签名：未配置（到「发送设置」里补）' });
        const libIds = Object.keys(NAMED_META || {});
        if (!sample) {
          out.push({ tone: 'warn', text: '正在读取宏库与样例收件人…' });
        } else if (!libIds.length) {
          out.push({ tone: 'warn', text: '宏库是空的：到「宏库」页签新建，或在「宏素材」里整理好点「导入到宏库」' });
        } else {
          out.push({ tone: 'ok', text: '宏库可用 ' + libIds.length + ' 个：' + libIds.slice(0, 4).map((id) => (NAMED_META[id] || {}).name || id).join('、') + (libIds.length > 4 ? ' …' : '') });
        }
        return out;
      }, [preview, sample, readCanonical, mode, source]);

      const toolbar = h('div', { className: 'eb-ed-toolbar' },
        h('button', { type: 'button', className: 'eb-tool', 'data-strong': 'true', title: '粗体', onClick: () => exec('bold') }, 'B'),
        h('button', { type: 'button', className: 'eb-tool', title: '斜体', style: { fontStyle: 'italic' }, onClick: () => exec('italic') }, 'I'),
        h('button', { type: 'button', className: 'eb-tool', title: '下划线', style: { textDecoration: 'underline' }, onClick: () => exec('underline') }, 'U'),
        h('span', { className: 'eb-tool-sep' }),
        h('select', {
          className: 'eb-select', style: { width: '78px', padding: '2px 4px', fontSize: '11.5px' },
          onChange: (e) => {
            const v = e.target.value;
            if (v) exec('fontSize', v);
            e.target.value = '';
          },
          defaultValue: '',
          title: '字号',
        },
        h('option', { value: '' }, '字号'),
        h('option', { value: '2' }, '小'),
        h('option', { value: '3' }, '常规'),
        h('option', { value: '4' }, '大'),
        h('option', { value: '5' }, '更大'),
        h('option', { value: '6' }, '标题')),
        h('input', {
          type: 'color', title: '文字颜色', defaultValue: '#333333',
          style: { width: '26px', height: '24px', padding: '1px', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '5px', background: 'transparent' },
          onChange: (e) => exec('foreColor', e.target.value),
        }),
        h('input', {
          type: 'color', title: '文字背景色（也叫高亮）', defaultValue: '#ffff00',
          style: { width: '26px', height: '24px', padding: '1px', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '5px', background: 'transparent' },
          onChange: (e) => exec('hiliteColor', e.target.value),
        }),
        h('span', { className: 'eb-tool-sep' }),
        h('button', { type: 'button', className: 'eb-tool', title: '左对齐', onClick: () => exec('justifyLeft') }, '⇤'),
        h('button', { type: 'button', className: 'eb-tool', title: '居中', onClick: () => exec('justifyCenter') }, '⇔'),
        h('button', { type: 'button', className: 'eb-tool', title: '右对齐', onClick: () => exec('justifyRight') }, '⇥'),
        h('button', { type: 'button', className: 'eb-tool', title: '无序列表', onClick: () => exec('insertUnorderedList') }, '•'),
        h('span', { className: 'eb-tool-sep' }),
        h('button', { type: 'button', className: 'eb-tool', title: '清除格式', onClick: () => exec('removeFormat') }, 'Tx'),
        h('button', { type: 'button', className: 'eb-tool', title: '撤销', onClick: () => exec('undo') }, '↺'),
        h('span', { className: 'eb-tool-sep' }),
        h('input', {
          className: 'eb-input', placeholder: '图片 URL（https://…）', value: imgUrl,
          style: { width: '168px', padding: '2px 6px', fontSize: '11.5px' },
          onChange: (e) => setImgUrl(e.target.value),
        }),
        h('button', { type: 'button', className: 'eb-tool', title: '插入图片', onClick: insertImage }, '图片'),
        h('button', { type: 'button', className: 'eb-tool', title: '选中正文里的图后，用上面的 URL 换掉它', onClick: replaceImage }, '换图'),
        h('input', {
          className: 'eb-input', placeholder: '链接 URL', value: linkUrl,
          style: { width: '118px', padding: '2px 6px', fontSize: '11.5px' },
          onChange: (e) => setLinkUrl(e.target.value),
        }),
        h('button', { type: 'button', className: 'eb-tool', title: '给选中文字加链接', onClick: insertLink }, '链接'));

      const namedList = (sample && sample.namedMeta) || [];
      const titleMacros = namedList.filter((m) => /标题|主题|标题行|tittle|title|biaoti|subject/i.test(String(m.id) + ' ' + String(m.name)));
      const subjectFilled = fillTemplate(String(subject || ''), sample, false).replace(/<[^>]+>/g, '');
      const chips = h('div', { className: 'eb-chips' },
        h('span', { className: 'eb-chips-label' }, '变量：'),
        VAR_META.map((v) => h('button', {
          key: v.key, type: 'button', className: 'eb-chip-rep', 'data-kind': 'var', title: '插入 ' + v.tag,
          onClick: () => insertTag(v.tag, v.label),
        }, v.label)),
        h('span', { className: 'eb-tool-sep' }),
        h('span', { className: 'eb-chips-label' }, '宏库：'),
        h('select', {
          className: 'eb-select',
          value: namedPick,
          style: { width: '150px', padding: '1px 4px', fontSize: '11.5px' },
          onChange: (e) => setNamedPick(e.target.value),
          title: '从「宏库」页签里的宏中选一个插入',
        },
        h('option', { value: '' }, namedList.length ? '选择宏…' : '宏库是空的'),
        namedList.map((m) => h('option', { key: m.id, value: m.id }, m.name + '（' + m.rows + ' 句）'))),
        Btn({
          size: 'sm', kind: 'ghost', disabled: !namedPick,
          onClick: () => { insertTag('%' + namedPick + '%', (NAMED_META[namedPick] || {}).name || namedPick); setNamedPick(''); },
          children: '插入正文',
        }),
        Btn({
          size: 'sm', kind: 'ghost', disabled: !namedPick,
          onClick: () => {
            setSubject((s) => (String(s || '').trim() ? String(s) + ' %' + namedPick + '%' : '%' + namedPick + '%'));
            setNamedPick('');
            setDirty(true);
          },
          title: '把这个宏插到「邮件标题」',
          children: '→标题',
        }),
        namedList.length
          ? h('span', { className: 'eb-hint', style: { marginLeft: '2px' } }, '共 ' + namedList.length + ' 个，插入后显示为 ' + '%标识%')
          : null,
        h('span', { className: 'eb-hint', style: { marginLeft: '6px' } }, '· 点正文里的宏再点上方 B/I/U/颜色/字号，可给这个宏单独设样式（发出去也带）'));

      const side = h('div', { className: 'eb-ed-side' },
        h('div', { className: 'eb-row' },
          Btn({ size: 'sm', onClick: newTemplate, children: '新建' }),
          Btn({ size: 'sm', kind: 'ghost', onClick: remove, children: '删除' })),
        templates.length
          ? templates.map((t) => h('button', {
            key: t.id, type: 'button', className: 'eb-ed-item',
            'data-active': String(activeId === t.id),
            onClick: () => openTemplate(t.id),
          },
          h('b', null, t.name || '未命名'),
          h('small', null, (t.subject || '（无主题）') + ' · ' + (t.size || 0) + 'B')))
          : h('div', { className: 'eb-empty' }, '还没有模板，点「新建」开始'),
        h('div', { className: 'eb-hint', style: { marginTop: '4px', lineHeight: '1.6' } },
          '模板是 HTML 版式，%宏% 与 {{变量}} 在发送时逐封替换；宏库决定词句，模板决定版式。'));

      const center = h('div', null,
        h('div', { className: 'eb-row', style: { marginBottom: '8px' } },
          h('label', { className: 'eb-field', style: { flex: '0 0 168px' } },
            h('span', null, '模板名'),
            h('input', { className: 'eb-input', value: name, onChange: (e) => { setName(e.target.value); setDirty(true); } })),
          h('label', { className: 'eb-field', style: { flex: '1 1 320px' } },
            h('span', null, '邮件标题（可插入标题宏）'),
            h('div', { className: 'eb-row', style: { gap: '4px', flexWrap: 'nowrap' } },
              h('input', {
                className: 'eb-input', value: subject,
                placeholder: '纯文字，或 %biaoti_hangye-EN% 这样的标题宏',
                onChange: (e) => { setSubject(e.target.value); setDirty(true); },
              }),
              h('select', {
                className: 'eb-select', value: subjPick,
                style: { width: '168px', padding: '2px 4px', fontSize: '11.5px' },
                onChange: (e) => setSubjPick(e.target.value),
                title: '从宏库里挑一个标题宏',
              },
              h('option', { value: '' }, '标题宏…'),
              titleMacros.length
                ? titleMacros.map((m) => h('option', { key: m.id, value: m.id }, m.name + '（' + m.rows + ' 句）'))
                : h('option', { value: '' }, '（宏库里没有标题类宏）')),
              Btn({
                size: 'sm', kind: 'ghost', disabled: !subjPick,
                onClick: () => {
                  setSubject((s) => (String(s || '').trim() ? String(s) + ' %' + subjPick + '%' : '%' + subjPick + '%'));
                  setSubjPick('');
                  setDirty(true);
                },
                children: '插入',
              })),
            h('div', { className: 'eb-hint', style: { marginTop: '2px' } },
              subject
                ? ('预览：' + (subjectFilled || '（空）'))
                : '邮件标题支持 %宏% + 文字组合，例如 %biaoti_hangye-EN% - ETLHYD')),
          Btn({ size: 'sm', onClick: save, disabled: busy, children: '保存为模板' }),
          Btn({ size: 'sm', kind: 'ghost', onClick: saveAs, disabled: busy, children: '另存为新模板' }),
          activeSendId && activeSendId === activeId
            ? Badge({ tone: 'ok', children: '发送模板' })
            : Btn({ size: 'sm', kind: 'ghost', onClick: activateSend, disabled: !activeId, children: '设为发送模板' }),
          Btn({ size: 'sm', kind: 'ghost', onClick: () => { runPreview(); notify('模板体检已刷新', 'ok'); }, children: '检查模板' }),
          Btn({ size: 'sm', kind: 'ghost', onClick: switchMode, children: mode === 'design' ? '看源码' : '回设计' }),
          dirty ? Badge({ tone: 'warn', children: '未保存' }) : Badge({ tone: 'ok', children: '已保存' })),
        mode === 'design'
          ? h('div', null, toolbar, chips, h('div', { className: 'eb-ed-wrap', ref: wrapRef },
            h('div', {
              className: 'eb-ed-canvas',
              ref: editorRef,
              contentEditable: true,
              suppressContentEditableWarning: true,
              spellCheck: false,
              onInput: () => { setDirty(true); runPreview(); },
              onDoubleClick: (ev) => {
                // 双击图片：用上面输入框里的地址直接换掉它（不依赖工具栏按钮位置）
                const t = ev.target;
                if (t && t.tagName === 'IMG') {
                  ev.preventDefault();
                  selImgRef.current = t;
                  replaceImage();
                }
              },
              onMouseDown: onCanvasMouseDown,
              onClick: onCanvasClick,
              onKeyDown: onCanvasKeyDown,
              onDragOver,
              onDragLeave,
              onDrop,
            }),
            selBox
              ? h('div', { className: 'eb-imgsize', style: { left: selBox.left, top: selBox.top, width: selBox.width, height: selBox.height } },
                ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((dir) => h('div', {
                  key: dir,
                  className: 'eb-imgsize-h eb-h-' + dir,
                  onMouseDown: (ev) => startResize(ev, dir),
                })))
              : null,
            dropTop !== null
              ? h('div', { className: 'eb-dropmarker', style: { top: dropTop } })
              : null))
          : h('div', null, h('textarea', {
            className: 'eb-source',
            value: source,
            spellCheck: false,
            onChange: (e) => { setSource(e.target.value); setDirty(true); },
            onBlur: runPreview,
          })),
        h('div', { className: 'eb-hint', style: { marginTop: '6px' } },
          sample && sample.recipient
            ? '预览用的样例收件人：' + sample.recipient.name + ' · ' + sample.recipient.company + ' · ' + sample.recipient.country + (sample.recipientCount ? '（名单里共 ' + sample.recipientCount + ' 人）' : '（名单还是空的）')
            : '正在读取宏库 …'));

      const mailList = previewList && Array.isArray(previewList.mails) && previewList.mails.length
        ? h('div', { className: 'eb-mail-list' },
          h('div', { className: 'eb-mail-note' },
            '共 ' + previewList.count + ' 封 · ' + (previewList.workbook || '')
            + (previewList.groups && previewList.groups.length ? ' / ' + previewList.groups.join('、') : ' / 全部')
            + (previewList.leftover && previewList.leftover.length ? ' · ⚠ 有 ' + previewList.leftover.length + ' 个宏没被替换' : '')
            + (previewList.dupSubjects ? ' · ⚠ ' + previewList.dupSubjects + ' 封主题重复' : '')),
          previewList.mails.map((m) => h('div', { key: m.index, className: 'eb-mail-item' },
            h('div', { className: 'eb-mail-head' },
              h('span', { className: 'eb-mail-idx' }, '#' + m.index),
              h('span', { className: 'eb-mail-to', title: m.to }, m.to || '(无邮箱)'),
              m.group ? h('span', { className: 'eb-mail-group' }, m.group) : null),
            h('div', { className: 'eb-mail-subj' }, m.subject || '（空主题）'),
            h('pre', { className: 'eb-mail-text' }, String(m.text || '').slice(0, 700)))))
        : null;

      const right = h('div', { className: 'eb-ed-preview' },
        h('div', { className: 'eb-ed-preview-head' },
          h('b', { style: { fontSize: '12px' } }, previewList ? ('前 ' + previewList.count + ' 封预览') : '前 20 封预览'),
          h('div', { className: 'eb-row', style: { marginLeft: 'auto', gap: '4px' } },
            h('button', {
              type: 'button', className: 'eb-tool', disabled: previewBusy,
              onClick: () => doPreviewBatch(false),
            }, previewBusy ? '渲染中…' : '刷新'))),
        previewList
          ? mailList
          : h('div', { className: 'eb-hint', style: { padding: '14px 12px', lineHeight: '1.7' } },
            '保存、切换工作簿/分组后会自动生成；也可以点右上「刷新」。',
            h('br'),
            '这里逐封展示前 20 封：收件人、分组、主题、正文，每封的宏都是重新随机抽的。'),
        h('div', { className: 'eb-ed-checks' },
          checks.map((c, i) => h('div', { key: String(i), className: 'eb-check' + (c.tone === 'err' ? ' eb-check-err' : c.tone === 'warn' ? ' eb-check-warn' : '') },
            h('span', null, c.tone === 'ok' ? '✓' : c.tone === 'warn' ? '!' : '×'),
            h('span', null, c.text)))));

      const allAccts = ((props.st && props.st.accounts) || []);
      const sendBar = h('div', { className: 'eb-sendbar' },
        h('div', { className: 'eb-sendbar-row' },
          h('label', { className: 'eb-field', style: { flex: '0 0 220px' } },
            h('span', null, '收件工作簿'),
            h('select', {
              className: 'eb-select',
              value: wbId,
              onChange: (e) => { setWbId(e.target.value); setGrps([]); setSendRes(null); setPreviewList(null); },
            },
            wbs.length || (view && view.count)
              ? [
                view && view.count
                  ? h('option', { key: '__view', value: '__view' },
                    view.optionText || ('当前筛选：' + (view.label || '') + '（' + view.count + ' 人）'))
                  : null,
                ...wbs.map((w) => h('option', { key: w.id, value: w.id }, w.name + '（' + (w.valid || 0) + ' 人）')),
              ]
              : h('option', { value: '' }, '还没有导入名单'))),
          h('div', { className: 'eb-field', style: { flex: '1 1 340px' } },
            h('span', null, isView
              ? '本次要发的人（收件名单页正在筛的那份）'
              : '分组（不勾 = 全部 ' + (curWb ? (curWb.valid || 0) : 0) + ' 人）'),
            h('div', { className: 'eb-groups' },
              isView
                ? h('span', { className: 'eb-hint' },
                  (view && view.filtered ? '筛选：' : '整本：') + ((view && view.label) || '') + ' · 共 ' + ((view && view.count) || 0) + ' 人'
                  + '（想改就回收件名单页调筛选，这里会跟着变）')
                : curWb && (curWb.groups || []).length
                  ? curWb.groups.map((g) => h('label', {
                  key: g.name,
                  className: 'eb-group-chip',
                  'data-on': String(grps.indexOf(g.name) >= 0),
                },
                h('input', {
                  type: 'checkbox',
                  checked: grps.indexOf(g.name) >= 0,
                  onChange: (e) => {
                    setSendRes(null);
                    setGrps((prev) => (e.target.checked ? prev.concat([g.name]) : prev.filter((x) => x !== g.name)));
                  },
                }),
                g.name + ' ' + g.count))
                : h('span', { className: 'eb-hint' }, curWb ? '这个工作簿没有分组列，会发给全部' : '先到「收件名单」导入 Excel/CSV'))),
          h('label', { className: 'eb-field', style: { flex: '0 0 120px' } },
            h('span', null, '只发前 N 份'),
            h('input', {
              className: 'eb-input',
              placeholder: '留空=全部',
              value: sendLimit,
              onChange: (e) => { setSendLimit(e.target.value.replace(/[^\d]/g, '')); setSendRes(null); },
            })),
          Btn({ size: 'sm', kind: 'ghost', onClick: loadWbs, children: '刷新名单' })),
        h('div', { className: 'eb-sendbar-row' },
          h('div', { className: 'eb-field', style: { flex: '1 1 100%' } },
            h('span', null, '发件账号（勾选后只用这些，共 ' + sendAccts.length + '/' + allAccts.length + '）'),
            h('div', { className: 'eb-accts' },
              allAccts.length
                ? allAccts.map((a) => h('label', { key: a.email, className: 'eb-acct-chip', 'data-on': String(sendAccts.indexOf(a.email) >= 0) },
                  h('input', {
                    type: 'checkbox',
                    checked: sendAccts.indexOf(a.email) >= 0,
                    onChange: (e) => {
                      setSendRes(null);
                      setSendAccts((prev) => (e.target.checked ? prev.concat([a.email]) : prev.filter((x) => x !== a.email)));
                    },
                  }),
                  a.email + ' · ' + (a.zone === 'hk' ? '香港' : '广州') + ' · 今日 ' + (a.sentToday || 0)))
                : h('span', { className: 'eb-hint' }, '配置里还没有发信账号'))),
          h('div', { className: 'eb-row', style: { marginLeft: 'auto', gap: '6px' } },
            Btn({ size: 'sm', kind: 'ghost', onClick: () => setSendAccts(allAccts.filter((a) => a.enabled !== false).map((a) => a.email)), children: '全选账号' }),
            Btn({ size: 'sm', kind: 'ghost', onClick: () => setSendAccts([]), children: '全部取消' }),
            Btn({ size: 'sm', onClick: doPreviewSend, disabled: sending, children: sending ? '处理中…' : '生成队列' }),
            Btn({
              size: 'sm',
              kind: 'primary',
              onClick: doConfirmSend,
              disabled: sending || !(sendRes && sendRes.ok && sendRes.started === false),
              children: '确认发送',
            }))),
        h('div', { className: 'eb-sendbar-row' },
          h('div', { className: 'eb-field', style: { flex: '1 1 100%' } },
            h('span', null, '发送测试邮件（发到你自己的邮箱：宏、变量、签名、退订头都按真实发送生成）'),
            h('div', { className: 'eb-row' },
              h('input', {
                className: 'eb-input',
                style: { maxWidth: '320px' },
                placeholder: '测试邮箱',
                value: testTo,
                onChange: (e) => setTestTo(e.target.value),
              }),
              Btn({ size: 'sm', onClick: doTestSend, disabled: testBusy, children: testBusy ? '发送中…' : '发送测试邮件' }),
              testMsg ? h('span', { className: 'eb-hint' }, testMsg) : null))),
        sendRes
          ? h('div', { className: 'eb-sendbar-res' },
            h('div', { className: 'eb-hint' },
              (sendRes.message || '')
              + (sendRes.deferred ? '（同域分批：今日 ' + sendRes.queued + ' 封，后续 ' + sendRes.deferred + ' 封顺延到下一个工作日）' : '')),
            (sendRes.leftover || []).length
              ? h('div', { className: 'eb-check eb-check-err' },
                h('span', null, '×'),
                h('span', null, '这些宏在宏库里找不到，会原样发出去：%' + (sendRes.leftover || []).join('%、%') + '%'))
              : null,
            (sendRes.samples || []).length
              ? h('div', { className: 'eb-sendbar-samples' },
                (sendRes.samples || []).map((s, i) => h('div', { key: String(i), className: 'eb-sendbar-sample' },
                  h('div', { className: 'eb-hint' }, '#' + (i + 1) + '  [' + (s.account || '') + '] → ' + (s.to || '')),
                  h('div', { className: 'eb-sendbar-subj' }, '主题：' + (s.subject || '')),
                  h('pre', { className: 'eb-sendbar-text' }, String(s.text || '').slice(0, 420)))))
              : null)
          : null);

      return h('div', { className: 'eb-ed-outer' },
        h('div', { className: 'eb-ed' }, side, center, right),
        sendBar);
    }

    // ---------------------------------------------------------------- 邮件模板
    function fmtTime(iso) {
      if (!iso) return '—';
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '—';
      const p = (n) => String(n).padStart(2, '0');
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    }
    function fmtLocal(ms) {
      if (!ms) return '—';
      const d = new Date(ms);
      if (Number.isNaN(d.getTime())) return '—';
      const p = (n) => String(n).padStart(2, '0');
      return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    }

    function TemplatesTab(props) {
      const { notify, openInEditor } = props;
      const [list, setList] = useState([]);
      const [q, setQ] = useState('');
      const [group, setGroup] = useState('');
      const [activeId, setActiveId] = useState('');
      const [detail, setDetail] = useState(null);
      const [sample, setSample] = useState(null);
      const [loading, setLoading] = useState(true);
      const [previewOn, setPreviewOn] = useState(true);

      const load = useCallback(async () => {
        const r = await api('templatesList');
        if (r && r.ok) {
          const next = r.templates || [];
          setList(next);
          setActiveId((cur) => (cur && next.some((t) => t.id === cur) ? cur : ((next[0] && next[0].id) || '')));
        }
        setLoading(false);
      }, []);

      useEffect(() => {
        load();
        (async () => {
          const s = await api('editorSample');
          if (s && s.ok) { applyNamedMeta(s); setSample(s); }
        })();
      }, [load]);

      useEffect(() => {
        let alive = true;
        (async () => {
          if (!activeId) { setDetail(null); return; }
          const r = await api('templateGet', { id: activeId });
          if (alive) setDetail(r && r.ok ? r.template : null);
        })();
        return () => { alive = false; };
      }, [activeId]);

      const filtered = useMemo(() => {
        const kw = String(q || '').trim().toLowerCase();
        return list.filter((t) => {
          if (group && (t.group || '') !== group) return false;
          if (!kw) return true;
          return ((t.name || '') + ' ' + (t.subject || '') + ' ' + (t.group || '')).toLowerCase().includes(kw);
        });
      }, [list, q, group]);
      const groups = useMemo(() => Array.from(new Set(list.map((t) => String(t.group || '')).filter(Boolean))), [list]);
      const [gEdit, setGEdit] = useState('');
      const saveGroup = async (id) => {
        const r = await api('templateSetGroup', { id, group: String(gEdit || '').trim() });
        notify((r && (r.message || r.error)) || '已更新', r && r.ok ? 'ok' : 'err');
        if (r && r.ok) { setList(r.templates || list); setGEdit(''); }
      };

      const duplicate = async (id) => {
        const r = await api('templateDuplicate', { id });
        if (!r || !r.ok) { notify((r && r.error) || '复制失败', 'err'); return; }
        setList(r.templates || list);
        setActiveId(r.id || activeId);
        notify(r.message || '已复制', 'ok');
      };

      const remove = async (id) => {
        const t = list.find((x) => x.id === id);
        const label = (t && t.name) || '这个模板';
        if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm('删除「' + label + '」？此操作不可撤销。')) return;
        const r = await api('templateDelete', { id });
        if (!r || !r.ok) { notify((r && r.error) || '删除失败', 'err'); return; }
        setList(r.templates || []);
        setActiveId('');
        setDetail(null);
        notify(r.message || '已删除', 'ok');
      };

      const activeSendId = (props.st && props.st.activeTemplate && props.st.activeTemplate.id) || '';
      const activate = async (id) => {
        const r = await api('templateActivate', { id });
        notify((r && (r.message || r.error)) || '已更新', r && r.ok ? 'ok' : 'err');
        if (props.refresh) props.refresh();
      };

      const left = h('div', { className: 'eb-tpl-list' },
        h('div', { className: 'eb-tpl-search' },
          h('input', {
            className: 'eb-input',
            placeholder: '搜索模板名 / 主题 / 分组（' + list.length + ' 个）',
            value: q,
            onChange: (e) => setQ(e.target.value),
          }),
          h('select', {
            className: 'eb-select',
            style: { width: 120 },
            value: group,
            onChange: (e) => setGroup(e.target.value),
          },
            h('option', { value: '' }, '全部分组'),
            groups.map((g) => h('option', { key: g, value: g }, g)))),
        loading
          ? h('div', { className: 'eb-empty' }, '正在读取模板 …')
          : filtered.length
            ? filtered.map((t) => h('button', {
              key: t.id,
              type: 'button',
              className: 'eb-tpl-item',
              'data-active': String(activeId === t.id),
              onClick: () => setActiveId(t.id),
            },
            h('b', null, t.name || '未命名'),
            h('small', null, (t.subject || '（无主题）')),
            h('span', { className: 'eb-tpl-meta' },
              (t.group ? '组 ' + t.group + ' · ' : '')
              + (t.images ? '图片 ' + t.images + ' · ' : '')
              + ((t.macros || []).length ? '宏 ' + (t.macros || []).length + ' · ' : '')
              + (t.size || 0) + 'B'
              + (t.updatedAt ? ' · ' + fmtTime(t.updatedAt) : ''))))
            : h('div', { className: 'eb-empty' }, list.length ? '没有匹配的模板' : '还没有模板。到「邮件编辑」排好版，点「保存为模板」。'),
        h('div', { className: 'eb-hint', style: { marginTop: '6px' } },
          '模板保存的是：版式 HTML、宏记号（%Title% 等）、变量、图片地址与主题行。素材词句仍来自「宏素材」，发信时逐封随机填充。'));

      const right = h('div', { className: 'eb-tpl-detail' },
        !detail
          ? h('div', { className: 'eb-empty', style: { margin: 'auto' } }, list.length ? '选一个模板看详情' : '暂无模板')
          : h('div', { className: 'eb-tpl-detail-in' },
            h('div', { className: 'eb-tpl-head' },
              h('div', { style: { minWidth: 0 } },
                h('div', { className: 'eb-tpl-name' }, detail.name || '未命名'),
                h('div', { className: 'eb-hint' }, '主题：' + (detail.subject || '（空）')),
                h('div', { className: 'eb-row', style: { marginTop: 4 } },
                  h('input', { className: 'eb-input', style: { width: 150 }, value: gEdit, placeholder: '分组名（留空=取消）', onChange: (e) => setGEdit(e.target.value) }),
                  Btn({ size: 'sm', kind: 'ghost', onClick: () => saveGroup(detail.id), children: '设分组' }))),
              h('div', { className: 'eb-row', style: { marginLeft: 'auto' } },
                activeSendId === detail.id
                  ? Badge({ tone: 'ok', children: '发送模板' })
                  : Btn({ size: 'sm', kind: 'ghost', onClick: () => activate(detail.id), children: '设为发送模板' }),
                Btn({ size: 'sm', kind: 'primary', onClick: () => openInEditor && openInEditor(detail.id), children: '编辑此模板' }),
                Btn({ size: 'sm', kind: 'ghost', onClick: () => duplicate(detail.id), children: '复制' }),
                Btn({ size: 'sm', kind: 'danger', onClick: () => remove(detail.id), children: '删除' }))),
            h('div', { className: 'eb-tpl-facts' },
              h('span', null, '更新 ' + fmtTime(detail.updatedAt)),
              h('span', null, '创建 ' + fmtTime(detail.createdAt)),
              h('span', null, '大小 ' + String(detail.html || '').length + 'B'),
              h('span', null, '图片 ' + ((String(detail.html || '').match(/<img\b/gi) || []).length) + ' 张')),
            h('div', { className: 'eb-tpl-tags' },
              h('span', { className: 'eb-hint' }, '宏：'),
              (detail.macros || []).length
                ? (detail.macros || []).map((m) => h('span', {
                  key: m.id,
                  className: 'eb-chip eb-chip-sm' + (m.known === false ? ' eb-chip-bad' : ''),
                  'data-kind': 'named',
                  title: m.known === false ? '宏库里没有这个标识，发送时会原样保留 %' + m.id + '%' : ('%' + m.id + '%'),
                }, (m.name || m.id) + (m.rows ? '·' + m.rows + '句' : '')))
                : h('span', { className: 'eb-hint' }, '（没有宏引用，发送时每封内容相同）'),
              h('span', { className: 'eb-hint', style: { marginLeft: '8px' } }, '变量：'),
              (detail.vars || []).map((v) => h('span', { key: v, className: 'eb-chip eb-chip-sm', 'data-kind': 'var' }, String(v).replace(/[{}]/g, '')))),
            h('div', { className: 'eb-tpl-preview-head' },
              h('b', { style: { fontSize: '12px' } }, '预览（样例素材填充）'),
              Btn({ size: 'sm', kind: 'ghost', onClick: () => setPreviewOn((v) => !v), children: previewOn ? '收起' : '展开' })),
            previewOn
              ? h('div', { className: 'eb-tpl-preview', dangerouslySetInnerHTML: { __html: sanitizeHtml(fillTemplate(String(detail.html || ''), sample)) } })
              : null));

      return h('div', { className: 'eb-tpl' }, left, right);
    }

    // ---------------------------------------------------------------- 发送批次
    function fmtBatchDur(b) {
      if (!b || !b.startedAt) return '—';
      const start = new Date(b.startedAt).getTime();
      if (Number.isNaN(start)) return '—';
      const end = b.finishedAt ? new Date(b.finishedAt).getTime() : Date.now();
      const sec = Math.max(0, Math.round((end - start) / 1000));
      if (sec < 60) return sec + ' 秒';
      const m = Math.floor(sec / 60);
      if (m < 60) return m + ' 分' + (sec % 60 ? ' ' + (sec % 60) + ' 秒' : '');
      return Math.floor(m / 60) + ' 小时 ' + (m % 60) + ' 分';
    }
    function batchTone(st) { return st === 'running' ? 'run' : st === 'done' ? 'ok' : 'warn'; }
    function batchLabel(st) { return st === 'running' ? '运行中' : st === 'done' ? '已完成' : st === 'interrupted' ? '已中断' : String(st || '—'); }

    function BatchesTab(props) {
      const { notify } = props;
      const [list, setList] = useState([]);
      const [open, setOpen] = useState('');
      const [err, setErr] = useState('');

      const load = useCallback(async () => {
        const r = await api('batchesList', { limit: 100 });
        if (r && r.ok) { setList(r.batches || []); setErr(''); } else setErr((r && r.error) || '读取失败');
      }, []);

      useEffect(() => {
        load();
        const timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 4000);
        return () => clearInterval(timer);
      }, [load]);

      const totals = useMemo(() => {
        const t = { batches: list.length, sent: 0, failed: 0 };
        for (const b of list) { t.sent += Number(b.sent) || 0; t.failed += Number(b.failed) || 0; }
        return t;
      }, [list]);

      const clearDone = async () => {
        const r = await api('batchClear');
        notify((r && (r.message || r.error)) || '已清空', r && r.ok ? 'ok' : 'err');
        load();
      };

      const rows = list.map((b) => {
        const acc = b.perAccount || [];
        return [
          fmtTime(b.startedAt),
          Badge({ tone: batchTone(b.status), children: batchLabel(b.status) }),
          (b.templateName || b.templateId) ? (b.templateName || '（模板已删）') : '内置版式',
          String(b.subject || '—').slice(0, 36),
          String(b.total || 0),
          String(b.sent || 0),
          String(b.failed || 0),
          String(b.accounts || acc.length || 0),
          fmtBatchDur(b),
          Btn({ size: 'sm', kind: 'ghost', onClick: () => setOpen(open === b.id ? '' : b.id), children: open === b.id ? '收起' : '详情' }),
        ];
      });

      const detail = list.find((b) => b.id === open);
      const failRate = totals.sent + totals.failed > 0 ? Math.round((totals.failed / (totals.sent + totals.failed)) * 100) : 0;

      return h(Section, null,
        h('div', { className: 'eb-row' },
          h('div', { className: 'eb-sec-t' }, '发送批次'),
          h('span', { className: 'eb-hint' }, '每次放行自动记一条，重启时没跑完的标为「已中断」'),
          h('div', { className: 'eb-row', style: { marginLeft: 'auto', gap: 6 } },
            Btn({ size: 'sm', kind: 'ghost', onClick: load, children: '刷新' }),
            Btn({ size: 'sm', kind: 'ghost', disabled: props.busy, onClick: async () => {
              const r = await api('exportRecords', { kind: 'batches', format: 'csv' });
              notify((r && (r.message || r.error)) || '已导出', r && r.ok ? 'ok' : 'err');
            }, children: '导出 CSV' }),
            Btn({ size: 'sm', kind: 'ghost', disabled: props.busy, onClick: async () => {
              const r = await api('exportRecords', { kind: 'batches', format: 'xlsx' });
              notify((r && (r.message || r.error)) || '已导出', r && r.ok ? 'ok' : 'err');
            }, children: '导出 Excel' }),
            Btn({ size: 'sm', kind: 'ghost', onClick: clearDone, children: '清空已完成' }))),
        err ? h('div', { className: 'eb-hint' }, err) : null,
        h('div', { className: 'eb-grid eb-kpis' },
          h(Stat, { label: '批次', value: totals.batches, hint: '最近 100 条' }),
          h(Stat, { label: '累计已发', value: totals.sent }),
          h(Stat, { label: '累计失败', value: totals.failed, hint: totals.sent + totals.failed > 0 ? '失败率 ' + failRate + '%' : '—' })),
        Card({
          title: '批次列表',
          children: Tbl({
            head: ['开始时间', '状态', '模板', '主题', '总量', '已发', '失败', '账号', '用时', ''],
            rows,
            empty: '还没有发送批次：到「发送队列」点一次放行，这里就会出现记录',
          }),
        }),
        detail ? Card({
          title: '批次 ' + detail.id,
          right: Badge({ tone: batchTone(detail.status), children: batchLabel(detail.status) }),
          children: h('div', null,
            h('div', { className: 'eb-hint', style: { marginBottom: 8 } },
              '开始 ' + fmtTime(detail.startedAt) + (detail.finishedAt ? ' · 结束 ' + fmtTime(detail.finishedAt) : '') +
              ' · 模板 ' + (detail.templateName || '内置版式') + ' · 主题 ' + (detail.subject || '—')),
            Tbl({
              head: ['账号', '队列', '已发', '进度'],
              rows: (detail.perAccount || []).map((a) => [a.email, String(a.queued || 0), String(a.done || 0), Progress({ done: a.done || 0, total: a.queued || 0 })]),
              empty: '没有账号明细',
            })),
        }) : null);
    }

    // ---------------------------------------------------------------- 面板
    // ---------------------------------------------------------------- 逐封定制
    function SendCustomTab(props) {
      const { notify } = props;
      const recs = (props.st && props.st.recipients && props.st.recipients.list) || [];
      const [n, setN] = useState('3');
      const [rows, setRows] = useState([]);
      const [busy, setBusy] = useState(false);

      const build = () => {
        const cnt = Math.max(1, Math.min(recs.length || 1, Number(n) || 3));
        setRows(recs.slice(0, cnt).map((c) => ({
          email: String(c.email || ''),
          fullname: String(c.name || ''),
          company: String(c.company || ''),
          country: String(c.country || ''),
          subject: '',
          bodyText: '',
        })));
      };
      const upd = (i, field, val) => setRows((rs) => rs.map((r, j) => (j === i ? Object.assign({}, r, { [field]: val }) : r)));

      const aiDraft = async () => {
        const picked = rows.filter((r) => r.email);
        if (!picked.length) { notify('先点「生成初稿」取名单', 'err'); return; }
        setBusy(true);
        const r = await api('sendCustom', { emails: picked, preview: true });
        setBusy(false);
        if (!r || !r.ok) { notify((r && r.error) || '生成失败', 'err'); return; }
        const pres = r.preview || [];
        setRows((rs) => rs.map((x) => {
          const p = pres.find((q) => q.to === x.email);
          return p ? Object.assign({}, x, { subject: p.subject || '', bodyText: p.text || '' }) : x;
        }));
        notify('已按宏素材为每个人生成初稿，主题和正文都可以直接改', 'ok');
      };

      const send = async () => {
        const picked = rows.filter((r) => r.email && r.subject.trim() && r.bodyText.trim());
        if (!picked.length) { notify('每封都需要主题和正文', 'err'); return; }
        if (typeof window !== 'undefined' && typeof window.confirm === 'function'
          && !window.confirm('确定逐封发送这 ' + picked.length + ' 封？发送后不可撤回。')) return;
        setBusy(true);
        const r = await api('sendCustom', { emails: picked, preview: false, confirm: true });
        setBusy(false);
        notify((r && (r.message || r.error)) || '已提交', r && r.ok ? 'ok' : 'err');
        if (props.refresh) props.refresh();
      };

      const ready = rows.filter((r) => r.email && r.subject.trim() && r.bodyText.trim()).length;

      return h(Section, null,
        h('div', { className: 'eb-row' },
          h('div', { className: 'eb-sec-t' }, '逐封定制发送'),
          h('span', { className: 'eb-hint' }, 'VIP 精发：每封主题/正文单独写，跳过宏随机。不走队列限速，按账号配额直接发。')),
        Card({
          title: '选择对象',
          children: h('div', null,
            h('div', { className: 'eb-row' },
              h('span', { className: 'eb-hint' }, '取名单前'),
              h('input', { className: 'eb-input', style: { width: 70 }, value: n, onChange: (e) => setN(e.target.value.replace(/[^0-9]/g, '')) }),
              h('span', { className: 'eb-hint' }, '人（名单共 ' + recs.length + ' 人）'),
              Btn({ size: 'sm', onClick: build, children: '生成初稿' }),
              Btn({ size: 'sm', kind: 'primary', disabled: busy || !ready, onClick: aiDraft, children: busy ? '生成中…' : '用宏素材填充 AI 初稿' })),
            h('div', { className: 'eb-hint', style: { marginTop: 6 } }, '初稿会按当前模板/版式和宏素材为每个人随机生成，之后逐封改。'))}),
        rows.length
          ? Card({
            title: '逐封内容（' + rows.length + ' 封，已就绪 ' + ready + '）',
            right: Btn({ size: 'sm', kind: 'primary', disabled: busy || !ready, onClick: send, children: busy ? '发送中…' : '逐封发送 ' + ready + ' 封' }),
            children: h('div', { className: 'eb-custom-list' }, rows.map((r, i) => h('div', { key: r.email + i, className: 'eb-custom-item' },
              h('div', { className: 'eb-custom-head' },
                h('b', null, r.fullname || r.email),
                h('span', { className: 'eb-hint' }, r.email + (r.company ? ' · ' + r.company : '') + (r.country ? ' · ' + r.country : ''))),
              h('div', { className: 'eb-row', style: { marginTop: 6 } },
                h('input', { className: 'eb-input', style: { flex: 1 }, placeholder: '主题', value: r.subject, onChange: (e) => upd(i, 'subject', e.target.value) })),
              h('textarea', { className: 'eb-input eb-textarea', style: { marginTop: 6, minHeight: 120 }, placeholder: '正文（纯文本，可用 {{fullname}} 等变量）', value: r.bodyText, onChange: (e) => upd(i, 'bodyText', e.target.value) }))))
          })
          : null);
    }

    function Panel() {
      const [state, setState] = useState(null);
      const [tab, setTab] = useState('overview');
      const [busy, setBusy] = useState(false);
      const [notice, setNotice] = useState(null);
      const [loadError, setLoadError] = useState('');
      const [pendingTpl, setPendingTpl] = useState('');

      const load = useCallback(async () => {
        const r = await api('state');
        if (r && r.ok) { setState(r); setLoadError(''); } else setLoadError((r && r.error) || '无法读取插件状态');
      }, []);

      useEffect(() => {
        load();
        const timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 4000);
        return () => clearInterval(timer);
      }, [load]);

      useEffect(() => {
        if (!notice) return undefined;
        const timer = setTimeout(() => setNotice(null), 6000);
        return () => clearTimeout(timer);
      }, [notice]);

      const notify = useCallback((text, tone) => setNotice({ text: String(text || ''), tone: tone || 'ok' }), []);

      const run = useCallback(async (method, payload) => {
        setBusy(true);
        try {
          const r = await api(method, payload);
          const message = (r && (r.message || r.error)) || (r && r.ok ? '已完成' : '操作失败');
          notify(message, r && r.ok ? 'ok' : 'err');
          await load();
          return r;
        } catch (err) {
          notify('请求失败：' + (err && err.message ? err.message : String(err)), 'err');
          return { ok: false, error: String(err) };
        } finally {
          setBusy(false);
        }
      }, [load, notify]);

      const tabs = [
        { id: 'overview', label: ZH.overview, count: null },
        { id: 'accounts', label: ZH.accounts, count: state ? (state.accounts || []).length : null },
        { id: 'recipients', label: ZH.recipients, count: state ? state.recipients.count : null },
        { id: 'macros', label: ZH.macros, count: state && state.macros.counts ? Object.values(state.macros.counts).reduce((a, b) => a + b, 0) : null },
        { id: 'macrolib', label: ZH.macroLib, count: null },
        { id: 'fields', label: ZH.fields, count: null },
        { id: 'editor', label: ZH.editor, count: null },
        { id: 'templates', label: ZH.templates, count: null },
        { id: 'send', label: ZH.send, count: state ? (state.tasksActive || state.tasksLeft || null) : null },
        { id: 'custom', label: ZH.custom, count: null },
        { id: 'batches', label: ZH.batches, count: null },
        { id: 'records', label: ZH.records, count: state ? (state.blocklistSize || 0) : null },
        { id: 'domain', label: ZH.domain, count: null },
        { id: 'health', label: ZH.health, count: state && state.queue.accountHealth ? state.queue.accountHealth.length : null },
        { id: 'address', label: ZH.address, count: null },
        { id: 'logs', label: ZH.logs, count: null },
        { id: 'trends', label: ZH.trends, count: null },
        { id: 'settings', label: ZH.settings, count: null },
      ];

      const openInEditor = useCallback((id) => {
        setPendingTpl(String(id || ''));
        setTab('editor');
      }, []);

      const shared = { st: state, run, busy, notify, refresh: load, initialId: pendingTpl, openInEditor };
      let body = null;
      if (!state) {
        body = h(Empty, null, loadError || '正在连接 email-blaster …');
      } else if (tab === 'accounts') body = h(AccountsTab, shared);
      else if (tab === 'recipients') body = h(RecipientsTab, shared);
      else if (tab === 'macros') body = h(MacrosTab, shared);
      else if (tab === 'macrolib') body = h(MacroLibTab, shared);
      else if (tab === 'fields') body = h(FieldsTab, shared);
      else if (tab === 'editor') body = h(EditorTab, shared);
      else if (tab === 'templates') body = h(TemplatesTab, shared);
      else if (tab === 'send') body = h(SendTab, shared);
      else if (tab === 'custom') body = h(SendCustomTab, shared);
      else if (tab === 'batches') body = h(BatchesTab, shared);
      else if (tab === 'records') body = h(RecordsTab, shared);
      else if (tab === 'domain') body = h(DomainTab, shared);
      else if (tab === 'health') body = h(HealthTab, shared);
      else if (tab === 'address') body = h(AddressTab, shared);
      else if (tab === 'logs') body = h(LogTab, shared);
      else if (tab === 'trends') body = h(TrendTab, shared);
      else if (tab === 'settings') body = h(SettingsTab, shared);
      else body = h(OverviewTab, shared);

      const running = state && state.queue ? state.queue.running : false;
      return h('div', { className: 'eb-root' },
        h('header', { className: 'eb-top' },
          h('div', { className: 'eb-title' }, h(Icon, null), '邮件群发',
            h('span', { className: 'eb-ver' }, 'v0.5.0')),
          running ? Badge({ tone: 'run', children: state.queue.paused ? '已暂停' : '发送中' }) : Badge({ children: '空闲' }),
          h('div', { className: 'eb-top-sp' }),
          state ? h('span', { className: 'eb-hint' }, state.accounts.length + ' 个账号 · 名单 ' + state.recipients.count + ' · 待发 ' + (state.tasksLeft || 0)) : null,
          Btn({ size: 'sm', onClick: load, children: '刷新' })),
        h('div', { className: 'eb-body' },
          h('nav', { className: 'eb-nav' }, tabs.map((t) => h('button', {
            key: t.id,
            type: 'button',
            className: 'eb-nav-item',
            'data-active': String(tab === t.id),
            onClick: () => setTab(t.id),
          }, h('span', null, t.label), t.count ? h('span', { className: 'eb-nav-count' }, t.count) : null))),
          h('main', { className: 'eb-main' },
            notice ? h('div', { className: 'eb-notice eb-notice-' + notice.tone }, notice.text) : null,
            loadError && state ? h('div', { className: 'eb-notice eb-notice-err' }, loadError) : null,
            body)));
    }

    function PanelIcon() {
      return h(Icon, { strokeWidth: 1.9 });
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'email-blaster: locale');
      ctx.effect(() => ensureStyles(), 'email-blaster: styles');
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 18,
        label: () => '邮件群发',
        locale: NS,
        inject: () => ({}),
      }, PanelIcon));
      ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: PANEL_ID,
        locale: NS,
        inject: () => ({}),
      }, Panel));
    }

    return { inject: ['slots', 'locale'], apply };
  },
});
