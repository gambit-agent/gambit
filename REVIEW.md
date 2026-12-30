# Rules for reviews

Read from the default branch, for `/review` here and on pull requests.

## What is there to work with

- Blood is installed where pull requests are reviewed, and the packages are fetched. If `blood --version` fails, go by the code.
- `blood show NAME`, such as `blood show mcp.oauth.validate_callback`, prints the source of anything in `std` or in a package. Do not search the disk for it, and do not download Blood's repository.
- Several reviewers work at once, and commands on one store cancel each other. Use a store of your own: `blood --db /tmp/NAME ...`.
- To prove something, run one test or one package, such as `blood --db /tmp/NAME test gambit.mcp -k "some words"`. The first run compiles for a minute or two. CI runs all tests, so do not.

## What not to report

- `.agents/skills/blood` differs from a release of Blood only when its version does. It is a copy.
- `install.cmd`, `install.ps1`, `setup.bat` and `setup.ps1` show up as changed because of their line endings.
