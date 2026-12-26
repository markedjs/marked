# Releasing Marked

Marked uses [semantic-release](https://github.com/semantic-release/semantic-release) to release new versions. All PRs targeting `master` should use the "Squash and merge" strategy and the commit message should follow the [conventional commit guidelines](https://www.conventionalcommits.org/).

## Overall strategy

**Master is always shippable:** We try to merge PRs into `master` in such a way that `master` can always be released. This allows smoother flow between new features, bug fixes, and so on.

**Releasing via the `release` branch:** `semantic-release` only publishes a new version from the `release` branch. To trigger a release, run the **Release** GitHub Actions workflow (`.github/workflows/release.yml`) via `workflow_dispatch` in the Actions tab or with `gh workflow run release.yml`. That workflow fast-forwards `release` to `master` and dispatches the `Tests` / `Release` workflow on `release` (`.github/workflows/tests.yml`) so `semantic-release` can analyze every conventional commit since the last release while keeping npm Trusted Publishing on `tests.yml`. Do **not** use "Squash and merge" or "Rebase and merge" on `master` → `release` PRs, since rewriting commit SHAs causes `master` and `release` to diverge. After `semantic-release` publishes the release, the GitHub Actions workflow automatically merges `release` back into `master` so `package.json` and `package-lock.json` stay in sync.

## Versioning

We follow [semantic versioning](https://semver.org) where the following sequence is true `[major].[minor].[patch]`:

1. **Major:** There is at least one change to the public API or a break from the [CommonMark](https://spec.commonmark.org/current/) or [GFM](https://github.github.com/gfm/) spec. Only [current and LTS](https://nodejs.org/en/about/releases/) Node.js versions are supported at any point in time.  A drop in support for a Node.js version may not result in a semver major bump to Marked.
2. **Minor:** There is at least one new feature added to the public API.
3. **Patch:** Changes that move Marked closer to spec compliance or change a public API that does not break backwards compatibility.
