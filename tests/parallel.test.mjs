import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { assessParallel } from '../skills/dev-kickoff/scripts/parallel-check.mjs';

const dir = new URL('../skills/dev-kickoff/', import.meta.url);
const example = () => JSON.parse(readFileSync(new URL('templates/parallel-example.json', dir), 'utf8'));

test('申报清单只评估候选，路径按目录边界比较，支持 Windows 大小写及中文', () => {
  const sample = example();
  sample.root = 'C:/同一项目/集成';
  sample.groups[0].root = 'C:\\同一项目\\one';
  sample.groups[1].root = 'C:\\同一项目\\one-more';
  sample.groups[1].writes = ['src/csv2'];
  assert.deepEqual(assessParallel(sample).reasons, []);
  assert.equal(assessParallel(sample).decision, 'candidate');
  sample.groups[1].root = 'c:/同一项目/ONE/subdir';
  assert.match(assessParallel(sample).reasons.join(), /工作目录冲突/);
});

test('缺授权、基线分歧、交叉依赖、共享写入和资源冲突都退回串行', () => {
  for (const [change, reason] of [
    [(s) => s.requested = false, /未明确/],
    [(s) => s.contractsReady = false, /接口/],
    [(s) => s.groups[0].base = 'older', /基线/],
    [(s) => s.groups[1].root = s.root, /工作目录冲突/],
    [(s) => s.groups[1].root = '../worker', /格式无效/],
    [(s) => s.groups[1].writes = ['src/CSV/a.js'], /文件归属冲突/],
    [(s) => s.groups[0].writes = ['docs'], /文件归属冲突/],
    [(s) => s.groups[0].writes = ['docs/preflight/status.md'], /文件归属冲突/],
    [(s) => s.groups[0].writes = ['../escape'], /格式无效/],
    [(s) => s.groups[0].writes = ['src/*'], /格式无效/],
    [(s) => s.groups[0].resources = ['PORT:03102'], /资源冲突/],
    [(s) => s.groups[0].resources = ['db:md_test'], /资源冲突/],
    [(s) => s.groups[1].requires = ['M2.1'], /依赖本批/],
    [(s) => s.verified = [], /前置模块/],
    [(s) => s.groups[1].id = s.coordinator, /会话冲突/],
    [(s) => s.groups[1].modules = ['M2.1'], /模块冲突/],
  ]) {
    const sample = example();
    change(sample);
    const report = assessParallel(sample);
    assert.equal(report.decision, 'serial', String(change));
    assert.match(report.reasons.join(), reason);
  }
});

test('清单字段缺失与清单冲突状态不同，CLI 只读并支持带 BOM 的 JSON', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'kickoff parallel '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, '并行核对.json');
  const script = fileURLToPath(new URL('scripts/parallel-check.mjs', dir));
  const sample = example();
  function check(expected) {
    const text = '\uFEFF' + JSON.stringify(sample);
    writeFileSync(file, text);
    const { status, stderr } = spawnSync(process.execPath, [script, '--file', file], { encoding: 'utf8' });
    assert.equal(status, expected, stderr);
    assert.equal(readFileSync(file, 'utf8'), text);
  }
  check(0);
  sample.groups[0].writes = ['docs/preflight/02.md'];
  check(1);
  delete sample.groups[0].resources;
  check(2);
  assert.throws(() => assessParallel(sample), /resources/);
});
