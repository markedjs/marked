// Regression: lines of only markers after a deeply nested list must keep their
// paragraph open when lexing the item ahead takes too much text.
const depth = 200;
const n = 800;

module.exports = {
  markdown: `* ${'- '.repeat(depth)}a\n${'\n  c\n  *\nb\n'.repeat(n)}`,
  html: `<ul>\n<li>${'<ul>\n<li>'.repeat(depth)}a</li>\n</ul>\n${'</li>\n</ul>\n'.repeat(depth - 1)}${'<p>c\n*\nb</p>\n'.repeat(n)}</li>\n</ul>\n`,
};
