select(.author.login == "app/dependabot" and .baseRefName == "main"
  and (.headRefName | startswith("dependabot/"))
  and (.isDraft or .isCrossRepository | not) and .mergeStateStatus == "CLEAN")
| [.files[].path] as $files
| select(($files | length) == .changedFiles and .changedFiles > 0 and all($files[];
    . == "package.json" or . == "package-lock.json" or test("^\\.github/workflows/[^/]+\\.ya?ml$")))
| .statusCheckRollup as $checks
| select(all($checks[]; (.conclusion // .state) | IN("SUCCESS","SKIPPED","NEUTRAL")))
| [["CI","Lint, Test, and Build"]]
  + (if any($files[]; . == "package.json" or . == "package-lock.json")
     then [["E2E Tests","Run E2E Tests"],["Dependency Review","dependency-review"],["Container Image","Build & Push"]]
     elif any($files[]; . == ".github/workflows/container.yml")
     then [["Container Image","Build & Push"]] else [] end) as $required
| select(all($required[]; . as $job | any($checks[];
    .workflowName == $job[0] and .name == $job[1] and .conclusion == "SUCCESS")))
| .headRefOid
