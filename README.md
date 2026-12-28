# dev-kickoff

[简体中文](#简体中文) · [English](#english)

## 简体中文

把一句「我想做个……」变成可验收的需求、按依赖排序的开发计划，以及能交给下一个 AI 会话的开工说明。

**第一次用，直接[复制通用提示词](./prompts/dev-kickoff.txt)**，粘贴到新对话，末尾补上自己的想法。可以用下面的例子试一遍。

> 我想做个家庭记账工具。两个人都能记支出，月底能看到各类开销。我担心同一笔钱被记两次，先帮我理清需求。

助手会先复述目标，等你纠正或确认。聊到重复记账时，可以把「不要记重」变成一条可验证的规则，比如「两人先后输入金额、时间和商户相同的支出时，提示可能重复，由录入者决定是否保留」。你确认需求稿后再拆任务，确认计划和分组后再生成开工说明。开发需要单独授权。

### 选一个入口

四种入口共用同一套规则。**通常只需要一种**。没有插件功能的聊天模型也可以用纯文本，能否读写文件、调用工具或执行测试取决于客户端。

| 使用环境 | v0.4.3 下载 | 第一步 |
| --- | --- | --- |
| 普通聊天、网页或手机 | [纯文本](./prompts/dev-kickoff.txt) | 复制全文，加上项目描述，无需安装 |
| 识别 `SKILL.md` 的编程助手 | [Agent Skill · ZIP](https://github.com/DAIpotato252/dsh-dev-kickoff/releases/download/v0.4.3/dev-kickoff-skill-0.4.3.zip) | 导入 ZIP 或把解压出的 `dev-kickoff/` 整个目录放进技能目录 |
| 可启动本地 MCP 服务的客户端 | [MCP · ZIP](https://github.com/DAIpotato252/dsh-dev-kickoff/releases/download/v0.4.3/dev-kickoff-mcp-0.4.3.zip) | 在 `dev-kickoff-mcp/` 中运行 `node server.mjs --config`，按输出配置客户端 |
| 使用 DeepSeek Harness | [DSH 适配包 · TGZ](https://github.com/DAIpotato252/dsh-dev-kickoff/releases/download/v0.4.3/dev-kickoff-0.4.3.tgz) | 从插件管理页导入并启用，然后在会话中输入 `/dev-kickoff`（或说「加载 `dev-kickoff` 技能」） |

[下载通用合集（纯文本、Skill、MCP）](https://github.com/DAIpotato252/dsh-dev-kickoff/releases/download/v0.4.3/dev-kickoff-universal-0.4.3.zip) · [通用版使用说明](./通用版使用说明.md) · [DSH 使用说明](./使用说明.md) · [版本记录](https://github.com/DAIpotato252/dsh-dev-kickoff/releases)

MCP 服务只提供规划提示和并行冲突检查。它不扫描项目、不改文件，也不执行验收命令。需要本地验收脚本时，选 Skill 或 DSH 适配包。

### 怎么控制工作量

按**这次改动的影响和风险**选流程。大仓库里改一句提示可以走轻量流程，小工具里改登录权限也值得用标准流程。

| 场景 | 流程 | 交付内容 |
| --- | --- | --- |
| 修改一处提示，容易撤回，一个会话能验收 | 轻量 | 一个验收例子、一行计划、一份短开工说明，跳过完整模板 |
| 修改权限、迁移数据、调整共享接口 | 标准 | 列明边界、依赖、负责人、异常处理、恢复办法和验收证据 |
| 先定义接口，再做导入、统计和报表，需要多次交接 | 分批 | 先定整体计划，只发当前能开工的任务，后续批次注明等待条件 |

有项目写入权限时，资料放在目标项目的 `docs/preflight/` 下，包含 `01-需求确认稿.md`、`02-开发计划与进度.md` 和 `sessions/`。纯聊天会直接给出可复制的内容。要换模型时，可以说「请给我一份交接摘要，写清已确认的版本、依据、待办和下一步」。

### 多个会话能同时做吗

默认串行。只有明确要求并行，且节省的时间值得合并与复验成本，才考虑把任务放到同一批。

- **先看依赖和资源**。例如导出和报表都要改同一份路由表时，把路由表留给一个负责人，或拆成两批。即使文件互不重叠，共用测试数据库或端口也可能冲突。
- **分开执行，统一验收**。各组用独立工作副本，只提交各自的改动和实测结果。由一个主会话维护总进度、依次合并并在集成环境复验。上游失败就暂停相关下游。
- **检查器只看申报信息**。`serial` 表示需要调整分工或串行执行。`candidate` 表示可以继续核实环境，仍需检查真实目录、链接和资源占用。

用仓库自带的[示例清单](./skills/dev-kickoff/templates/parallel-example.json)试跑检查器：

```sh
node skills/dev-kickoff/scripts/parallel-check.mjs --file skills/dev-kickoff/templates/parallel-example.json
```

### 有证据再标完成

以下命令适用于已授权开发的项目，需要 Node.js 18.18+。在目标项目根目录运行，按实际位置调整脚本路径、模块编号和计划版本。先审查计划里的验收命令和它们调用的脚本。

```sh
# 交接时只核对记录，不运行计划里的命令
node skills/dev-kickoff/scripts/preflight-verify.mjs check --file "docs/preflight/02-开发计划与进度.md" --expect-version v1

# 对进行中的模块执行验收，并写入实测结果
node skills/dev-kickoff/scripts/preflight-verify.mjs verify --file "docs/preflight/02-开发计划与进度.md" --module M1.1 --expect-version v1 --cwd .

# 收尾时检查所有模块均已完成，并复跑自动化验收
node skills/dev-kickoff/scripts/preflight-verify.mjs check --file "docs/preflight/02-开发计划与进度.md" --expect-version v1 --require-complete --rerun --cwd .
```

普通 `check` 通过只说明记录和证据格式一致（未重跑验收命令，不代表功能已通过，输出也会直接写明这一点和当前计划状态）。影响范围清楚时，可以用 `check` 加 `--rerun --affected M1.1 --cwd .` 复测受影响的已完成项。合并后还需做联调，手工项须另外核实截图或日志。无法验证时保留标记为 `受阻`。

### 版本与升级

- **v0.4.3** 统一源码标签、Release 压缩包与 npm 包同源发布（跳过已撤回的 v0.4.2）。只读 `check` 通过提示明确说明「未重跑验收、不代表功能已通过」并显示计划状态；验收字段解析兼容半角冒号 `:` 与分号 `;`（表格分段仍用全角竖线 `｜`）；启动包与计划模板不再建议 PowerShell `&` 语法，要求核实 PATH 是否有 `node`、不在 PATH 时写解释器绝对路径。同时一致性检查新增下载链接版本核对。
- **v0.4.1** 放宽 DSH 版本兼容声明为 `^0.3.0-rc.5 || ^0.4.0-rc.1`，支持 DSH 0.4 直接安装；规划与验收规则同 v0.4.0。
- **v0.4.0** 统一使用 `dev-kickoff`。通用版和 DSH 适配版分包发布。旧用户先停用 `dsh-dev-kickoff`，再装新包，保留原项目的 `docs/preflight/`，更新旧启动包内的技能路径。`check` 改为默认只读，需要复跑时显式加 `--rerun`。
- **[v0.3.1](https://github.com/DAIpotato252/dsh-dev-kickoff/releases/tag/v0.3.1)** 保留旧名称和 DSH 安装方式，修复验收证据检查，补齐测试。继续使用旧包时请看对应版本的说明。

### 从源码构建

需要 Node.js 18.18+、npm 和 Python 3。项目没有第三方运行时依赖。

```sh
npm run build
npm test
npm run test:consistency
python scripts/archive.py
```

通用规则维护在 [SKILL.md](./skills/dev-kickoff/SKILL.md)，构建时同步生成可复制的纯文本。DSH 专用交互由安装包入口加载。分发文件输出到 `dist/`。

[MIT 许可证](./LICENSE)

---

## English

Turn a one-line "I want to build..." idea into verifiable requirements, a dependency-ordered development plan, and a kickoff pack ready for the next AI session.

**New here? Just [copy the universal prompt](./prompts/dev-kickoff.txt)**, paste it into a fresh chat, and add your own idea at the end. Try it with an example like this:

> I want to build a household expense tracker. Both of us can log expenses, and we can see spending by category at the end of the month. I'm worried the same bill might get logged twice — help me clarify the requirements first.

The assistant restates your goal in plain language and waits for you to correct or confirm it. On duplicate expenses, you might turn "don't log twice" into a testable rule such as "when two people enter expenses with the same amount, time, and merchant one after another, flag a possible duplicate and let the person logging it decide whether to keep it." Tasks are broken down only after you confirm the requirement brief; kickoff packs are generated only after you confirm the plan and grouping. Development work requires separate authorization.

### Choose an entry point

All four entry points share the same rules. **You usually only need one.** Plain text also works with chat models that have no plugin support; whether files can be read or written, tools called, or tests run depends on your client.

| Environment | v0.4.3 download | First step |
| --- | --- | --- |
| Plain chat, web, or mobile | [Plain text](./prompts/dev-kickoff.txt) | Copy the full text, append your project description, no installation needed |
| Coding assistant that recognizes `SKILL.md` | [Agent Skill · ZIP](https://github.com/DAIpotato252/dsh-dev-kickoff/releases/download/v0.4.3/dev-kickoff-skill-0.4.3.zip) | Import the ZIP, or place the extracted `dev-kickoff/` directory into your skills directory |
| Client that can run a local MCP server | [MCP · ZIP](https://github.com/DAIpotato252/dsh-dev-kickoff/releases/download/v0.4.3/dev-kickoff-mcp-0.4.3.zip) | Run `node server.mjs --config` inside `dev-kickoff-mcp/` and configure your client from its output |
| DeepSeek Harness | [DSH bundle · TGZ](https://github.com/DAIpotato252/dsh-dev-kickoff/releases/download/v0.4.3/dev-kickoff-0.4.3.tgz) | Import and enable from the plugin management page, then type `/dev-kickoff` in a session (or ask to load the `dev-kickoff` skill) |

[Download the universal bundle (plain text, Skill, MCP)](https://github.com/DAIpotato252/dsh-dev-kickoff/releases/download/v0.4.3/dev-kickoff-universal-0.4.3.zip) · [Universal guide (Chinese)](./通用版使用说明.md) · [DSH guide (Chinese)](./使用说明.md) · [Releases](https://github.com/DAIpotato252/dsh-dev-kickoff/releases)

The MCP server only provides planning prompts and parallel-work conflict checks. It does not scan your project, modify files, or run acceptance commands. Choose the Skill or DSH bundle if you need local verification scripts.

### How to choose planning depth

Pick a flow based on **the impact and risk of this change**. Editing one prompt in a large monorepo can use the lightweight flow, while changing login permissions in a small utility merits the standard flow.

| Scenario | Flow | Deliverables |
| --- | --- | --- |
| Edit one prompt, easy to revert, one session can verify it | Lightweight | One acceptance example, one plan row, and a short kickoff pack; skips full templates |
| Change permissions, migrate data, or adjust shared interfaces | Standard | Explicit boundaries, dependencies, owners, error handling, recovery steps, and acceptance evidence |
| Define interfaces first, then build import, statistics, and reports across handoffs | Staged batches | Approve the overall plan first, issue only packs that can start now, and record waiting conditions for later batches |

With permission to write to the project, planning files live under `docs/preflight/`, including `01-需求确认稿.md`, `02-开发计划与进度.md`, and `sessions/`. Plain chat outputs ready-to-copy content instead. To switch models mid-way, say: "Give me a handoff summary with the confirmed version, rationale, open items, and next step."

### Can multiple sessions run in parallel?

Serial execution is the default. Parallelism is considered only when you explicitly ask for it and the time saved outweighs the cost of merging and re-verifying.

- **Check dependencies and shared resources first.** For example, when both export and reporting need to edit the same routing table, assign the table to one owner or split them into separate batches. Even non-overlapping files can collide over a shared test database or port.
- **Execute separately, verify centrally.** Each group works in its own independent working copy and submits only its own changes and measured results. One coordinator session maintains overall progress, merges in order, and re-verifies in an integrated environment. Pause downstream groups when an upstream group fails.
- **The checker only reads declared inputs.** `serial` means ownership or execution order must be adjusted. `candidate` means you may continue checking the real environment; you must still verify actual directories, symlinks, and resource usage.

Try the checker with the bundled [example manifest](./skills/dev-kickoff/templates/parallel-example.json):

```sh
node skills/dev-kickoff/scripts/parallel-check.mjs --file skills/dev-kickoff/templates/parallel-example.json
```

### Mark work done only with evidence

These commands apply to projects where development has been authorized and require Node.js 18.18+. Run them from the target project root, adjusting the script path, module ID, and plan version to match your setup. Review the acceptance commands in your plan and the scripts they invoke before running them.

```sh
# At handoff, check recorded state only — do not run commands from the plan
node skills/dev-kickoff/scripts/preflight-verify.mjs check --file "docs/preflight/02-开发计划与进度.md" --expect-version v1

# Run acceptance for a module in progress and write back measured results
node skills/dev-kickoff/scripts/preflight-verify.mjs verify --file "docs/preflight/02-开发计划与进度.md" --module M1.1 --expect-version v1 --cwd .

# At wrap-up, confirm all modules are complete and rerun automated acceptance
node skills/dev-kickoff/scripts/preflight-verify.mjs check --file "docs/preflight/02-开发计划与进度.md" --expect-version v1 --require-complete --rerun --cwd .
```

Passing a plain `check` only means the records and evidence format are consistent — acceptance commands are not rerun, so it does not prove feature correctness (the output states this explicitly along with the current plan status). When the blast radius is clear, you can use `check` with `--rerun --affected M1.1 --cwd .` to retest named completed items. End-to-end integration after merging is still needed, and manual items require separate verification against screenshots or logs. If something cannot be verified, leave it marked `受阻` (blocked).

### Versions and upgrades

- **v0.4.3** Aligns source tag, Release archives, and the npm package from the exact same commit (skipping the withdrawn v0.4.2). Read-only `check` output now states that acceptance was not rerun and does not prove feature correctness, along with the plan status; command/evidence field parsing accepts ASCII `:` and `;` (table segments still use full-width `｜`); kickoff and plan templates no longer suggest PowerShell `&` syntax and instruct checking `node` on PATH or using an absolute interpreter path. Consistency checks now also verify download link versions.
- **v0.4.1** widens the declared DSH compatibility range to `^0.3.0-rc.5 || ^0.4.0-rc.1` so DSH 0.4 can install it directly; planning and acceptance rules are unchanged from v0.4.0.
- **v0.4.0** standardizes on the name `dev-kickoff` and publishes universal and DSH bundles separately. Existing users should disable `dsh-dev-kickoff` first, then install the new package, keep their project's `docs/preflight/`, and update skill paths inside old kickoff packs. `check` is now read-only by default; add `--rerun` explicitly when you want reruns.
- **[v0.3.1](https://github.com/DAIpotato252/dsh-dev-kickoff/releases/tag/v0.3.1)** keeps the old package name and DSH install method, fixes acceptance-evidence checks, and restores the test suite. If you continue using the legacy package, refer to that version's notes.

### Build from source

Requires Node.js 18.18+, npm, and Python 3. The project has no third-party runtime dependencies.

```sh
npm run build
npm test
npm run test:consistency
python scripts/archive.py
```

Shared rules live in [SKILL.md](./skills/dev-kickoff/SKILL.md), and the plain-text prompt is generated from it during the build. DSH-specific interaction is loaded by the bundle entry point. Distribution artifacts are written to `dist/`.

[MIT License](./LICENSE)
