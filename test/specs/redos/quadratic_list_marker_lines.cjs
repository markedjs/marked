// Regression: finding the end of a list item before a lazy line must not lex
// the whole item again at every line of only markers.
const n = 8000;

module.exports = {
  markdown: `* a\n${'  *\nb\n'.repeat(n)}\n- a\n  - b\n  -\nafter`,
  html: `<ul>\n<li>a\n${'*\nb\n'.repeat(n).trimEnd()}</li>\n</ul>\n<ul>\n<li>a\n<ul>\n<li>b</li>\n<li></li>\n</ul>\n</li>\n</ul>\n<p>after</p>\n`,
};
