#!/usr/bin/env bash
# prepare.sh NEW: everything about an upgrade that needs no thought. Run it once, on the new branch.
# Downloads and checks the release, applies Blood's own rewrite, then sets the version, the lock file and the skill.
. "$(dirname "$0")/lib.sh"
new="${1:?version, such as 0.0.31}"; old="$(pin < workspace.blood)"
is_version "$new" && is_version "$old" || fail "not a version: '$new' or '$old'"
[ "$old" != "$new" ] || fail "this checkout is on Blood $new already"
[ -z "$(git status --porcelain)" ] || fail "commit or put away the changes here first"
use "$new"

case "$(uname -s)-$(uname -m)" in
  MINGW*|MSYS*) host="windows-x86_64.zip" ;;
  Linux-aarch64) host="linux-arm64.tar.gz" ;;
  Linux-x86_64) host="linux-x86_64.tar.gz" ;;
  *) fail "this runs on Windows with WSL, and on Linux" ;;
esac
echo "== release"
mkdir -p "$WORK/release"
from="https://github.com/$BLOOD_REPO/releases/download/v$new"
# A download that stalls is broken off and goes on where it stopped.
get() { curl -fsSL --retry 8 --retry-all-errors --speed-limit 50000 --speed-time 15 -C - -o "$WORK/release/$1" "$from/$1"; }
good() { (cd "$WORK/release" && grep -F " $1" SHA256SUMS.txt | sha256sum -c --status) 2> /dev/null; }
rm -f "$WORK/release/SHA256SUMS.txt"; get SHA256SUMS.txt || fail "the release is not complete yet"
for file in "blood-$new-$host" UPGRADE.md api-diff.txt; do
  good "$file" || get "$file" || { rm -f "$WORK/release/$file"; get "$file"; } || fail "could not download $file"
  good "$file" || { rm -f "$WORK/release/$file"; fail "the checksum of $file is wrong: run this again"; }
done
gh release view "v$new" -R $BLOOD_REPO --json body --jq .body > "$WORK/release/notes.md" || fail "could not read the release notes"
if [ ! -d "$WORK/blood" ]; then
  mkdir -p "$WORK/unpack"
  case "$host" in
    *.zip) unzip -q "$WORK/release/blood-$new-$host" -d "$WORK/unpack" ;;
    *) tar xzf "$WORK/release/blood-$new-$host" -C "$WORK/unpack" ;;
  esac
  # On Windows the program is in bin, elsewhere it is at the top. There may be one folder around everything.
  inner="$(dirname "$(find "$WORK/unpack" -maxdepth 3 -type f \( -name blood -o -name blood.exe \) | head -1)")"
  [ "$(basename "$inner")" != bin ] || inner="$(dirname "$inner")"
  mv "$inner" "$WORK/blood"
fi
blood --version | grep -F "blood $new " || fail "this is not Blood $new"

echo "== version, packages and rewrite"
git ls-files -z | tar cf "$WORK/before.tar" --null -T -
# Blood's rewrite does not run on Windows, and `blood pkg update` takes a minute there instead of seconds. So WSL
# does both, on a copy, and hands back a patch and the lock file.
# Nothing here changes before that worked, so that this can be run again.
rewrite() {
  if is_windows; then wsl_run rewrite.sh "$old" "$new" "$(in_wsl "$WORK")"; else bash "$HERE/rewrite.sh" "$old" "$new" "$WORK"; fi
}
rewrite > "$WORK/logs/rewrite.log" 2>&1 || { tail -20 "$WORK/logs/rewrite.log"; fail "the packages or the rewrite failed"; }
for file in workspace.blood .github/workflows/build.yml AGENTS.md CONTRIBUTING.md INSTALL.md README.md setup.sh setup.ps1; do
  # Also as it stands in a pattern: 0\.0\.31.
  sed -i "s/${old//./\\.}/$new/g; s/${old//./\\\\\\.}/${new//./\\\\.}/g" "$file"
done
sed -i "s/version ${old//./\\.}\./version $new./" docs/blood-project-plan.md
cp "$WORK/package.lock" package.lock
if grep -n "v${old//./\\.}\"" package.lock; then fail "package.lock still has Blood $old"; fi
tail -4 "$WORK/logs/rewrite.log"
[ ! -s "$WORK/rewrite.patch" ] || git apply "$WORK/rewrite.patch" || fail "the patch of the rewrite does not fit: $WORK/rewrite.patch"

echo "== skill"
skill="$WORK/blood/share/blood/skill"; [ -d "$skill" ] || skill="$WORK/blood/share/skill"
[ -f "$skill/SKILL.md" ] && [ -d "$skill/references" ] && [ -d "$skill/examples" ] || fail "Blood's skill is not where it was in $WORK/blood"
rm -rf .agents/skills/blood/SKILL.md .agents/skills/blood/references .agents/skills/blood/examples
cp -r "$skill/SKILL.md" "$skill/references" "$skill/examples" .agents/skills/blood/
# What was released has to be what the repository has. Only the version in SKILL.md may differ.
gh api "repos/$BLOOD_REPO/git/trees/v$new?recursive=1" --jq '.tree[] | select(.type == "blob" and (.path | startswith("skills/blood/"))) | "\(.sha) \(.path[13:])"' | tr -d '\r' > "$WORK/skill.txt"
[ -s "$WORK/skill.txt" ] || fail "could not read the skill's files in Blood's repository"
while read -r sha path; do
  [ "$(git hash-object --no-filters ".agents/skills/blood/$path" 2> /dev/null)" = "$sha" ] && continue
  echo "$path differs from the repository:"
  gh api "repos/$BLOOD_REPO/contents/skills/blood/$path?ref=v$new" -H 'Accept: application/vnd.github.raw' | diff - ".agents/skills/blood/$path"
done < "$WORK/skill.txt"

echo "== changed"
git status --short
echo "== still names $old (what is history stays)"
git grep -nE "${old//./\\\\?\\.}" -- ':!CHANGELOG.md' ':!package.lock' ':!.agents/skills/blood/' | cut -c1-180
echo "Read next: $(native "$WORK/release")/notes.md, UPGRADE.md and api-diff.txt"
