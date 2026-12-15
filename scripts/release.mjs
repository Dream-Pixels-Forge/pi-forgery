#!/usr/bin/env node
/**
 * Bump the package version and print the release steps.
 *
 * It deliberately does NOT commit, push, or tag. Releases go through a PR and
 * the tag is applied to the merge commit, because pushing a `v*` tag is what
 * triggers .github/workflows/release.yml (gates + GitHub Release).
 *
 * Usage: node scripts/release.mjs <patch|minor|major>
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const KINDS = ["patch", "minor", "major"];
const kind = process.argv[2];
if (!KINDS.includes(kind)) {
  console.error(`usage: node scripts/release.mjs <${KINDS.join("|")}>`);
  process.exit(2);
}

const pkgPath = new URL("../package.json", import.meta.url);
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(pkg.version);
if (!match) {
  console.error(`unexpected version "${pkg.version}" in package.json`);
  process.exit(2);
}

const [major, minor, patch] = match.slice(1).map(Number);
const next =
  kind === "major" ? `${major + 1}.0.0`
  : kind === "minor" ? `${major}.${minor + 1}.0`
  : `${major}.${minor}.${patch + 1}`;

/** Refuse to reuse a version that already has a tag anywhere. */
const exists = (scope) => {
  try {
    execFileSync("git", ["rev-parse", "--verify", "--quiet", scope], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};
if (exists(`refs/tags/v${next}`)) {
  console.error(`refusing: local tag v${next} already exists`);
  process.exit(1);
}

pkg.version = next;
writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);

console.log(`version: ${match[0]} -> ${next}\n`);
console.log("Next steps (pushing the tag publishes the GitHub Release):");
console.log(`  1. Add a "## [${next}] - YYYY-MM-DD" section to CHANGELOG.md`);
console.log(`  2. Update the version line in CONTEXT.md`);
console.log(`  3. git checkout -b chore/release-${next}`);
console.log(`     git commit -am "chore(release): v${next}"`);
console.log(`  4. git push -u origin chore/release-${next} && gh pr create --fill`);
console.log(`  5. After the PR merges, tag its merge commit and push the tag:`);
console.log(`     git tag -a v${next} -m "pi-forgery v${next}" <merge-sha>`);
console.log(`     git push origin v${next}`);
