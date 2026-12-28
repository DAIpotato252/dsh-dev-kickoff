# Dev Preflight Planner (dev-kickoff)

A pre-development planning skill plugin for DeepSeek Harness, built for wish-driven ("vibe") coding and non-programmer founders. It aligns on goals in plain language first, turns concrete usage scenarios into verifiable acceptance criteria, breaks work into a phased module plan with explicit verification methods and serial-first session grouping, and produces kickoff packs that require real verification evidence before marking work done.

## Choose flow by scope and risk

- One low-risk reversible change gets a short brief, one module and a compact kickoff pack. A complete initial restatement can also serve as the summary. Both formal approvals still apply.
- Changes to shared interfaces, permissions or stored data need the standard plan. For a longer dependency chain, approve the plan together and issue each batch of packs as its inputs become available.
- Only the coordinator updates official records. Parallel work needs an explicit request, a common baseline, independent tasks, separate working copies, disjoint write scopes and isolated test resources. Workers receive task sheets and return changes and local evidence. The coordinator integrates serially and verifies again. Use the serial order if isolation is uncertain.

## The three hard gates

1. **Gate 1 — Requirement brief**: Restates the user's goal in plain words (without pushing model assumptions or guessing ambiguous names) and **immediately ends its turn to wait for your free-text reply** — no option cards, no follow-up questions in the same turn. Only after you confirm the restated understanding does it run open-ended plain-text clarification rounds by default (each round ends the reply and waits for you; no `ask_user_question` or preset A/B/C options while you answer normally, so your ideas stay unconstrained), inviting you to describe real usage scenarios in your own words. When you explicitly say "I don't know" or ask for suggestions on a stuck item, it immediately pops up `ask_user_question` choice cards **only for the stuck item(s)** (marking a `（推荐）` option with reasons, multi-select where appropriate, letting the model decide how many cards to show, allowing custom input or skip — a skipped card never counts as picking the recommended option). Card selections are never treated as confirmation: once all three required items (what to build, purpose & value, verifiable acceptance criteria in condition → expected-result form) are gathered from text or cards, it summarizes them in plain text and ends its turn for your explicit approval before writing `01-需求确认稿.md`, and refuses to produce a development plan until you explicitly confirm the current brief version.
2. **Gate 2 — Plan and session grouping**: Breaks work down as Stage → Part → Module (`M1.1` IDs) into `02-开发计划与进度.md`, with a verification-method & required-evidence column, shared interface contract table, exclusive ownership of shared files, and session groups (1–3 related modules each by default, executed serially by default; parallel only as an isolated advanced option). Final kickoff packs are generated only after you explicitly confirm both the plan and the grouping. Changing groups bumps the plan version and requires re-confirming the updated plan and grouping (it never requires re-confirming an unchanged requirement brief).
3. **Gate 3 — Planning only, no business code**: During preflight, the skill writes only planning documents under `<target-project>/docs/preflight/`. It never creates or edits business code, app configuration, or implementation tests on its own initiative.

## Evidence-backed completion (anti fake-green) & plain-language updates

- Every module's completion check ends in a three-state verdict: `已验证通过` (verified) / `未通过` (failed) / `无法判定` (inconclusive).
- Only `已验证通过` may be marked `已完成` (`[x]`), and only with recorded actual commands/operations, real output summaries, and evidence paths. A green build alone is not acceptance evidence; inconclusive runs are marked `受阻` with reasons.
- Plain-language updates and explicit approvals: the skill explains goals, the requirement brief, and the plan in plain words and clearly lists what needs your confirmation (version, scope, non-goals, suggested order with rationale, shared conventions). During Step 1 restatement and regular plain-text open-ended elicitation it asks neutral open questions without recommended options; recommendations, reasons, and trade-offs are listed only when you explicitly say "I don't know" or ask for suggestions. Cross-session handoff summaries record versions, approval basis, verified items with evidence, and open questions.

## Requirement revisions, verification runner, and contract entry checks

These three mechanisms make multi-session work safer after a plan has already been approved. The skill writes Chinese marker strings in your plan files, so the exact identifiers below are intentionally kept verbatim.

1. **Requirement change diff table & regression tags after Gate 1**
   - If you change a confirmed requirement, section six (`修订差异对照`) of `01-需求确认稿.md` gains a diff row recording version, date, before → after change, reason, affected module IDs, and re-verification status (or `无` when unchanged).
   - Affected rows in `02-开发计划与进度.md` get a `【需回归验证：…】` tag (prefix `【需回归验证`) appended to their evidence cell — even if they were previously `已完成`. The tag is only removed after the original acceptance check actually re-runs and passes; a hand-written `已完成` row with an unresolved tag fails the consistency/health check.
2. **Verification & anti-fake-green script: `preflight-verify.mjs`**
   - Requires Node.js 18.18+ with no external dependencies. The examples use the source tree layout. After installation, use the absolute script path in the kickoff pack and run from the target project root.
   - For automated checks, column 4 declares its check in a fixed shape: `验证方式：…；验收命令：<executable command>；必交证据：…`. Separate `验证方式`, `验收命令`, and `必交证据` with full-width `；` (both `：` and ASCII `:` work after `验收命令`, and the command stops at the next semicolon `；`/`;`, `｜`, a `实测证据`/`【需回归验证` segment, or the end of the cell). Use `｜` only to append evidence segments after the command — never to separate the first three fields, never use ASCII `|` inside the cell (it breaks the 7-column table), and do not pass `--test` yourself. If `node` is not on PATH, write `"<node absolute path>" "<test file>"` — the runner launches it directly without a shell, so never prefix it with PowerShell `&`. Other compound commands run through the system shell (`cmd.exe` on Windows, not PowerShell), so avoid `&` there too.
   - `verify` runs the check, writes the real output and internal exit code to `docs/preflight/evidence/<module>/verify.log`, and only on internal exit code 0 (TAP also requires `# fail 0`, `# cancelled 0` and `# pass ≥ 1`) marks the row `已完成`, checks `[x]`, clears `【需回归验证` tags, and appends `｜实测证据：…`. Example:
     ```text
     node skills/dev-kickoff/scripts/preflight-verify.mjs verify --file docs/preflight/02-开发计划与进度.md --module M1.1 --cwd .
     ```
   - `check` inspects records by default. Review the commands and their scripts before explicitly adding `--rerun`. The legacy `--no-rerun` flag remains available.
     ```text
     node skills/dev-kickoff/scripts/preflight-verify.mjs check --file docs/preflight/02-开发计划与进度.md --cwd .
     ```
     It checks the module table and checklist for inconsistencies. Each `已完成` row must reference a non-empty evidence file by absolute path, have no unresolved regression tags, and, when `--rerun` is passed, pass the rerun. A failed check exits with **1** and lists the reasons. Success returns **0**; when `--rerun` is omitted, the success message explicitly warns that acceptance was not rerun and does not prove feature correctness, and prints the current plan status.
   - Use `--expect-version v1` to reject stale packs. Use `--rerun --affected M1.1` for the named module and completed downstream modules. At delivery, `--require-complete --rerun` requires every row to be complete and checked, reruns automated checks, and lists manual steps for separate review. The optional `parallel-check.mjs` checks the declared batch for conflicting paths, resources and dependencies.
   - `verify` requires a started or completed module and validated dependencies. Any `--cmd` value must match the plan. A temporary per-plan lock prevents simultaneous runs of `verify` and rerunning `check`. It does not prevent manual edits or changes to a separate copy.
   - In environments that block child processes, use `--in-process` for a single `node:test` file, e.g. `node tests/example.test.mjs`. This uses a worker thread in the same process. Additional arguments and compound commands require the default external mode.
3. **Machine-readable contract files & the entry-check receipt (`契约验房回执`)**
   - When downstream sessions depend on an upstream contract file (JSON Schema, interface manifest, etc.), the plan's shared contract table pins its path (recommended under `docs/preflight/contracts/<name>.json`), its `version`, and the first 12 lowercase hex characters of the SHA-256 hash of its **raw bytes**. The hash lives only in the plan and kickoff packs — never inside the contract JSON itself (which would change its own hash).
   - Every downstream session must verify the contract **before** writing code: re-read raw bytes, recompute the 12-character hash, and check `version` and key fields.
     - **Match**: append a receipt line to section five of the progress file before starting work: `- **契约验房回执**：已核对 <契约文件绝对路径>，版本 <version>，SHA-256前12位 <hash> → 一致` (the `契约验房回执` field is the signed acknowledgement that the contract was verified).
     - **Mismatch**: **stop immediately**, do not edit the contract JSON or upstream scripts, mark affected pending modules `受阻`, record the exact differences in section five, and report to you.

## Outputs (under `<target-project>/docs/preflight/`)

- `01-需求确认稿.md`: five elements (with scenario-grounded acceptance criteria), suggested focus points, in/out of scope, open questions, and Gate 1 log.
- `02-开发计划与进度.md`: shared contracts, hierarchical module table (`未开始` / `进行中` / `已完成` / `受阻`), verification methods & evidence, dependencies, shared-file ownership, serial-first session grouping, Gate 2 log, and append-only handoff/evidence log.
- `sessions/会话XX-<名称>启动包.md`: eight-part kickoff pack (goals, absolute must-read paths, owned modules with acceptance & verification methods, edit boundaries, interface contracts, coding conventions, start-of-work progress rules, and evidence-based completion + plain/technical handoff).

## How to invoke

In any DSH session:

- Say: "Load the `dev-kickoff` skill and plan `<project-path>`: I want to build ..." (or in Chinese: 「请加载 `dev-kickoff` 技能，帮我规划 `<项目路径>`」).
- Or type `/dev-kickoff` / ask the agent to call the `skill` tool with `dev-kickoff`.

The skill content and bundled templates are written in Chinese and work with Chinese or English user requirements.

## Privacy and network behavior

This plugin is a pure local skill provider. It reads only its packaged `skills/dev-kickoff/SKILL.md` and registers it on the DSH skill registry (`ctx.skills.registerProvider`). It makes no network requests and collects no data. All planning documents stay in your chosen target project directory.
