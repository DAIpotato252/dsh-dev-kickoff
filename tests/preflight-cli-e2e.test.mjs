import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../skills/dev-kickoff/scripts/preflight-verify.mjs', import.meta.url));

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

test('verify 写入实测证据，check 默认为只读，显式重跑保留原始记录', (t) => {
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
  assert.match(run(0, 'check', '--file', file).stdout, /仅查记录/);
  assert.match(run(0, 'check', '--file', file).stdout, /未重跑验收，不代表功能已通过/);
  assert.equal(readFileSync(calls, 'utf8'), 'x');
  assert.match(run(1, 'check', '--file', file, '--rerun').stderr, /M1\.1/);
  assert.equal(readFileSync(calls, 'utf8'), 'xx');
  assert.equal(readFileSync(file, 'utf8'), plan);
  assert.equal(readFileSync(log, 'utf8'), evidence);
});

test('双进程抢同一进度表：拒绝第二次执行，重试保留两行，最终检查要求全部完成', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dsh 锁 '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, '进度.md');
  const args = ['--file', file, '--cwd', root];
  const row = (i) => `| M1.${i} | 功能${i} | 标准 | 验收命令：node ${i}.mjs；必交证据：日志 | 无 | 会话0${i} | 进行中 |`;
  writeFileSync(file, [row(1), row(2), '- [ ] M1.1 功能1', '- [ ] M1.2 功能2'].join('\n'));
  writeFileSync(join(root, '1.mjs'), `
    import { existsSync, writeFileSync } from 'node:fs';
    import { setTimeout } from 'node:timers/promises';
    writeFileSync('running', '1');
    for (let i = 0; !existsSync('release'); i++) {
      if (i >= 500) throw Error('等待释放超时');
      await setTimeout(20);
    }
  `);
  writeFileSync(join(root, '2.mjs'), "import { appendFileSync } from 'node:fs'; appendFileSync('calls','2');");
  const final = ['check', ...args, '--require-complete', '--no-rerun'];
  assert.match(run(1, ...final).stderr, /M1\.1/);
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const first = spawn(process.execPath, [cli, 'verify', ...args, '--module', 'M1.1'], { env, timeout: 15000 });
  const finished = once(first, 'close');
  const second = ['verify', ...args, '--module', 'M1.2'];
  try {
    for (let i = 0; i < 250 && !existsSync(join(root, 'running')); i++) await delay(20);
    assert.ok(existsSync(join(root, 'running')));
    assert.match(run(1, ...second).stderr, /正在验收/);
    assert.match(run(1, 'check', ...args, '--no-rerun').stderr, /验收进行中/);
    assert.equal(existsSync(join(root, 'calls')), false);
  } finally {
    writeFileSync(join(root, 'release'), '1');
    assert.equal((await finished)[0], 0);
  }
  assert.match(run(0, 'check', ...args, '--no-rerun').stdout, /1\/2/);
  assert.match(run(1, ...final).stderr, /M1\.2/);
  run(0, ...second);
  assert.match(run(0, ...final).stdout, /2\/2/);
  assert.equal(readFileSync(join(root, 'calls'), 'utf8'), '2');
  assert.equal(existsSync(file + '.verify.lock'), false);
  assert.equal(readFileSync(file, 'utf8').match(/\[x\]/g).length, 2);
});

test('遗留的验收锁不自动清除，避免抢占他人正在进行的工作', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dsh 旧锁 '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, '进度.md');
  writeFileSync(file, '原始记录');
  writeFileSync(file + '.verify.lock', '原锁');
  assert.match(run(1, 'verify', '--file', file, '--module', 'M1.1').stderr, /锁文件/);
  assert.equal(readFileSync(file + '.verify.lock', 'utf8'), '原锁');
  assert.equal(readFileSync(file, 'utf8'), '原始记录');
});

test('四组各一项验收：普通交接只查记录，最终完整重跑，每项共执行两次', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dsh 交接 '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, '进度.md');
  const args = ['--file', file, '--cwd', root];
  const modules = ['M1.1', 'M1.2', 'M1.3', 'M1.4'];
  const records = modules.map((id, i) => {
    writeFileSync(join(root, id + '.mjs'), `import {appendFileSync} from 'node:fs'; appendFileSync('calls', '${i + 1}');`);
    return `| ${id} | ${i} | 标准 | 验收命令：node ${id}.mjs；必交证据：日志 | ${modules[i - 1] ?? '无'} | 会话0${i + 1} | 进行中 |`;
  });
  writeFileSync(file, [...records, ...modules.map((id) => '- [ ] ' + id)].join('\n'));
  for (const id of modules) {
    run(0, 'verify', ...args, '--module', id);
    run(0, 'check', ...args, '--no-rerun');
  }
  assert.equal(readFileSync(join(root, 'calls'), 'utf8'), '1234');
  run(0, 'check', ...args, '--require-complete', '--rerun');
  assert.equal(readFileSync(join(root, 'calls'), 'utf8'), '12341234');
});
