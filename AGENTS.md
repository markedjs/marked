# AGENTS.md

Instructions and guidelines for AI agents and LLMs writing code in `marked`.

---

## 1. Project Overview & Core Architecture

`marked` is a high-speed, lightweight Markdown compiler for Node.js, browsers, and CLI. Its defining characteristic is **uncompromising speed**, **zero runtime dependencies**, and **standards compliance** (CommonMark & GitHub Flavored Markdown / GFM).

### Code Pipeline

All core source code lives in `src/` (written in TypeScript):

1. **Pre-processing**: `Hooks.preprocess(markdown)` allows pre-transformation of markdown source.
2. **Block Tokenization**: `Lexer.lex(src)` processes block-level rules using regular expressions defined in `rules.ts` and token methods in `Tokenizer.ts`.
3. **Inline Tokenization**: `Lexer.inlineTokens(src)` breaks text into inline tokens (emphasis, links, codespans, etc.).
4. **Token Walking**: `marked.walkTokens(tokens, callback)` allows extensions to inspect or modify the AST before rendering.
5. **Compilation (Parsing)**: `Parser.parse(tokens)` calls `Renderer.ts` (or `TextRenderer.ts` for plain-text extraction) to generate HTML strings.
6. **Post-processing**: `Hooks.postprocess(html)` processes final output.

### Important Directory Conventions

- **`src/`**: ONLY edit TypeScript source files here.
- **`lib/`**: Generated build output (`marked.esm.js`, `marked.umd.js`, `marked.d.ts`). **NEVER manually edit files in `lib/`**.
- **`test/specs/`**: Spec fixture files organized by spec type (`commonmark/`, `gfm/`, `new/`, `original/`, `redos/`).
- **`test/unit/`**: Node.js test runner unit test files (`*.test.js`).
- **`docs/`**: Documentation pages and doc build scripts.

---

## 2. Core Priorities & Philosophy

When proposing changes, fixing bugs, or implementing features, strictly adhere to the following maintainer priorities:

### 1. Speed is #1 Priority

- **Parsing speed takes precedence over strict edge-case spec compliance**: Marked must remain the fastest Markdown parser. For **common / real-world issues**, up to ~3–5% slowdown vs `master` is acceptable *only if unavoidable*. For **uncommon / obscure edge cases** (e.g., 1000 nested lists, obscure Unicode whitespace characters, rare spec edge cases), there is **zero slowdown tolerance** — keep within noise via cheap fast-path guards, and do not add heavy state-tracking or pre-scanner complexity. Performance-only PRs adding tricky code should deliver a meaningful speedup (`>= ~5%`), and pure refactors must clearly improve readability/maintainability with zero benchmark regression.
- **Zero Runtime Dependencies**: The core library MUST NOT add any runtime `dependencies` (or `peerDependencies` / `optionalDependencies`) in `package.json`. Keep `devDependencies` minimal — only add them if strictly necessary for the fix or change. Everything must run natively and efficiently.
- **No Hot-Path Waste**: Avoid unnecessary object allocations, deep closures, regex recreation, superfluous string allocations, `.split('\n')` solely to count newlines (use an `indexOf('\n')` loop), and `Object.defineProperty` / `delete` on `Lexer`/`Tokenizer` instances (which transition instances out of V8 fast properties and poison inline caches). Guard regexes and `WeakMap.get` lookups behind cheap pre-checks (`includes('\t')`, `includes('\\')`, first-char checks, active-frame counters), and defer allocations/closures until after early-return guards. Do not unconditionally write uninitialized optional `this.state.*` properties inside hot parsing loops (`Lexer.ts`, `Tokenizer.ts`); writing an uninitialized property (even `= undefined`) on every iteration triggers a V8 hidden-class transition on `this.state` for every `new _Lexer()`, so guard reads/resets behind `if (this.state.prop)` unless the field is always initialized in the constructor. Also watch for algorithmic O(n²) JS loops (not caught by `recheck`).

### 2. Extension-First Architecture (Keep Core Lean)

- **Do NOT add non-spec features to core**: Any Markdown syntax, rendering feature, or parsing option that is not part of the CommonMark or GFM specifications should NOT be merged into core or added behind new configuration options (redirect to `marked.use(...)` extensions). New extension-enabling hooks/APIs (when an extension genuinely cannot be built without them) or small ergonomic CLI flags require maintainer discussion rather than silent addition.
- **Direct users and enhancements to extensions**: Use `marked.use({ extensions, renderer, tokenizer, walkTokens, hooks })`. Marked follows the Open/Closed Principle: provide extension hooks rather than bloating core with endless configuration toggles.
- **Preserve Extension & Override Compatibility**:
  - Prefer `src/Tokenizer.ts` and `src/Renderer.ts` over `src/Lexer.ts` and `src/Parser.ts`; never edit tokenizer output in `Lexer` or renderer output in `Parser`. Keep tokens representing Markdown source/structure rather than output HTML (apply HTML transformations in renderers), and keep internal helpers for `_Tokenizer`, `_Renderer`, and `_Hooks` at module scope.
  - **Each tokenizer owns its own token type(s)**: do not return another tokenizer's token type as a fallback (return `undefined` so the lexer falls through), and whenever a tokenizer, `Lexer`, or helper needs to construct a token that has its own tokenizer method (e.g., `inlineText`, `paragraph`), call that tokenizer method (preserving any override/wrapper fields) instead of constructing the token object literal directly or mutating `token.type`.
  - **Snapshot default rules and prototypes at module load time** when guarding fast paths: never compare against live `block.normal`, `inline.normal.*`, `_Renderer.prototype.*`, or `_TextRenderer.prototype.*` (`_Lexer` aliases `block.normal`/`inline.normal` by reference, so in-place mutations and post-import prototype patches silently bypass custom overrides).
  - Put internal helper regexes under `other` (not `block.*`/`inline.*`), preserve existing rule capture groups, wrap temporary `lexer.state` mutations in `try ... finally`, and avoid module-level mutable globals or mutating shared `marked.defaults.*`.
  - Guard loops and trackers over overridable rules/tokenizers: use `exec` + non-empty `cap[0]` instead of `while (rule.test(s)) s = s.replace(rule, '')`, avoid `replace(..., (...args) => ...)` (breaks on named capture groups), and guard against custom tokenizers changing `token.raw` newline counts.
  - **Avoid unnecessary breaking changes**: prefer non-breaking alternatives (e.g., non-capturing groups `(?:...)`, additive helper rules) for `Lexer.rules`, token shapes, and public APIs whenever feasible; only introduce a breaking change (`fix!:` / `feat!:`) when a non-breaking fix would be hacky, slow, or impossible for a real architectural or spec fix.

### 3. Security & Scope Boundaries

- **No Sanitization in Core**: Marked's single responsibility is translating Markdown into HTML. Marked deliberately does NOT sanitize HTML output. Do not attempt to add sanitization logic into core; users must use sanitizers like DOMPurify on the output.
- **No Non-Spec Markdown Limits**: Never limit Markdown input or nesting unless the limit is part of the CommonMark specification (for example, do not cap the number of nested blockquotes, lists, or other nestable tokens). Limits explicitly defined by the CommonMark spec — such as limiting link labels to at most 999 characters — are allowed.
- **ReDoS Awareness**: Avoid nested quantifiers `(a+)+` or overlapping alternations that can lead to catastrophic regex backtracking. If introducing or heavily modifying complex regex patterns in `src/rules.ts`, check for backtracking risks.
- **Browser & Runtime Compatibility**: Do not introduce Node-only built-ins or globals (`node:*`, `Buffer`, `process`) in `src/` (only `bin/` is Node-only).
- **Graceful Failure**: Marked must never throw unhandled exceptions or crash on malformed Markdown input. Treat unexpected syntax as plain text according to spec.

### Priority Label Hierarchy

1. **L0 - Security**: ReDoS vulnerabilities, prototype pollution, memory exhaustion crashes.
2. **L1 - Broken / Performance**: Major bugs causing crashes or severe regressions, or performance bottlenecks.
3. **L2 - Annoying**: Minor bugs where a workaround exists.
4. **RR - Refactor & Re-engineer**: Optimizing execution speed, reducing memory footprint, improving maintainability.
5. **NFS - New Feature (Spec)**: Capabilities required by CommonMark/GFM that do not compromise speed.
6. **NFU / NFE - Non-Spec Requests**: Direct to extensions (`marked.use(...)`).

---

## 3. Build & Test Workflow for Agents

### Critical: Build Before Testing

Tests execute against the compiled bundle in `lib/marked.esm.js`. Therefore, **you MUST compile after editing `src/` before running tests**:

```bash
# Fast build (transpiles TS to ESM and UMD bundles with esbuild)
npm run build:esbuild

# Full build (transpiles code, bundles type definitions, and generates man pages)
npm run build
```

### Essential NPM Scripts

- `npm run build:esbuild`: Fast build using esbuild. Use this during iterative development and test runs.
- `npm run test:only`: Builds and runs spec tests and unit tests with Node's `--test-only` flag.
- `npm run test:unit`: Runs all unit tests (`test/unit/*.test.js`).
- `npm run test:specs`: Runs the spec test suite (CommonMark, GFM, new, original, redos).
- `npm run test:lint` / `npm run lint`: Runs ESLint / auto-fixes formatting.
- `npm run test:types`: Validates TypeScript types (`tsc` + `attw`).
- `npm run test:recheck`: Runs `recheck` to scan regex patterns for exponential or polynomial backtracking (run when backtracking concerns are noted). Supports filtering with dot notation and an optional `--safe` flag (e.g. `npm run test:recheck -- other.endingHash`, `npm run test:recheck -- inline`, `npm run test:recheck -- --safe`). By default, safe regexps are omitted from output unless `--safe` is specified.
- `npm run test`: Full test suite (cleans build, builds docs, runs spec, unit, umd, cjs, types, lint).
- `npm run bench`: Runs performance benchmark comparisons against CommonMark and Markdown-it.
- `npm run rules`: Outputs the compiled regex rules from `src/rules.ts` (e.g. `npm run rules -- block.gfm.item`).
- `npm run build:reset`: Cleans up `./lib` and `./public` build artifacts.

### Writing Parsing Spec Tests (Preferred for Parsing)

When writing tests for parsing behavior or Markdown-to-HTML output, **prefer adding spec tests in `test/specs/new/`** instead of unit tests:

1. Create a pair of files:
   - `test/specs/new/<test_name>.md`: The input Markdown.
   - `test/specs/new/<test_name>.html`: The expected HTML output.
2. **Exact Output / Whitespace Comparison (`renderExact: true`)**:
   By default, the spec test runner uses an HTML differ that normalizes whitespace (including tabs and Unicode whitespace such as `\u00a0`, `\u2003`, `\u3000`) and ignores minor structural spacing. If your test requires exact output verification that the HTML differ does not catch (such as leading/trailing spaces, tab preservation, Unicode whitespace, indentation, or trailing newline changes), add `renderExact: true` in the YAML front-matter of the `.md` file:

   ```markdown
   ---
   renderExact: true
   ---
   ```

3. **Spec Options**: You can configure Marked options in front-matter as needed (e.g. `gfm: false`, `pedantic: true`, `breaks: true`).
4. **No Duplicate CommonMark / GFM Fixtures & Proper Placement**: Avoid separate `gfm: false` and `gfm: true`/default fixtures when syntax behaves identically across both flavors. Keep `test/specs/new/` strictly to paired `<name>.md` and `<name>.html` files (no `.js`, `.cjs`, `.mjs`, `.json`, or unpaired `.md`/`.html` files), and place ReDoS, quadratic-time, and deep-nesting regression tests in `test/specs/redos/` (`.cjs` generators are only for `test/specs/redos/`).
5. **Spec Source-of-Truth & `shouldFail`**: For GFM (`gfm: true`), GitHub's live rendering (`/markdown` API) wins when it diverges from the frozen `0.29` GFM spec: usually follow **GFM Readme** (`gfm-readme`, `mode: "markdown"`), though some features match **GFM Comment** (`gfm-comment`, `mode: "gfm"`), such as task lists (and `breaks: true`). For `pedantic: true`, follow Original `Markdown.pl` unless doing so would break long-standing `marked` pedantic behavior. Fixing `shouldFail` tests in `test/specs/commonmark/` or `test/specs/gfm/` is welcome as long as it introduces no slowdown or disproportionate complexity.
6. **Running a Single Spec Test (`only: true`)**:
   To run only a specific spec test during development, add `only: true` to the YAML front-matter of the `.md` file:

   ```markdown
   ---
   only: true
   ---
   ```

   Then run `npm run test:only` (or `npm run test:specs:only`).

### Writing & Running Unit Tests

Unit tests (`test/unit/*.test.js`) are ONLY for behaviors that a `test/specs/new/` `.md`/`.html` pair with standard front-matter (`gfm`, `pedantic`, `breaks`, `renderExact`) cannot test — e.g., JavaScript API methods (`parseInline`, `lexer`, `walkTokens`), AST token inspection, custom `marked.use(...)` extensions/renderers/tokenizers/hooks, `async: true`, `silent: false` error handling, or CLI behavior. Add unit tests to the appropriate existing file (`marked.test.js`, `Lexer.test.js`, `Parser.test.js`, `Hooks.test.js`, `instance.test.js`, `bin.test.js`, `demo*.test.js`) rather than creating new files unless strictly necessary (e.g., a brand-new module or subsystem), and ensure mock/override tests assert observable, distinct behavior that fails if the fix is reverted. Unit tests use the built-in Node.js test runner (`node:test`) and `node:assert`:

```javascript
import { marked } from '../../lib/marked.esm.js';
import { describe, it } from 'node:test';
import assert from 'node:assert';

describe('parseInline', () => {
  it('should parse inline markdown without paragraph tags', () => {
    assert.strictEqual(marked.parseInline('**Hello** _world_'), '<strong>Hello</strong> <em>world</em>');
  });
});
```

To run a single test during development:

1. Mark the target test or suite with `it.only(...)` or `describe.only(...)`.
2. Run `npm run test:only` (which runs `npm run build` and tests with `--test-only`).

---

## 4. Coding Conventions & Best Practices

1. **Working with Regular Expressions (`src/rules.ts`)**:
   - Define all regexes in `src/rules.ts` (never inline regex literals or `new RegExp(...)` in other `src/` files) and compose them with `edit(...).replace(...).getRegex()` instead of string concatenation.
   - Prefer `[^\n]` over `[^\r\n]` in `src/rules.ts` (`Lexer.lex` already normalizes `\r\n`/`\r` to `\n`), and guard any lookbehind (`(?<=...)` / `(?<!...)`) with `supportsLookbehind`.
   - Use fast lookaheads / delimiter checks before executing heavier regular expressions to fail fast on non-matching text.
   - Verify added/modified rules with `recheck` (`node test/recheck.ts --safe <rule.path>`), including factory-generated regexes and non-`block`/`inline`/`other` objects such as `gfmEmail` that `test/recheck.ts` skips.
2. **Whitespace, Pedantic Mode & Pre-Scanners**:
   - Use ASCII `[ \t]` checks/trimming rather than `.trim()` / `.trimStart()` / `\s` where CommonMark/GFM specifies ASCII spaces/tabs (preserving Unicode whitespace such as `\u00a0`, `\u2003`, `\u3000`).
   - Guard CommonMark/GFM-only behavior with `!this.options.pedantic` so `pedantic: true` (Original `Markdown.pl`) is not unintentionally altered.
   - Keep line trackers, masking pre-scanners, and thresholded caches aligned with actual `Lexer`/`Tokenizer` rules (paragraph-interrupting vs. block-starting rules, `/i` flags, structural vs. literal interior tabs, multi-line link reference definitions, and `silent: true` tag balance in `Parser`).
3. **TypeScript & Types**:
   - Maintain strict typing in `src/Tokens.ts` and `src/MarkedOptions.ts`.
   - Avoid `any` where possible.
   - Ensure changes pass `npm run test:types`, and check generated `lib/marked.d.ts` so internal tracking fields do not leak onto public types (e.g., `Lexer.state`).
4. **Code Style & Maintainability**:
   - Avoid duplicated `.replace(...)` chains in `src/rules.ts` (parameterize shared builders like `createLheading` / `createParagraph` and watch replacement order when `_tag` inside `_htmlInterrupt` contains tag names like `table`) and duplicated blocks across `src/Lexer.ts`, `src/Parser.ts`, `src/Tokenizer.ts`, and `src/helpers.ts` that can share a helper without hot-path overhead.
   - Avoid dead code: unused rules in `src/rules.ts`, no-op `.replace(...)` calls, redundant type casts or `Omit` + re-declarations in `src/MarkedOptions.ts`, redundant checks after type narrowing, and stale/misleading comments (retain exposed `Lexer.rules` keys for backwards compatibility with an explicit comment unless making a planned breaking change).
   - Use consistent, allocation-lean idioms: `regex.test(str)` over `!!regex.exec(str)` / `str.match(regex)` for boolean checks; `regex.exec(str)` over `str.match(regex)` in `src/`; hoist loop-invariant lookups and module-level `Set`s out of loops; `.slice()` over `.substring()`; `.startsWith()` over `.indexOf(...) === 0`; named `CHAR_*` ASCII constants over raw char-code magic numbers; `Record<string, T>` over `{ [index: string]: T }`; and consistent template literals and destructured token parameters in `src/Renderer.ts`.
   - Prefer early-return guard clauses (`if (!cap) return;`) over wrapping long method bodies in `if (cap) { ... }`, keep `let` declarations one per line, and decompose overly long or deeply nested functions into cohesive module-level helpers.
   - Omit redundant `public`, and prefer native `#private` fields/methods over TypeScript `private` so encapsulation is enforced at runtime in JS (avoid converting properties already accessed by JS callers/tests, such as `lexer.tokenizer`, without a breaking-change review).
5. **Commit Messages**:
   - Strictly follow [Conventional Commits](https://www.conventionalcommits.org/):
     - `fix: <description>` (patch release)
     - `feat: <description>` (minor release)
     - `fix!: <description>` or `feat!: <description>` (breaking change / major release)
     - `chore: <description>`, `docs: <description>`, `refactor: <description>`
6. **Git Hygiene & CLI Docs**:
   - Do NOT commit generated build artifacts in `lib/` or `man/marked.1`.
   - Keep option descriptions in `man/marked.1.md` on a single line (`marked-man` turns mid-sentence wraps into forced `.br` breaks in `man/marked.1`).
   - Do NOT commit tests with `only: true` or `.only(...)`.
   - Run `npm run build:reset` before pushing or staging git changes if compiled files appear dirty in git status.
7. **Pull Requests & Demo Links**:
   - **Self-Review with `review-pr`**: Before finalizing a change or opening a PR, run the `review-pr` skill (`.agents/skills/review-pr/SKILL.md`) against your branch/diff to test and verify your changes (code quality, regex/ReDoS safety, breaking changes, test suite, spec compliance, benchmarks, and bundle size) and include the resulting checklist table in the PR description.
   - When submitting a PR that alters parsing or rendering behavior, include demo links in the PR description showing the behavior on the Marked demo page:
     `https://marked.js.org/demo/?text={markdown}&options={options}&version={version}&outputType={outputType}`
   - Query parameters (must be URL-encoded):
     - `text`: Markdown source string to parse.
     - `options`: JSON object string of Marked options (e.g. `{"gfm":true}`).
     - `version`: Any Marked version, typically set to the latest release (e.g., `18.1.2`), or `master`. To compare with reference parsers, set to `commonmark`, `gfm-readme` (usually used for `gfm: true`), or `gfm-comment` (used for `breaks: true` and features like task lists).
     - `outputType`: Display format on the demo page; use `html` to show the output HTML source text or `preview` to show the rendered HTML.
