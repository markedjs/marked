# Security Policy

The only completely secure system is the one that doesn't exist in the first place.
Having said that, we take the security of Marked very seriously.

## Reporting a Vulnerability

Please disclose potential security issues by email to the project [committers](https://marked.js.org/authors) as well as the [listed owners within NPM](https://docs.npmjs.com/cli/owner).
We will provide an initial assessment of security reports within 48 hours and should apply patches within 2 weeks
(also, feel free to contribute a fix for the issue).

## Denial of Service (DoS)

Untrusted Markdown should be parsed inside a [worker](https://marked.js.org/using_advanced#workers) (such as a Node.js worker thread or a browser Web Worker) with a timeout so execution can be terminated if it takes too long.

Because untrusted input should be isolated in a worker, Denial of Service (DoS) issues caused by malicious or poorly formatted Markdown—such as nesting thousands of any specific token—will not be accepted as security vulnerabilities.

The only type of DoS report that will be accepted as a security vulnerability is one where the proof of concept (PoC) could accidentally be caused by trusted Markdown (for example https://github.com/markedjs/marked/security/advisories/GHSA-6v9c-7cg6-27q7).

