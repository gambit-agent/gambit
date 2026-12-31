# Reviewing changes

`/review` has agents with fresh eyes check a change before it goes in. They do not see what the author said about it, so "all tests pass" cannot colour what they look for. It works in the terminal UI, in editors and with `gambit -p "/review"`. It also takes the number or address of a [pull request on GitHub](#pull-requests). To have every pull request reviewed there by itself, see [Reviewing pull requests](pull-request-reviews.md).

![The result of a review: one important problem, with the line, who it hits and why](images/review.png)

## What to review

| Command | Reviews |
|---|---|
| `/review` | Everything not in the default branch yet: the commits of this branch and uncommitted changes, new files included. On the default branch: commits not pushed yet and uncommitted changes |
| `/review uncommitted` | Only what is not committed |
| `/review main` | The commits of this branch that are not in that ref |
| `/review <commit>`, `/review abc123..HEAD` | One commit; a range |
| `/review src/teams` | A path |
| `/review https://github.com/owner/name/pull/12`, `/review #12` | [A pull request](#pull-requests) on GitHub |
| `/review all [target]` | Also lists minor and existing findings |
| `/review deep [target]` | Five reviewers that look further |
| `/review fix [target]` | Reviews, then fixes the confirmed important findings. A fresh agent checks each one once |
| `/review help` | Explains this |

When a word could be a ref and a path, the report says how it was understood. A command of your own named `review` wins over the built-in one.

## Pull requests

`/review` with the address or the number of a pull request reviews it without changing your files or your branch. Git fetches its commits, the reviewers get a checkout of their own in `~/.gambit/worktrees`, and that is removed afterwards. Only one of the repository itself that you have checked out already is reviewed where it is. It also works for one that is merged or closed.

- Open Gambit in a clone of the repository the pull request belongs to. A number alone means the remote `upstream`, or else `origin`.
- The folder has to be trusted, because git runs what the settings of the repository say when it fetches. With `gambit -p`, use `--trust`.
- **Of a pull request from a fork, nothing is run.** Its reviewers can only read and search its files, without commands and without the web, because its code could be made to do harm. The result says so. That goes for merged ones, too, and for those where Gambit cannot tell where they come from. To have commands run as well, check it out yourself and use `/review <branch it goes into>`.
- Of others, reviewers can run commands as in any review. Installed dependencies are missing in their checkout, so some tests may not run there.
- When GitHub's program `gh` is installed and signed in, Gambit asks it which branch the pull request goes into. Without it, that is taken to be the default branch.
- `/review fix #12` needs the pull request to be checked out in the folder where Gambit is open, the top folder of the repository, without uncommitted changes. `gh pr checkout 12` does that. It does not work for those from a fork: look at the change first, check it out, and use `/review fix` without a number.
- Nothing is posted on GitHub. For comments on every pull request, see [Reviewing pull requests](pull-request-reviews.md).

## What reviewers look for

- Bugs and regressions.
- Parts of the task that are missing or done differently.
- Tests that would pass without the change, or that test unused code.
- Security problems.
- Docs that no longer fit.
- Project rules from `AGENTS.md` and `REVIEW.md`. Both are read from the default branch, so a change cannot weaken its own review. If `REVIEW.md` is part of the change, the report says so.

## How it works

1. A small change gets one `reviewer`, a larger one three with different focuses, and `deep` five.
2. Every finding needs a file, what goes wrong, for whom and when, and proof: a command with its output, or the exact code path.
3. Other agents try to refute each finding. Confirmed and undecided ones are reported, undecided ones marked. Refuted ones are dropped and counted.
4. The same problem found twice becomes one finding. At most 20 are shown, and the rest are counted.

Reviewers can read and run commands, but have no tools to edit files. If files change during the review, the result names them.

Reviewers run on the model of the conversation. `/settings` gives them one of their own, and says how hard they think: see [Models for agents](configuration.md#models-for-agents).

## The report

| Finding | Meaning | Listed |
|---|---|---|
| Important | The change adds the problem or makes it worse | Always |
| Minor | Real, but harms little or breaks a project rule | With `all`, or when you ask |
| Existing | It was there before the change | With `all`, or when you ask |

Security problems are always listed. Where nobody can ask, such as in a comment on a pull request, minor and existing findings get one line each. A later `/review` names what it already showed and is still there in one line each.

"No problems found" appears only when the review ran to the end. If a reviewer fails, an answer cannot be read or you interrupt it, usable findings are kept and the result says that the review is incomplete. A git failure is shown as an error, never as "nothing to review".

## Limits

- A reviewer has 80 steps, and 200 with `deep`. When they are used up, it has to answer with what it has, and the result says that the review is incomplete.
- With `--max-cost` or `--max-minutes`, the reviewers get about 60% of the money and the time, and the agents that check them about 60% of the rest. Then they have to answer with what they have, and the result says that the review is incomplete.
- Lock files, generated code and binary files are left out and named.
- A change over about 8,000 lines is not reviewed in part. The largest files are named, and a smaller target is suggested.
- In Normal mode it asks once for permission to start. In Plan mode it works, but `/review fix` does not.
- If you write while a review runs, it goes on in the background and the result arrives as a report.
