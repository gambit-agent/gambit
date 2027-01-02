"""What is done for each picture of the guides. The key is the name of the file in docs/images.

size     columns and rows of the terminal
steps    see Terminal.play
args     of Gambit
config   settings besides the theme
files    besides the small shop that every scene works in, by their path from the home folder
before   prompts of earlier conversations
crop     None for the whole screen, "panel" for the dialog around the last text that was waited for,
         or (first, last): the rows from one text to the other, with so many `above` and `below`, and `cols` wide at most
home     the home folder, where the picture shows its path
sky      True where the start screen shows, whose stars are never the same
"""
import json

MEMBERS = "Give members a 10% discount\r"
DONE = "@Both tests pass"
DIFF, AGENTS, TOOLS = "\x07", "\x02", "\x0f"

THEMES = "gambit-dark gambit-light github-dark github-light dracula one-dark monokai-pro solarized-dark solarized-light nord tokyo-night gruvbox-dark catppuccin-mocha dark-blood".split()

PLUGIN = """plugin.theme {
  name = "Deep Sea",
  base = "nord",
  colors = { background = "#04141c", panel = "#0a2530", accent = "#19d3c5", logo = "#19d3c5", code_keyword = "#19d3c5" },
}

plugin.command {
  name = "deploy",
  description = "Deploy to a server",
  run = function()
    local place, version = ask(
      { question = "Where to?", options = { { label = "staging", description = "For tests, reset every night" }, { label = "production", description = "What customers use" } } },
      { question = "Which version?", default = "1.4.0" })
    if not place then return end
    return { show = "Deployed." }
  end,
}
"""
HOOK = {"hooks": {"PreToolUse": [{"matcher": "Bash", "hooks": [{"type": "command", "if": "Bash(git push:*)", "command": "echo Pushing is for people. Leave it at the commit. >&2; exit 2"}]}]}}
CLAUDE = {
    "claude/.claude.json": json.dumps({"mcpServers": {"github": {"type": "http", "url": "https://api.githubcopilot.com/mcp/"}, "notes": {"type": "stdio", "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "~/notes"], "env": {"LOG_LEVEL": "info"}}}}),
    "claude/settings.json": json.dumps({"permissions": {"deny": ["Read(.env)"], "ask": ["Bash(git push:*)"], "allow": ["Bash(npm test:*)"]}, "hooks": {"PostToolUse": [{"matcher": "Edit|Write", "hooks": [{"type": "command", "command": "npx prettier --write ."}]}]}}),
    "claude/commands/release.md": "---\ndescription: Write the release notes\n---\nWrite the release notes for $1.\n",
}
# LANGUAGE_SERVER is the folder where take.py has put typescript-language-server.
TYPESCRIPT = {
    ".gambit/lsp-servers.json": '{"servers": {"typescript": {"command": "node", "args": ["LANGUAGE_SERVER/typescript-language-server/lib/cli.mjs", "--stdio"], "extensions": [".ts"], "initializationOptions": {"tsserver": {"path": "LANGUAGE_SERVER/typescript/lib"}}}}}',
    "shop/tsconfig.json": '{ "compilerOptions": { "strict": true, "skipLibCheck": true, "types": [] }, "include": ["src"] }\n',
    "shop/src/user.ts": 'export type User = { name: string; age: number }\n\nexport function greet(user: User): string {\n  return "Hi " + user.name\n}\n',
}
JOBS = ["Read the parser", "Measure a long line", "Find the slow loop", "Write a failing test", "Fix the loop", "Keep the public API", "Run the whole suite", "Measure it again", "Check long lines", "Check wide characters", "Update the guide", "Add a line to the changelog", "Commit it", "Tell me what changed"]
# Line by line, or it counts as pasted text. "\n" is Ctrl+J, a new line.
LONG = [step for at, job in enumerate(JOBS, 1) for step in (f"{at}. {job}", "\n")][:-1]

SCENES = {
    "conversation": dict(size=(139, 41), steps=[MEMBERS, DONE, 1]),
    "activity": dict(size=(139, 31), steps=["Have three agents look for bugs\r", "@Three agents are", 2, AGENTS, 1.5]),
    "permission": dict(size=(139, 28), args=["--permission-mode", "Normal"], steps=[MEMBERS, "@Permission Required", 0.6]),
    "plan": dict(size=(139, 28), args=["--permission-mode", "Plan"], steps=["Plan how to store orders\r", "@Plan Review", 0.6]),
    "question": dict(size=(139, 29), steps=["How should orders be stored?\r", "@Preview", 0.6]),
    "changes": dict(size=(139, 18), steps=[MEMBERS, DONE, DIFF, 1.5]),
    "changes-side-by-side": dict(size=(139, 18), steps=[MEMBERS, DONE, DIFF, 1, "s", 1]),
    "hook": dict(size=(139, 18), steps=["Push it\r", "@push it yourself", 0.6], files={".gambit/hooks.json": json.dumps(HOOK)}),
    "hidden-key": dict(size=(139, 34), steps=["Let the shop listen on port 4000\r", "@as it was", 1, TOOLS, 1], files={"shop/.env": "STRIPE_API_KEY=" + "sk_live_" + "4fT9xQ2mLr7Bz8Kd1WcV\nPORT=3000\n"}),
    "plugin-dialog": dict(size=(110, 24), steps=["/themes\r", "@Dark Blood", "Deep", 0.5, "\r", 0.8, "/deploy\r", "@Where to", 0.6], files={".gambit/plugins/deploy.lua": PLUGIN}, sky=True),
    "language-server": dict(size=(139, 34), steps=["Say how old the user is when you greet them\r", "@server noticed", 1], files=TYPESCRIPT),
    "model": dict(size=(139, 36), steps=["/model anthropic/claude-sonnet-5.6\r", "@Anthropic · input", 0.6], crop="panel"),
    "resume": dict(size=(139, 30), before=["Give members a 10% discount", "How do I run a single test?", "Why is shipping free from 50 euros?", "Write a commit message"], steps=["/resume\r", "@discount", 0.6], crop="panel"),
    "resume-search": dict(size=(139, 30), before=["Give members a 10% discount", "How do I run a single test?", "Why is shipping free from 50 euros?", "Write a commit message"], steps=["/resume\r", "@discount", "whole cents", "@rounded to whole cents", 0.6], crop="panel"),
    "team": dict(size=(139, 30), steps=["/team add billing: one for the API, one for the page, one who tests both\r", "@One report comes", 2]),
    "mention": dict(size=(139, 30), steps=["Is the rounding right in @ca", 1.5], crop=("@ca", "@ca"), above=5, below=1),
    "connect": dict(size=(139, 41), steps=["/connect\r", "@Bedrock", 0.5], crop="panel"),
    "themes": dict(size=(139, 41), steps=["/themes\r", "@Dark Blood", "@Select theme", 0.6], crop="panel"),
    "settings": dict(size=(139, 46), steps=["/settings\r", "@Look for updates", 0.6, "\x1b[B", 0.5], config={"updateCheck": True, "spendingLimit": 5, "agentModels": {"reviewer": {"model": "anthropic/claude-opus-5.6", "effort": "high"}, "explorer": {"model": "anthropic/claude-haiku-5.5", "effort": "low"}}}, crop="panel"),
    "commands": dict(size=(139, 41), steps=["/", "@Show commands", 0.5], sky=True),
    "long-message": dict(size=(100, 30), steps=LONG + [1] + ["\x1b[A"] * 10 + ["\x1b[B"] * 3 + [0.5], sky=True),
    "side": dict(size=(139, 24), steps=["Give members a 10% discount, slowly\r", "@1 command", 2, "/side why do we round to whole cents?\r", "@by a cent or two", 1]),
    "recap": dict(size=(139, 37), steps=[MEMBERS, DONE, 1, "/recap\r", "@Nothing is committed", 1]),
    "context": dict(size=(139, 90), steps=[MEMBERS, DONE, 1, "/context\r", "@Sizes are estimates", 1], crop=("Context ", "Free"), cols=99),
    "cost": dict(size=(139, 45), steps=[MEMBERS, DONE, 1, "/cost\r", "@No spending limit", 1], crop=("This conversation", "No spending limit"), below=1, cols=99),
    "auto-review": dict(size=(139, 35), args=["--permission-mode", "acceptEdits"], config={"autoReview": True}, steps=["Give members a 10% discount and commit it\r", "@try again if", 1]),
    "terminal": dict(size=(111, 90), steps=["Use the debugger: what is sum in total() when the test runs?\r", "@addition is right", 1, TOOLS, 1], crop=("Typed sb(", "addition is right"), below=1),
    "import": dict(size=(139, 36), steps=["/import setup\r", "@Take these items", 0.5], files=CLAUDE, home="/tmp/ana"),
    "trust": dict(size=(100, 26), steps=["@Do you trust", 0.5], trusted=False, crop="panel", home="/tmp/ana"),
}
for theme in THEMES:
    SCENES[f"theme-{theme}"] = dict(size=(130, 37), theme=theme, steps=[MEMBERS, DONE, 1])

# These show something that a scripted model cannot make. Take them by hand when what they show has changed.
BY_HAND = {
    "sign-in": "a code that OpenAI has given out",
    "mcp-login": "a page in the browser",
    "trace": "the page of gambit trace in the browser, for a recorded conversation",
    "update": "a release that is newer than the newest one",
    "review": "agents that look for a problem and check it, which takes several models",
    "demo": "the recording at the top of the README, demo.webp",
}
