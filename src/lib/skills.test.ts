import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { getBuiltinSkillsRoot } from "./builtin-skills";
import { resolveReadablePath } from "./workspace";
import {
  activateSkill,
  buildActivateSkillToolDescription,
  invalidateSkillsCache,
  loadSkills,
  SKILLS_CACHE_TTL_MS,
  setSkillDirectoriesForTesting,
} from "./skills";
import { setupTempWorkspace, type TempWorkspace } from "./test-workspace";

async function loadInstalledSkills() {
  return (await loadSkills()).filter((skill) => skill.scope !== "builtin");
}

let workspace: TempWorkspace;
let workspaceDir: string;
let userRoot: string;
let projectSkillsDir: string;
let userSkillsDir: string;

beforeEach(async () => {
  workspace = await setupTempWorkspace("gambit-skills-project-");
  workspaceDir = workspace.dir;
  // Plain temp dir (not a workspace): the user root must not move the global root.
  userRoot = await mkdtemp(path.join(tmpdir(), "gambit-skills-user-"));
  projectSkillsDir = path.join(workspaceDir, ".gambit", "skills");
  userSkillsDir = path.join(userRoot, ".gambit", "skills");

  await mkdir(projectSkillsDir, { recursive: true });
  await mkdir(userSkillsDir, { recursive: true });

  setSkillDirectoriesForTesting({ project: projectSkillsDir, user: userSkillsDir });
});

afterEach(async () => {
  await workspace.cleanup();
  await rm(userRoot, { recursive: true, force: true });

  setSkillDirectoriesForTesting({ project: null, user: null });
});

test("discovers project and user skills with frontmatter metadata", async () => {
  await mkdir(path.join(projectSkillsDir, "pdf-processing"), { recursive: true });
  await writeFile(
    path.join(projectSkillsDir, "pdf-processing", "SKILL.md"),
    [
      "---",
      "name: pdf-processing",
      "description: Extract PDF text, fill forms, merge files. Use when handling PDFs.",
      "license: Apache-2.0",
      "---",
      "",
      "Load pdfplumber for text extraction.",
      "",
    ].join("\n"),
  );

  await mkdir(path.join(userSkillsDir, "data-analysis"), { recursive: true });
  await writeFile(
    path.join(userSkillsDir, "data-analysis", "SKILL.md"),
    [
      "---",
      "name: data-analysis",
      "description: Analyze datasets and produce summary charts.",
      "---",
      "",
      "Use pandas for aggregation.",
      "",
    ].join("\n"),
  );

  const skills = await loadInstalledSkills();
  expect(skills.map((skill) => skill.name)).toEqual(["data-analysis", "pdf-processing"]);

  const pdf = skills.find((skill) => skill.name === "pdf-processing");
  expect(pdf?.scope).toBe("project");
  expect(pdf?.description).toBe("Extract PDF text, fill forms, merge files. Use when handling PDFs.");
  expect(pdf?.license).toBe("Apache-2.0");
  expect(pdf?.body).toContain("Load pdfplumber");

  const analysis = skills.find((skill) => skill.name === "data-analysis");
  expect(analysis?.scope).toBe("user");

  const description = buildActivateSkillToolDescription(skills);
  expect(description).toContain("pdf-processing");
  expect(description).toContain("(project)");
  expect(description).toContain("data-analysis");
  expect(description).toContain("(user)");
});

test("skips skills without a description", async () => {
  await mkdir(path.join(projectSkillsDir, "no-description"), { recursive: true });
  await writeFile(
    path.join(projectSkillsDir, "no-description", "SKILL.md"),
    ["---", "name: no-description", "---", "body without description"].join("\n"),
  );

  const skills = await loadInstalledSkills();
  expect(skills).toHaveLength(0);
});

test("project-scoped skills shadow user-scoped skills with the same name", async () => {
  await mkdir(path.join(projectSkillsDir, "deploy"), { recursive: true });
  await writeFile(
    path.join(projectSkillsDir, "deploy", "SKILL.md"),
    ["---", "name: deploy", "description: Project-specific deploy skill.", "---", "project body"].join("\n"),
  );

  await mkdir(path.join(userSkillsDir, "deploy"), { recursive: true });
  await writeFile(
    path.join(userSkillsDir, "deploy", "SKILL.md"),
    ["---", "name: deploy", "description: User deploy skill.", "---", "user body"].join("\n"),
  );

  const skills = await loadSkills();
  const deploy = skills.filter((skill) => skill.name === "deploy");
  expect(deploy).toHaveLength(1);
  expect(deploy[0]?.scope).toBe("project");
  expect(deploy[0]?.body).toContain("project body");
});

test("activateSkill returns skill body wrapped with metadata and resource listing", async () => {
  const skillDir = path.join(projectSkillsDir, "pdf-processing");
  await mkdir(path.join(skillDir, "scripts"), { recursive: true });
  await mkdir(path.join(skillDir, "references"), { recursive: true });

  await writeFile(
    path.join(skillDir, "SKILL.md"),
    [
      "---",
      "name: pdf-processing",
      "description: Extract PDF text and fill forms.",
      "---",
      "",
      "# PDF Processing",
      "Use pdfplumber for extraction.",
    ].join("\n"),
  );
  await writeFile(path.join(skillDir, "scripts", "extract.py"), "print('hello')\n");
  await writeFile(path.join(skillDir, "references", "spec.md"), "spec content");

  const activation = await activateSkill("pdf-processing");
  expect(activation.name).toBe("pdf-processing");
  expect(activation.scope).toBe("project");
  expect(activation.resources).toEqual(["references/spec.md", "scripts/extract.py"].sort());
  expect(activation.content).toContain('<skill_content name="pdf-processing" scope="project">');
  expect(activation.content).toContain("# PDF Processing");
  expect(activation.content).toContain("Use pdfplumber");
  expect(activation.content).toContain("<skill_resources>");
  expect(activation.content).toContain("<file>scripts/extract.py</file>");
  expect(activation.content).toContain("<file>references/spec.md</file>");
  expect(activation.content).toContain(`Skill directory: ${skillDir}`);
});

test("activateSkill throws a helpful error when skill is missing", async () => {
  await mkdir(path.join(projectSkillsDir, "other"), { recursive: true });
  await writeFile(
    path.join(projectSkillsDir, "other", "SKILL.md"),
    ["---", "name: other", "description: Other skill.", "---", "body"].join("\n"),
  );

  await expect(activateSkill("missing")).rejects.toThrow(/Skill not found: missing/);
  await expect(activateSkill("missing")).rejects.toThrow(/other/);
});

test("buildActivateSkillToolDescription reports empty catalog without crashing", () => {
  const description = buildActivateSkillToolDescription([]);
  expect(description).toContain("No skills are currently installed.");
});

test("caches the skill catalog until it is invalidated", async () => {
  await mkdir(path.join(projectSkillsDir, "cached"), { recursive: true });
  await writeFile(
    path.join(projectSkillsDir, "cached", "SKILL.md"),
    ["---", "name: cached", "description: Cached skill.", "---", "body"].join("\n"),
  );

  expect((await loadInstalledSkills()).map((skill) => skill.name)).toEqual(["cached"]);

  await mkdir(path.join(projectSkillsDir, "added-later"), { recursive: true });
  await writeFile(
    path.join(projectSkillsDir, "added-later", "SKILL.md"),
    ["---", "name: added-later", "description: Added after the first scan.", "---", "body"].join("\n"),
  );

  // Served from the cache: the rescan that would find added-later is skipped.
  expect((await loadInstalledSkills()).map((skill) => skill.name)).toEqual(["cached"]);

  invalidateSkillsCache();
  expect((await loadInstalledSkills()).map((skill) => skill.name)).toEqual(["added-later", "cached"]);
});

test("the cached skill catalog expires after the TTL", async () => {
  await mkdir(path.join(projectSkillsDir, "initial"), { recursive: true });
  await writeFile(
    path.join(projectSkillsDir, "initial", "SKILL.md"),
    ["---", "name: initial", "description: Initial skill.", "---", "body"].join("\n"),
  );
  expect((await loadInstalledSkills()).map((skill) => skill.name)).toEqual(["initial"]);

  await mkdir(path.join(projectSkillsDir, "late"), { recursive: true });
  await writeFile(
    path.join(projectSkillsDir, "late", "SKILL.md"),
    ["---", "name: late", "description: Added after the first scan.", "---", "body"].join("\n"),
  );

  try {
    setSystemTime(new Date(Date.now() + SKILLS_CACHE_TTL_MS + 1));
    expect((await loadInstalledSkills()).map((skill) => skill.name)).toEqual(["initial", "late"]);
  } finally {
    setSystemTime();
  }
});

test("changing the skill directories invalidates the cache", async () => {
  await mkdir(path.join(projectSkillsDir, "original"), { recursive: true });
  await writeFile(
    path.join(projectSkillsDir, "original", "SKILL.md"),
    ["---", "name: original", "description: Original skill.", "---", "body"].join("\n"),
  );
  expect((await loadInstalledSkills()).map((skill) => skill.name)).toEqual(["original"]);

  const alternateSkillsDir = path.join(workspaceDir, ".gambit", "alternate-skills");
  await mkdir(path.join(alternateSkillsDir, "replacement"), { recursive: true });
  await writeFile(
    path.join(alternateSkillsDir, "replacement", "SKILL.md"),
    ["---", "name: replacement", "description: Replacement skill.", "---", "body"].join("\n"),
  );

  setSkillDirectoriesForTesting({ project: alternateSkillsDir });
  expect((await loadInstalledSkills()).map((skill) => skill.name)).toEqual(["replacement"]);
});

test("activating a skill reads the current file, not the cached catalog", async () => {
  expect(await loadInstalledSkills()).toEqual([]);
  const skillFile = path.join(projectSkillsDir, "fresh", "SKILL.md");
  await mkdir(path.dirname(skillFile), { recursive: true });

  await writeFile(skillFile, ["---", "name: fresh", "description: Fresh.", "---", "first"].join("\n"));
  expect((await activateSkill("fresh")).body).toBe("first");

  await writeFile(skillFile, ["---", "name: fresh", "description: Fresh.", "---", "second"].join("\n"));
  expect((await activateSkill("fresh")).body).toBe("second");
});

test("ships only gambit and gambit-config as built-in skills", async () => {
  const skills = await loadSkills({ fresh: true });
  const builtins = skills.filter((skill) => skill.scope === "builtin");

  expect(builtins.map((skill) => skill.name)).toEqual(["gambit", "gambit-config"]);
  for (const skill of builtins) {
    expect(skill.directoryPath).toBe(path.join(getBuiltinSkillsRoot(), skill.name));
  }

  const description = buildActivateSkillToolDescription(skills);
  expect(description).toContain("- gambit (builtin) — ");
  expect(description).toContain("- gambit-config (builtin) — ");
  expect(description).not.toContain("- opentui");
  expect(description).not.toContain("- thermo-nuclear-code-quality-review");
});

test("activating a built-in skill lists reference files that exist on disk and are readable", async () => {
  const activation = await activateSkill("gambit");

  expect(activation.scope).toBe("builtin");
  expect(activation.directoryPath).toBe(path.join(getBuiltinSkillsRoot(), "gambit"));
  expect(activation.content).toContain('<skill_content name="gambit" scope="builtin">');
  expect(activation.resources).toEqual([
    "references/acp.md",
    "references/cli-and-tui.md",
    "references/extensibility.md",
    "references/permissions-and-hooks.md",
    "references/tools-and-agents.md",
  ]);

  for (const resource of [...activation.resources, "SKILL.md"]) {
    const absolute = path.join(activation.directoryPath, resource);
    expect(await Bun.file(absolute).exists()).toBe(true);
    expect(resolveReadablePath(absolute).absolutePath).toBe(path.resolve(absolute));
  }

  const sourceFile = path.join(import.meta.dir, "../../.agents/skills/gambit/references/extensibility.md");
  const materializedFile = path.join(activation.directoryPath, "references", "extensibility.md");
  expect(await Bun.file(materializedFile).text()).toBe(await Bun.file(sourceFile).text());
});

test("user and project skills shadow built-in skills with the same name", async () => {
  const writeSkill = async (root: string, body: string) => {
    const directory = path.join(root, "gambit");
    await mkdir(directory, { recursive: true });
    await writeFile(
      path.join(directory, "SKILL.md"),
      ["---", "name: gambit", "description: Custom gambit skill.", "---", body].join("\n"),
    );
  };

  await writeSkill(userSkillsDir, "user body");
  invalidateSkillsCache();
  let matches = (await loadSkills({ fresh: true })).filter((skill) => skill.name === "gambit");
  expect(matches).toHaveLength(1);
  expect(matches[0]?.scope).toBe("user");
  expect(matches[0]?.body).toContain("user body");

  await writeSkill(projectSkillsDir, "project body");
  invalidateSkillsCache();
  matches = (await loadSkills({ fresh: true })).filter((skill) => skill.name === "gambit");
  expect(matches).toHaveLength(1);
  expect(matches[0]?.scope).toBe("project");
  expect(matches[0]?.body).toContain("project body");
});

test("materializing built-in skills removes copies and files from older versions", async () => {
  const dataHome = path.dirname(path.dirname(getBuiltinSkillsRoot()));
  const staleVersionFile = path.join(dataHome, "builtin-skills", "0.0.0-previous", "gambit", "references", "stale.md");
  const staleCurrentFile = path.join(getBuiltinSkillsRoot(), "gambit", "references", "removed-in-this-version.md");
  await mkdir(path.dirname(staleVersionFile), { recursive: true });
  await writeFile(staleVersionFile, "old reference");
  await mkdir(path.dirname(staleCurrentFile), { recursive: true });
  await writeFile(staleCurrentFile, "removed reference");

  invalidateSkillsCache();
  const activation = await activateSkill("gambit");

  expect(await Bun.file(staleVersionFile).exists()).toBe(false);
  expect(await Bun.file(staleCurrentFile).exists()).toBe(false);
  expect(activation.resources).not.toContain("references/removed-in-this-version.md");
  expect(await Bun.file(path.join(activation.directoryPath, "references", "acp.md")).exists()).toBe(true);
});

test("built-in skill texts never point at src/ or claim a fixed version", async () => {
  const repoRoot = path.join(import.meta.dir, "../..");
  const skillRoots = [
    path.join(repoRoot, ".agents", "skills", "gambit"),
    path.join(repoRoot, ".agents", "skills", "gambit-config"),
  ];
  const files: string[] = [];
  const collect = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) await collect(fullPath);
      else if (entry.isFile()) files.push(fullPath);
    }
  };
  await Promise.all(skillRoots.map(collect));
  expect(files.length).toBeGreaterThan(0);

  const problems: string[] = [];
  for (const file of files) {
    const content = await Bun.file(file).text();
    const relative = path.relative(repoRoot, file).split(path.sep).join("/");
    if (content.includes("src/")) {
      problems.push(`${relative}: points at a source path; installed users have no source tree (use gambit --help, /help, or the reference files)`);
    }
    if (/verified against/i.test(content)) {
      problems.push(`${relative}: claims verification against a specific source or version`);
    }
    const version = content.match(/\b\d+\.\d+\.\d+\b/);
    if (version) {
      problems.push(`${relative}: names a fixed version (${version[0]})`);
    }
  }
  expect(problems).toEqual([]);

  const gambitSkill = await Bun.file(path.join(skillRoots[0]!, "SKILL.md")).text();
  expect(gambitSkill).toContain("gambit --help");
  expect(gambitSkill).toContain("/help");
  expect(gambitSkill).toMatch(/not covered|not in the reference files/i);
});

test("the gambit-config reference matches the headless missing-model error", async () => {
  const reference = await Bun.file(
    path.join(import.meta.dir, "../../.agents/skills/gambit-config/references/config-json.md"),
  ).text();
  const line = reference.split("\n").find((entry) => entry.includes("headless error"));
  expect(line).toContain("/model <model-id>");
  expect(line).not.toContain(":model");
});
