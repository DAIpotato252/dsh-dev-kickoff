import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkSkillConsistency } from '../scripts/check-skill-consistency.mjs';

test('当前插件可注册，模板能由实际验收脚本解析，文档包含使用示例', async () => {
  await checkSkillConsistency();
});

// Windows 上从带中文的源码目录递归 cpSync 可能让测试子进程退出。
function copyFixture(source, target) {
  if (statSync(source).isFile()) return writeFileSync(target, readFileSync(source));
  mkdirSync(target);
  for (const file of readdirSync(source)) copyFixture(join(source, file), join(target, file));
}

// 每个样本使用独立目录，避免 ESM 缓存复用上一次加载的 SKILL.md。
function changedFixture(t, file, before, after) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'dsh-consistency-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const item of ['package.json', 'index.js', 'cordis.patch.yml', 'skills', 'locale', 'docs', 'README.md', '使用说明.md', '通用版使用说明.md']) {
    copyFixture(fileURLToPath(new URL(`../${item}`, import.meta.url)), join(root, item));
  }
  const path = join(root, file);
  const source = readFileSync(path, 'utf8');
  const updated = source.replace(before, after);
  assert.notEqual(updated, source, `未修改样本 ${file}`);
  writeFileSync(path, updated);
  return root;
}

const skill = 'skills/dev-kickoff';

test('发现技能 name 与实际注册包名不一致', async (t) => {
  const root = changedFixture(t, `${skill}/SKILL.md`, /^name:.*$/m, 'name: other-skill');
  await assert.rejects(checkSkillConsistency(root), /技能名与包名/);
});

test('发现计划中无法被验收脚本识别的命令字段', async (t) => {
  const root = changedFixture(t, `${skill}/templates/plan-progress-template.md`, /验收命令：/g, '执行命令：');
  await assert.rejects(checkSkillConsistency(root), /验收命令/);
});

test('发现启动包模板与技能约定的章节不一致', async (t) => {
  const root = changedFixture(t, `${skill}/templates/session-prompt-template.md`, /^## 5\..*$/m, '## 5. 其他内容');
  await assert.rejects(checkSkillConsistency(root), /启动包章节/);
});

test('发现英文详情页沿用失效的子命令', async (t) => {
  const root = changedFixture(t, 'docs/DETAIL.md', /\bcheck\b/g, 'old-check-command');
  await assert.rejects(checkSkillConsistency(root), /DETAIL\.md.*check/);
});

test('发现启动包模板回退到 PowerShell & 语法提示', async (t) => {
  const root = changedFixture(t, `${skill}/templates/session-prompt-template.md`, '一律不加 PowerShell 的 & 前缀', 'PowerShell 中用 & 调用');
  await assert.rejects(checkSkillConsistency(root), /PowerShell & 语法/);
});

test('发现 README 下载链接版本落后于 package.json', async (t) => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const tags = ['v' + pkg.version, 'v' + pkg.version.replace(/\.0$/, '')].map((tag) => tag.replace(/\./g, '\\.'));
  const pattern = new RegExp(`releases/download/(?:${tags.join('|')})/`, 'g');
  const root = changedFixture(t, 'README.md', pattern, 'releases/download/v0.0.1/');
  await assert.rejects(checkSkillConsistency(root), /下载链接版本 v0\.0\.1/);
});

test('发现只读 check 丢失不代表功能已通过的提示', async (t) => {
  const root = changedFixture(t, `${skill}/scripts/preflight-verify.mjs`, /不代表功能已通过/g, '未重跑');
  await assert.rejects(checkSkillConsistency(root), /不代表功能已通过/);
});
