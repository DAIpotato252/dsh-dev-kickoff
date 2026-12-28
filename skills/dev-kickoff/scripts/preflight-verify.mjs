import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';

const DEFAULT_TIMEOUT = 120000;
const USAGE = [
  '用法：node preflight-verify.mjs <子命令> [参数]',
  '  verify --file <进度文件> --module <模块编号> [--cmd <命令>] [--evidence-dir <目录>]',
  '  check  --file <进度文件> [--rerun [--affected M1.1,M1.2] | --no-rerun] [--require-complete]',
  '通用参数：--expect-version <计划版本>  --cwd <项目目录>  --timeout <毫秒，默认 120000>  --in-process  --help',
  'verify 仅用于进行中或已完成模块，同一份进度文件一次只允许一个 verify。--cmd 必须与计划相同。',
  'check 默认仅核对记录与证据格式，不执行命令、不代表功能已通过。--rerun 明确要求重跑已完成模块的自动化命令，手工项需另行复核。',
  '局部复测加 --affected 指定变更模块及其下游。最终验收用 --require-complete --rerun。',
  '--in-process 仅支持 node <单个测试文件.js/.mjs/.cjs>（node 可为绝对路径）。',
].join('\n');

const STATUSES = new Set(['未开始', '进行中', '已完成', '受阻']);
const CHECKBOX = /^(\s*[-*+]\s+\[)([ xX])\]\s+(M\d+\.\d+)(?=\s|$)/;

function parsePlan(markdown) {
  const rows = [];
  const checklist = new Map();
  const failures = [];
  const seen = new Set();
  const header = {};
  let fence;
  let hasChecklist = false;
  const lines = markdown.split(/\r?\n/);
  for (const [lineIndex, line] of lines.entries()) {
    const text = line.trim();
    // 文档中的示例代码块不能作为验收命令来源。
    if (fence) {
      if (fence.test(text)) fence = null;
      continue;
    }
    const marker = /^(`{3,}|~{3,})/.exec(text)?.[1];
    if (marker) {
      fence = new RegExp('^' + marker[0] + '{' + marker.length + ',}$');
      continue;
    }
    if (rows.length === 0) {
      const field = /^>\s*(版本|状态)\s*[：:]\s*(.+)$/.exec(text);
      if (field) {
        const key = field[1] === '版本' ? 'version' : 'status';
        if (header[key] != null) failures.push({ moduleId: '-', reason: '计划头字段重复：' + field[1] });
        header[key] = field[2].trim();
      }
    }
    const record = /^-\s+当前状态\s*[：:]\s*(.+)$/.exec(text);
    if (record) header.confirmation = record[1].trim();
    if (/^#+\s*模块完成勾选清单/.test(text)) hasChecklist = true;
    const checkbox = CHECKBOX.exec(line);
    if (checkbox) {
      const moduleId = checkbox[3];
      hasChecklist = true;
      if (checklist.has(moduleId)) failures.push({ moduleId, reason: '勾选清单中编号重复' });
      checklist.set(moduleId, { lineIndex, checked: checkbox[2] !== ' ' });
      continue;
    }
    if (!/^\|?\s*M\d+\.\d+\s*\|/.test(text)) continue;
    const cells = text.replace(/^\||\|$/g, '').split('|').map((s) => s.trim());
    const moduleId = cells[0];
    if (seen.has(moduleId)) failures.push({ moduleId, reason: '模块编号重复' });
    seen.add(moduleId);
    if (cells.length !== 7 || !STATUSES.has(cells[6])) {
      failures.push({ moduleId, reason: '第 ' + (lineIndex + 1) + ' 行应有 7 列，状态须为未开始、进行中、已完成或受阻' });
      continue;
    }
    rows.push({ moduleId, status: cells[6], cells, evidence: cells[3], lineIndex });
  }
  if (!seen.size) failures.push({ moduleId: '-', reason: '未找到模块行，请检查进度文件和模块编号（例如 M1.1）' });
  for (const moduleId of checklist.keys()) {
    if (!seen.has(moduleId)) failures.push({ moduleId, reason: '清单中的编号不在模块总表中' });
  }
  return { rows, checklist, hasChecklist, failures, lines, header };
}

function checkHeader(plan, options, requireApproval) {
  const { version, status } = plan.header;
  // 兼容只有模块表的旧文件。新启动包显式指定所依据的版本。
  if (options.expectVersion != null && options.expectVersion !== version) {
    return '计划版本不符，预期 ' + options.expectVersion + '，实际 ' + (version ?? '未标明');
  }
  if (requireApproval && (version || status || options.expectVersion) && !/^已确认(?:（门禁②已通过）)?$/.test(status ?? '')) {
    return '计划未确认或状态不明，不能执行验收或宣布交付';
  }
  if (requireApproval && plan.header.confirmation && plan.header.confirmation !== '已确认') {
    return '计划确认记录尚未通过，请先核对文档头与门禁②记录';
  }
}

export function parseModuleRows(markdown) {
  return parsePlan(markdown).rows;
}

export function extractVerifyCommand(evidenceCellText) {
  const prefix = /验收命令[：:]\s*/;
  // 单元格内分段符只用全角竖线（半角 | 会拆断 Markdown 表格）；字段冒号兼容半角。
  const definition = evidenceCellText.split(/[｜]|【需回归验证|实测证据\s*[：:]|最近验证未通过\s*[：:]/, 1)[0];
  const match = prefix.exec(definition);
  if (!match) return null;
  const rest = definition.slice(match.index + match[0].length);
  const end = rest.search(/[;；]/);
  let command = (end === -1 ? rest : rest.slice(0, end)).trim();
  if (command.startsWith('`') && command.endsWith('`') && command.length >= 2) {
    command = command.slice(1, -1).trim();
  }
  return command || null;
}

export function extractEvidencePaths(evidenceCellText) {
  const paths = [];
  for (const segment of evidenceCellText.matchAll(/实测证据\s*[：:]\s*([^｜\r\n]*)/g)) {
    // 匹配外层括号，兼容诸如「项目（新版）/verify.log」的实际路径。
    let depth = 0;
    let start;
    const text = segment[1];
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '（') {
        if (depth === 0) start = i + 1;
        depth++;
      } else if (text[i] === '）' && depth > 0) {
        depth--;
        if (depth !== 0) continue;
        const candidate = text.slice(start, i).trim();
        if (path.isAbsolute(candidate)) paths.push(candidate);
      }
    }
  }
  return paths;
}

function evidenceFailure(file, moduleId, planned) {
  const stat = statSync(file);
  if (!stat.isFile()) return '证据路径不是文件';
  if (!stat.size) return '证据文件为空';
  if (path.basename(file) !== 'verify.log') return;

  // 仅识别工具生成的日志头，手工截图、其他格式日志仍允许作为证据。
  const fd = openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(Math.min(stat.size, 16384));
    const bytes = readSync(fd, buffer);
    const header = buffer.toString('utf8', 0, bytes).split(/\r?\n\r?\n/, 1)[0];
    const match = /^模块编号：([^\r\n]+)\r?\n执行的命令：/.exec(header);
    if (!match) return;
    if (match[1] !== moduleId) return '验收日志属于其他模块 ' + match[1];
    if (!planned || /^执行的命令：([^\r\n]+)/m.exec(header)?.[1] !== planned) return '日志命令与计划不符，请重新验收';
    if (!/^内部退出码：0$/m.test(header)) return '验收日志未记录成功退出';
  } finally {
    closeSync(fd);
  }
}

// 验收前和交接时共用同一套就绪条件，沿依赖链检查上游证据。
function completedFailure(plan, row) {
  if (row.status !== '已完成') return '状态为' + row.status;
  if (plan.hasChecklist && !plan.checklist.get(row.moduleId)?.checked) return '已完成但未勾选';
  if (row.evidence.includes('【需回归验证')) return '存在未消除的回归标记';
  if (!/实测证据\s*[：:]/.test(row.evidence)) return '缺少实测证据段';
  const paths = extractEvidencePaths(row.evidence);
  if (!paths.length) return '实测证据段没有绝对日志路径';
  for (const file of paths) {
    try {
      const reason = evidenceFailure(file, row.moduleId, extractVerifyCommand(row.evidence));
      if (reason) return reason + '：' + file;
    } catch (error) {
      return '证据文件不可读或不存在：' + file + '（' + error.message + '）';
    }
  }
}

function dependencies(row) {
  return row.cells[4] === '无' ? [] : row.cells[4].split(/[,，]/).map((id) => id.trim());
}

// 总表已经按拓扑顺序校验。按整项编号匹配，避免 M1.1 误选 M1.10。
function affectedRows(rows, affected) {
  const selected = new Set(affected);
  for (const row of rows) {
    if (dependencies(row).some((id) => selected.has(id))) selected.add(row.moduleId);
  }
  return selected;
}

function dependencyFailure(plan, row) {
  const byId = new Map(plan.rows.map((r) => [r.moduleId, r]));
  const pending = [row];
  const seen = new Set();
  while (pending.length) {
    const current = pending.pop();
    if (seen.has(current.moduleId)) continue;
    seen.add(current.moduleId);
    for (const id of dependencies(current)) {
      const upstream = byId.get(id);
      if (!upstream) return '找不到前置模块 ' + id;
      if (upstream.lineIndex >= current.lineIndex) return '依赖成环或前置模块未排在当前模块之前：' + id;
      const reason = completedFailure(plan, upstream);
      if (reason) return '前置模块 ' + id + '：' + reason;
      pending.push(upstream);
    }
  }
}

function resolveCwd(file, cwd) {
  if (cwd) return path.resolve(cwd);
  const inferred = path.resolve(path.dirname(path.resolve(file)), '../..');
  return existsSync(inferred) ? inferred : process.cwd();
}

// 仅识别完整的单文件命令，避免进程内模式静默丢弃参数或后续命令。
function nodeFileCommand(command) {
  const match = /^(?:"([^"]+)"|'([^']+)'|([^\s"'&;<>]+))\s+(?:"([^"]+)"|'([^']+)'|([^\s"'&;<>]+))$/.exec(command);
  if (!match) return null;
  const executable = match[1] ?? match[2] ?? match[3];
  const file = match[4] ?? match[5] ?? match[6];
  if (!/(?:^|[\\/])node(?:\.exe)?$/i.test(executable) || !/\.[cm]?js$/i.test(file) || file.startsWith('-')) return null;
  return { executable, file };
}

function tapFailure(stdout) {
  const counts = (label) => Array.from(stdout.matchAll(new RegExp('^# ' + label + '\\s+(\\d+)\\s*$', 'gm')), (m) => Number(m[1]));
  const passes = counts('pass');
  const failures = counts('fail');
  if (!passes.length || passes.length !== failures.length) return '缺少完整的 TAP 测试摘要';
  if (failures.some(Boolean) || counts('cancelled').some(Boolean)) return '有失败或取消的测试';
  if (passes.includes(0)) return '没有测试通过（# pass 0）';
}

// 进程内模式的 cwd 属于整个进程，不能在同一进程里同时切到另一个项目。
let inProcessActive = false;
const IN_PROCESS_BUSY = '正在运行进程内验收，请等待结束后再调用';

// 独立工作线程避免 node:test 重复执行时复用模块缓存，也能在超时后终止测试。
async function runInProcess(file, cwd, timeout, env) {
  const previous = process.cwd();
  inProcessActive = true;
  try {
    process.chdir(cwd);
    const worker = new Worker(path.resolve(file), {
      stdout: true, stderr: true, execArgv: ['--test-reporter=tap'], env,
    });
    let stdout = '';
    let stderr = '';
    let error;
    worker.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    worker.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    const status = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        error = new Error('验收命令执行超时');
        worker.terminate();
      }, timeout);
      worker.once('error', (err) => { error = err; });
      worker.once('exit', (code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });
    return { status, stdout, stderr, error };
  } finally {
    inProcessActive = false;
    process.chdir(previous);
  }
}

async function runAcceptance(command, { cwd, timeout, inProcess }) {
  if (!command) return { exitCode: 1, reason: '缺少验收命令', output: '缺少验收命令' };
  const node = nodeFileCommand(command);
  const env = { ...process.env };
  // 从 node --test 调用时不继承父进程使用的二进制报告协议。
  delete env.NODE_TEST_CONTEXT;
  const options = { cwd, encoding: 'utf8', timeout, env };
  let result;
  try {
    if (inProcess) {
      if (!node) throw new Error('--in-process 仅支持 node <单个 .js/.mjs/.cjs 测试文件>，不支持额外参数或组合命令');
      result = await runInProcess(node.file, cwd, timeout, env);
    } else if (node) {
      // 新版 Node 默认使用 spec，显式指定 TAP 才能跨版本核对测试数量。
      result = spawnSync(node.executable, ['--test-reporter=tap', node.file], options);
    } else {
      result = spawnSync(command, { ...options, shell: true });
    }
  } catch (error) {
    result = { error };
  }
  const { stdout = '', stderr = '', status, error } = result;
  let reason;
  if (error?.code === 'ETIMEDOUT') reason = '验收命令执行超时';
  else if (error) reason = error.message;
  else if (status !== 0) reason = '验收命令退出码 ' + (status ?? result.signal ?? '未知');
  else if (inProcess || /\.(test|spec)\.[cm]?js$/i.test(node?.file) || /^(?:TAP version |# (?:pass|fail) )/m.test(stdout)) {
    reason = tapFailure(stdout);
  }
  let output = '[stdout]\n' + (stdout ?? '') + '\n[stderr]\n' + (stderr ?? '');
  if (reason) output += '\n[未通过] ' + reason + '\n';
  if (error?.code === 'EPERM' && !inProcess) output += '若沙箱禁止子进程，可对 node:test 文件加 --in-process 重试。\n';
  return { exitCode: reason ? 1 : 0, reason, output, actualStatus: inProcess ? undefined : status };
}

function formatLog({ moduleId, command, mode, cwd, startedAt, endedAt, exitCode, output, actualStatus }) {
  return [
    `模块编号：${moduleId}`,
    `执行的命令：${command}`,
    `模式：${mode}`,
    `cwd：${cwd}`,
    `开始时间：${startedAt}`,
    `结束时间：${endedAt}`,
    `内部退出码：${exitCode}`,
    ...(actualStatus !== undefined ? [`外部命令原始退出码：${actualStatus}`] : []),
    '',
    output,
    '',
  ].join('\n');
}

function updatePlan(plan, row, { ok, command, logPath, exitCode, newline }) {
  const { lines, checklist } = plan;
  const cells = [...row.cells];
  // 失败日志会覆盖同一路径的旧成功日志，不能再让进度表引用它作为成功凭据。
  // 回归标记可能被追加在任一证据段之后，失败时必须保留。
  let evidence = cells[3].replace(/(^|\s*)[｜]\s*(?:实测证据|最近验证未通过)\s*[：:].*?(?=\s*[｜]|【需回归验证|$)/g, '$1').trimEnd();
  if (ok) {
    evidence = evidence.replace(/【需回归验证：[^】]*】/g, '').trimEnd();
    evidence += ' ｜实测证据：' + command + ' → 退出码 0（' + logPath + '）';
    cells[6] = '已完成';
  } else {
    evidence += ' ｜最近验证未通过：退出码 ' + exitCode + '（' + logPath + '）';
    if (row.status === '已完成') cells[6] = '进行中';
  }
  cells[3] = evidence;
  const original = lines[row.lineIndex];
  lines[row.lineIndex] = original.match(/^\s*/)[0] + '| ' + cells.join(' | ') + ' |';
  const item = checklist.get(row.moduleId);
  if (item) {
    lines[item.lineIndex] = lines[item.lineIndex].replace(CHECKBOX, (match) => match.replace(/\[[ xX]\]/, ok ? '[x]' : '[ ]'));
  }
  return lines.join(newline);
}

function validTimeout(value) {
  return Number.isInteger(value) && value > 0 && value <= 2147483647;
}

async function withPlanLock(options, run, reject) {
  // 锁覆盖读计划、跑命令、写日志与进度。冲突时不启动第二条可能产生副作用的命令。
  let file, lock, fd;
  try {
    file = realpathSync(options.file);
    lock = file + '.verify.lock';
    fd = openSync(lock, 'wx');
  } catch (error) {
    const reason = error.code === 'EEXIST'
      ? '进度文件正在验收，未执行命令。请等前一次结束后重试。若进程已异常退出，核实锁文件：' + lock
      : '无法打开进度文件或创建验收锁：' + error.message;
    return reject(reason);
  }
  try {
    writeFileSync(fd, JSON.stringify({ pid: process.pid, module: options.module, started: new Date().toISOString() }));
    return await run(options, file);
  } finally {
    closeSync(fd);
    unlinkSync(lock);
  }
}

export async function verifyModule(options) {
  const reject = (reason) => ({ ok: false, exitCode: 1, reason });
  if (inProcessActive) return reject(IN_PROCESS_BUSY);
  return withPlanLock(options, verifyUnderLock, reject);
}

// 在目标目录内换名，避免读者看见只写入了一部分的 Markdown 或日志。
function replaceFile(file, text) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  const fd = openSync(tmp, 'wx', existsSync(file) ? statSync(file).mode : 0o666);
  try {
    try {
      writeFileSync(fd, text, 'utf8');
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, file);
  } catch (error) {
    if (existsSync(tmp)) unlinkSync(tmp);
    throw error;
  }
}

async function verifyUnderLock(options, file) {
  const moduleId = options.module;
  const evidenceDir = path.resolve(options.evidenceDir ?? path.join(path.dirname(file), 'evidence', moduleId ?? ''));
  const logPath = path.join(evidenceDir, 'verify.log');
  let markdown;
  try {
    markdown = readFileSync(file, 'utf8');
  } catch (error) {
    return { ok: false, exitCode: 1, logPath, reason: `无法读取进度文件：${error.message}` };
  }
  const plan = parsePlan(markdown);
  const row = plan.rows.find((candidate) => candidate.moduleId === moduleId);
  const reject = (reason) => ({ ok: false, exitCode: 1, logPath, reason });
  if (plan.failures.length) return reject(plan.failures.map((f) => f.moduleId + '：' + f.reason).join('\n'));
  const denied = checkHeader(plan, options, true);
  if (denied) return reject(denied);
  if (!row) return reject('模块编号不存在：' + moduleId);
  if (row.status !== '进行中' && row.status !== '已完成') return reject('模块为' + row.status + '，请先核对开工条件并改为进行中');
  const blocked = dependencyFailure(plan, row);
  if (blocked) return reject(blocked);
  if (plan.hasChecklist && !plan.checklist.has(moduleId)) return reject('勾选清单缺少该模块');
  const cwd = resolveCwd(file, options.cwd);
  const timeout = options.timeout ?? DEFAULT_TIMEOUT;
  if (!validTimeout(timeout)) return reject('--timeout 必须是 1 到 2147483647 之间的整数');
  const command = extractVerifyCommand(row.evidence);
  if (!command) return reject('缺少验收命令，手工验收请按计划另存真实证据');
  if (options.cmd != null && options.cmd.trim() !== command) return reject('--cmd 必须与计划中的验收命令一致');
  const other = plan.rows.find((r) => r !== row && extractEvidencePaths(r.evidence).some((p) => path.relative(p, logPath) === ''));
  if (other) return reject('日志位置已被 ' + other.moduleId + ' 使用，请分配独立证据目录');
  if (/[|\r\n｜]/.test(command) || /[|\r\n｜]/.test(logPath)) return reject('命令和日志路径不能包含竖线或换行');
  const startedAt = new Date().toISOString();
  const result = await runAcceptance(command, { cwd, timeout, inProcess: options.inProcess });
  const endedAt = new Date().toISOString();
  const log = formatLog({
    moduleId,
    command,
    mode: options.inProcess ? 'in-process' : 'external',
    cwd,
    startedAt,
    endedAt,
    exitCode: result.exitCode,
    output: result.output,
    actualStatus: result.actualStatus,
  });
  if (readFileSync(file, 'utf8') !== markdown) return reject('验收期间进度文件已变更，未覆盖进度或日志，请重新验证');
  mkdirSync(evidenceDir, { recursive: true });
  replaceFile(logPath, log);
  const updated = updatePlan(plan, row, {
    newline: markdown.includes('\r\n') ? '\r\n' : '\n',
    ok: result.exitCode === 0,
    command,
    logPath,
    exitCode: result.exitCode,
  });
  replaceFile(file, updated);
  return {
    ok: result.exitCode === 0,
    exitCode: result.exitCode,
    logPath,
    ...(result.reason ? { reason: result.reason } : {}),
  };
}

export async function checkPlan(options) {
  const settings = { ...options };
  const reject = (reason) => ({ ok: false, checkedCount: 0, failures: [{ moduleId: '-', reason }] });
  if (inProcessActive) return reject(IN_PROCESS_BUSY);
  if (!settings.file) return reject('必须提供 --file');
  if (settings.rerun && settings.noRerun) return reject('--rerun 与 --no-rerun 不能同时使用');
  // 只有显式选择 --rerun 才执行文档中的命令。
  settings.noRerun = settings.rerun !== true;
  if (settings.affected !== undefined) {
    if (settings.noRerun || settings.requireComplete) return reject('--affected 只能与 --rerun 配合，不能用于 --require-complete 最终验收');
    if (typeof settings.affected !== 'string' || !/^M\d+\.\d+(?:[,，]M\d+\.\d+)*$/.test(settings.affected)) {
      return reject('--affected 需要逗号分隔的模块编号，例如 M1.1,M2.1');
    }
    settings.affected = settings.affected.split(/[,，]/);
  }
  const file = path.resolve(settings.file);
  if (!existsSync(file)) return reject('进度文件不存在：' + file);
  // 纯记录检查始终只读，完整重跑与 verify 互斥，避免验收命令争用资源。
  if (settings.noRerun) return checkSnapshot(settings, realpathSync(file));
  return withPlanLock(settings, checkSnapshot, reject);
}

async function checkSnapshot(settings, file) {
  const failures = [];
  const timeout = settings.timeout ?? DEFAULT_TIMEOUT;
  if (!validTimeout(timeout)) {
    return { ok: false, checkedCount: 0, failures: [{ moduleId: '-', reason: '--timeout 必须是 1 到 2147483647 之间的整数' }] };
  }
  const lockedByWriter = () => settings.noRerun && existsSync(file + '.verify.lock');
  const busy = () => ({ ok: false, checkedCount: 0, failures: [{ moduleId: '-', reason: '验收进行中或检查期间进度发生变化，请稍后重试' }] });
  if (lockedByWriter()) return busy();
  const markdown = readFileSync(file, 'utf8');
  const plan = parsePlan(markdown);
  if (plan.failures.length) return { ok: false, checkedCount: 0, failures: plan.failures };
  const denied = checkHeader(plan, settings, !settings.noRerun || settings.requireComplete);
  if (denied) failures.push({ moduleId: '-', reason: denied });
  if (plan.hasChecklist || settings.requireComplete) {
    for (const { moduleId, status } of plan.rows) {
      const item = plan.checklist.get(moduleId);
      if (!item) failures.push({ moduleId, reason: '勾选清单缺少该模块' });
      else if (item.checked !== (status === '已完成')) failures.push({ moduleId, reason: '勾选清单与模块状态不一致' });
    }
  }
  const rows = [];
  const previous = new Map();
  for (const row of plan.rows) {
    const { moduleId, status } = row;
    for (const id of dependencies(row)) {
      const upstream = previous.get(id);
      if (!upstream) failures.push({ moduleId, reason: '前置模块不存在或顺序错误：' + id });
      else if (status === '已完成' && upstream.status !== '已完成') {
        failures.push({ moduleId, reason: '前置模块未完成：' + id });
      }
    }
    previous.set(moduleId, row);
    if (status !== '已完成') {
      if (settings.requireComplete) failures.push({ moduleId, reason: '最终验收要求全部完成，当前状态：' + status });
      continue;
    }
    rows.push(row);
    const reason = completedFailure(plan, row);
    if (reason) failures.push({ moduleId, reason });
  }
  for (const id of settings.affected ?? []) {
    if (!previous.has(id)) failures.push({ moduleId: id, reason: '--affected 的编号不在计划内' });
    else if (previous.get(id).status !== '已完成') failures.push({ moduleId: id, reason: '请先验收变更模块，再复测下游' });
  }
  const selected = settings.affected ? affectedRows(plan.rows, settings.affected) : null;
  const reruns = [];
  const manual = [];
  for (const row of rows) {
    if (selected && !selected.has(row.moduleId)) continue;
    const command = extractVerifyCommand(row.evidence);
    if (command) reruns.push({ moduleId: row.moduleId, command });
    else if (/^验证方式\s*[：:]\s*手工/.test(row.evidence)) manual.push(row.moduleId);
    else if (!settings.noRerun || settings.requireComplete) failures.push({ moduleId: row.moduleId, reason: '缺少验收命令，手工项请明确写“验证方式：手工…”' });
  }
  if (failures.length) return { ok: false, checkedCount: rows.length, failures };
  const cwd = resolveCwd(file, settings.cwd);
  const rerunIds = [];
  if (!settings.noRerun) {
    for (const { moduleId, command } of reruns) {
      if (readFileSync(file, 'utf8') !== markdown) return busy();
      const result = await runAcceptance(command, { cwd, timeout, inProcess: settings.inProcess });
      rerunIds.push(moduleId);
      if (result.output) console.log(`[${moduleId}] 验收输出：\n${result.output.trimEnd()}`);
      if (result.exitCode !== 0) {
        failures.push({ moduleId, reason: '验收命令重跑失败：' + result.reason });
        break;
      }
    }
  }
  if (lockedByWriter() || readFileSync(file, 'utf8') !== markdown) return busy();
  return { ok: failures.length === 0, checkedCount: rows.length, failures, totalCount: plan.rows.length, rerunIds, manual, planStatus: plan.header.status || '未标明' };
}

export async function main(argv) {
  if (Array.isArray(argv) && (argv[0] === '--help' || argv[0] === '-h' ||
      (['verify', 'check'].includes(argv[0]) && ['--help', '-h'].includes(argv[1])))) {
    console.log(USAGE);
    return 0;
  }
  if (!Array.isArray(argv) || !['verify', 'check'].includes(argv[0])) {
    console.error(`未知或缺少子命令。\n${USAGE}`);
    return 1;
  }
  const subcommand = argv[0];
  const options = { inProcess: false, noRerun: false };
  const keys = { '--file': 'file', '--module': 'module', '--cmd': 'cmd', '--evidence-dir': 'evidenceDir', '--cwd': 'cwd', '--timeout': 'timeout', '--expect-version': 'expectVersion', '--affected': 'affected' };
  const flags = { '--in-process': 'inProcess', '--require-complete': 'requireComplete', '--no-rerun': 'noRerun', '--rerun': 'rerun' };
  const allowed = new Set(subcommand === 'verify'
    ? ['--file', '--module', '--cmd', '--evidence-dir', '--cwd', '--timeout', '--in-process', '--expect-version']
    : ['--file', '--cwd', '--timeout', '--in-process', '--no-rerun', '--rerun', '--affected', '--require-complete', '--expect-version']);
  for (let index = 1; index < argv.length; index += 1) {
    const argument = argv[index];
    if (!allowed.has(argument)) {
      console.error(`未知参数：${argument}\n${USAGE}`);
      return 1;
    }
    if (flags[argument]) {
      options[flags[argument]] = true;
      continue;
    }
    if (index + 1 >= argv.length || argv[index + 1].startsWith('--')) {
      console.error(`参数缺少值：${argument}\n${USAGE}`);
      return 1;
    }
    options[keys[argument]] = argv[index + 1];
    index += 1;
  }
  if (!options.file || (subcommand === 'verify' && !options.module)) {
    console.error(`${subcommand} 必须提供 --file${subcommand === 'verify' ? ' 与 --module' : ''}。\n${USAGE}`);
    return 1;
  }
  if (options.timeout !== undefined) {
    if (!/^[1-9]\d*$/.test(options.timeout) || !validTimeout(Number(options.timeout))) {
      console.error(`--timeout 必须是 1 到 2147483647 之间的整数。\n${USAGE}`);
      return 1;
    }
    options.timeout = Number(options.timeout);
  }
  try {
    if (subcommand === 'verify') {
      const result = await verifyModule(options);
      if (!result.ok) console.error(`${options.module}：${result.reason}`);
      else console.log(`${options.module}：已验证通过，证据 ${result.logPath}`);
      return result.exitCode;
    }
    const result = await checkPlan(options);
    if (result.ok) {
      if (options.rerun) {
        console.log(`check 通过（实际重跑 ${result.rerunIds.join(', ') || '0 项'}）：已完成 ${result.checkedCount}/${result.totalCount} 个模块。`);
      } else {
        console.log(`check 通过（仅查记录与证据格式，未重跑验收，不代表功能已通过；当前计划状态：${result.planStatus ?? '未标明'}）：已完成 ${result.checkedCount}/${result.totalCount} 个模块。`);
      }
      if (result.manual.length) console.log('手工项需另行复核：' + result.manual.join(', '));
    }
    else for (const failure of result.failures) console.error(`${failure.moduleId}：${failure.reason}`);
    return result.ok ? 0 : 1;
  } catch (error) {
    console.error(`执行失败：${error.message}\n${USAGE}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
