module.exports = [
  {
    markdown: `- a\n${'a\n'.repeat(25000)}`,
    html: `<ul>\n<li>a\n${'a\n'.repeat(24999)}a</li>\n</ul>\n`,
  },
  {
    markdown: `- a\n${'  a\n'.repeat(25000)}`,
    html: `<ul>\n<li>a\n${'a\n'.repeat(24999)}a</li>\n</ul>\n`,
  },
  // An interrupting block before the setext underline must not revive
  // the quadratic scan either.
  {
    markdown: `- a\n${'  a\n'.repeat(25000)}  # h\n  ===\n`,
    html: `<ul>\n<li>a\n${'a\n'.repeat(24999)}a<h1>h</h1>\n===</li>\n</ul>\n`,
  },
  {
    markdown: `- a\n${'  a\n'.repeat(25000)}  > q\n  ===\n`,
    html: `<ul>\n<li>a\n${'a\n'.repeat(24999)}a<blockquote>\n<p>q\n===</p>\n</blockquote>\n</li>\n</ul>\n`,
  },
  {
    markdown: `- a\n${'  a\n'.repeat(25000)}  ***\n  ===\n`,
    html: `<ul>\n<li>a\n${'a\n'.repeat(24999)}a<hr>\n===</li>\n</ul>\n`,
  },
  {
    markdown: `- a\n${'  a\n'.repeat(25000)}  \`\`\`\n  x\n  \`\`\`\n  ===\n`,
    html: `<ul>\n<li>a\n${'a\n'.repeat(24999)}a<pre><code>x\n</code></pre>\n===</li>\n</ul>\n`,
  },
  {
    markdown: `- a\n${'  a\n'.repeat(25000)}  | x |\n  |---|\n  ===\n`,
    html: `<ul>\n<li>a\n${'a\n'.repeat(24999)}a<table>\n<thead>\n<tr>\n<th>x</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>===</td>\n</tr>\n</tbody></table>\n</li>\n</ul>\n`,
  },
  {
    markdown: `- a\n${'  2. x\n  a\n'.repeat(12500)}`,
    html: `<ul>\n<li>a\n${'2. x\na\n'.repeat(12499)}2. x\na</li>\n</ul>\n`,
  },
  {
    markdown: `- a\n${'  |---|---|\n  a\n'.repeat(12500)}`,
    html: `<ul>\n<li>a\n${'|---|---|\na\n'.repeat(12499)}|---|---|\na</li>\n</ul>\n`,
  },
  {
    markdown: `- a\n${'  |\n  a\n'.repeat(12500)}`,
    html: `<ul>\n<li>a\n${'|\na\n'.repeat(12499)}|\na</li>\n</ul>\n`,
  },
];
