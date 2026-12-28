import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkPlan, extractEvidencePaths, extractVerifyCommand, main, parseModuleRows, verifyModule } from '../skills/dev-kickoff/scripts/preflight-verify.mjs';

const pass = "import test from 'node:test'; test('passes', () => {});";
const skip = "import test from 'node:test'; test.skip('skipped', () => {});";
const fail = "import test from 'node:test'; test('fails', () => { throw Error('broken'); });";

function fixture(t, inProcess = false) {
  const cwd = mkdtempSync(join(tmpdir(), 'dsh 验收 '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const file = join(cwd, '进度.md');
  const script = join(cwd, '验收 测试.test.mjs');
  const command = '"' + process.execPath + '" "验收 测试.test.mjs"';
  const options = { file, cwd, module: 'M1.1', inProcess };
  const plan = () => readFileSync(file, 'utf8');
  const save = (text) => writeFileSync(file, text);
  const run = (source, extra) => {
    writeFileSync(script, source);
    return verifyModule({ ...options, ...extra });
  };
  save([
    '|M1.1|目标|标准|验证方式：测试；验收命令：' + command + '；必交证据：日志|无|会话01|进行中|',
    'M1.10 | 其他 | 标准 | 手工检查 | 无 | 会话02 | 未开始',
    '### 模块完成勾选清单',
    '  - [ ]  M1.1 目标',
    '- [ ] M1.10 其他',
    '',
  ].join('\r\n'));
  return { file, options, plan, save, run, command };
}

for (const inProcess of [false, true]) {
  const mode = inProcess ? '进程内' : '外部';
  test(mode + '：通过、失败、重复失败、回归通过时同步状态、勾选和证据', async (t) => {
    const { run, plan, save, options } = fixture(t, inProcess);
    const previous = process.cwd();
    const first = await run(pass);
    assert.equal(first.ok, true, first.reason);
    assert.equal(process.cwd(), previous);
    assert.match(readFileSync(first.logPath, 'utf8'), /# pass 1/);
    assert.match(plan(), /\[x\]  M1\.1 目标\r\n- \[ \] M1\.10/);
    assert.equal((await checkPlan({ ...options, noRerun: true })).ok, true);

    const result = await run(fail);
    assert.equal(result.ok, false);
    assert.match(readFileSync(first.logPath, 'utf8'), /broken/);
    assert.doesNotMatch(plan(), /已完成|｜实测证据：|\[x\]/);
    assert.equal(parseModuleRows(plan())[0].status, '进行中');
    save(plan().replace(' | 无 |', ' 【需回归验证：需求变更】 | 无 |'));
    assert.equal((await run(fail)).ok, false);
    assert.match(plan(), /【需回归验证：需求变更】/);
    assert.equal(plan().match(/最近验证未通过/g).length, 1);
    assert.equal((await run(pass, { cmd: 'node another.test.mjs' })).ok, false);
    assert.match(plan(), /【需回归验证/);
    assert.equal((await run(pass)).ok, true);
    assert.doesNotMatch(plan(), /最近验证未通过|【需回归验证/);
    assert.equal(plan().match(/实测证据/g).length, 1);
  });

  test(mode + '：退出码 0 仍拒绝全跳过、无测试、取消和不完整的测试结果', async (t) => {
    const { run, plan } = fixture(t, inProcess);
    for (const source of [
      skip, '', "console.log('# pass 1\\n# fail 0\\n# cancelled 1')",
      "console.log('TAP version 13\\n# pass 1')",
    ]) {
      const result = await run(source);
      assert.equal(result.ok, false, source);
      assert.match(result.reason, /测试/);
      assert.doesNotMatch(plan(), /已完成|\[x\]/);
    }
  });

  test(mode + '：超时停止测试并恢复原工作目录', async (t) => {
    const { run, plan } = fixture(t, inProcess);
    const previous = process.cwd();
    const result = await run('setTimeout(() => {}, 3000)', { timeout: 150 });
    assert.equal(process.cwd(), previous);
    assert.match(result.reason, /超时/);
    assert.doesNotMatch(plan(), /已完成/);
  });
}

test('进程内测试按 --cwd 读取文件，重跑重新加载，并拒绝截断组合命令', async (t) => {
  const { run, options, command, plan, save } = fixture(t, true);
  const code = pass + " import { writeFileSync } from 'node:fs'; writeFileSync('ran.txt', 'ok');";
  assert.ok((await run(code)).ok);
  assert.ok(existsSync(join(options.cwd, 'ran.txt')));
  assert.ok((await checkPlan({ ...options, rerun: true })).ok);
  save(plan().replace(command, command + ' && node other.mjs'));
  const result = await run(pass);
  assert.match(result.reason, /单个/);
  assert.doesNotMatch(plan(), /已完成/);
});

test('外部模式兼容非 TAP 命令，进度文件在运行中变化时不覆盖他人的编辑或日志', async (t) => {
  const { run, plan, save, command } = fixture(t);
  const initial = plan();
  save(initial.replace(command, 'node -e "console.log(42)"'));
  const result = await run('');
  assert.equal(result.ok, true, result.reason);
  const log = readFileSync(result.logPath, 'utf8');
  assert.match(log, /42/);
  save(initial);
  const conflict = await run(pass + " import { appendFileSync } from 'node:fs'; appendFileSync('进度.md', '追加');");
  assert.match(conflict.reason, /变更/);
  assert.equal(plan(), initial + '追加');
  assert.equal(readFileSync(result.logPath, 'utf8'), log);
});

test('check 拒绝空文件、错列、重复模块、状态冲突和无效证据，忽略代码块示例', async (t) => {
  const { run, save, plan, options } = fixture(t);
  const { logPath } = await run(pass);
  const valid = plan();
  const check = () => checkPlan({ ...options, noRerun: true });
  const example = '~~~md\n' + valid + '\n~~~\n';
  for (const bad of [
    '', example, valid.replace('目标 |', '目标 | 多余 |'), valid + valid,
    valid.replace('已完成', '完成'), valid.replace('[x]', '[ ]'), valid.replace('[ ]', '[x]'),
    valid.replace('｜实测证据', '【需回归验证：修订】｜实测证据'), valid.replace(logPath, logPath + '.missing'),
    valid.replace(logPath, 'relative.log'), valid.replace(logPath, options.cwd),
  ]) {
    save(bad);
    assert.equal((await check()).ok, false, bad);
    assert.equal(plan(), bad);
  }
  save(example + valid);
  assert.equal((await check()).ok, true);
  writeFileSync(logPath, '');
  assert.equal((await check()).ok, false);
});

test('命令不带分号时，重跑不会把回写的证据或回归标记当作命令', () => {
  assert.equal(extractVerifyCommand('验收命令：node a.js ｜实测证据：...'), 'node a.js');
  assert.equal(extractVerifyCommand('验收命令：node a.js 【需回归验证：变化】'), 'node a.js');
  assert.equal(extractVerifyCommand('｜实测证据：验收命令：node b.js'), null);
});

test('只查证据也能识别失败日志和错用的模块日志，支持中文括号路径', async (t) => {
  const { run, options } = fixture(t);
  const evidenceDir = join(options.cwd, '证据（复测）');
  const { logPath } = await run(pass, { evidenceDir });
  const log = readFileSync(logPath, 'utf8');
  const check = () => checkPlan({ ...options, noRerun: true });
  assert.ok((await check()).ok);
  writeFileSync(logPath, log.replace('模块编号：M1.1', '模块编号：M2.1'));
  assert.match((await check()).failures[0].reason, /其他模块/);
  writeFileSync(logPath, log.replace('内部退出码：0', '内部退出码：1'));
  assert.match((await check()).failures[0].reason, /未记录成功/);
  writeFileSync(logPath, '手工验证的实际输出');
  assert.ok((await check()).ok);
});

test('拒绝临时换命令取证，计划修改后不能沿用旧命令的日志', async (t) => {
  const { run, options, command, plan, save } = fixture(t);
  const before = plan();
  const retry = await run(fail, { cmd: 'node -e "process.exit(0)"' });
  assert.match(retry.reason, /--cmd/);
  assert.equal(plan(), before);
  assert.equal(existsSync(retry.logPath), false);
  assert.ok((await run(pass, { cmd: command })).ok);
  save(plan().replace(command, 'node other.test.mjs'));
  const result = await checkPlan({ ...options, noRerun: true });
  assert.equal(result.ok, false);
  assert.match(result.failures[0].reason, /日志命令/);
});

test('受阻、未开工、前置缺失或待回归时不运行下游验收，修复后允许串行完成', async (t) => {
  const { run, options, command, plan, save } = fixture(t);
  const downstream = { ...options, module: 'M1.10' };
  const partial = plan().replace('手工检查 | 无', '验收命令：' + command + ' | M1.1');
  for (const status of ['未开始', '受阻']) {
    save(partial.replace('未开始', status));
    assert.match((await verifyModule(downstream)).reason, /开工条件/);
  }
  const started = partial.replace('未开始', '进行中');
  for (const dependency of ['M1.1', 'M1.99', 'M1.10']) {
    save(started.replace('| M1.1 | 会话02', '| ' + dependency + ' | 会话02'));
    const denied = await verifyModule(downstream);
    assert.match(denied.reason, /前置模块/);
    assert.equal(existsSync(denied.logPath), false);
  }
  save(started);
  const upstream = await run(pass);
  assert.ok(upstream.ok);
  const valid = plan();
  for (const invalid of [valid.replace('｜实测证据', '【需回归验证：修改】 ｜实测证据'),
    valid.replace(upstream.logPath, '不存在'), valid.replace('[x]', '[ ]')]) {
    save(invalid);
    assert.match((await verifyModule(downstream)).reason, /前置模块/);
  }
  save(valid);
  assert.ok((await verifyModule(downstream)).ok);
  const check = () => checkPlan({ ...options, noRerun: true, requireComplete: true });
  assert.ok((await check()).ok);
  save(plan().replace('已完成', '进行中').replace('[x]', '[ ]'));
  const bad = await checkPlan({ ...options, noRerun: true });
  assert.ok(bad.failures.some((f) => f.moduleId === 'M1.10' && f.reason.includes('前置模块')));
});

test('同一进程不同项目不能争用 cwd，进程内重跑也持有验收锁', async (t) => {
  const a = fixture(t, true);
  const b = fixture(t, true);
  const originalCwd = process.cwd();
  const first = a.run(pass);
  assert.match((await b.run(pass)).reason, /进程内验收/);
  assert.match((await checkPlan(b.options)).failures[0].reason, /进程内验收/);
  assert.ok((await first).ok);
  assert.equal(process.cwd(), originalCwd);
  const rerun = checkPlan({ ...a.options, rerun: true });
  assert.equal(existsSync(a.file + '.verify.lock'), true);
  assert.ok((await rerun).ok);
  assert.equal(existsSync(a.file + '.verify.lock'), false);
  assert.ok((await b.run(pass)).ok);
  assert.equal(process.cwd(), originalCwd);
});

test('自定义证据目录不能覆盖其他模块的验收日志', async (t) => {
  const { run, options, plan, save, command } = fixture(t);
  const evidenceDir = join(options.cwd, 'shared');
  save(plan().replace('手工检查', '验收命令：' + command).replace('未开始', '进行中'));
  const first = await run(pass, { evidenceDir });
  const log = readFileSync(first.logPath, 'utf8');
  const second = await verifyModule({ ...options, module: 'M1.10', evidenceDir });
  assert.match(second.reason, /M1\.1 使用/);
  assert.equal(readFileSync(first.logPath, 'utf8'), log);
  assert.equal((await checkPlan({ ...options, noRerun: true })).checkedCount, 1);
});

test('最终检查要求真实勾选清单，常规交接仍接受旧格式记录', async (t) => {
  const { run, options, plan, save } = fixture(t);
  assert.ok((await run(pass)).ok);
  save(plan().split('\r\n')[0]);
  assert.ok((await checkPlan({ ...options, noRerun: true })).ok);
  const final = await checkPlan({ ...options, noRerun: true, requireComplete: true });
  assert.equal(final.ok, false);
  assert.match(final.failures[0].reason, /勾选清单/);
});

test('半角冒号与分号兼容解析验收命令、手工项与实测证据，半角竖线仍拒绝拆断表格', async (t) => {
  assert.equal(extractVerifyCommand('验证方式: 测试; 验收命令: "C:/Program Files/nodejs/node.exe" "tests/a.test.mjs"; 必交证据: 日志'),
    '"C:/Program Files/nodejs/node.exe" "tests/a.test.mjs"');
  assert.equal(extractVerifyCommand('验证方式：测试; 验收命令:node a.mjs;必交证据：日志 ｜实测证据: 旧结果'), 'node a.mjs');
  assert.equal(extractVerifyCommand('验收命令: node a.js 实测证据: node a.js → 退出码 0'), 'node a.js');
  assert.equal(extractVerifyCommand('｜实测证据: 有人写了 验收命令: node b.js'), null);
  assert.equal(extractVerifyCommand('验证方式: 手工输入; 必交证据: 截图'), null);

  const { run, options, plan, save } = fixture(t, true);
  const manualLog = join(options.cwd, 'manual-evidence.txt');
  writeFileSync(manualLog, '手工操作真实记录');
  assert.deepEqual(extractEvidencePaths('验证方式: 手工; 必交证据: 日志 ｜实测证据: 输入 → 结果（' + manualLog + '）'), [manualLog]);

  assert.ok((await run(pass)).ok);
  save(plan()
    .replace('验证方式：测试；', '验证方式: 测试; ')
    .replace('验收命令：', '验收命令: ')
    .replace('；必交证据：', '; 必交证据: ')
    .replace('｜实测证据：', '｜实测证据: ')
    .replace('M1.10 | 其他 | 标准 | 手工检查 | 无 | 会话02 | 未开始',
      'M1.10 | 其他 | 标准 | 验证方式: 手工输入; 必交证据: 日志 ｜实测证据: 输入 → 结果（' + manualLog + '） | 无 | 会话02 | 已完成')
    .replace('- [ ] M1.10', '- [x] M1.10'));

  const checked = await checkPlan({ ...options, noRerun: true });
  assert.equal(checked.ok, true, JSON.stringify(checked.failures));
  assert.deepEqual(checked.manual, ['M1.10']);
  assert.equal(checked.planStatus, '未标明');

  // 重复验证时清理旧的半角冒号实测证据段，不产生重复段落，也不动另一行手工证据。
  assert.ok((await run(pass)).ok);
  const afterRows = parseModuleRows(plan());
  assert.equal(afterRows.find((r) => r.moduleId === 'M1.1').evidence.match(/实测证据/g).length, 1);
  assert.equal(afterRows.find((r) => r.moduleId === 'M1.10').status, '已完成');
  assert.ok(afterRows.find((r) => r.moduleId === 'M1.10').evidence.includes('｜实测证据: 输入 → 结果（' + manualLog + '）'));

  // 负控：半角竖线会拆断 Markdown 7 列结构，必须明确报错而不是截断命令蒙混通过。
  save(plan().replace('｜实测证据:', ' | 实测证据:'));
  const broken = await checkPlan({ ...options, noRerun: true });
  assert.equal(broken.ok, false);
  assert.match(broken.failures.map((f) => f.reason).join('\n'), /应有 7 列/);
});

test('CLI check 通过文案明确区分只读核对与实际重跑，并显示当前计划状态', async (t) => {
  const { run, options, plan, save } = fixture(t, true);
  assert.ok((await run(pass)).ok);

  const callMain = async (args) => {
    const out = [];
    const err = [];
    const originalLog = console.log;
    const originalError = console.error;
    console.log = (...parts) => out.push(parts.join(' '));
    console.error = (...parts) => err.push(parts.join(' '));
    try {
      const code = await main(args);
      return { code, out: out.join('\n'), err: err.join('\n') };
    } finally {
      console.log = originalLog;
      console.error = originalError;
    }
  };

  save('> 版本：v1\n> 状态：待确认\n' + plan());
  const draftCheck = await callMain(['check', '--file', options.file, '--cwd', options.cwd, '--expect-version', 'v1']);
  assert.equal(draftCheck.code, 0, draftCheck.err);
  assert.match(draftCheck.out, /仅查记录/);
  assert.match(draftCheck.out, /未重跑验收，不代表功能已通过/);
  assert.match(draftCheck.out, /当前计划状态：待确认/);

  save(plan().replace('> 状态：待确认', '> 状态：已确认'));
  const rerunCheck = await callMain(['check', '--file', options.file, '--cwd', options.cwd, '--expect-version', 'v1', '--in-process', '--rerun']);
  assert.equal(rerunCheck.code, 0, rerunCheck.err);
  assert.match(rerunCheck.out, /实际重跑 M1\.1/);
  assert.doesNotMatch(rerunCheck.out, /不代表功能已通过/);
});
