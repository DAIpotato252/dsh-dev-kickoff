import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../skills/dsh-dev-kickoff/scripts/preflight-verify.mjs', import.meta.url));

function run(expectedStatus, ...args) {
  // A parent `node --test` process may select a binary reporter for its children.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const { status, error, stdout, stderr } = spawnSync(process.execPath, [cli, ...args], {
    encoding: 'utf8', env, timeout: 15000,
  });
  assert.ifError(error);
  assert.equal(status, expectedStatus, `${args.join(' ')}\n${stdout}\n${stderr}`);
  return { stdout, stderr };
}

test('帮助列出两种操作及仅检查证据的选项', () => {
  for (const args of [['--help'], ['check', '--help']]) {
    const { stdout } = run(0, ...args);
    assert.match(stdout, /verify/);
    assert.match(stdout, /check/);
    assert.match(stdout, /--no-rerun/);
  }
});

test('缺失必填参数、无效超时及用错子命令的选项均报错', () => {
  for (const [option, ...args] of [
    ['--module', 'verify', '--file', 'plan.md'],
    ['--file', 'check', '--file'],
    ['--timeout', 'check', '--file', 'plan.md', '--timeout', '0'],
    ['--no-rerun', 'verify', '--file', 'plan.md', '--module', 'M1.1', '--no-rerun'],
  ]) {
    const { stderr } = run(1, ...args);
    assert.ok(stderr.includes(option), stderr);
  }
});

test('verify 写入实测证据，check 默认重跑但保留原始记录，--no-rerun 不执行命令', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'kickoff 验收 '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'docs', 'preflight');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, '02-开发计划与进度.md');
  const log = join(dir, 'evidence', 'M1.1', 'verify.log');
  const calls = join(root, 'calls.txt');
  const command = `"${process.execPath}" "示例 验收.test.mjs"`;
  writeFileSync(file, [
    '| 模块编号 | 模块名称 | 范围与验收标准 | 验证方式与必交证据 | 依赖 | 负责会话 | 状态 |',
    '|---|---|---|---|---|---|---|',
    `| M1.1 | 示例 | 首次运行通过 | 验证方式：测试；验收命令：${command}；必交证据：日志 【需回归验证：需求修订】 | 无 | 会话01 | 进行中 |`,
    '',
    '### 模块完成勾选清单',
    '- [ ] M1.1 示例',
  ].join('\r\n'));
  writeFileSync(join(root, '示例 验收.test.mjs'), `
    import assert from 'node:assert/strict';
    import { appendFileSync, readFileSync } from 'node:fs';
    import test from 'node:test';
    test('first run only', () => {
      appendFileSync('calls.txt', 'x');
      assert.equal(readFileSync('calls.txt', 'utf8'), 'x');
    });
  `);

  run(0, 'verify', '--file', file, '--module', 'M1.1', '--cwd', root);
  const plan = readFileSync(file, 'utf8');
  const evidence = readFileSync(log, 'utf8');
  assert.match(evidence, /first run only/);
  assert.match(plan, /已完成/);
  assert.match(plan, /- \[x\] M1\.1/);
  assert.doesNotMatch(plan, /【需回归验证/);
  assert.ok(plan.includes('｜实测证据：') && plan.includes(log));

  run(0, 'check', '--file', file, '--no-rerun');
  assert.equal(readFileSync(calls, 'utf8'), 'x');
  assert.match(run(1, 'check', '--file', file).stderr, /M1\.1/);
  assert.equal(readFileSync(calls, 'utf8'), 'xx');
  assert.equal(readFileSync(file, 'utf8'), plan);
  assert.equal(readFileSync(log, 'utf8'), evidence);
});
