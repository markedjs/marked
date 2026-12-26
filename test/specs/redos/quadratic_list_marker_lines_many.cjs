// Regression: many lists with lines of only markers must not each lex their
// text again too often, or change how a later small list is parsed.
const n = 150;
const lists = 300;
const list = `* a\n${'  *\nb\n'.repeat(n)}\ntext\n\n`;
const html = `<ul>\n<li>a\n${'*\nb\n'.repeat(n).trimEnd()}</li>\n</ul>\n<p>text</p>\n`;

module.exports = {
  markdown: `${list.repeat(lists)}- a\n  - b\n  -\nafter`,
  html: `${html.repeat(lists)}<ul>\n<li>a\n<ul>\n<li>b</li>\n<li></li>\n</ul>\n</li>\n</ul>\n<p>after</p>\n`,
};
