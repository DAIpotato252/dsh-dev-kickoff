import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
const script = fileURLToPath(new URL('../skills/dev-kickoff/scripts/preflight-verify.mjs', import.meta.url));

function project(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'kickoff v4 '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const plan = join(cwd, '02.md');
  const log = join(cwd, 'calls');
  const calls = () => existsSync(log) ? readFileSync(log, 'utf8') : '';
  const save = (text) => writeFileSync(plan, text);
  const read = () => readFileSync(plan, 'utf8');
  const modules = [['M1.1','无'],['M1.10','无'],['M2.1','M1.1,M1.10'],['M3.1','M2.1']];
  const rows = modules.map(([id, dep]) => {
    writeFileSync(join(cwd, id + '.mjs'), `import {appendFileSync} from 'node:fs'; appendFileSync('calls', '` + id + ` ');`);
    return `| ` + id + ` | 项 | 标准 | 验证方式：自动；验收命令：node ` + id + `.mjs；必交证据：日志 | ` + dep + ` | 组 | 进行中 |`;
  });
  save(['> 版本：v2', '> 状态：已确认', ...rows, ...modules.map(([id]) => '- [ ] ' + id), '- 当前状态：已确认'].join('\r\n'));
  const run = (status, command, ...args) => {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const result = spawnSync(process.execPath, [script, command, '--cwd', cwd, '--file', plan, ...args], { env, encoding: 'utf8', timeout: 10000 });
    assert.equal(result.status, status, result.stdout + result.stderr);
    return result.stdout + result.stderr;
  };
  return { read, save, calls, run, cwd, modules };
}

test('拒绝过期包和未确认的计划，不改进度，不执行命令，草稿可以只读检查', (t) => {
  const { read, save, calls, run } = project(t);
  const approved = read();
  for (const [source, version, expected] of [
    [approved, 'v1', /版本不符/],
    [approved.replace('> 版本：v2', ''), 'v2', /版本不符/],
    [approved.replace('> 状态：已确认', '> 状态：待确认'), 'v2', /计划未确认/],
    [approved.replace('当前状态：已确认', '当前状态：待确认'), 'v2', /确认记录/],
  ]) {
    save(source);
    run(0, 'check');
    assert.match(run(1, 'verify', '--module', 'M1.1', '--expect-version', version), expected);
    assert.match(run(1, 'check', '--rerun', '--expect-version', version), expected);
    assert.equal(read(), source);
    assert.equal(calls(), '');
  }
  save(approved);
  run(0, 'verify', '--module', 'M1.1', '--expect-version', 'v2');
  assert.equal(calls(), 'M1.1 ');
});

test('按编号只重跑变化项和传递下游，不会把 M1.10 当作 M1.1，最终验收禁止截取子集', (t) => {
  const { save, read, run, calls, modules } = project(t);
  for (const [id] of modules) run(0, 'verify', '--module', id);
  const initial = calls();
  const original = read();
  run(0, 'check', '--require-complete');
  for (const args of [
    ['--rerun','--no-rerun'], ['--affected','M1.1'], ['--rerun','--affected','M0.1'],
    ['--rerun','--affected','bad'], ['--rerun','--affected','M1.1','--require-complete'],
  ]) run(1, 'check', ...args);
  assert.equal(calls(), initial);
  run(0, 'check', '--rerun', '--affected', 'M1.1,M2.1');
  assert.equal(calls(), initial + 'M1.1 M2.1 M3.1 ');
  assert.equal(read(), original);
  save(original.replace('> 状态：已确认', '> 状态：待确认'));
  run(1, 'check', '--rerun');
  assert.equal(calls(), initial + 'M1.1 M2.1 M3.1 ');
});

test('混合验收列明手工复核项，不把遗漏命令的自动化项当作手工验收', (t) => {
  const { save, read, run, calls, cwd } = project(t);
  const evidence = join(cwd, '操作日志.txt');
  writeFileSync(evidence, '实际操作与结果');
  save(read().split('\r\n').slice(0,3).join('\r\n') + '\r\n| M1.2 | 检查 | 标准 | 验证方式：手工输入；必交证据：日志 ｜实测证据：输入 → 显示结果（' + evidence + '） | 无 | 组 | 已完成 |\r\n- [ ] M1.1\r\n- [x] M1.2');
  run(0, 'verify', '--module', 'M1.1');
  const result = run(0, 'check', '--rerun', '--require-complete');
  assert.match(result, /手工项需另行复核：M1.2/);
  assert.equal(calls(), 'M1.1 M1.1 ');
  save(read().replace('手工输入', '自动'));
  assert.match(run(1, 'check', '--rerun', '--require-complete'), /缺少验收命令/);
  assert.equal(calls(), 'M1.1 M1.1 ');
});
