import { mkdir, readdir, rm, rmdir } from "node:fs/promises";
import path from "node:path";

import gambitConfigAgents from "../../.agents/skills/gambit-config/references/agents.md" with { type: "text" };
import gambitConfigCommandsAndSkills from "../../.agents/skills/gambit-config/references/commands-and-skills.md" with { type: "text" };
import gambitConfigConfigJson from "../../.agents/skills/gambit-config/references/config-json.md" with { type: "text" };
import gambitConfigDataPaths from "../../.agents/skills/gambit-config/references/data-paths.md" with { type: "text" };
import gambitConfigHooks from "../../.agents/skills/gambit-config/references/hooks.md" with { type: "text" };
import gambitConfigMcp from "../../.agents/skills/gambit-config/references/mcp.md" with { type: "text" };
import gambitConfigMemory from "../../.agents/skills/gambit-config/references/memory.md" with { type: "text" };
import gambitConfigPermissionsAndTrust from "../../.agents/skills/gambit-config/references/permissions-and-trust.md" with { type: "text" };
import gambitConfigSkill from "../../.agents/skills/gambit-config/SKILL.md" with { type: "text" };
import gambitAcp from "../../.agents/skills/gambit/references/acp.md" with { type: "text" };
import gambitCliAndTui from "../../.agents/skills/gambit/references/cli-and-tui.md" with { type: "text" };
import gambitExtensibility from "../../.agents/skills/gambit/references/extensibility.md" with { type: "text" };
import gambitPermissionsAndHooks from "../../.agents/skills/gambit/references/permissions-and-hooks.md" with { type: "text" };
import gambitToolsAndAgents from "../../.agents/skills/gambit/references/tools-and-agents.md" with { type: "text" };
import gambitSkill from "../../.agents/skills/gambit/SKILL.md" with { type: "text" };

import { appVersion } from "../app/version";
import { getUserGambitDirectory } from "../session/user-data-paths";

export interface BuiltinSkillSource {
  /** Skill directory name, also the frontmatter name. */
  name: string;
  /** Files under the skill directory, keyed by POSIX relative path. */
  files: Readonly<Record<string, string>>;
}

/**
 * Skills embedded in the binary and available in every folder. The texts live
 * only in `.agents/skills/`; the text loader inlines them at build time.
 */
export const builtinSkillSources: readonly BuiltinSkillSource[] = [
  {
    name: "gambit",
    files: {
      "SKILL.md": gambitSkill,
      "references/acp.md": gambitAcp,
      "references/cli-and-tui.md": gambitCliAndTui,
      "references/extensibility.md": gambitExtensibility,
      "references/permissions-and-hooks.md": gambitPermissionsAndHooks,
      "references/tools-and-agents.md": gambitToolsAndAgents,
    },
  },
  {
    name: "gambit-config",
    files: {
      "SKILL.md": gambitConfigSkill,
      "references/agents.md": gambitConfigAgents,
      "references/commands-and-skills.md": gambitConfigCommandsAndSkills,
      "references/config-json.md": gambitConfigConfigJson,
      "references/data-paths.md": gambitConfigDataPaths,
      "references/hooks.md": gambitConfigHooks,
      "references/mcp.md": gambitConfigMcp,
      "references/memory.md": gambitConfigMemory,
      "references/permissions-and-trust.md": gambitConfigPermissionsAndTrust,
    },
  },
];

function getBuiltinSkillsBaseDirectory(): string {
  return path.join(getUserGambitDirectory(), "builtin-skills");
}

/** Current-version directory holding the materialized built-in skills. */
export function getBuiltinSkillsRoot(): string {
  return path.join(getBuiltinSkillsBaseDirectory(), appVersion);
}

let pendingMaterialization: { root: string; promise: Promise<void> } | null = null;

/**
 * Write the embedded built-in skills to disk under the user data directory so
 * referenced files have real paths for the `read` tool, and remove copies
 * materialized for other versions. Safe to call repeatedly.
 */
export async function ensureBuiltinSkillsMaterialized(): Promise<void> {
  const root = getBuiltinSkillsRoot();
  if (pendingMaterialization?.root === root) {
    return pendingMaterialization.promise;
  }

  const promise = materializeBuiltinSkills(root);
  pendingMaterialization = { root, promise };
  try {
    await promise;
  } finally {
    if (pendingMaterialization?.promise === promise) {
      pendingMaterialization = null;
    }
  }
}

async function materializeBuiltinSkills(root: string): Promise<void> {
  await mkdir(root, { recursive: true });

  await Promise.all(
    builtinSkillSources.map(async (source) => {
      const directory = path.join(root, source.name);
      await syncDirectory(directory, source.files);
    }),
  );

  await removeOtherVersionDirectories(path.dirname(root), path.basename(root));
}

async function syncDirectory(directory: string, files: Readonly<Record<string, string>>): Promise<void> {
  await mkdir(directory, { recursive: true });

  await Promise.all(
    Object.entries(files).map(async ([relativePath, content]) => {
      const target = path.join(directory, ...relativePath.split("/"));
      await mkdir(path.dirname(target), { recursive: true });
      const file = Bun.file(target);
      if ((await file.exists()) && (await file.text()) === content) {
        return;
      }
      await Bun.write(target, content);
    }),
  );

  await removeUnexpectedEntries(directory, "", new Set(Object.keys(files)));
}

async function removeUnexpectedEntries(
  directory: string,
  relativeDirectory: string,
  expectedFiles: ReadonlySet<string>,
): Promise<void> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const relativePath = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await removeUnexpectedEntries(fullPath, relativePath, expectedFiles);
      const remaining = await readdir(fullPath).catch(() => []);
      if (remaining.length === 0) {
        await rmdir(fullPath).catch(() => undefined);
      }
      continue;
    }
    if (!expectedFiles.has(relativePath)) {
      await rm(fullPath, { force: true });
    }
  }
}

async function removeOtherVersionDirectories(baseDirectory: string, currentName: string): Promise<void> {
  const entries = await readdir(baseDirectory, { withFileTypes: true }).catch(() => []);
  await Promise.all(
    entries
      .filter((entry) => entry.name !== currentName)
      .map((entry) => rm(path.join(baseDirectory, entry.name), { recursive: true, force: true })),
  );
}
