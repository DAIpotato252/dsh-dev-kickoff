# dev-kickoff

把一句「我想做个……」变成可验收的需求、按依赖排序的开发计划，以及能交给下一个 AI 会话的开工说明。

**第一次用，直接[复制通用提示词](./prompts/dev-kickoff.txt)**，粘贴到新对话，末尾补上自己的想法。可以用下面的例子试一遍。

> 我想做个家庭记账工具。两个人都能记支出，月底能看到各类开销。我担心同一笔钱被记两次，先帮我理清需求。

助手会先复述目标，等你纠正或确认。聊到重复记账时，可以把「不要记重」变成一条可验证的规则，比如「两人先后输入金额、时间和商户相同的支出时，提示可能重复，由录入者决定是否保留」。你确认需求稿后再拆任务，确认计划和分组后再生成开工说明。开发需要单独授权。

## 选一个入口

四种入口共用同一套规则。**通常只需要一种**。没有插件功能的聊天模型也可以用纯文本，能否读写文件、调用工具或执行测试取决于客户端。

| 使用环境 | v0.4.1 下载 | 第一步 |
| --- | --- | --- |
| 普通聊天、网页或手机 | [纯文本](./prompts/dev-kickoff.txt) | 复制全文，加上项目描述，无需安装 |
| 识别 `SKILL.md` 的编程助手 | [Agent Skill · ZIP](https://github.com/DAIpotato252/dsh-dev-kickoff/releases/download/v0.4.1/dev-kickoff-skill-0.4.1.zip) | 导入 ZIP 或把解压出的 `dev-kickoff/` 整个目录放进技能目录 |
| 可启动本地 MCP 服务的客户端 | [MCP · ZIP](https://github.com/DAIpotato252/dsh-dev-kickoff/releases/download/v0.4.1/dev-kickoff-mcp-0.4.1.zip) | 在 `dev-kickoff-mcp/` 中运行 `node server.mjs --config`，按输出配置客户端 |
| 使用 DeepSeek Harness | [DSH 适配包 · TGZ](https://github.com/DAIpotato252/dsh-dev-kickoff/releases/download/v0.4.1/dev-kickoff-0.4.1.tgz) | 从插件管理页导入并启用，调用 `dev-kickoff` |

[下载通用合集（纯文本、Skill、MCP）](https://github.com/DAIpotato252/dsh-dev-kickoff/releases/download/v0.4.1/dev-kickoff-universal-0.4.1.zip) · [通用版使用说明](./通用版使用说明.md) · [DSH 使用说明](./使用说明.md) · [版本记录](https://github.com/DAIpotato252/dsh-dev-kickoff/releases)

MCP 服务只提供规划提示和并行冲突检查。它不扫描项目、不改文件，也不执行验收命令。需要本地验收脚本时，选 Skill 或 DSH 适配包。

## 怎么控制工作量

按**这次改动的影响和风险**选流程。大仓库里改一句提示可以走轻量流程，小工具里改登录权限也值得用标准流程。

| 场景 | 流程 | 交付内容 |
| --- | --- | --- |
| 修改一处提示，容易撤回，一个会话能验收 | 轻量 | 一个验收例子、一行计划、一份短开工说明，跳过完整模板 |
| 修改权限、迁移数据、调整共享接口 | 标准 | 列明边界、依赖、负责人、异常处理、恢复办法和验收证据 |
| 先定义接口，再做导入、统计和报表，需要多次交接 | 分批 | 先定整体计划，只发当前能开工的任务，后续批次注明等待条件 |

有项目写入权限时，资料放在目标项目的 `docs/preflight/` 下，包含 `01-需求确认稿.md`、`02-开发计划与进度.md` 和 `sessions/`。纯聊天会直接给出可复制的内容。要换模型时，可以说「请给我一份交接摘要，写清已确认的版本、依据、待办和下一步」。

## 多个会话能同时做吗

默认串行。只有明确要求并行，且节省的时间值得合并与复验成本，才考虑把任务放到同一批。

- **先看依赖和资源**。例如导出和报表都要改同一份路由表时，把路由表留给一个负责人，或拆成两批。即使文件互不重叠，共用测试数据库或端口也可能冲突。
- **分开执行，统一验收**。各组用独立工作副本，只提交各自的改动和实测结果。由一个主会话维护总进度、依次合并并在集成环境复验。上游失败就暂停相关下游。
- **检查器只看申报信息**。`serial` 表示需要调整分工或串行执行。`candidate` 表示可以继续核实环境，仍需检查真实目录、链接和资源占用。

用仓库自带的[示例清单](./skills/dev-kickoff/templates/parallel-example.json)试跑检查器。

```sh
node skills/dev-kickoff/scripts/parallel-check.mjs --file skills/dev-kickoff/templates/parallel-example.json
```

## 有证据再标完成

以下命令适用于已授权开发的项目，需要 Node.js 18.18+。在目标项目根目录运行，按实际位置调整脚本路径、模块编号和计划版本。先审查计划里的验收命令和它们调用的脚本。

```sh
# 交接时只核对记录，不运行计划里的命令
node skills/dev-kickoff/scripts/preflight-verify.mjs check --file "docs/preflight/02-开发计划与进度.md" --expect-version v1

# 对进行中的模块执行验收，并写入实测结果
node skills/dev-kickoff/scripts/preflight-verify.mjs verify --file "docs/preflight/02-开发计划与进度.md" --module M1.1 --expect-version v1 --cwd .

# 收尾时检查所有模块均已完成，并复跑自动化验收
node skills/dev-kickoff/scripts/preflight-verify.mjs check --file "docs/preflight/02-开发计划与进度.md" --expect-version v1 --require-complete --rerun --cwd .
```

普通 `check` 通过只说明记录一致。影响范围清楚时，可以用 `check` 加 `--rerun --affected M1.1 --cwd .` 复测受影响的已完成项。合并后还需做联调，手工项须另外核实截图或日志。无法验证时保留为受阻。

## 版本与升级

- **v0.4.1** 放宽 DSH 版本兼容声明为 `^0.3.0-rc.5 || ^0.4.0-rc.1`，支持 DSH 0.4 直接安装；规划与验收规则同 v0.4.0。
- **v0.4.0** 统一使用 `dev-kickoff`。通用版和 DSH 适配版分包发布。旧用户先停用 `dsh-dev-kickoff`，再装新包，保留原项目的 `docs/preflight/`，更新旧启动包内的技能路径。`check` 改为默认只读，需要复跑时显式加 `--rerun`。
- **[v0.3.1](https://github.com/DAIpotato252/dev-kickoff/releases/tag/v0.3.1)** 保留旧名称和 DSH 安装方式，修复验收证据检查，补齐测试。继续使用旧包时请看对应版本的说明。

## 从源码构建

需要 Node.js 18.18+、npm 和 Python 3。项目没有第三方运行时依赖。

```sh
npm run build
npm test
npm run test:consistency
python scripts/archive.py
```

通用规则维护在 [SKILL.md](./skills/dev-kickoff/SKILL.md)，构建时同步生成可复制的纯文本。DSH 专用交互由安装包入口加载。分发文件输出到 `dist/`。

[MIT 许可证](./LICENSE)
