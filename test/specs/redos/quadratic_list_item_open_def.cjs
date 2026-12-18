// A link reference definition left open in a list item, by its label or its title,
// followed by many lines that look like list items. Its text is only checked again
// once a line holds what could close it, so it is not scanned for each of them.
// A delimiter escaped by a backslash does not close it.
const n = 20000;

module.exports = [
  {
    markdown: '- [a\n' + '  2. b\n'.repeat(n) + 'outside\n',
    html: `<ul>\n<li>[a\n${'2. b\n'.repeat(n)}outside</li>\n</ul>\n`,
  },
  {
    markdown: '- [a]: /u\n  "t\n' + '  2. b\n'.repeat(n) + 'outside\n',
    html: `<ul>\n<li>&quot;t\n${'2. b\n'.repeat(n)}outside</li>\n</ul>\n`,
  },
  {
    markdown: '- [a\n' + '  2. \\]\n'.repeat(n) + 'outside\n',
    html: `<ul>\n<li>[a\n${'2. ]\n'.repeat(n)}outside</li>\n</ul>\n`,
  },
  {
    markdown: '- [a]: /u\n  "t\n' + '  2. \\"\n'.repeat(n) + 'outside\n',
    html: `<ul>\n<li>&quot;t\n${'2. &quot;\n'.repeat(n)}outside</li>\n</ul>\n`,
  },
  {
    markdown: "- [a]: /u\n  't\n" + "  2. \\'\n".repeat(n) + 'outside\n',
    html: `<ul>\n<li>&#39;t\n${'2. &#39;\n'.repeat(n)}outside</li>\n</ul>\n`,
  },
  {
    markdown: '- [a]: /u\n  (t\n' + '  2. \\)\n'.repeat(n) + 'outside\n',
    html: `<ul>\n<li>(t\n${'2. )\n'.repeat(n)}outside</li>\n</ul>\n`,
  },
];
