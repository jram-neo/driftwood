param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('serve', 'start', 'save', 'abort')]
  [string]$Cmd,

  [string]$Name = 'task',

  [string]$Msg = 'chore: update'
)

$ErrorActionPreference = 'Stop'

switch ($Cmd) {
  'serve' {
    python -m http.server 8000 --bind 127.0.0.1
  }

  'start' {
    git checkout main
    git pull --ff-only
    git checkout -b "feat/$Name"
  }

  'save' {
    git add index.html src PROJECT.md .github scripts
    git commit -m "$Msg"
    git push -u origin HEAD
  }

  'abort' {
    $branch = (git rev-parse --abbrev-ref HEAD).Trim()
    git reset --hard HEAD
    git clean -fd src index.html
    git checkout main
    if ($branch -ne 'main' -and $branch -ne 'HEAD') {
      git branch -D $branch
    }
  }
}
