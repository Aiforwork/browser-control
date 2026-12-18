# CI on the self-hosted Windows runner

Date: 2026-10-29.

## Decision

GitHub-hosted Actions minutes are exhausted, so the extension gate runs on a
**dedicated self-hosted Windows runner** instead of `ubuntu-latest`. It does not
share the DrawSI GPU runner.

Runner:

```
name:    oc-chrome-01
id:      8
group:   chrome-windows (id 5, selected repositories)
labels:  self-hosted, Windows, X64, chrome
work:    D:\Long-app\GithubAction\chrome-runner
account: .\SI-AGI (standard user, not admin)
```

The workflow uses `runs-on: [self-hosted, Windows, X64, chrome]` and **not** the
`gpu` label. `opencode-chrome-extension` is the only repository in the
`chrome-windows` group.

The runner is currently started with `run.cmd` (hidden background process).
To survive logout/reboot, install it as a Windows service from an elevated
shell:

```powershell
cd D:\Long-app\GithubAction\chrome-runner
.\config.cmd --runasservice --windowslogonaccount ".\SI-AGI"
```

The service install requires admin; the runner itself keeps running as the
standard `SI-AGI` user.

## Why a separate group

- DrawSI GPU jobs must not compete with extension gate jobs.
- The extension does not need GPU/NVIDIA labels.
- The `chrome-windows` group can later hold more Chrome runners without
  exposing them to DrawSI workflows.
- A runner belongs to exactly one group, so this required a second runner
  registration on the same machine.

`opencode-chrome-extension` was added to `chrome-windows` only and removed from
`gpu-windows`, so extension jobs cannot fall back to the GPU runner:

```powershell
gh api -X DELETE `
  /orgs/AI-CODE-AGENT/actions/runner-groups/3/repositories/1432588218
```

## Safety rules

1. **No fork PRs on this machine.** The job is skipped unless
   `github.event.pull_request.head.repo.full_name == github.repository`.
2. `actions/checkout` uses `persist-credentials: false`.
3. No secrets are written to the workspace; use GitHub Secrets only.
4. The workflow runs as the standard `SI-AGI` user, never admin.
5. `concurrency` cancels older runs; `timeout-minutes: 20`.
6. Cleanup after every run removes `dist` and old captcha screenshots.
7. Monitor `C:` free space (currently ~24.5GB). npm cache, `_work`, Chrome
   profiles and captcha PNGs are the usual growth sources.

## Workflow behavior

`.github/workflows/gate.yml`:

```yaml
runs-on: [self-hosted, Windows, X64]
```

Steps are unchanged:

- `npm ci` in `mcp/`
- `node --test "test/**/*.test.mjs"`
- `node scripts/gate.mjs`
- `node scripts/package.mjs`
- `node scripts/release-verify.mjs`
- upload `dist/*.zip` + manifest
- cleanup

## If a job stays queued

Check, in order:

```powershell
gh api /orgs/AI-CODE-AGENT/actions/runner-groups/3/repositories `
  --jq '.repositories[] | {name,full_name}'
gh api /orgs/AI-CODE-AGENT/actions/runners `
  --jq '.runners[] | {id,name,status,busy,labels:[.labels[].name]}'
Get-Service actions.runner.AI-CODE-AGENT.drawsi-gpu-01
```

- repo must be in the group;
- runner must be `online`;
- labels must include `self-hosted`, `Windows`, `X64`;
- service must be `Running`.

If the runner is `busy` with DrawSI, the extension job waits; this is expected
with one runner.

## Rollback

When GitHub-hosted minutes are available again, revert only:

```yaml
runs-on: ubuntu-latest
```

Keep the `if` fork guard and concurrency/timeout. Do not silently switch back
without a measured reason.

## Runner hygiene

- Prefer ephemeral/JIT runners when the machine can be reprovisioned.
- Keep the repo private and restrict runner-group repository access.
- Do not install untrusted actions or run fork PR code.
- Run `git clean -ffdx` only inside the runner workspace, never in a user
  project directory.
- Keep the runner token out of the repo and rotate it if exposed.
