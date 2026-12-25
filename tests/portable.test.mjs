import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { buildPortable } from '../scripts/build-portable.mjs';

function fixture(t) {
  const base = mkdtempSync(join(tmpdir(), '通用技能 test '));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const files = buildPortable(base);
  const read = (p) => readFileSync(join(base, p), 'utf8');
  const cli = (args, input) => {
    const result = spawnSync(process.execPath, args, { cwd: base, input, encoding: 'utf8', timeout: 8000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const mcp = 'dev-kickoff-mcp/';
  const entry = join(base, mcp, 'server.mjs');
  const config = JSON.parse(cli([entry, '--config'])).mcpServers['dev-kickoff'];
  assert.equal(config.command, process.execPath);
  assert.equal(config.args.length, 1);
  const batch = JSON.parse(read(mcp + 'parallel-example.json'));
  const rpc = (requests) => cli(config.args, requests.map((req) => typeof req === 'string' ? req :
    JSON.stringify({ jsonrpc: '2.0', ...req })).join('\n') + '\n').trimEnd().split('\n').map((line) => JSON.parse(line));
  return { base, files, read, rpc, batch, cli };
}

const hello = (protocolVersion = '2025-11-25') => ({
  id: 0, method: 'initialize', params: { protocolVersion, clientInfo: { name: 'test-host', version: '1' }, capabilities: {} },
});
const initialized = { method: 'notifications/initialized' };
const call = (id, name, args = {}) => ({ id, method: 'tools/call', params: { name, arguments: args } });

test('独立目录可解析实际模板和清单，聊天版无需附件，所有分发资源脱离原宿主', async (t) => {
  const { base, files, read, cli } = fixture(t);
  const skill = read('dev-kickoff/SKILL.md');
  const text = read('dev-kickoff.txt');
  assert.equal(skill, readFileSync(new URL('../skills/dev-kickoff/SKILL.md', import.meta.url), 'utf8'));
  assert.equal(text, readFileSync(new URL('../prompts/dev-kickoff.txt', import.meta.url), 'utf8').replaceAll('\r\n', '\n'));
  assert.ok(skill.includes(text.trim()));
  assert.equal(text, read('dev-kickoff-mcp/dev-kickoff.txt'));
  for (const file of files) assert.doesNotMatch(read(file), /\bdsh\b|ask_user_question|cordis/i);
  assert.doesNotMatch(text, /templates\/|scripts\/|\.mjs\b|--rerun/);
  const dir = join(base, 'dev-kickoff');
  const { parseModuleRows } = await import(pathToFileURL(join(dir, 'scripts/preflight-verify.mjs')));
  const rows = parseModuleRows(read('dev-kickoff/templates/plan-progress-template.md'));
  assert.deepEqual(rows.map((r) => r.moduleId), ['M1.1', 'M2.1']);
  const result = cli([join(dir, 'scripts/parallel-check.mjs'), '--file', join(dir, 'templates/parallel-example.json')]);
  assert.equal(JSON.parse(result).decision, 'candidate');
  const example = JSON.parse(read('dev-kickoff/templates/parallel-example.json'));
  const { assessParallel } = await import(pathToFileURL(join(dir, 'scripts/parallel-check.mjs')));
  example.verified = [];
  assert.equal(assessParallel(example).decision, 'serial');
});

test('实际启动 MCP 子进程，协商、发现、取提示和工具检查均走 stdio', (t) => {
  const { read, rpc, batch } = fixture(t);
  const conflict = structuredClone(batch);
  conflict.groups[1].writes = ['src/csv/format.js'];
  const goal = '规划一件小事\n确定验收';
  const handoff = '需求稿 v2 已确认，计划 v1 待确认';
  const responses = rpc([
    hello(), initialized, { id: 1, method: 'prompts/list' }, { id: 2, method: 'tools/list' },
    { id: 3, method: 'prompts/get', params: { name: 'dev-kickoff', arguments: { goal, handoff } } },
    call(4, 'get_dev_kickoff'), call(5, 'check_parallel', batch), call(6, 'check_parallel', conflict),
    { id: 'ping', method: 'ping' },
  ]);
  assert.deepEqual(responses.map((r) => r.id), [0, 1, 2, 3, 4, 5, 6, 'ping']);
  const [init, prompts, tools, content, plain, first, second, ping] = responses.map((r) => r.result);
  assert.equal(init.protocolVersion, '2025-11-25');
  assert.equal(prompts.prompts[0].name, 'dev-kickoff');
  assert.deepEqual(tools.tools.map((tool) => tool.name), ['get_dev_kickoff', 'check_parallel']);
  assert.ok(tools.tools.every((tool) => tool.annotations.readOnlyHint));
  const received = content.messages[0].content.text;
  assert.ok(received.includes(goal) && received.includes(handoff));
  assert.ok(received.startsWith(read('dev-kickoff.txt').trim()));
  assert.ok(plain.content[0].text.startsWith(read('dev-kickoff.txt').trim()));
  assert.equal(JSON.parse(first.content[0].text).decision, 'candidate');
  assert.equal(JSON.parse(second.content[0].text).decision, 'serial');
  assert.deepEqual(ping, {});
});

test('MCP 畸形输入、未知工具、抢先调用和缺失字段可恢复，不暴露命令执行接口', (t) => {
  const { rpc } = fixture(t);
  const messages = rpc([
    '{', call(1, 'get_dev_kickoff'), hello('future'), initialized,
    call(2, 'verify', { cmd: 'unavailable' }), call(3, 'check_parallel', {}),
    { id: 4, method: 'unknown/method' }, { id: 5, method: 'ping' },
  ]);
  assert.equal(messages[0].error.code, -32700);
  assert.equal(messages[1].error.code, -32002);
  assert.equal(messages[2].result.protocolVersion, '2025-11-25');
  assert.equal(messages[3].error.code, -32602);
  assert.equal(messages[4].result.isError, true);
  assert.equal(messages[5].error.code, -32601);
  assert.deepEqual(messages[6].result, {});
  assert.equal(rpc([hello('2025-06-18'), initialized])[0].result.protocolVersion, '2025-06-18');
});
