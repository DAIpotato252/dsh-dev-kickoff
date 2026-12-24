import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { run } from 'node:test';
import { tap } from 'node:test/reporters';
import { pathToFileURL } from 'node:url';

const DEFAULT_TIMEOUT = 120000;
const USAGE = '用法：verify --file <进度文件> --module <模块编号> [--cmd <命令>] [--evidence-dir <目录>] [--cwd <目录>] [--timeout <正整数毫秒>] [--in-process]';

export function parseModuleRows(markdown) {
  const rows = [];
  const lines = markdown.split(/\r?\n/);
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    if (!/^\| M\d+\.\d+ \|/.test(line)) continue;
    const cells = line.split('|').slice(1, -1).map((s) => s.trim());
    rows.push({
      moduleId: cells[0],
      status: cells[6],
      cells,
      evidence: cells[3],
      lineIndex,
    });
  }
  return rows;
}

export function extractVerifyCommand(evidenceCellText) {
  const prefix = '验收命令：';
  const start = evidenceCellText.indexOf(prefix);
  if (start === -1) return null;
  const rest = evidenceCellText.slice(start + prefix.length);
  const end = rest.indexOf('；');
  let command = (end === -1 ? rest : rest.slice(0, end)).trim();
  if (command.startsWith('`') && command.endsWith('`') && command.length >= 2) {
    command = command.slice(1, -1).trim();
  }
  return command || null;
}

export function extractEvidencePaths(evidenceCellText) {
  const paths = [];
  const segmentPattern = /｜实测证据：([^｜]*)/g;
  let segmentMatch;
  while ((segmentMatch = segmentPattern.exec(evidenceCellText)) !== null) {
    const pathPattern = /（([^（）]+)）/g;
    let pathMatch;
    while ((pathMatch = pathPattern.exec(segmentMatch[1])) !== null) {
      const candidate = pathMatch[1].trim();
      if (path.isAbsolute(candidate)) paths.push(candidate);
    }
  }
  return paths;
}

function resolveCwd(file, cwd) {
  if (cwd) return path.resolve(cwd);
  const inferred = path.resolve(path.dirname(path.resolve(file)), '../..');
  return existsSync(inferred) ? inferred : process.cwd();
}

function extractTestPath(command, cwd) {
  const tokenPattern = /"([^"]+)"|'([^']+)'|([^\s]+)/g;
  let match;
  while ((match = tokenPattern.exec(command)) !== null) {
    const token = match[1] ?? match[2] ?? match[3];
    if (!/\.(?:mjs|js)$/i.test(token)) continue;
    return path.isAbsolute(token) ? path.normalize(token) : path.resolve(cwd, token);
  }
  throw new Error('无法从验收命令提取 .mjs 或 .js 测试文件路径');
}

function tapExitCode(output) {
  const failMatch = /^# fail\s+(\d+)\s*$/m.exec(output);
  const passMatch = /^# pass\s+(\d+)\s*$/m.exec(output);
  if (!failMatch || !passMatch) return 1;
  return Number(failMatch[1]) === 0 && Number(passMatch[1]) >= 1 ? 0 : 1;
}

async function runInProcess(command, cwd) {
  let output = '';
  try {
    const testPath = extractTestPath(command, cwd);
    const stream = run({ files: [testPath], isolation: 'none' }).compose(tap);
    await new Promise((resolve) => {
      let settled = false;
      let failureTimer;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (failureTimer) clearTimeout(failureTimer);
        resolve();
      };
      stream.on('data', (chunk) => {
        const text = chunk.toString();
        output += text;
        // Node 连续执行时，后续失败任务偶发不发 end；失败已明确时防止永久挂起。
        if (/^not ok \d+/m.test(text) && !failureTimer) {
          failureTimer = setTimeout(() => {
            if (settled) return;
            output += '\n[in-process 执行器] 已捕获失败，但测试流未及时结束；按未通过处理。\n';
            finish();
            stream.destroy();
          }, 100);
        }
      });
      stream.on('end', finish);
      stream.on('error', (error) => {
        if (!settled) output += `\n[in-process 测试流错误]\n${error?.stack ?? error}\n`;
        finish();
      });
    });
    return { exitCode: tapExitCode(output), output };
  } catch (error) {
    output += `\n[in-process 执行异常]\n${error?.stack ?? error}\n`;
    return { exitCode: 1, output };
  }
}

function runExternal(command, cwd, timeout) {
  const result = spawnSync(command, { shell: true, cwd, encoding: 'utf8', timeout });
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  let output = `[stdout]\n${stdout}\n[stderr]\n${stderr}`;
  if (result.error) {
    output += `\n[外部命令执行错误]\n${result.error.stack ?? result.error}\n`;
    output += '若处于禁 spawn 沙箱且验收命令指向 node:test 测试文件，可加 `--in-process` 运行\n';
  }
  if (result.error?.code === 'ETIMEDOUT') output += '[超时] 验收命令执行超时。\n';
  const exitCode = !result.error && result.status === 0 ? 0 : 1;
  return { exitCode, output, actualStatus: result.status };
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

function stripSegment(text, prefix) {
  return text.replace(new RegExp(`｜${prefix}[^｜]*`, 'g'), '').trimEnd();
}

function updateChecklist(lines, moduleId, checked) {
  const escaped = moduleId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^- \\[[ xX]\\] ${escaped}(?=\\s|$)`);
  for (let index = 0; index < lines.length; index += 1) {
    if (!pattern.test(lines[index])) continue;
    lines[index] = lines[index].replace(/^- \[[ xX]\]/, `- [${checked ? 'x' : ' '}]`);
  }
}

function updatePlan(markdown, row, { ok, command, logPath, exitCode }) {
  const newline = markdown.includes('\r\n') ? '\r\n' : '\n';
  const lines = markdown.split(/\r?\n/);
  const cells = [...row.cells];
  let evidence = stripSegment(cells[3], '最近验证未通过：');
  if (ok) {
    evidence = stripSegment(evidence, '实测证据：');
    evidence = evidence.replace(/【需回归验证：[^】]*】/g, '').trimEnd();
    evidence += ` ｜实测证据：${command} → 退出码 0（${logPath}）`;
    cells[6] = '已完成';
  } else {
    evidence += ` ｜最近验证未通过：退出码 ${exitCode}（${logPath}）`;
    if (row.status === '已完成') cells[6] = '进行中';
  }
  cells[3] = evidence.trimEnd();
  lines[row.lineIndex] = `| ${cells.join(' | ')} |`;
  updateChecklist(lines, row.moduleId, ok);
  if (!ok && row.status !== '已完成') updateChecklist(lines, row.moduleId, false);
  return lines.join(newline);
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
  const row = parseModuleRows(markdown).find((candidate) => candidate.moduleId === moduleId);
  if (!row) return { ok: false, exitCode: 1, logPath, reason: `模块编号不存在：${moduleId}` };
  const cwd = resolveCwd(file, options.cwd);
  const timeout = options.timeout ?? DEFAULT_TIMEOUT;
  if (!Number.isInteger(timeout) || timeout <= 0) {
    return { ok: false, exitCode: 1, logPath, reason: '--timeout 必须是正整数' };
  }
  const command = options.cmd ?? extractVerifyCommand(row.evidence);
  const startedAt = new Date().toISOString();
  let result;
  if (!command) {
    result = { exitCode: 1, output: '缺少验收命令，无法执行 verify。\n' };
  } else if (options.inProcess) {
    result = await runInProcess(command, cwd);
  } else {
    result = runExternal(command, cwd, timeout);
  }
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
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(logPath, log, 'utf8');
  const updated = updatePlan(markdown, row, {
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
    ...(result.exitCode === 0 ? {} : { reason: `验收未通过，内部退出码 ${result.exitCode}` }),
  };
}

export async function checkPlan(options) {
  const settings = options ?? {};
  const failures = [];
  if (!settings.file) return { ok: false, checkedCount: 0, failures: [{ moduleId: '-', reason: '必须提供 --file' }] };
  const file = path.resolve(settings.file);
  if (!existsSync(file)) return { ok: false, checkedCount: 0, failures: [{ moduleId: '-', reason: `进度文件不存在：${file}` }] };
  const timeout = settings.timeout ?? 120000;
  if (!Number.isInteger(timeout) || timeout <= 0) {
    return { ok: false, checkedCount: 0, failures: [{ moduleId: '-', reason: 'timeout 必须是正整数' }] };
  }
  const markdown = readFileSync(file, 'utf8');
  const rows = parseModuleRows(markdown).filter((row) => row.status === '已完成');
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
          const stat = statSync(evidencePath);
          if (!stat.isFile()) failures.push({ moduleId: row.moduleId, reason: `证据路径不是文件：${evidencePath}` });
          else if (stat.size === 0) failures.push({ moduleId: row.moduleId, reason: `证据文件为空：${evidencePath}` });
        } catch (error) {
          failures.push({ moduleId: row.moduleId, reason: `证据文件不可读或不存在：${evidencePath}（${error.message}）` });
        }
      }
    }
    if (!settings.noRerun) {
      const command = extractVerifyCommand(row.evidence);
      if (!command) failures.push({ moduleId: row.moduleId, reason: '缺少验收命令' });
      else {
        const result = settings.inProcess
          ? await runInProcess(command, cwd, timeout)
          : runExternal(command, cwd, timeout);
        if (result.output) console.log(`[${row.moduleId}] 验收输出：\n${result.output.trimEnd()}`);
        if (result.exitCode !== 0) failures.push({ moduleId: row.moduleId, reason: `验收命令重跑失败，退出码 ${result.exitCode}` });
      }
    }
  }
  return { ok: failures.length === 0, checkedCount: rows.length, failures };
}

export async function main(argv) {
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
    if (!/^[1-9]\d*$/.test(options.timeout) || !Number.isSafeInteger(Number(options.timeout))) {
      console.error(`--timeout 必须是正整数。\n${USAGE}`);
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
