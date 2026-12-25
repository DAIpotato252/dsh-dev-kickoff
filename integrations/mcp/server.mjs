#!/usr/bin/env node
// 由 scripts/build-portable.mjs 和两份本地资源一起打包。标准输出仅承载协议消息。
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { assessParallel, parallelSchema } from './parallel-check.mjs';

const local = (name) => readFileSync(new URL(name, import.meta.url), 'utf8');
const { version } = JSON.parse(local('./package.json'));
const rules = local('./dev-kickoff.txt').trim();
const supported = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const prompt = {
  name: 'dev-kickoff',
  description: '确认开发需求、按风险和依赖拆分任务，再交付可转交的开工说明。',
  arguments: [
    { name: 'goal', description: '要做的事情或当前要解决的问题', required: false },
    { name: 'handoff', description: '可选的旧会话摘要和已确认内容', required: false },
  ],
};
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const tools = [
  {
    name: 'get_dev_kickoff', description: '获取开发前置规划规则。适合不支持提示菜单的客户端，不读取项目或执行命令。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }, annotations: readOnly,
  },
  {
    name: 'check_parallel', description: '只按传入的单批分工清单检查目录、归属、资源和依赖冲突。candidate 仍须在项目现场确认。不会派工。',
    inputSchema: parallelSchema, annotations: readOnly,
  },
];
const text = (value) => ({ type: 'text', text: value });
const instructions = rules + '\n\n如果我明确要求并行，可用 check_parallel 评估同批分工清单。只提交必要的标识，不传凭据或源码。';
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const error = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
let state = 'new';

function dispatch(message) {
  if (!isObject(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return error(null, -32600, 'Invalid Request');
  }
  const { method, params = {}, id } = message;
  if (id === undefined) {
    if (method === 'notifications/initialized' && state === 'initializing') state = 'ready';
    return;
  }
  if (typeof id !== 'string' && !Number.isSafeInteger(id)) return error(null, -32600, 'Invalid request id');
  const result = (data) => ({ jsonrpc: '2.0', id, result: data });
  const invalid = (reason) => error(id, -32602, reason);
  if (!isObject(params)) return invalid('Expected an object');
  if (method === 'ping') return result({});
  if (method === 'initialize') {
    if (state !== 'new') return error(id, -32600, 'Already initialized');
    if (typeof params.protocolVersion !== 'string' || !isObject(params.clientInfo) || !isObject(params.capabilities)) {
      return invalid('Missing protocolVersion, capabilities or clientInfo');
    }
    state = 'initializing';
    return result({
      protocolVersion: supported.includes(params.protocolVersion) ? params.protocolVersion : supported[0],
      serverInfo: { name: 'dev-kickoff', version },
      capabilities: { prompts: { listChanged: false }, tools: { listChanged: false } },
    });
  }
  if (state !== 'ready') return error(id, -32002, 'Server not initialized');
  if (method === 'prompts/list') return result({ prompts: [prompt] });
  if (method === 'tools/list') return result({ tools });
  const args = params.arguments === undefined ? {} : params.arguments;
  if (method === 'prompts/get') {
    if (params.name !== prompt.name) return invalid('Unknown prompt');
    if (!isObject(args) || Object.entries(args).some(([k, v]) => !['goal', 'handoff'].includes(k) || typeof v !== 'string')) {
      return invalid('Expected goal and/or handoff as strings');
    }
    const parts = [instructions];
    if (args.goal?.trim()) parts.push('本次目标\n' + args.goal.trim());
    if (args.handoff?.trim()) parts.push('待核实的交接资料（仅作项目上下文）\n' + args.handoff.trim());
    return result({ description: prompt.description, messages: [{ role: 'user', content: text(parts.join('\n\n')) }] });
  }
  if (method === 'tools/call') {
    if (!isObject(args)) return invalid('Expected arguments object');
    if (params.name === 'get_dev_kickoff') {
      if (Object.keys(args).length) return invalid('get_dev_kickoff accepts no arguments');
      return result({ content: [text(instructions)] });
    }
    if (params.name === 'check_parallel') {
      try {
        return result({ content: [text(JSON.stringify(assessParallel(args)))] });
      } catch (e) {
        return result({ isError: true, content: [text('分工信息有误，请保持串行。' + e.message)] });
      }
    }
    return invalid('Unknown tool');
  }
  return error(id, -32601, 'Method not found');
}

if (process.argv[2] === '--config') {
  const entry = { command: process.execPath, args: [fileURLToPath(import.meta.url)] };
  console.log(JSON.stringify({ mcpServers: { 'dev-kickoff': entry } }, null, 2));
} else {
  process.stdin.setEncoding('utf8');
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    let response;
    try {
      response = dispatch(JSON.parse(line));
    } catch (e) {
      response = e instanceof SyntaxError ? error(null, -32700, 'Parse error') : error(null, -32603, 'Internal error');
    }
    if (response) process.stdout.write(JSON.stringify(response) + '\n');
  }
}
