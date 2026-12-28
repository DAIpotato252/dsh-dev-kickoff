import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));

export async function checkSkillConsistency(root = repo) {
  const read = (file) => readFileSync(join(root, file), 'utf8');
  const pkg = JSON.parse(read('package.json'));
  const dir = `skills/${pkg.name}`;
  const cli = `${dir}/scripts/preflight-verify.mjs`;
  const patch = read(pkg.dsh.bundle.patch);
  assert.ok(read(cli).includes('不代表功能已通过'), '验收脚本只读 check 未提示不代表功能已通过');
  const patchName = /^\s*name:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(patch)?.[1];
  assert.equal(patchName, pkg.name, 'Cordis 补丁的 name 与包名不一致');

  // 走实际的注册、列举、加载流程，不依赖已安装的 DSH。
  const plugin = await import(pathToFileURL(join(root, pkg.main)));
  assert.equal(plugin.name, pkg.name, '插件名与包名不一致');
  assert.ok(plugin.inject.includes('skills'), '插件未声明 skills 服务');
  let provider;
  plugin.apply({ skills: { registerProvider(factory) { provider = factory(); } } });
  assert.equal(provider?.name, pkg.name, '未注册预期的技能提供者');
  const [candidate] = await provider.list();
  const skill = await provider.get(candidate);
  for (const entry of [candidate, skill]) {
    assert.equal(entry.name, pkg.name, 'SKILL.md 技能名与包名不一致');
    assert.equal(entry.provider, provider.name);
    assert.equal(entry.resourceBase.kind, 'directory');
    assert.equal(entry.resourceBase.path, join(root, dir), '技能资源目录不正确');
    assert.ok(entry.invocation.userInvocable && entry.invocation.modelInvocable, '技能须能由用户和模型调用');
  }
  assert.equal(fileURLToPath(candidate.locator), join(root, dir, 'SKILL.md'));
  assert.ok(skill.content.includes('ask_user_question'), 'DSH 适配层未加载交互规则');
  assert.doesNotMatch(read(dir + '/SKILL.md'), /\bdsh\b|ask_user_question|cordis/i, '通用技能不应依赖 DSH');
  assert.ok(skill.description?.trim() && skill.description === candidate.description, '技能描述为空或不一致');

  const loadTemplate = (type) => {
    const file = `templates/${type}-template.md`;
    assert.ok(skill.content.includes(file), `SKILL.md 缺少模板引用 ${file}`);
    return read(`${dir}/${file}`);
  };
  const requirement = loadTemplate('requirement');
  const plan = loadTemplate('plan-progress');
  const session = loadTemplate('session-prompt');
  loadTemplate('parallel-worker');
  const parallel = await import(pathToFileURL(join(root, dir, 'scripts/parallel-check.mjs')));
  const batch = JSON.parse(read(dir + '/templates/parallel-example.json'));
  assert.equal(parallel.assessParallel(batch).decision, 'candidate', '并行示例与实际检查器不一致');
  for (const field of ['开发需求', '要达成什么目的', '什么算完成（验收标准）']) {
    assert.ok(requirement.includes(`### ${field}`) && skill.content.includes(field), `需求稿缺少必填项 ${field}`);
  }
  const headings = Array.from(skill.content.matchAll(/`(## \d+\. [^`\r\n]+)`/g), (match) => match[1]);
  assert.equal(headings.length, 8, 'SKILL.md 应列明启动包的 8 个二级标题');
  assert.deepEqual(session.match(/^## .+$/gm), headings, '启动包章节与 SKILL.md 不一致');
  assert.doesNotMatch(session, /PowerShell 中用\s*&/, '启动包模板不应教 PowerShell & 语法（验收命令由脚本直接启动或 cmd.exe 执行）');
  assert.ok(session.includes('cmd.exe') && session.includes('node.exe 绝对路径'), '启动包模板须说明 cmd.exe 执行环境与 node.exe 绝对路径写法');

  // 让验收脚本直接解析模板，避免为检查器复制一份解析规则。
  const { parseModuleRows, extractVerifyCommand } = await import(pathToFileURL(join(root, cli)));
  assert.ok(skill.content.includes('scripts/preflight-verify.mjs'), 'SKILL.md 缺少验收脚本路径');
  const rows = parseModuleRows(plan);
  assert.ok(rows.length, '计划模板没有可解析的模块行');
  for (const row of rows) {
    assert.equal(row.status, '未开始', `计划模板 ${row.moduleId} 初始状态不正确`);
    assert.ok(extractVerifyCommand(row.evidence), `计划模板 ${row.moduleId} 无法提取验收命令`);
    assert.ok(plan.includes(`- [ ] ${row.moduleId} `), `计划模板缺少 ${row.moduleId} 勾选项`);
  }

  const docs = ['README.md', '使用说明.md'];
  for (const lang of ['zh', 'en']) {
    const { meta } = JSON.parse(read(`locale/${lang}.json`));
    docs.push(meta.detail);
  }
  const fullTag = 'v' + pkg.version;
  const shortTag = 'v' + pkg.version.replace(/\.0$/, '');
  for (const file of docs) {
    const text = read(file);
    const commands = Array.from(text.matchAll(/\bpreflight-verify\.mjs["']?\s+(verify|check)\b/g), (match) => match[1]);
    for (const command of ['verify', 'check']) {
      assert.ok(commands.includes(command), `${file} 缺少正确的 ${command} 命令示例`);
    }
    for (const match of text.matchAll(/releases\/download\/(v[0-9][^/\s)]*)\/([^)\s]+)/g)) {
      assert.ok(match[1] === fullTag || match[1] === shortTag, `${file} 下载链接版本 ${match[1]} 与 package.json 版本 ${pkg.version} 不一致`);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await checkSkillConsistency();
    console.log('一致性检查通过，插件注册、技能资源、模板和使用文档相符。');
  } catch (error) {
    console.error(`一致性检查失败：${error.message}`);
    process.exitCode = 1;
  }
}
