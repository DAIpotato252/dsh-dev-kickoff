# Dev Preflight Planner (dsh-dev-kickoff)

A pre-development planning skill plugin for DeepSeek Harness. It turns vague feature ideas into a confirmed requirement brief, a phased module plan with conflict-safe session grouping, and standalone kickoff packs that independent sessions (or subagents) can execute in parallel.

## The three hard gates

1. **Gate 1 — Requirement brief**: Three required items must be complete: what to build (requirement), purpose & value (why), and verifiable acceptance criteria. The skill writes `01-需求确认稿.md` and refuses to produce a development plan until you explicitly confirm the current version of the brief.
2. **Gate 2 — Plan and session grouping**: Breaks work down as Stage → Part → Module (`M1.1` IDs) into `02-开发计划与进度.md`, with a shared interface contract table, exclusive ownership of shared files, and suggested session groups (1–3 related modules each by default). Final session kickoff packs are generated only after you explicitly confirm both the plan and the grouping. Changing groups bumps the plan version and requires re-confirmation.
3. **Gate 3 — Planning only, no business code**: During preflight, the skill writes only planning documents under `<target-project>/docs/preflight/`. It never creates or edits business code, app configuration, or implementation tests on its own initiative.

## Outputs (under `<target-project>/docs/preflight/`)

- `01-需求确认稿.md`: background/goals, in-scope & out-of-scope, acceptance criteria, constraints/risks, and confirmation log.
- `02-开发计划与进度.md`: hierarchical module breakdown, dependencies, shared contracts, shared-file ownership, session grouping, live status table (`待开始` / `进行中` / `已完成`), and handoff notes.
- `sessions/会话XX-<名称>启动包.md`: eight-part kickoff pack (goals, absolute paths of must-read files, owned modules & acceptance criteria, forbidden edit boundaries, interface contracts, coding conventions, progress-update rules, handoff protocol).

## How to invoke

In any DSH session:

- Say: "Load the `dsh-dev-kickoff` skill and plan `<project-path>`: I want to build ..." (or in Chinese: 「请加载 `dsh-dev-kickoff` 技能，帮我规划 `<项目路径>`」).
- Or type `/dsh-dev-kickoff` / ask the agent to call the `skill` tool with `dsh-dev-kickoff`.

The skill content and bundled templates are written in Chinese and work with Chinese or English user requirements.

## Privacy and network behavior

This plugin is a pure local skill provider. It reads only its packaged `skills/dsh-dev-kickoff/SKILL.md` and registers it on the DSH skill registry (`ctx.skills.registerProvider`). It makes no network requests and collects no data. All planning documents stay in your chosen target project directory.
