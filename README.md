# dev-kickoff

Turn a one-line "I want to build..." idea into verifiable requirements, a dependency-ordered development plan, and a kickoff pack ready for the next AI session.

**New here? Just [copy the universal prompt](./prompts/dev-kickoff.txt)**, paste it into a fresh chat, and add your own idea at the end. Try it with an example like this:

> I want to build a household expense tracker. Both of us can log expenses, and we can see spending by category at the end of the month. I'm worried the same bill might get logged twice — help me clarify the requirements first.

The assistant restates your goal in plain language and waits for you to correct or confirm it. On duplicate expenses, you might turn "don't log twice" into a testable rule such as "when two people enter expenses with the same amount, time, and merchant one after another, flag a possible duplicate and let the person logging it decide whether to keep it." Tasks are broken down only after you confirm the requirement brief; kickoff packs are generated only after you confirm the plan and grouping. Development work requires separate authorization.

## Choose an entry point

All four entry points share the same rules. **You usually only need one.** Plain text also works with chat models that have no plugin support; whether files can be read or written, tools called, or tests run depends on your client.

| Environment | v0.4.2 download | First step |
| --- | --- | --- |
| Plain chat, web, or mobile | [Plain text](./prompts/dev-kickoff.txt) | Copy the full text, append your project description, no installation needed |
| Coding assistant that recognizes `SKILL.md` | [Agent Skill · ZIP](https://github.com/DAIpotato252/dsh-dev-kickoff/releases/download/v0.4.2/dev-kickoff-skill-0.4.2.zip) | Import the ZIP, or place the extracted `dev-kickoff/` directory into your skills directory |
| Client that can run a local MCP server | [MCP · ZIP](https://github.com/DAIpotato252/dsh-dev-kickoff/releases/download/v0.4.2/dev-kickoff-mcp-0.4.2.zip) | Run `node server.mjs --config` inside `dev-kickoff-mcp/` and configure your client from its output |
| DeepSeek Harness | [DSH bundle · TGZ](https://github.com/DAIpotato252/dsh-dev-kickoff/releases/download/v0.4.2/dev-kickoff-0.4.2.tgz) | Import and enable from the plugin management page, then type `/dev-kickoff` in a session (or ask to load the `dev-kickoff` skill) |

[Download the universal bundle (plain text, Skill, MCP)](https://github.com/DAIpotato252/dsh-dev-kickoff/releases/download/v0.4.2/dev-kickoff-universal-0.4.2.zip) · [Universal guide (Chinese)](./通用版使用说明.md) · [DSH guide (Chinese)](./使用说明.md) · [Releases](https://github.com/DAIpotato252/dsh-dev-kickoff/releases)

The MCP server only provides planning prompts and parallel-work conflict checks. It does not scan your project, modify files, or run acceptance commands. Choose the Skill or DSH bundle if you need local verification scripts.

## How to choose planning depth

Pick a flow based on **the impact and risk of this change**. Editing one prompt in a large monorepo can use the lightweight flow, while changing login permissions in a small utility merits the standard flow.

| Scenario | Flow | Deliverables |
| --- | --- | --- |
| Edit one prompt, easy to revert, one session can verify it | Lightweight | One acceptance example, one plan row, and a short kickoff pack; skips full templates |
| Change permissions, migrate data, or adjust shared interfaces | Standard | Explicit boundaries, dependencies, owners, error handling, recovery steps, and acceptance evidence |
| Define interfaces first, then build import, statistics, and reports across handoffs | Staged batches | Approve the overall plan first, issue only packs that can start now, and record waiting conditions for later batches |

With permission to write to the project, planning files live under `docs/preflight/`, including `01-需求确认稿.md`, `02-开发计划与进度.md`, and `sessions/`. Plain chat outputs ready-to-copy content instead. To switch models mid-way, say: "Give me a handoff summary with the confirmed version, rationale, open items, and next step."

## Can multiple sessions run in parallel?

Serial execution is the default. Parallelism is considered only when you explicitly ask for it and the time saved outweighs the cost of merging and re-verifying.

- **Check dependencies and shared resources first.** For example, when both export and reporting need to edit the same routing table, assign the table to one owner or split them into separate batches. Even non-overlapping files can collide over a shared test database or port.
- **Execute separately, verify centrally.** Each group works in its own independent working copy and submits only its own changes and measured results. One coordinator session maintains overall progress, merges in order, and re-verifies in an integrated environment. Pause downstream groups when an upstream group fails.
- **The checker only reads declared inputs.** `serial` means ownership or execution order must be adjusted. `candidate` means you may continue checking the real environment; you must still verify actual directories, symlinks, and resource usage.

Try the checker with the bundled [example manifest](./skills/dev-kickoff/templates/parallel-example.json):

```sh
node skills/dev-kickoff/scripts/parallel-check.mjs --file skills/dev-kickoff/templates/parallel-example.json
```

## Mark work done only with evidence

These commands apply to projects where development has been authorized and require Node.js 18.18+. Run them from the target project root, adjusting the script path, module ID, and plan version to match your setup. Review the acceptance commands in your plan and the scripts they invoke before running them.

```sh
# At handoff, check recorded state only — do not run commands from the plan
node skills/dev-kickoff/scripts/preflight-verify.mjs check --file "docs/preflight/02-开发计划与进度.md" --expect-version v1

# Run acceptance for a module in progress and write back measured results
node skills/dev-kickoff/scripts/preflight-verify.mjs verify --file "docs/preflight/02-开发计划与进度.md" --module M1.1 --expect-version v1 --cwd .

# At wrap-up, confirm all modules are complete and rerun automated acceptance
node skills/dev-kickoff/scripts/preflight-verify.mjs check --file "docs/preflight/02-开发计划与进度.md" --expect-version v1 --require-complete --rerun --cwd .
```

Passing a plain `check` only means the records are consistent. When the blast radius is clear, you can use `check` with `--rerun --affected M1.1 --cwd .` to retest named completed items. End-to-end integration after merging is still needed, and manual items require separate verification against screenshots or logs. If something cannot be verified, leave it marked `受阻` (blocked).

## Versions and upgrades

- **v0.4.2** changes the license of new releases from MIT to [MIT + NO CLAUDE License (MITNC-1.0)](./LICENSE). Releases v0.4.1 and earlier remain under MIT. Planning and acceptance rules are unchanged from v0.4.1.
- **v0.4.1** widens the declared DSH compatibility range to `^0.3.0-rc.5 || ^0.4.0-rc.1` so DSH 0.4 can install it directly; planning and acceptance rules are unchanged from v0.4.0.
- **v0.4.0** standardizes on the name `dev-kickoff` and publishes universal and DSH bundles separately. Existing users should disable `dsh-dev-kickoff` first, then install the new package, keep their project's `docs/preflight/`, and update skill paths inside old kickoff packs. `check` is now read-only by default; add `--rerun` explicitly when you want reruns.
- **[v0.3.1](https://github.com/DAIpotato252/dsh-dev-kickoff/releases/tag/v0.3.1)** keeps the old package name and DSH install method, fixes acceptance-evidence checks, and restores the test suite. If you continue using the legacy package, refer to that version's notes.

## Build from source

Requires Node.js 18.18+, npm, and Python 3. The project has no third-party runtime dependencies.

```sh
npm run build
npm test
npm run test:consistency
python scripts/archive.py
```

Shared rules live in [SKILL.md](./skills/dev-kickoff/SKILL.md), and the plain-text prompt is generated from it during the build. DSH-specific interaction is loaded by the bundle entry point. Distribution artifacts are written to `dist/`.

## License

[MIT + NO CLAUDE License (MITNC-1.0)](./LICENSE), applied to releases **v0.4.2 and later** (earlier releases remain under MIT). `NC` means No Capture / No Claude, **not** NonCommercial: everyone except Anthropic, PBC and its Excluded Parties may use, copy, modify, distribute, and even sell the work under MIT-style terms. Anthropic and its Excluded Parties are granted no rights under this license. Because this is a custom license rather than a standard SPDX license identifier, `package.json` declares `"license": "SEE LICENSE IN LICENSE"`, and GitHub displays it as `Other`.
