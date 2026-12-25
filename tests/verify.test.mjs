import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkPlan, extractVerifyCommand, parseModuleRows, verifyModule } from '../skills/dsh-dev-kickoff/scripts/preflight-verify.mjs';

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
  const { run, options, command, plan } = fixture(t, true);
  const code = pass + " import { writeFileSync } from 'node:fs'; writeFileSync('ran.txt', 'ok');";
  assert.ok((await run(code)).ok);
  assert.ok(existsSync(join(options.cwd, 'ran.txt')));
  assert.ok((await checkPlan(options)).ok);
  const result = await run(pass, { cmd: command + ' && node other.mjs' });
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
