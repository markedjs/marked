import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*)?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/;

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const pkgVersion = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const markedManPkg = createRequire(import.meta.url).resolve('marked-man/package.json');
const markedMan = path.join(path.dirname(markedManPkg), JSON.parse(readFileSync(markedManPkg, 'utf8')).bin['marked-man']);
const source = path.join(root, 'man', 'marked.1.md');
const version = process.env.SEMANTIC_RELEASE_NEXT_VERSION || pkgVersion;

if (/\s/.test(version) || !SEMVER.test(version)) {
  throw new Error(`Invalid version for the man page: ${JSON.stringify(version)}`);
}

writeFileSync(path.join(root, 'man', 'marked.1'), execFileSync(process.execPath, [markedMan, '--man-version', version, source], { encoding: 'utf8' }));
