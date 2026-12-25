import path from 'node:path';
import { pathToFileURL } from 'node:url';

// 只对申报的同一批任务做静态检查。CLI 与 MCP 共用这份输入格式。
const label = { type: 'string', minLength: 1 };
const labels = { type: 'array', items: label, uniqueItems: true };
const fields = {
  id: { ...label, description: '执行会话标识，不能与主会话相同' },
  base: { ...label, description: '本组的计划版本与代码基线标识' },
  root: { ...label, description: '本组独立工作目录的绝对路径' },
  modules: { ...labels, minItems: 1, description: '本组负责的模块编号' },
  requires: { ...labels, description: '组外前置模块编号，无则传空数组' },
  writes: { ...labels, minItems: 1, description: '相对各自项目根的文件或目录，不使用通配符' },
  resources: { ...labels, description: '独占资源名，例如 port:3001、db:test_a、cache:a，无则传空数组' },
};
const properties = {
  requested: { type: 'boolean', description: '用户明确要求并行' },
  contractsReady: { type: 'boolean', description: '本批要用的接口已确定且依赖的实物已核对' },
  coordinator: { ...label, description: '唯一回写正式进度的主会话' },
  base: { ...label, description: '统一的计划版本与代码基线标识' },
  root: { ...label, description: '主会话集成目录的绝对路径' },
  verified: { ...labels, description: '已验收且无待回归标记的上游模块编号' },
  groups: { type: 'array', minItems: 2, maxItems: 64,
    items: { type: 'object', properties: fields, required: Object.keys(fields), additionalProperties: false } },
};
export const parallelSchema = { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };

function validate(value, spec, field = 'batch') {
  if (spec.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(field + ' 应为对象');
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(spec.properties, key)) throw Error(field + ' 有未知字段 ' + key);
    }
    for (const key of spec.required) validate(value[key], spec.properties[key], field + '.' + key);
  } else if (spec.type === 'array') {
    if (!Array.isArray(value) || value.length < (spec.minItems ?? 0) || value.length > (spec.maxItems ?? Infinity)) {
      throw Error(field + ' 缺失或数组长度不符');
    }
    if (spec.uniqueItems && new Set(value).size !== value.length) throw Error(field + ' 中有重复项');
    value.forEach((item, i) => validate(item, spec.items, field + '[' + i + ']'));
  } else if (typeof value !== spec.type || (spec.type === 'string' && (!value.trim() || /[\x00-\x1f]/.test(value)))) {
    throw Error(field + ' 缺失或格式错误');
  }
}

// 即使运行在 Linux，也能比较 Windows 路径。保守处理大小写、Unicode 和目录前缀。
const key = (text) => text.trim().normalize('NFC').toLowerCase();
function cleanPath(value, absolute) {
  let p = key(value).replaceAll('\\', '/');
  const windows = /^[a-z]:\//.test(p);
  if (p.startsWith('//') || (windows || p.startsWith('/')) !== absolute) return null;
  const prefix = windows ? p.slice(0, 3) : absolute ? '/' : '';
  const segments = p.slice(prefix.length).split('/').filter((s) => s !== '' && s !== '.');
  if (segments.length === 0 || segments.some((s) => s === '..' || /[<>:"|*?]|[. ]$/.test(s))) return null;
  return prefix + segments.join('/');
}

function claim(collection, item, owner, kind, reasons) {
  if (collection.has(item)) reasons.add(kind + '冲突：' + item + '（' + collection.get(item) + ' / ' + owner + '）');
  else collection.set(item, owner);
}

function claimPath(collection, value, owner, kind, reasons) {
  if (!value) return reasons.add(owner + ' 的' + kind + '格式无效，核对绝对目录或项目相对文件');
  for (const [other, label] of collection) {
    if (owner !== label && (other === value || value.startsWith(other + '/') || other.startsWith(value + '/'))) {
      reasons.add(kind + '冲突：' + label + ' 的 ' + other + ' 与 ' + owner + ' 的 ' + value);
    }
  }
  collection.set(value, owner);
}

export function assessParallel(input) {
  validate(input, parallelSchema);
  const reasons = new Set();
  if (!input.requested) reasons.add('未明确要求并行');
  if (!input.contractsReady) reasons.add('前置接口或契约尚未核实');
  const roots = new Map();
  const files = new Map([['docs/preflight', '保留区'], ['.git', '保留区']]);
  const ids = new Map([[key(input.coordinator), '主会话']]);
  const modules = new Map();
  const verified = new Set(input.verified.map(key));
  const resources = new Map();
  claimPath(roots, cleanPath(input.root, true), '主会话', '工作目录', reasons);
  for (const [i, group] of input.groups.entries()) {
    const owner = '执行组' + (i + 1) + ' ' + group.id;
    claim(ids, key(group.id), owner, '会话', reasons);
    if (group.base !== input.base) reasons.add(owner + ' 版本或基线不同');
    claimPath(roots, cleanPath(group.root, true), owner, '工作目录', reasons);
    for (const file of group.writes) claimPath(files, cleanPath(file, false), owner, '文件归属', reasons);
    for (const id of group.modules) {
      claim(modules, key(id), owner, '模块', reasons);
      if (verified.has(key(id))) reasons.add(id + ' 同时被列为已验收和待开发');
    }
    for (const resource of group.resources) {
      let name = key(resource).replace(/\s*:\s*/g, ':');
      if (/^(?:port:)?\d+$/.test(name)) {
        const port = Number(name.replace(/^port:/, ''));
        if (port < 1 || port > 65535) reasons.add(owner + ' 端口值无效');
        name = 'port:' + port;
      } else if (!/^[^:\s]+:.+/.test(name) || name.startsWith('port:')) {
        reasons.add(owner + ' 资源应为 类型:名称，端口写 port:数字');
      }
      claim(resources, name, owner, '资源', reasons);
    }
  }
  for (const group of input.groups) {
    for (const id of group.requires) {
      if (modules.has(key(id))) reasons.add(group.id + ' 依赖本批模块 ' + id + '，应拆批');
      else if (!verified.has(key(id))) reasons.add(group.id + ' 前置模块未验收或待回归：' + id);
    }
  }
  return {
    decision: reasons.size ? 'serial' : 'candidate',
    reasons: [...reasons],
    note: reasons.size ? '暂停冲突组，修正后重新检查或按依赖串行。' : '仅为候选。开工前核对授权、真实目录与链接、基线、资源隔离及并行收益。',
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const { readFileSync } = await import('node:fs');
    if (process.argv.length !== 4 || process.argv[2] !== '--file') throw Error('用法：node parallel-check.mjs --file <本批任务.json>');
    const result = assessParallel(JSON.parse(readFileSync(process.argv[3], 'utf8').replace(/^\uFEFF/, '')));
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.decision === 'candidate' ? 0 : 1;
  } catch (error) {
    console.error('无法评估，先按串行处理。' + error.message);
    process.exitCode = 2;
  }
}
