# Reviewing pull requests

[review.yml](../.github/workflows/review.yml) runs `/review` on a pull request in GitHub Actions and posts the result as one comment. It updates that comment when new commits are pushed. It never approves, blocks, merges or changes anything.

## Set it up

1. Make a key at [OpenRouter](https://openrouter.ai/settings/keys) for this purpose only, with a credit limit of its own.
2. Save it as a secret: `gh secret set OPENROUTER_API_KEY`, or in the repository under Settings, Secrets and variables, Actions.
3. In another repository than Gambit's, add `.github/workflows/gambit-review.yml`:

```yaml
name: Gambit review
on:
  pull_request:
    types: [opened, reopened, ready_for_review, synchronize]
permissions:
  contents: read
  pull-requests: write
jobs:
  review:
    uses: gambit-agent/gambit/.github/workflows/review.yml@main
    secrets:
      OPENROUTER_API_KEY: ${{ secrets.OPENROUTER_API_KEY }}
```

To decide yourself when it changes, put a commit in place of `main` **and** set `gambit-version`: the workflow installs Gambit, so a commit alone does not fix what runs next to your key:

```yaml
    uses: gambit-agent/gambit/.github/workflows/review.yml@<commit>
    with:
      gambit-version: 0.23.0
```

Without the secret, nothing is reviewed and no check fails.

| Input | Repository variable | Default |
| --- | --- | --- |
| `model` | `GAMBIT_REVIEW_MODEL` | `deepseek/deepseek-v4.1-flash-1214` |
| `max-cost` (US dollars for one review) | `GAMBIT_REVIEW_MAX_COST` | `0.50` |
| `gambit-version` | | the latest release |

It needs a Gambit release that has `/review`. What to look for belongs in `AGENTS.md`, or in `REVIEW.md` for rules that only concern reviews. Both are read from the default branch, so a pull request cannot change the rules it is reviewed by.

## What it does not review

- **Drafts**, until they are ready.
- **Pull requests from forks.** A review runs commands of the change to prove what it finds, and strangers must not do that next to your key. Look at the change first, then review it on your computer: `gh pr checkout 12`, and `/review origin/main` in Gambit.

## Why it is built this way

The job that reviews can read the repository and nothing else, and git keeps no token there. The job that writes the comment runs nothing of the change. The key is removed from the comment in case a command printed it. Whoever can push a branch to the repository can also change its workflows, so the key is as safe as the people who can push: that is why it should have its own credit limit.

## Without GitHub Actions

In an open Gambit, a [loop](../README.md#loops) does the same on your computer, for forks as well if you want: ``/loop 10m `gh pr list --json number,headRefOid` review the pull requests that are new or have new commits``. It costs nothing while there are none.
