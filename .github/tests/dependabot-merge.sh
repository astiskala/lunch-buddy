#!/usr/bin/env bash
set -euo pipefail

# Match the fields returned by gh pr view, including external status contexts.
pr='{
  "author":{"login":"app/dependabot"}, "baseRefName":"main",
  "headRefName":"dependabot/npm_and_yarn/testing", "headRefOid":"verified",
  "isDraft":false, "isCrossRepository":false, "mergeStateStatus":"CLEAN",
  "files":[{"path":"package-lock.json"}], "changedFiles":1,
  "statusCheckRollup":[
    {"workflowName":"CI","name":"Lint, Test, and Build","conclusion":"SUCCESS"},
    {"workflowName":"Container Image","name":"Build & Push","conclusion":"SUCCESS"},
    {"workflowName":"Dependency Review","name":"dependency-review","conclusion":"SUCCESS"},
    {"workflowName":"E2E Tests","name":"Run E2E Tests","conclusion":"SUCCESS"},
    {"context":"Vercel","state":"SUCCESS"}
  ]
}'

check() {
  local expected=$1 mutation=$2 actual
  actual=$(jq "$mutation" <<<"$pr" | jq -r -f .github/dependabot-merge.jq)
  if [[ $actual != "$expected" ]]; then
    echo "Unexpected merge decision for $mutation" >&2
    exit 1
  fi
}

check verified '.'
check verified '.files[0].path=".github/workflows/ci.yml" | .statusCheckRollup |= .[:1]'
check '' '.files[0].path=".github/workflows/container.yml" | .statusCheckRollup |= .[:1]'
check '' '.files[0].path="src/main.ts"'
check '' '.author.login="contributor"'
check '' '.isDraft=true'
check '' '.isCrossRepository=true'
check '' '.baseRefName="feat/oauth"'
check '' '.mergeStateStatus="DIRTY"'
check '' '.changedFiles=2'
check '' '.statusCheckRollup=[]'
check '' '.statusCheckRollup[-1].state="PENDING"'
check '' '.statusCheckRollup[0].workflowName="Unrelated"'
check '' '.statusCheckRollup[3].conclusion="SKIPPED"'
check '' '.statusCheckRollup[2].conclusion="FAILURE"'
