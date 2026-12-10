// DSH All Transfer · 宿主半边
// 只依赖 Node 内置模块。配置存在 $DSH_HOME/all-transfer/state.json，
// token 存在 credentials（ALL_TRANSFER_GITHUB_TOKEN，回退 GITHUB_TOKEN）。
// 不声明 Config，不读写 profile 的 package.json / cordis.patch.yml。
import { readFileSync } from 'node:fs';
import { parseRepo } from './lib/github.mjs';
import { TransferEngine, TransferError, errorCodes, HOME, PROFILE } from './lib/engine.mjs';

export const name = 'dsh-all-transfer';

export const inject = ['webServer', 'credentials', 'tools'];

const PREFIX = '/all-transfer/api';
const BODY_LIMIT = 2 * 1024 * 1024;

function pluginVersion() {
  try {
    const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function sanitizeToken(raw) {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim();
  if (!clean || /\s/.test(clean) || clean.length > 500) return null;
  return clean;
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > BODY_LIMIT) throw new TransferError('BODY_TOO_LARGE', '请求体过大（上限 2MB）');
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new TransferError('BAD_JSON', '请求体不是合法 JSON');
  }
}

function statusOf(err) {
  if (err instanceof TransferError && errorCodes.has(err.code)) return 400;
  if (err?.code === 'GITHUB_FORBIDDEN' || err?.status === 403) return 403;
  return 500;
}

function requestRejection(ctx, req) {
  const connection = (() => {
    try {
      return typeof ctx.get === 'function' ? ctx.get('connection') : undefined;
    } catch {
      return undefined;
    }
  })();
  if (connection && typeof connection.requestRejection === 'function') {
    try {
      const rejected = connection.requestRejection(req);
      if (rejected !== undefined) return rejected;
    } catch {
      // 忽略鉴权服务异常，不阻塞本地调用
    }
  }
  return undefined;
}

function validateRepo(repo) {
  const value = String(repo ?? '').trim();
  if (!value) return '';
  try {
    const parsed = parseRepo(value);
    return `${parsed.owner}/${parsed.repo}`;
  } catch (err) {
    throw new TransferError('INVALID_REPO', `仓库格式不正确：${err?.message ?? err}`);
  }
}

function validateBranch(branch) {
  const value = String(branch ?? '').trim();
  if (!value) return 'main';
  if (!/^[A-Za-z0-9._/-]{1,120}$/.test(value) || value.includes('..')) {
    throw new TransferError('INVALID_BRANCH', '分支名不合法');
  }
  return value;
}

// ---------- 文本渲染（agent 工具） ----------

function summaryLine(summary) {
  if (!summary || typeof summary !== 'object') return '—';
  return Object.entries(summary)
    .map(([k, v]) => `${k}=${v}`)
    .join(' · ') || '—';
}

function warningsText(warnings) {
  if (!Array.isArray(warnings) || warnings.length === 0) return '';
  return `\n警告：\n${warnings.map((w) => `- ${w}`).join('\n')}`;
}

function statusText(report) {
  const lines = [
    'DSH All Transfer 状态',
    `仓库：${report.state?.repo || '（未配置）'} @ ${report.state?.branch || 'main'}`,
    `仓库校验：${report.repoInfo?.valid ? '有效（私有）' : `无效（${report.repoInfo?.reason || '未配置'}）`}`,
    `Token：${report.hasToken ? '已保存' : '未设置'}`,
    `Profile：${report.profile} · ${report.home}`,
  ];
  const hist = Array.isArray(report.history) ? report.history : [];
  if (hist.length) {
    lines.push('', '最近操作（10 条）：');
    for (const h of hist.slice(0, 10)) {
      const at = h.at ? new Date(h.at).toLocaleString('zh-CN', { hour12: false }) : '?';
      const dir = h.dir === 'push' ? '上传' : h.dir === 'pull' ? '下载' : String(h.dir || '?');
      const device = h.device ? ` · ${h.device}` : '';
      lines.push(`- ${at} · ${dir} · ${h.detail || ''}${device}`);
    }
  } else {
    lines.push('', '最近操作：暂无（尚未同步过）');
  }
  const last = report.state?.lastPush;
  if (last) lines.push(`最近推送：${last.at} · ${summaryLine(last.summary)} · commit ${last.commitSha || '—'}`);
  lines.push(
    '',
    '注意：此插件会把 API 密钥一并上传到你指定的私有 GitHub 仓库。请确认仓库为私有，且 home 电脑同样可信。',
  );
  return lines.join('\n');
}

function previewText(preview) {
  const lines = [
    'DSH All Transfer 预览（push）',
    `仓库：${preview.repo} · Token：${preview.hasToken ? '已保存' : '未设置'}`,
    '',
    `插件：${preview.summary.plugins} 个 · 数据文件：${preview.summary.data} · 密钥文件：${preview.summary.secrets}`,
    `文件总数：${preview.summary.files} · 压缩包：${preview.packages.length} 个 · 约 ${preview.summary.bytes} 字节`,
  ];
  if (preview.include) {
    const inc = preview.include;
    lines.push(
      '',
      `选择范围：插件 ${inc.plugins ? `${inc.plugins.length} 个` : '全部'} · 数据 ${inc.data ? '包含' : '跳过'} · 密钥 ${inc.secrets ? '包含' : '跳过'}`,
    );
  }
  if (preview.pluginNames?.length) lines.push('', `插件清单：${preview.pluginNames.join('、')}`);
  if (preview.skippedBuiltins?.length) lines.push(`随 DSH 应用安装、无需同步：${preview.skippedBuiltins.join('、')}`);
  lines.push(warningsText(preview.warnings));
  lines.push('', '上传为增量：只上传有变化的备份包（只增不删）。');
  lines.push('', `确认执行：all_transfer_sync { direction: "push", phase: "execute" }`);
  return lines.join('\n');
}

function resultText(result) {
  if (result.direction === 'push') {
    const lines = [
      'DSH All Transfer 推送完成',
      `仓库：${result.repo} · commit ${result.commitSha || '—'}`,
      `文件：${result.files} · 约 ${result.bytes} 字节`,
      `插件：${result.summary.plugins} 个 · 数据文件：${result.summary.data} · 密钥文件：${result.summary.secrets}`,
    ];
    if (result.incremental && result.files === 0) lines.push('无变化，跳过全部备份包（未上传）');
    else if (result.incremental) lines.push(`增量：本次上传 ${result.files} 个，跳过 ${result.skippedPackages ?? 0} 个未变化的备份包`);
    lines.push(warningsText(result.warnings));
    return lines.join('\n');
  }
  return [
    'DSH All Transfer 拉取完成（仅解包到暂存目录，未改动现有插件）',
    `仓库：${result.repo} · 备份时间：${result.createdAt}`,
    `备份包：${result.packages} 个${result.skippedPackages ? `（按勾选跳过 ${result.skippedPackages} 个）` : ''} · 写出文件：${result.filesWritten}`,
    `还原目录：${result.restoreDir}`,
    result.legacy ? '提示：远端为旧版格式，无分组信息，按整包下载。' : '',
    warningsText(result.warnings),
  ].join('\n');
}

// ---------- 工具 ----------

function toolOutput() {
  return {
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['text'],
      properties: { text: { type: 'string' } },
    },
    render: (_args, value) => [{ type: 'text', text: value.text }],
  };
}

function makeTools(engine) {
  return [
    {
      name: 'all_transfer_status',
      description: 'DSH All Transfer 状态：GitHub 仓库配置、token 是否就绪、最近一次推送摘要。只读。',
      parameters: { type: 'object', additionalProperties: false, properties: {} },
      output: toolOutput(),
      isConcurrencySafe: () => true,
      timeoutMs: 20000,
      async execute() {
        return { text: statusText(await engine.status()) };
      },
    },
    {
      name: 'all_transfer_setup',
      description:
        '配置 DSH All Transfer：GitHub 私有仓库（owner/repo）、分支、token（写入 credentials，不回显）；createRepo=true 自动创建/复用账号下的 dsh-all-transfer 私有仓库。只写本地配置，不触发同步。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          repo: { type: 'string', description: 'owner/repo 或 GitHub 仓库 URL；空字符串表示清除' },
          branch: { type: 'string', description: '分支名，默认 main' },
          token: { type: 'string', description: 'GitHub classic token（勾选 repo，只写不读）' },
          createRepo: { type: 'boolean', description: '保存 token 后自动创建/复用私有仓库' },
        },
      },
      output: toolOutput(),
      isConcurrencySafe: () => false,
      timeoutMs: 20000,
      async execute(args) {
        const patch = {};
        if ('repo' in args) patch.repo = validateRepo(args.repo);
        if ('branch' in args) patch.branch = validateBranch(args.branch);
        if ('token' in args) {
          const token = sanitizeToken(args.token);
          if (!token) throw new TransferError('INVALID_TOKEN', 'token 不合法（不能为空/含空白/超过 500 字符）');
        }
        const result = await engine.setup({ ...patch, token: args.token, createRepo: Boolean(args.createRepo) });
        const lines = [
          'DSH All Transfer 配置已更新',
          `仓库：${result.state.repo || '（未配置）'} @ ${result.state.branch}`,
        ];
        if ('token' in args) lines.push('Token：已写入 credentials（不回显）');
        if (result.created) {
          lines.push(result.created.created ? `私有仓库：已创建 ${result.created.repo}` : `私有仓库：复用已有 ${result.created.repo}`);
        }
        return { text: lines.join('\n') };
      },
    },
    {
      name: 'all_transfer_available',
      description:
        '列出本机能上传的可选内容：全部可打包插件名（不含 DSH 自带）、数据/密钥是否存在。只读不联网，用于选择上传。',
      parameters: { type: 'object', additionalProperties: false, properties: {} },
      output: toolOutput(),
      isConcurrencySafe: () => true,
      timeoutMs: 20000,
      async execute() {
        const s = await engine.selection();
        return {
          text: [
            'DSH All Transfer 可选清单',
            `插件（${s.plugins.length}）：${s.plugins.join('、')}`,
            `数据：${s.data ? '有' : '无'} · 密钥：${s.secrets ? '有' : '无'}`,
          ].join('\n'),
        };
      },
    },
    {
      name: 'all_transfer_pull_available',
      description:
        '读取远端私有仓库的 all-transfer.json，列出可下载内容：远端有哪些可勾选的插件、是否有数据/密钥、备份时间。只读（1-2 次 API）。用于下载前勾选。',
      parameters: { type: 'object', additionalProperties: false, properties: {} },
      output: toolOutput(),
      isConcurrencySafe: () => false,
      timeoutMs: 30000,
      async execute() {
        const r = await engine.pullPreview();
        const lines = [
          'DSH All Transfer 远端清单',
          `仓库：${r.repo} @ ${r.branch} · 备份：${r.createdAt || '未知'}`,
          `备份包：${r.totalPackages} 个`,
        ];
        if (r.legacy) {
          lines.push('格式：旧版（无分组信息），只能整包下载；用新版 push 一次后可解锁按插件勾选下载。');
        } else {
          lines.push(`插件（${r.plugins.length}）：${r.plugins.join('、')}`);
          lines.push(`数据：${r.data ? '有' : '无'} · 密钥：${r.secrets ? '有' : '无'}`);
        }
        return { text: lines.join('\n') };
      },
    },
    {
      name: 'all_transfer_sync',
      description:
        '把本机全部插件（含自创本地插件）、免费模型数据、账号密钥打包上传到 GitHub 私有仓库（push），或从私有仓库下载解包到 ~/.dsh/all-transfer-restored 暂存目录（pull，不改动现有插件）。push 前只读预览：phase=preview 拿摘要，phase=execute 真正上传；pull 也是 phase=preview 预览远端清单、phase=execute 真正下载（可直接用 include 指定下载哪些插件/数据/密钥）。可选 include 做选择性同步：只推/拉勾选的插件（plugins 数组，缺省=全部）、是否带数据/密钥（data/secrets，缺省包含）。push 缺省用面板保存的勾选；push 增量对比远端，只上传有变化的备份包（只增不删）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['direction', 'phase'],
        properties: {
          direction: { type: 'string', enum: ['push', 'pull'], description: 'push=上传到远端；pull=下载到暂存目录' },
          phase: { type: 'string', enum: ['preview', 'execute'] },
          include: {
            type: 'object',
            description: '选择性同步：plugins 为要上传/下载的插件名数组（缺省=全部）；data=false 跳过数据；secrets=false 跳过密钥',
            properties: {
              plugins: { type: 'array', items: { type: 'string' } },
              data: { type: 'boolean' },
              secrets: { type: 'boolean' },
            },
          },
        },
      },
      output: toolOutput(),
      isConcurrencySafe: () => false,
      timeoutMs: 300000,
      async execute(args) {
        if (args.direction !== 'push' && args.direction !== 'pull') {
          throw new TransferError('INVALID_DIRECTION', 'direction 必须是 push 或 pull');
        }
        if (args.phase === 'preview') {
          if (args.direction === 'push') {
            return { text: previewText(await engine.preview({ include: args.include })) };
          }
          // pull 预览：读远端清单
          const r = await engine.pullPreview();
          return { text: pullPreviewText(r) };
        }
        if (args.phase !== 'execute') throw new TransferError('INVALID_PHASE', 'phase 必须是 preview 或 execute');
        const result = args.direction === 'push'
          ? await engine.push({ include: args.include })
          : await engine.pull({ include: args.include });
        return { text: resultText(result) };
      },
    },
  ];
}

function pullPreviewText(r) {
  const lines = [
    'DSH All Transfer 远端清单（pull 预览）',
    `仓库：${r.repo} @ ${r.branch} · 备份：${r.createdAt || '未知'}`,
    `备份包：${r.totalPackages} 个`,
  ];
  if (r.legacy) {
    lines.push('格式：旧版（无分组信息），下载时只能整包下载；用新版 push 一次后可解锁按插件勾选。');
  } else {
    lines.push(`插件（${r.plugins.length}）：${r.plugins.join('、')}`);
    lines.push(`数据：${r.data ? '有' : '无'} · 密钥：${r.secrets ? '有' : '无'}`);
  }
  lines.push('', '下载为选择性：只解勾选的备份包到暂存目录。');
  lines.push('', `确认执行：all_transfer_sync { direction: "pull", phase: "execute", include: {...} }`);
  return lines.join('\n');
}

// ---------- 主入口 ----------

function optionalService(ctx, name) {
  return () => {
    try {
      return typeof ctx.get === 'function' ? ctx.get(name) : undefined;
    } catch {
      return undefined;
    }
  };
}

export function apply(ctx) {
  const lookupConnection = optionalService(ctx, 'connection');
  const svc = {
    credentials: ctx.credentials,
    get connection() {
      return lookupConnection();
    },
  };
  const engine = new TransferEngine(svc);

  // HTTP API
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'prefix',
        path: PREFIX,
        handler: async (req, res) => {
          const rejected = requestRejection(ctx, req);
          if (rejected !== undefined) {
            sendJson(res, rejected, { ok: false, error: { code: 'forbidden', message: 'forbidden' } });
            return;
          }
          const url = new URL(req.url ?? '/', 'http://dsh.internal');
          const sub = url.pathname.startsWith(PREFIX)
            ? url.pathname.slice(PREFIX.length).replace(/^\/+|\/+$/g, '')
            : '';
          const method = req.method ?? 'GET';
          try {
            if (method === 'GET' && sub === 'status') {
              sendJson(res, 200, { ok: true, result: await engine.status() });
              return;
            }
            if (method === 'GET' && sub === 'preview') {
              const urlP = new URL(req.url ?? '/', 'http://dsh.internal');
              const incParam = urlP.searchParams.get('include');
              let include;
              if (incParam) { try { include = JSON.parse(incParam); } catch { include = undefined; } }
              sendJson(res, 200, { ok: true, result: await engine.preview({ include }) });
              return;
            }
            if (method === 'GET' && sub === 'selection') {
              sendJson(res, 200, { ok: true, result: await engine.selection() });
              return;
            }
            if (method === 'GET' && sub === 'info') {
              sendJson(res, 200, { ok: true, result: { version: pluginVersion(), profile: PROFILE, home: HOME } });
              return;
            }
            if (method === 'POST' && sub === 'setup') {
              const body = await readBody(req);
              const patch = {};
              if ('repo' in body) patch.repo = validateRepo(body.repo);
              if ('branch' in body) patch.branch = validateBranch(body.branch);
              if ('token' in body) {
                const token = sanitizeToken(body.token);
                if (!token) throw new TransferError('INVALID_TOKEN', 'token 不合法（不能为空/含空白/超过 500 字符）');
              }
              if ('include' in body) patch.include = body.include;
              const result = await engine.setup({ ...patch, token: body.token, createRepo: Boolean(body.createRepo) });
              sendJson(res, 200, {
                ok: true,
                result: { state: result.state, created: result.created, tokenSaved: result.tokenSaved },
              });
              return;
            }
            if (method === 'POST' && sub === 'repo/auto') {
              const result = await engine.autoCreateRepo();
              sendJson(res, 200, { ok: true, result });
              return;
            }
            if (method === 'DELETE' && sub === 'token') {
              const removed = await engine.clearToken();
              sendJson(res, 200, { ok: true, result: { removed } });
              return;
            }
            if (method === 'GET' && sub === 'pull-preview') {
              sendJson(res, 200, { ok: true, result: await engine.pullPreview() });
              return;
            }
            if (method === 'POST' && sub === 'push') {
              const body = await readBody(req);
              const result = await engine.push({ include: body.include });
              sendJson(res, 200, { ok: true, result });
              return;
            }
            if (method === 'POST' && sub === 'pull') {
              const body = await readBody(req);
              const result = await engine.pull({ include: body.include });
              sendJson(res, 200, { ok: true, result });
              return;
            }
            sendJson(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: `未知接口：${method} ${sub}` } });
          } catch (err) {
            sendJson(res, statusOf(err), {
              ok: false,
              error: { code: err?.code ?? 'INTERNAL', message: err?.message ?? String(err) },
            });
          }
        },
      }),
    'all-transfer: http api',
  );

  for (const tool of makeTools(engine)) {
    const dispose = ctx.tools.register(tool);
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => dispose, `all-transfer: tool ${tool.name}`);
    }
  }
}
