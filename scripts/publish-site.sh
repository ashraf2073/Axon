#!/usr/bin/env bash
# Publishes a prepared folder to the public website repository as one fresh commit.
# The public repository only ever holds the page and the latest APK, so each publish replaces
# the previous one instead of piling up old 20 MB files.
#
#   bash scripts/publish-site.sh <folder> <remote url> [branch]
set -euo pipefail

dir="${1:?folder to publish}"
remote="${2:?remote url}"
branch="${3:-main}"

cd "$dir"
rm -rf .git
git init -q -b "$branch"
git config user.name "AXON build"
git config user.email "axon-build@users.noreply.github.com"
git add -A
git commit -q -m "Publish AXON download page"
git push -q --force "$remote" "HEAD:refs/heads/$branch"
echo "Published to the $branch branch."
