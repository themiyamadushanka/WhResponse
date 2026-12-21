#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
root=$PWD
base="$HOME/.local/share/whresponse/auto"
mkdir -p "$base/releases"
exec 9>"$base/lock"
flock -n 9 || exit 0
url=https://github.com/themiyamadushanka/WhResponse.git
ref=refs/heads/low-memory-1gb
export GIT_TERMINAL_PROMPT=0 PLAYWRIGHT_SKIP_BROWSER_GC=1
head_sha() { git ls-remote --exit-code "$url" "$ref" | cut -f1; }
sha=$(head_sha)
[[ $sha =~ ^[0-9a-f]{40}$ ]] || exit 1
dest="$base/releases/$sha"
old=$(readlink "$base/current" || true)
[[ "$old" != "$dest" ]] || exit 0
if [[ -f "$base/failed-$sha" ]]; then echo "Previously failed $sha, waiting for next push"; exit 0; fi
idle() {
  if [[ -n "$old" ]] && ! node deploy/check.mjs idle; then
    echo 'Waiting for an idle assistant before updating'
    exit 0
  fi
}
idle
if ! node deploy/check.mjs ci "$sha"; then
  echo "Waiting for successful GitHub tests on $sha"
  exit 0
fi
if [[ ! -f "$dest/.prepared" ]]; then
  git fetch -q --no-tags "$url" "$ref"
  [[ $(git rev-parse FETCH_HEAD) == "$sha" ]] || exit 0
  tmp=$(mktemp -d "$base/releases/.build.XXXXXX")
  trap 'rm -rf -- "$tmp"' EXIT
  git archive "$sha" | tar -x -C "$tmp"
  (cd "$tmp"
   npm ci --omit=dev --no-audit --no-fund --ignore-scripts
   ./node_modules/.bin/playwright install --no-shell chromium
   ln -s "$root/.env" .env
   ln -s "$root/profile" profile
   touch .prepared)
  mv -T "$tmp" "$dest"
fi
[[ $(head_sha) == "$sha" ]] || exit 0
idle
activate() {
  ln -sfn "$1" "$base/next"
  mv -Tf "$base/next" "$base/current"
  systemctl --user restart whresponse.service
}
echo "Starting $sha"
if activate "$dest"; then
  for attempt in {1..45}; do
    sleep 2
    if node deploy/check.mjs ready 2>/dev/null; then
      echo "Ready $sha"
      for dir in "$base"/releases/*; do
        if [[ ${dir##*/} =~ ^[0-9a-f]{40}$ && "$dir" != "$dest" && "$dir" != "$old" && -f "$dir/.prepared" ]]; then
          rm -rf -- "$dir"
        fi
      done
      exit 0
    fi
  done
fi
if [[ -n "$old" ]]; then
  echo "Startup failed. Restoring $old"
  touch "$base/failed-$sha"
  activate "$old"
else
  echo 'First startup failed. Check journalctl --user -u whresponse'
fi
exit 1
