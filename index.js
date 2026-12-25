import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Cordis plugin name. */
export const name = 'dev-kickoff'

/** Required host service: skill registry. */
export const inject = ['skills']

const PROVIDER_NAME = 'dev-kickoff'
const BUNDLED_SKILL_RANK = 600
const SKILL_DIR = fileURLToPath(new URL('./skills/dev-kickoff/', import.meta.url)).replace(/[\\/]+$/, '')
const SKILL_PATH = join(SKILL_DIR, 'SKILL.md')
const SKILL_BODY_URL = new URL('./skills/dev-kickoff/SKILL.md', import.meta.url)
const RESOURCE_BASE = { kind: 'directory', path: SKILL_DIR }
const DSH_GUIDANCE = '## DSH 交互\n\n常规提问直接用文字。用户在补缺时明确说不知道或要求建议，且 `ask_user_question` 可用时，才对卡住的项弹卡片。标明推荐理由，允许补充或跳过，返回结果先整理再确认。没有该工具时继续用文字。'

function unquote(value) {
  const trimmed = value.trim()
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function loadSkillDefinition() {
  const raw = readFileSync(SKILL_PATH, 'utf8')
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw)
  if (!match) throw new Error('dev-kickoff: SKILL.md YAML frontmatter not found')
  const frontmatter = match[1]
  const nameMatch = /^name:\s*(.+?)\s*$/m.exec(frontmatter)
  const descMatch = /^description:\s*(.+?)\s*$/m.exec(frontmatter)
  if (!nameMatch || !descMatch) {
    throw new Error('dev-kickoff: SKILL.md frontmatter must define name and description')
  }
  return {
    name: unquote(nameMatch[1]),
    description: unquote(descMatch[1]),
    content: raw.slice(match[0].length).trim() + '\n\n' + DSH_GUIDANCE,
  }
}

const skill = loadSkillDefinition()

const CANDIDATE = {
  name: skill.name,
  description: skill.description,
  invocation: { modelInvocable: true, userInvocable: true },
  provider: PROVIDER_NAME,
  source: 'bundled',
  resourceBase: RESOURCE_BASE,
  rank: BUNDLED_SKILL_RANK,
  locator: SKILL_BODY_URL,
}

const provider = {
  name: PROVIDER_NAME,
  list: () => Promise.resolve([CANDIDATE]),
  async get() {
    return {
      name: skill.name,
      description: skill.description,
      invocation: { modelInvocable: true, userInvocable: true },
      provider: PROVIDER_NAME,
      source: 'bundled',
      resourceBase: RESOURCE_BASE,
      content: skill.content,
    }
  },
}

/** Register the bundled dev-kickoff skill provider on ctx.skills. */
export function apply(ctx) {
  ctx.skills.registerProvider(() => provider)
}
