# Split backend/ and frontend/ into standalone branches.
#
# Usage: ./scripts/sync-branches.ps1 [-Push]
#
# The bash twin is scripts/sync-branches.sh; keep the two in step. Neither
# script force-pushes. If a split is not a fast-forward of the remote branch,
# the script stops and leaves that decision to a human.

[CmdletBinding()]
param(
    [switch]$Push
)

$repoRoot = (git rev-parse --show-toplevel).Trim()
if ($LASTEXITCODE -ne 0 -or -not $repoRoot) {
    Write-Error 'Run this script inside the repository.'
    exit 1
}

Push-Location $repoRoot

try {
    $targets = @(
        @{ Prefix = 'backend'; Branch = 'backend' },
        @{ Prefix = 'frontend'; Branch = 'frontend' }
    )
    $splits = @()

    foreach ($target in $targets) {
        $prefix = $target.Prefix
        $branch = $target.Branch

        Write-Host "==> splitting '$prefix' into '$branch'"

        $output = & git subtree split --prefix=$prefix -b $branch 2>&1
        if ($LASTEXITCODE -ne 0) {
            $output | ForEach-Object { Write-Host $_ }
            Write-Error "git subtree split failed for '$prefix'. If '$branch' exists and is not an ancestor of the new split, inspect the branch and update it by hand."
            exit 1
        }

        $sha = (git rev-parse $branch).Trim()
        if ($LASTEXITCODE -ne 0) {
            Write-Error "Could not resolve '$branch' after the split."
            exit 1
        }

        $remoteRef = "refs/remotes/origin/$branch"

        git rev-parse --verify --quiet $remoteRef *> $null
        if ($LASTEXITCODE -eq 0) {
            git merge-base --is-ancestor $remoteRef $branch
            if ($LASTEXITCODE -ne 0) {
                $remoteSha = (git rev-parse $remoteRef).Trim()
                Write-Error @"
Split of '$prefix' is not a fast-forward of 'origin/$branch'.
  origin/${branch}: $remoteSha
  local split:   $sha
Refusing to continue. Fetch the remote branch and inspect the divergence.
If the remote branch must be replaced, that is a human decision:
  git push --force-with-lease origin $branch
"@
                exit 1
            }
        }

        Write-Host "    $branch = $sha"
        $splits += [pscustomobject]@{ Branch = $branch; Sha = $sha }
    }

    if ($Push) {
        foreach ($split in $splits) {
            $branch = $split.Branch
            $remoteRef = "refs/remotes/origin/$branch"

            git rev-parse --verify --quiet $remoteRef *> $null
            if ($LASTEXITCODE -eq 0) {
                $output = & git push origin "${branch}:${branch}" 2>&1
            }
            else {
                $output = & git push --set-upstream origin $branch 2>&1
            }

            if ($LASTEXITCODE -ne 0) {
                $output | ForEach-Object { Write-Host $_ }
                Write-Error "Push failed for '$branch'. No force push was attempted."
                exit 1
            }

            $output | ForEach-Object { Write-Host $_ }
        }
    }
    else {
        Write-Host 'No push requested. Re-run with -Push to update origin.'
    }
}
finally {
    Pop-Location
}
