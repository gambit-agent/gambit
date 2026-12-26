import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { setupTempWorkspace, type TempWorkspace } from "../lib/test-workspace";
import { createFileTools } from "./builtins/file-tools";
import { getSolePatchTarget } from "./builtins/patch-file";

let workspace: TempWorkspace;
let workspaceDir: string;
let patchTool: (params: { path?: string; patch: string }) => Promise<string>;

beforeAll(async () => {
  workspace = await setupTempWorkspace("gambit-patch-tool-");
  workspaceDir = workspace.dir;
  const toolsModule = await import("./index");
  const agentTools = await toolsModule.createAgentToolMap({ workspaceRoot: workspaceDir, includeMCPTools: false });
  patchTool = async (params) => String(await agentTools.patchFile.execute(params));
});

afterAll(async () => {
  await workspace.cleanup();
});

test("patch tool deletes files when diff targets /dev/null", async () => {
  const relativePath = "example.txt";
  const absolutePath = path.join(workspaceDir, relativePath);
  await writeFile(absolutePath, "line one\nline two\n");

  const deletionDiff = `diff --git a/${relativePath} b/${relativePath}\n` +
    `--- a/${relativePath}\n` +
    "+++ /dev/null\n" +
    "@@ -1,2 +0,0 @@\n" +
    "-line one\n" +
    "-line two\n";

  const result = await patchTool({ path: relativePath, patch: deletionDiff });

  expect(result).toContain(`Deleted ${relativePath} via patch.`);
  expect(await Bun.file(absolutePath).exists()).toBe(false);
});

test("patch tool applies multi-file diff for create and update", async () => {
  const updatePath = "existing.txt";
  const newPath = "new-file.txt";
  await writeFile(path.join(workspaceDir, updatePath), "old line\n");

  const multiDiff = `diff --git a/${updatePath} b/${updatePath}\n` +
    `--- a/${updatePath}\n` +
    `+++ b/${updatePath}\n` +
    "@@ -1 +1 @@\n" +
    "-old line\n" +
    "+new line\n" +
    `diff --git a/${newPath} b/${newPath}\n` +
    "new file mode 100644\n" +
    "--- /dev/null\n" +
    `+++ b/${newPath}\n` +
    "@@ -0,0 +1 @@\n" +
    "+hello world\n";

  const result = await patchTool({ patch: multiDiff });

  expect(result.split("\n")).toEqual(
    expect.arrayContaining([
      `Updated ${updatePath} via patch.`,
      `Created ${newPath} via patch.`,
    ]),
  );

  expect(await Bun.file(path.join(workspaceDir, updatePath)).text()).toBe("new line\n");
  expect(await Bun.file(path.join(workspaceDir, newPath)).text()).toBe("hello world");
});

test("patch tool handles rename within diff", async () => {
  const oldRelative = "old-name.txt";
  const newRelative = "renamed/name.txt";
  await writeFile(path.join(workspaceDir, oldRelative), "alpha\nbeta\n");

  const renameDiff = `diff --git a/${oldRelative} b/${newRelative}\n` +
    `similarity index 100%\n` +
    `rename from ${oldRelative}\n` +
    `rename to ${newRelative}\n` +
    `--- a/${oldRelative}\n` +
    `+++ b/${newRelative}\n` +
    "@@ -1,2 +1,2 @@\n" +
    "-alpha\n" +
    "+alpha-renamed\n" +
    " beta\n";

  const result = await patchTool({ patch: renameDiff });

  expect(result).toContain(`Moved ${oldRelative} -> ${newRelative} via patch.`);
  expect(await Bun.file(path.join(workspaceDir, oldRelative)).exists()).toBe(false);
  expect(await Bun.file(path.join(workspaceDir, newRelative)).text()).toBe("alpha-renamed\nbeta\n");
});

test("patch tool creates file from empty base", async () => {
  const newPath = "from-empty.txt";
  const diff = `diff --git a/${newPath} b/${newPath}\n` +
    "new file mode 100644\n" +
    "--- /dev/null\n" +
    `+++ b/${newPath}\n` +
    "@@ -0,0 +1,2 @@\n" +
    "+first line\n" +
    "+second line\n";

  const result = await patchTool({ patch: diff });

  expect(result).toContain(`Created ${newPath} via patch.`);
  expect(await Bun.file(path.join(workspaceDir, newPath)).text()).toBe("first line\nsecond line");
});

test("patch tool accepts leftover Begin/End Patch markers around a unified diff", async () => {
  const relativePath = "markers.txt";
  const absolutePath = path.join(workspaceDir, relativePath);
  await writeFile(absolutePath, "old\n");

  const diff = [
    "*** Begin Patch",
    `diff --git a/${relativePath} b/${relativePath}`,
    `--- a/${relativePath}`,
    `+++ b/${relativePath}`,
    "@@ -1 +1 @@",
    "-old",
    "+new",
    "*** End Patch",
  ].join("\n");

  const result = await patchTool({ path: relativePath, patch: diff });

  expect(result).toContain(`Updated ${relativePath} via patch.`);
  expect(await Bun.file(absolutePath).text()).toBe("new\n");
});

test("patch tool keeps a context line that looks like a patch marker", async () => {
  const relativePath = "marker-context.txt";
  const absolutePath = path.join(workspaceDir, relativePath);
  await writeFile(absolutePath, "intro\n*** End Patch\nold\n");

  const diff = [
    `diff --git a/${relativePath} b/${relativePath}`,
    `--- a/${relativePath}`,
    `+++ b/${relativePath}`,
    "@@ -1,3 +1,3 @@",
    " intro",
    " *** End Patch",
    "-old",
    "+new",
  ].join("\n");

  const result = await patchTool({ path: relativePath, patch: diff });

  expect(result).toContain(`Updated ${relativePath} via patch.`);
  expect(await Bun.file(absolutePath).text()).toBe("intro\n*** End Patch\nnew\n");
});

test("a context line that looks like an apply_patch file operation is not refused", async () => {
  const relativePath = "update-context.txt";
  const absolutePath = path.join(workspaceDir, relativePath);
  await writeFile(absolutePath, "intro\n*** Update File: x\nold\n");

  const diff = [
    `diff --git a/${relativePath} b/${relativePath}`,
    `--- a/${relativePath}`,
    `+++ b/${relativePath}`,
    "@@ -1,3 +1,3 @@",
    " intro",
    " *** Update File: x",
    "-old",
    "+new",
  ].join("\n");

  const result = await patchTool({ path: relativePath, patch: diff });

  expect(result).toContain(`Updated ${relativePath} via patch.`);
  expect(await Bun.file(absolutePath).text()).toBe("intro\n*** Update File: x\nnew\n");
});

test("patch tool still refuses broken lines and real apply_patch file operations", async () => {
  const relativePath = "broken.txt";
  const absolutePath = path.join(workspaceDir, relativePath);
  await writeFile(absolutePath, "old\n");

  const broken = `--- a/${relativePath}\n+++ b/${relativePath}\n@@ -1 +1 @@\n-old\n+new\n*** Not A Marker\n`;
  await expect(patchTool({ path: relativePath, patch: broken })).rejects.toThrow("Unsupported patch line");

  const applyPatch = `*** Begin Patch\n*** Update File: ${relativePath}\n@@ -1 +1 @@\n-old\n+new\n*** End Patch`;
  await expect(patchTool({ patch: applyPatch })).rejects.toThrow("apply_patch formatted patches are not supported");
  expect(await Bun.file(absolutePath).text()).toBe("old\n");
});

test("patch tool tolerates trailing whitespace differences in context", async () => {
  const relativePath = "trailing.txt";
  const absolutePath = path.join(workspaceDir, relativePath);
  await writeFile(absolutePath, "keep me\nchange me\n");

  const diff = `diff --git a/${relativePath} b/${relativePath}\n` +
    `--- a/${relativePath}\n` +
    `+++ b/${relativePath}\n` +
    "@@ -1,2 +1,2 @@\n" +
    " keep me \n" +
    "-change me\n" +
    "+changed\n";

  const result = await patchTool({ path: relativePath, patch: diff });

  expect(result).toContain(`Updated ${relativePath} via patch.`);
  expect(await Bun.file(absolutePath).text()).toBe("keep me\nchanged\n");
});

test("patch tool tolerates hunk offset forward by a few lines", async () => {
  const relativePath = "offset-forward.txt";
  const absolutePath = path.join(workspaceDir, relativePath);
  await writeFile(absolutePath, "a\nb\nc\nd\ne\n");

  // Hunk header claims start at line 4, but context actually starts at line 2.
  const diff = `diff --git a/${relativePath} b/${relativePath}\n` +
    `--- a/${relativePath}\n` +
    `+++ b/${relativePath}\n` +
    "@@ -4,3 +4,3 @@\n" +
    " b\n" +
    "-c\n" +
    "+C\n" +
    " d\n";

  const result = await patchTool({ path: relativePath, patch: diff });

  expect(result).toContain(`Updated ${relativePath} via patch.`);
  expect(await Bun.file(absolutePath).text()).toBe("a\nb\nC\nd\ne\n");
});

test("patch tool tolerates hunk offset backward by a few lines", async () => {
  const relativePath = "offset-backward.txt";
  const absolutePath = path.join(workspaceDir, relativePath);
  await writeFile(absolutePath, "a\nb\nc\nd\ne\n");

  // Hunk header claims start at line 1, but context actually starts at line 2.
  const diff = `diff --git a/${relativePath} b/${relativePath}\n` +
    `--- a/${relativePath}\n` +
    `+++ b/${relativePath}\n` +
    "@@ -1,3 +1,3 @@\n" +
    " b\n" +
    "-c\n" +
    "+C\n" +
    " d\n";

  const result = await patchTool({ path: relativePath, patch: diff });

  expect(result).toContain(`Updated ${relativePath} via patch.`);
  expect(await Bun.file(absolutePath).text()).toBe("a\nb\nC\nd\ne\n");
});

function updateDiff(file: string, from: string, to: string): string {
  return `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n-${from}\n+${to}\n`;
}

test("a multi-file patch with one bad hunk changes nothing", async () => {
  await writeFile(path.join(workspaceDir, "good.txt"), "one\n");
  await writeFile(path.join(workspaceDir, "bad.txt"), "actual\n");

  const patch = updateDiff("good.txt", "one", "two") + updateDiff("bad.txt", "expected", "new");
  await expect(patchTool({ patch })).rejects.toThrow("Context mismatch");

  expect(await Bun.file(path.join(workspaceDir, "good.txt")).text()).toBe("one\n");
});

test("a failed write rolls back the files already written", async () => {
  await writeFile(path.join(workspaceDir, "first.txt"), "one\n");
  // A file where the patch needs a directory makes the second write fail.
  await writeFile(path.join(workspaceDir, "blocker"), "not a directory");

  const patch = updateDiff("first.txt", "one", "two") +
    "diff --git a/blocker/new.txt b/blocker/new.txt\n--- /dev/null\n+++ b/blocker/new.txt\n@@ -0,0 +1 @@\n+x\n";
  await expect(patchTool({ patch })).rejects.toThrow("No files were changed.");

  expect(await Bun.file(path.join(workspaceDir, "first.txt")).text()).toBe("one\n");
});

test("moving onto an existing file is refused, but changing only case works", async () => {
  const dir = path.join(workspaceDir, "moves");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "a.txt"), "alpha\n");
  await writeFile(path.join(dir, "b.txt"), "keep\n");
  const move = (to: string) => `diff --git a/moves/a.txt b/moves/${to}\n--- a/moves/a.txt\n+++ b/moves/${to}\n@@ -1 +1 @@\n-alpha\n+beta\n`;

  await expect(patchTool({ patch: move("b.txt") })).rejects.toThrow("already exists");
  expect(await Bun.file(path.join(dir, "b.txt")).text()).toBe("keep\n");

  await patchTool({ patch: move("A.txt") });
  expect((await readdir(dir)).sort()).toEqual(["A.txt", "b.txt"]);
  expect(await Bun.file(path.join(dir, "A.txt")).text()).toBe("beta\n");
});

test("the approval prompt names every file a patch touches", async () => {
  const tool = createFileTools().find((definition) => definition.id === "patchFile")!;
  const patch = updateDiff("one.txt", "a", "b") + updateDiff("two.txt", "a", "b");
  const request = await tool.getPermissionRequest!({ patch });

  expect(request?.subject).toBe("Apply patch: one.txt, two.txt");
  expect(request?.metadata?.paths).toEqual(["one.txt", "two.txt"]);
});

test("only a patch confined to one file can count as a plan-file write", () => {
  expect(getSolePatchTarget(updateDiff("plan.md", "a", "b"))).toBe(path.join(workspaceDir, "plan.md"));
  const rename = "--- a/src/app.ts\n+++ b/plan.md\n@@ -1 +1 @@\n-a\n+b\n";
  expect(getSolePatchTarget(rename, "plan.md")).toBeNull();
});
