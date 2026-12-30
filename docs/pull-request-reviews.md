# Reviewing pull requests

[review.yml](../.github/workflows/review.yml) runs `/review` on a pull request in GitHub Actions and posts the result as one comment. It updates that comment when new commits are pushed. It never approves, blocks, merges or changes anything.

A review has 20 minutes. The reviewers have to answer after about 12 of them, and the agents that check their findings after about 5 more, or earlier when most of the money is spent. The comment then has what they found and says that the review is incomplete. Gambit 0.30.0 cannot do that: a review that takes longer than 25 minutes is ended there, the job fails, and the comment says so. The log of the job shows every tool that Gambit and its agents use, with `>` when it begins and `<` when it ends. Gambit 0.30.0 and older only tell of `review` itself, and not of what its agents do.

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
      gambit-version: 0.31.0
```

Without the secret `OPENROUTER_API_KEY`, nothing is reviewed and no check fails.

| Input | Repository variable | Default |
| --- | --- | --- |
| `model` | `GAMBIT_REVIEW_MODEL` | `deepseek/deepseek-v4.1-flash-1214` |
| `effort` (how hard the model thinks, from `none` to `ultra`; needs a Gambit after 0.30.0) | `GAMBIT_REVIEW_EFFORT` | the model's own |
| `max-cost` (US dollars for one review) | `GAMBIT_REVIEW_MAX_COST` | `0.50` |
| `gambit-version` | | the latest release |

It needs a Gambit release that has `/review`. What to look for belongs in `AGENTS.md`, or in `REVIEW.md` for rules that only concern reviews. Both are read from the default branch, so a pull request cannot change the rules it is reviewed by.

## Post as your own app

The comment comes from `github-actions`. For a name and picture of its own, let a GitHub App write it. In Gambit's repository that is `gambit-agent`.

1. Make a GitHub App under Settings, Developer settings. It needs the repository permission **Pull requests: Read and write**, and no webhook.
2. Install it on the repository. Do this first: with a key but without the installation, the comment fails.
3. Generate a private key on the page of the app, save both, and delete the file:

```bash
gh variable set GAMBIT_APP_CLIENT_ID --body "<client ID>"
gh secret set GAMBIT_APP_PRIVATE_KEY < your-key.pem
```

In PowerShell, the last line is `Get-Content -Raw your-key.pem | gh secret set GAMBIT_APP_PRIVATE_KEY`.

In another repository than Gambit's, pass the key on in `gambit-review.yml` as well, below `OPENROUTER_API_KEY`:

```yaml
      GAMBIT_APP_PRIVATE_KEY: ${{ secrets.GAMBIT_APP_PRIVATE_KEY }}
```

A pull request that already has a comment from `github-actions` gets one new comment from the app. The old one stays as it is.

## What it does not review

- **Drafts**, until they are ready.
- **Pull requests from forks.** A review runs commands of the change to prove what it finds, and strangers must not do that next to your key. Look at the change first, then review it on your computer: `gh pr checkout 12`, and `/review origin/main` in Gambit.

## Why it is built this way

The job that reviews can read the repository and nothing else, and git keeps no token there. The job that writes the comment runs nothing of the change, and only that job gets the key of the app. The OpenRouter key is removed from the comment in case a command printed it. Whoever can push a branch to the repository can also change its workflows, so both keys are as safe as the people who can push: that is why the OpenRouter key should have its own credit limit, and the app no more than the one permission.

## Without GitHub Actions

In an open Gambit, a [loop](guide.md#loops) does the same on your computer, for forks as well if you want: ``/loop 10m `gh pr list --json number,headRefOid` review the pull requests that are new or have new commits``. It costs nothing while there are none.
