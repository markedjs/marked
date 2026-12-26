// Regression: lines of only markers inside many nested lists and blockquotes
// must keep their paragraph open when lexing the item ahead takes too much text.
const depth = 80;
const n = 40;

module.exports = {
  markdown: `${'- > '.repeat(depth)}${'word '.repeat(400)}\n${`${'  > '.repeat(depth)}*\nx\n`.repeat(n)}`,
  html: `${'<ul>\n<li>\n<blockquote>\n'.repeat(depth)}<p>${'word '.repeat(400).trim()}\n${'*\nx\n'.repeat(n).trimEnd()}</p>\n${'</blockquote>\n</li>\n</ul>\n'.repeat(depth)}`,
};
