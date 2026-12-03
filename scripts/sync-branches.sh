#!/usr/bin/env bash
#
# Split backend/ and frontend/ into standalone branches.
#
# Usage: ./scripts/sync-branches.sh [--push]
#
# The PowerShell twin is scripts/sync-branches.ps1; keep the two in step.
# Neither script force-pushes. If a split is not a fast-forward of the remote
# branch, the script stops and leaves that decision to a human.

set -euo pipefail

push=false

for arg in "$@"; do
  case "$arg" in
    --push)
      push=true
      ;;
    -h|--help)
      sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 2
      ;;
  esac
done

repo_root=$(git rev-parse --show-toplevel)
cd "$repo_root"

branches=()

for prefix in backend frontend; do
  branch=$prefix

  echo "==> splitting '$prefix' into '$branch'"

  if ! output=$(git subtree split --prefix="$prefix" -b "$branch" 2>&1); then
    printf '%s\n' "$output" >&2
    echo "ERROR: git subtree split failed for '$prefix'. If '$branch' exists and is not an ancestor of the new split, inspect the branch and update it by hand." >&2
    exit 1
  fi

  sha=$(git rev-parse "$branch")
  remote_ref="refs/remotes/origin/$branch"

  if git rev-parse --verify --quiet "$remote_ref" >/dev/null; then
    if ! git merge-base --is-ancestor "$remote_ref" "$branch"; then
      remote_sha=$(git rev-parse "$remote_ref")
      cat >&2 <<EOF
ERROR: split of '$prefix' is not a fast-forward of 'origin/$branch'.
  origin/$branch: $remote_sha
  local split:   $sha
Refusing to continue. Fetch the remote branch and inspect the divergence.
If the remote branch must be replaced, that is a human decision:
  git push --force-with-lease origin $branch
EOF
      exit 1
    fi
  fi

  echo "    $branch = $sha"
  branches+=("$branch")
done

if $push; then
  for branch in "${branches[@]}"; do
    remote_ref="refs/remotes/origin/$branch"

    if git rev-parse --verify --quiet "$remote_ref" >/dev/null; then
      git push origin "$branch:$branch"
    else
      git push --set-upstream origin "$branch"
    fi
  done
else
  echo 'No push requested. Re-run with --push to update origin.'
fi
