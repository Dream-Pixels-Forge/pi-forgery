---
title: Development
layout: default
permalink: /development.html
---

# Development

```sh
cd /absolute/path/to/pi-forgery
pnpm install
pnpm run typecheck
pnpm test
pnpm run build
pnpm audit --audit-level high
```

Typecheck and tests run against the sibling Pi host's `@earendil-works/*`
type declarations. No network, no native dependencies. CI runs the same steps
plus the dependency audit, so a high-severity advisory fails the build.

## Releasing

Releases go through a pull request; the tag is applied to the **merge commit**,
and pushing the tag is what publishes.

```sh
pnpm run release:patch        # bumps package.json only (patch | minor | major)
# add the dated CHANGELOG.md section, update CONTEXT.md, commit on
# chore/release-<version>, open a PR, let CI pass, merge
git tag -a v<version> -m "pi-forgery v<version>" <merge-sha>
git push origin v<version>    # runs the gates and creates the GitHub Release
```

`scripts/release.mjs` only edits `package.json`: committing, pushing and tagging
stay explicit so nothing lands on `main` without a PR. It refuses a version that
already has a local tag.

The release job needs `contents: write`; without it the final step fails with
403. If a tag's release fails, republish it without minting a new version:

```sh
gh workflow run release.yml -f tag=v<version> --ref main
```

## Key implementation notes

- **Host call validation**: every `pi.*` and `agents.*` call is validated
  against a TypeBox schema before execution (`src/exec/runtime.ts`).
- **Activity bridging**: each host call is recorded into the activity store
  so the widget/dashboard show live progress.
- **Parallel execution**: independent calls run via `Promise.all`.
- **Media rendering**: Kitty graphics protocol escape sequences are written
  to `process.stdout`; non-PNG images are transcoded via `convertToPng` from
  `@earendil-works/pi-coding-agent`; video frames are extracted with ffmpeg.
- **Footer updates**: `refresh()` re-mounts the footer factory so the TUI
  re-renders on every activity-store/agent-revision change.
