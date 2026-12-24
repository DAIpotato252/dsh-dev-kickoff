# Dev Preflight Planner (dsh-dev-kickoff)

A pre-development planning skill plugin for DeepSeek Harness, built for wish-driven ("vibe") coding and non-programmer founders. It aligns on goals in plain language first, turns 2–3 concrete usage scenarios into verifiable acceptance criteria, breaks work into a phased module plan with explicit verification methods and serial-first session grouping, and produces kickoff packs that require real verification evidence before marking work done.

## The three hard gates

1. **Gate 1 — Requirement brief**: Restates the user's goal in plain words (without pushing model assumptions), then uses multiple-choice questions plus 2–3 concrete real-life scenarios to complete three required items: what to build (requirement), purpose & value, and verifiable acceptance criteria. Writes `01-需求确认稿.md` and refuses to produce a development plan until you explicitly confirm the current version.
2. **Gate 2 — Plan and session grouping**: Breaks work down as Stage → Part → Module (`M1.1` IDs) into `02-开发计划与进度.md`, with a verification-method & required-evidence column, shared interface contract table, exclusive ownership of shared files, and session groups (1–3 related modules each by default, executed serially by default; parallel only as an isolated advanced option). Final kickoff packs are generated only after you explicitly confirm both the plan and the grouping. Changing groups bumps the plan version and requires re-confirmation.
3. **Gate 3 — Planning only, no business code**: During preflight, the skill writes only planning documents under `<target-project>/docs/preflight/`. It never creates or edits business code, app configuration, or implementation tests on its own initiative.

## Evidence-backed completion (anti fake-green) & plain-language updates

- Every module's completion check ends in a three-state verdict: `已验证通过` (verified) / `未通过` (failed) / `无法判定` (inconclusive).
- Only `已验证通过` may be marked `已完成` (`[x]`), and only with recorded actual commands/operations, real output summaries, and evidence paths. A green build alone is not acceptance evidence; inconclusive runs are marked `受阻` with reasons.
- All confirmations and progress updates lead with a plain-language summary, a tiny (≤6 box) flow/progress diagram, and decisions needed (with recommended options and trade-offs), keeping technical details below.

## Outputs (under `<target-project>/docs/preflight/`)

- `01-需求确认稿.md`: five elements (with scenario-grounded acceptance criteria), suggested focus points, in/out of scope, open questions, and Gate 1 log.
- `02-开发计划与进度.md`: shared contracts, hierarchical module table (`未开始` / `进行中` / `已完成` / `受阻`), verification methods & evidence, dependencies, shared-file ownership, serial-first session grouping, Gate 2 log, and append-only handoff/evidence log.
- `sessions/会话XX-<名称>启动包.md`: eight-part kickoff pack (goals, absolute must-read paths, owned modules with acceptance & verification methods, edit boundaries, interface contracts, coding conventions, start-of-work progress rules, and evidence-based completion + plain/technical handoff).

## How to invoke

In any DSH session:

- Say: "Load the `dsh-dev-kickoff` skill and plan `<project-path>`: I want to build ..." (or in Chinese: 「请加载 `dsh-dev-kickoff` 技能，帮我规划 `<项目路径>`」).
- Or type `/dsh-dev-kickoff` / ask the agent to call the `skill` tool with `dsh-dev-kickoff`.

The skill content and bundled templates are written in Chinese and work with Chinese or English user requirements.

## Privacy and network behavior

This plugin is a pure local skill provider. It reads only its packaged `skills/dsh-dev-kickoff/SKILL.md` and registers it on the DSH skill registry (`ctx.skills.registerProvider`). It makes no network requests and collects no data. All planning documents stay in your chosen target project directory.
