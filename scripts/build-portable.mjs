import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
const origin = join(repo, 'skills', pkg.name);
const assets = [
  'templates/plan-progress-template.md', 'templates/requirement-template.md',
  'templates/session-prompt-template.md', 'templates/parallel-worker-template.md',
  'templates/parallel-example.json', 'scripts/parallel-check.mjs', 'scripts/preflight-verify.mjs',
];
const hostSpecific = /\bdsh\b|cordis|ask_user_question/i;

export function renderEditions(raw) {
  const source = raw.replaceAll('\r\n', '\n');
  const header = /^---\n([\s\S]+?)\n---\n/.exec(source);
  assert.ok(header, '技能缺少 YAML 头');
  const description = /^description: (.+)$/m.exec(header[1])?.[1];
  assert.ok(description, '找不到技能说明');
  const body = source.slice(header[0].length).trim();
  const shared = body.indexOf('\n## 工作区补充规则\n');
  assert.ok(shared > 0, '无法识别聊天和工作区的分界');
  const chat = body.slice(0, shared).trimEnd() + '\n';
  const skill = raw;
  assert.doesNotMatch(skill, hostSpecific, '通用技能出现宿主依赖');
  assert.doesNotMatch(chat, /templates\/|scripts\/|\.mjs\b|--rerun/, '聊天版不能依赖外部资源');
  return { chat, skill };
}

export function buildPortable(out = join(repo, 'dist')) {
  const { chat, skill } = renderEditions(readFileSync(join(origin, 'SKILL.md'), 'utf8'));
  const files = new Map();
  const add = (file, data) => {
    assert.doesNotMatch(data, hostSpecific, '通用资源出现宿主依赖：' + file);
    files.set(file, data);
  };
  add('dev-kickoff.txt', chat);
  add('dev-kickoff/SKILL.md', skill);
  for (const asset of assets) add('dev-kickoff/' + asset, readFileSync(join(origin, asset), 'utf8'));
  const license = readFileSync(join(repo, 'LICENSE'), 'utf8');
  add('dev-kickoff/LICENSE', license);
  add('dev-kickoff-mcp/LICENSE', license);
  add('dev-kickoff-mcp/dev-kickoff.txt', chat);
  add('dev-kickoff-mcp/server.mjs', readFileSync(join(repo, 'integrations/mcp/server.mjs'), 'utf8'));
  add('dev-kickoff-mcp/parallel-check.mjs', files.get('dev-kickoff/scripts/parallel-check.mjs'));
  add('dev-kickoff-mcp/parallel-example.json', files.get('dev-kickoff/templates/parallel-example.json'));
  add('dev-kickoff-mcp/package.json', JSON.stringify({
    name: 'dev-kickoff-mcp', version: pkg.version, type: 'module', private: true, license: pkg.license,
    engines: { node: '>=18.18.0' }, scripts: { start: 'node server.mjs' },
  }, null, 2) + '\n');
  add('通用版使用说明.md', readFileSync(join(repo, '通用版使用说明.md'), 'utf8'));
  for (const [file, data] of files) {
    const dest = join(out, file);
    mkdirSync(join(dest, '..'), { recursive: true });
    writeFileSync(dest, data, 'utf8');
  }
  return [...files.keys()];
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const outputs = buildPortable();
  mkdirSync(join(repo, 'prompts'), { recursive: true });
  writeFileSync(join(repo, 'prompts/dev-kickoff.txt'), readFileSync(join(repo, 'dist/dev-kickoff.txt')));
  console.log('dev-kickoff ' + pkg.version + ' 通用版已输出到 dist/，共 ' + outputs.length + ' 个文件。');
}
