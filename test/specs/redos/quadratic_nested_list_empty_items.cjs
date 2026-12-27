// Regression: an empty item and a lazy line at each of 150 levels: every level
// is lexed ahead to find its end, which must not lex the nested text again and
// again or use up what the other levels need.
const depth = 150;
let markdown = '';
for (let i = 0; i < depth; i++) {
  markdown += `${'  '.repeat(i)}- a\n`;
}
for (let i = depth; i > 0; i--) {
  markdown += `${'  '.repeat(i)}-\n${'  '.repeat(i - 1)}x\n`;
}

module.exports = {
  markdown,
  html: `${'<ul>\n<li>a\n'.repeat(depth - 1)}<ul>\n<li>\n<h2>a</h2>\n</li>\n</ul>\n${'<h2>x</h2>\n</li>\n</ul>\n'.repeat(depth - 1)}<p>x</p>\n`,
};
