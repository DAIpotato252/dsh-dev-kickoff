import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';

const DEFAULT_TIMEOUT = 120000;
const USAGE = [
  '用法：node preflight-verify.mjs <子命令> [参数]',
  '  verify --file <进度文件> --module <模块编号> [--cmd <命令>] [--evidence-dir <目录>]',
  '  check  --file <进度文件> [--no-rerun]',
  '通用参数：--cwd <项目目录>  --timeout <毫秒，默认 120000>  --in-process  --help',
  'verify 执行验收并回写进度与日志。check 默认重跑已完成模块的命令。',
  '不信任进度文件时用 check --no-rerun，仅检查表格和证据，不执行命令。',
  '--in-process 仅支持 node <单个测试文件.js/.mjs/.cjs>。',
].join('\n');

const STATUSES = new Set(['未开始', '进行中', '已完成', '受阻']);
const CHECKBOX = /^(\s*[-*+]\s+\[)([ xX])\]\s+(M\d+\.\d+)(?=\s|$)/;

function parsePlan(markdown) {
  const rows = [];
  const checklist = new Map();
  const failures = [];
  const seen = new Set();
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
  return { rows, checklist, hasChecklist, failures, lines };
}

export function parseModuleRows(markdown) {
  return parsePlan(markdown).rows;
}

export function extractVerifyCommand(evidenceCellText) {
  const prefix = '验收命令：';
  const definition = evidenceCellText.split(/｜|【需回归验证/, 1)[0];
  const start = definition.indexOf(prefix);
  if (start === -1) return null;
  const rest = definition.slice(start + prefix.length);
  const end = rest.indexOf('；');
  let command = (end === -1 ? rest : rest.slice(0, end)).trim();
  if (command.startsWith('`') && command.endsWith('`') && command.length >= 2) {
    command = command.slice(1, -1).trim();
  }
  return command || null;
}

export function extractEvidencePaths(evidenceCellText) {
  const paths = [];
  for (const segment of evidenceCellText.matchAll(/｜实测证据：([^｜]*)/g)) {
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

function evidenceFailure(file, moduleId) {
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
    if (!/^内部退出码：0$/m.test(header)) return '验收日志未记录成功退出';
  } finally {
    closeSync(fd);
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

// 独立工作线程避免 node:test 重复执行时复用模块缓存，也能在超时后终止测试。
async function runInProcess(file, cwd, timeout, env) {
  const previous = process.cwd();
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
  let evidence = cells[3].replace(/｜(?:实测证据|最近验证未通过)：.*?(?=｜|【需回归验证|$)/g, '').trimEnd();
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

export async function verifyModule(options) {
  const file = path.resolve(options.file);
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
  if (!row) return reject('模块编号不存在：' + moduleId);
  if (plan.hasChecklist && !plan.checklist.has(moduleId)) return reject('勾选清单缺少该模块');
  const cwd = resolveCwd(file, options.cwd);
  const timeout = options.timeout ?? DEFAULT_TIMEOUT;
  if (!validTimeout(timeout)) return reject('--timeout 必须是 1 到 2147483647 之间的整数');
  const planned = extractVerifyCommand(row.evidence);
  const command = options.cmd?.trim() ?? planned;
  if (/[|\r\n｜]/.test(command) || /[|\r\n｜]/.test(logPath)) return reject('命令和日志路径不能包含竖线或换行');
  if (row.evidence.includes('【需回归验证') && command !== planned) return reject('回归验证必须重跑原验收命令');
  const startedAt = new Date().toISOString();
  const result = await runAcceptance(command, { cwd, timeout, inProcess: options.inProcess });
  const endedAt = new Date().toISOString();
  const log = formatLog({
    moduleId,
    command: command ?? '',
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
  writeFileSync(logPath, log, 'utf8');
  const updated = updatePlan(plan, row, {
    newline: markdown.includes('\r\n') ? '\r\n' : '\n',
    ok: result.exitCode === 0,
    command: command ?? '',
    logPath,
    exitCode: result.exitCode,
  });
  writeFileSync(file, updated, 'utf8');
  return {
    ok: result.exitCode === 0,
    exitCode: result.exitCode,
    logPath,
    ...(result.reason ? { reason: result.reason } : {}),
  };
}

export async function checkPlan(options) {
  const settings = options ?? {};
  const failures = [];
  if (!settings.file) return { ok: false, checkedCount: 0, failures: [{ moduleId: '-', reason: '必须提供 --file' }] };
  const file = path.resolve(settings.file);
  if (!existsSync(file)) return { ok: false, checkedCount: 0, failures: [{ moduleId: '-', reason: `进度文件不存在：${file}` }] };
  const timeout = settings.timeout ?? DEFAULT_TIMEOUT;
  if (!validTimeout(timeout)) {
    return { ok: false, checkedCount: 0, failures: [{ moduleId: '-', reason: '--timeout 必须是 1 到 2147483647 之间的整数' }] };
  }
  const plan = parsePlan(readFileSync(file, 'utf8'));
  if (plan.failures.length) return { ok: false, checkedCount: 0, failures: plan.failures };
  if (plan.hasChecklist) {
    for (const { moduleId, status } of plan.rows) {
      const item = plan.checklist.get(moduleId);
      if (!item) failures.push({ moduleId, reason: '勾选清单缺少该模块' });
      else if (item.checked !== (status === '已完成')) failures.push({ moduleId, reason: '勾选清单与模块状态不一致' });
    }
  }
  const rows = plan.rows.filter((row) => row.status === '已完成');
  const cwd = resolveCwd(file, settings.cwd);
  for (const row of rows) {
    if (row.evidence.includes('【需回归验证')) {
      failures.push({ moduleId: row.moduleId, reason: '存在未消除的回归标记' });
    }
    const evidenceIndex = row.evidence.indexOf('｜实测证据：');
    if (evidenceIndex < 0) {
      failures.push({ moduleId: row.moduleId, reason: '缺少实测证据段' });
    } else {
      const evidencePaths = extractEvidencePaths(row.evidence);
      if (evidencePaths.length === 0) failures.push({ moduleId: row.moduleId, reason: '实测证据段没有绝对日志路径' });
      for (const evidencePath of evidencePaths) {
        try {
          const reason = evidenceFailure(evidencePath, row.moduleId);
          if (reason) failures.push({ moduleId: row.moduleId, reason: reason + '：' + evidencePath });
        } catch (error) {
          failures.push({ moduleId: row.moduleId, reason: `证据文件不可读或不存在：${evidencePath}（${error.message}）` });
        }
      }
    }
    if (!settings.noRerun) {
      const command = extractVerifyCommand(row.evidence);
      if (!command) failures.push({ moduleId: row.moduleId, reason: '缺少验收命令' });
      else {
        const result = await runAcceptance(command, { cwd, timeout, inProcess: settings.inProcess });
        if (result.output) console.log(`[${row.moduleId}] 验收输出：\n${result.output.trimEnd()}`);
        if (result.exitCode !== 0) failures.push({ moduleId: row.moduleId, reason: '验收命令重跑失败：' + result.reason });
      }
    }
  }
  return { ok: failures.length === 0, checkedCount: rows.length, failures };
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
  const keys = { '--file': 'file', '--module': 'module', '--cmd': 'cmd', '--evidence-dir': 'evidenceDir', '--cwd': 'cwd', '--timeout': 'timeout' };
  const allowed = new Set(subcommand === 'verify'
    ? ['--file', '--module', '--cmd', '--evidence-dir', '--cwd', '--timeout', '--in-process']
    : ['--file', '--cwd', '--timeout', '--in-process', '--no-rerun']);
  for (let index = 1; index < argv.length; index += 1) {
    const argument = argv[index];
    if (!allowed.has(argument)) {
      console.error(`未知参数：${argument}\n${USAGE}`);
      return 1;
    }
    if (argument === '--in-process' || argument === '--no-rerun') {
      options[argument === '--in-process' ? 'inProcess' : 'noRerun'] = true;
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
    if (result.ok) console.log(`check 通过：共检查 ${result.checkedCount} 个已完成模块。`);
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
