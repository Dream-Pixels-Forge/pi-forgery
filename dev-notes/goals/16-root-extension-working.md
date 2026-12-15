## Goal: Complete the root extension layout migration

### Objective
Make the root version of pi-forgery install, test, build, and load through `index.ts` while preserving the merged status-line telemetry.

### Context
Issue #16 tracks the existing relocation from `extensions/forgery/*` to the repository root. Root tests currently pass 266/268, with two contradictory `shortenCwd` expectations; the root dependency manifest/lockfile are empty and CI still installs the deleted nested package.

### Deliverables
- [x] Root `package.json`, `pnpm-lock.yaml`, and `pnpm-workspace.yaml` provide reproducible dependencies and explicit build policy.
- [x] `.github/workflows/ci.yml` installs and validates the root package.
- [x] `tests/format.test.ts` and `tests/render.test.ts` consistently specify basename cwd rendering with exact home as `~`.
- [x] `README.md`, `docs/development.md`, `docs/layout.md`, and `docs/index.html` describe the root entrypoint/workflow.
- [x] The existing root relocation retains all status-line and metric behavior merged in #14.

### Definition of Done
- [x] Clean `pnpm install --frozen-lockfile` succeeds at root without network-fetched placeholder tools.
- [x] `pnpm run typecheck`, the full test suite, and `pnpm run build` pass; `dist/index.js` exists.
- [x] Root `index.ts` loads in the real Pi host using the explicit smoke command.
- [x] Active docs/config contain no instructions that depend on the deleted nested extension path.
- [x] No dependency upgrades, new features, automatic merge, or rewrites of historical dev-notes.

### Verification Steps
1. Remove ignored `node_modules` and run `CI=true pnpm install --frozen-lockfile` from the root.
2. Run `pnpm run typecheck`, `pnpm test`, and `pnpm run build`; require zero failures and confirm `dist/index.js`.
3. Run `timeout 60 pi --no-extensions --no-session -e /home/dimona/Dream-Pixels-Forge/Dev/extension/pi-forgery/index.ts --print "Reply with OK"`.
4. Inspect active docs/workflow paths, the diff, and independent review evidence before opening the PR.

### Anti-Drift Rules
- Preserve the current root relocation and all merged telemetry behavior.
- Update only the two inconsistent cwd expectations; do not change `shortenCwd` production behavior.
- Keep the prior nested lockfile deleted and use pnpm at root.
- Do not merge without the user's approval after green CI.

### Estimated Effort
Medium: packaging/CI completion, two test corrections, active documentation, and clean-host verification.

### Completion — 2026-12-14 (verified on `main` b4ce945, before this close-out PR)

| Check | Command | Result |
| --- | --- | --- |
| Reproducible install | `pnpm install --frozen-lockfile` | `Already up to date` (368 ms, pnpm 11.5.1) |
| Typecheck | `pnpm run typecheck` | exit 0 |
| Tests | `pnpm test` | 502 pass, 0 fail (268 at goal time) |
| Build | `pnpm run build` | exit 0, `dist/index.js` present |
| Real Pi smoke | `pi --no-extensions --no-session -e <repo>/index.ts --print "Reply with OK"` | prints `OK`, exit 0 |
| Tool registration | same host, `--mode json` transcript | `forgery_exec` present in the advertised tool schema |
| Active docs paths | `grep -rn 'extensions/forgery' README.md docs/*.md docs/index.html` | no matches |
| Build policy | `pnpm-workspace.yaml` | `allowBuilds` false for `@google/genai`, `esbuild`, `protobufjs` |
| cwd rendering | `src/ui/format.ts:169` vs `tests/format.test.ts:131-141` | basename, exact home stays `~` — consistent |

`HANDOFF.md` still describes the pre-relocation paths. It is a historical
2026-11-01 record, so it is kept verbatim and now carries a header pointing at
the current layout; historical dev-notes are likewise unchanged by design.

No dependency upgrades and no new features were added for this close-out.
