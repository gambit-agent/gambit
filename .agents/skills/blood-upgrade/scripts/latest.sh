#!/usr/bin/env bash
# latest.sh: is there a Blood that Gambit is not on yet, and that nobody has begun with?
# Prints one line. Exit 0: yes, begin. Exit 1: nothing to do. Exit 2: could not find out.
. "$(dirname "$0")/lib.sh"
git fetch -q origin main || fail "could not fetch origin"
old="$(git show origin/main:workspace.blood | pin)"
new="$(gh release view -R $BLOOD_REPO --json tagName --jq .tagName)" || fail "could not read Blood's releases"
new="${new#v}"
is_version "$old" && is_version "$new" || fail "no versions: Gambit '$old', Blood '$new'"
if [ "$(printf '%s\n%s\n' "$old" "$new" | sort -V | tail -1)" = "$old" ]; then echo "current: Gambit is on Blood $old"; exit 1; fi
branch="chore/blood-$new"
pr="$(gh pr list -R $GAMBIT_REPO --head "$branch" --state all --json number,state --jq '.[0] | select(.) | "#\(.number) \(.state)"')" || fail "could not read the pull requests"
if [ -n "$pr" ]; then echo "begun: Blood $new has pull request $pr"; exit 1; fi
there="$(git ls-remote --heads origin "$branch")" || fail "could not read the branches"
if [ -n "$there" ] || git show-ref -q "refs/heads/$branch"; then echo "begun: Blood $new has the branch $branch"; exit 1; fi
echo "new: $new (Gambit is on $old)"
