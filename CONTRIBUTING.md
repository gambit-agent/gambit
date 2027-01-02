# Contributing to Gambit

Thank you for considering a contribution! Gambit is written in [Blood](https://github.com/anomalyco/blood).

## Setup

You need Git, Bash (Git Bash on Windows), Blood 0.0.30 and the Clang it asks for, see [INSTALL.md](INSTALL.md#install-from-source).

```bash
git clone https://github.com/gambit-agent/gambit.git
cd gambit
make check          # types, lint and tests
```

Without `make`: `blood check && blood lint && blood test`.

## Working on it

```bash
blood run gambit.app.main                       # run from source
blood run gambit.app.main -- -p "hello"         # with arguments
make build                                      # out/gambit
make install                                    # build and copy to ~/.local/bin
blood test gambit.review                        # tests of one package
```

Set `GAMBIT_DATA_HOME` to an empty folder to try something without touching your own conversations and settings.

Commands on one store cancel each other. To run several at the same time, give each its own: `blood --db DIR test`.

`blood check` can pass where `blood build` fails, so build as well before you push. CI checks, tests and builds on Linux, macOS and Windows.

## Where things are

[docs/architecture.md](docs/architecture.md) lists the packages in `blood/` and shows how a turn runs. [AGENTS.md](AGENTS.md) has the conventions.

- Look for a package first: `std` and Blood's own packages do a lot (`blood pkg add`). Write code only for what is Gambit's own.
- Everything outside a package is a service, so that tests run without network, disk or terminal.
- The built-in skills `gambit` and `gambit-config` in `.agents/skills/` describe Gambit to its users. Change them with each feature, then run `blood run gambit.pack.main`.
- The same command writes down the schemas of the tools in `gambit.tools` and `gambit.agent` (`schemas.blood`). Run it after changing the arguments of a tool there; a test fails until you do. It also takes in the page of `gambit trace` from `blood/trace/page`.

## Commit conventions

We follow [Conventional Commits](https://www.conventionalcommits.org/): `<type>(<scope>): <description>`, with `feat`, `fix`, `refactor`, `perf`, `test`, `chore` or `docs`.

- `feat(tui): search in the activity drawer`
- `fix(tools): keep all edits when agents share a file`

## Pull request checklist

- [ ] `make check` and `make build` pass.
- [ ] New logic has tests.
- [ ] The README, the docs and the built-in skills fit what users see now.
- [ ] Changes to installing or releases are in `INSTALL.md` and `CHANGELOG.md`.
- [ ] Commit messages follow Conventional Commits.

## Releases

Maintainers run the **Release** workflow by hand and give it a version. It checks, tests and builds on every system, and publishes the programs with a `manifest.json` of SHA256 checksums.

- `0.27.0` becomes the latest release, which `gambit update` and the installers give to everyone.
- A version with a dash, such as `0.27.0-blood.1`, becomes a pre-release. Only those get it who ask for it, or who already have an earlier pre-release and run `gambit update`.

The built-in skills are part of the program, so the release stops while the workflow **Docs** runs on `main` or its pull request, `docs/update`, is open. Wait for it and merge that first, or tick `without-docs` to release anyway.

The [Homebrew tap](https://github.com/gambit-agent/homebrew-tap) and the [Scoop bucket](https://github.com/gambit-agent/scoop-bucket) look for a new full release every four hours, install it as a test, and take it over. To have it at once, run the workflow **Update** in each. They need the names of the programs and `SHA256SUMS` as they are; change them there first.

## Security

- Never commit secrets or API keys. Use `.env` (gitignored) for local variables.
- Packages declare what they may do (`caps`), and tools go through the permission rules. Keep both as narrow as possible, and add tests when you change permission logic.

## Getting help

Open a [discussion](https://github.com/gambit-agent/gambit/discussions) or [issue](https://github.com/gambit-agent/gambit/issues) if you have questions. For the installers and supported systems, see [INSTALL.md](INSTALL.md).
