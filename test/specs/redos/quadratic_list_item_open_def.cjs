// A link reference definition left open in a list item, by its label or its title,
// followed by many lines that look like list items. Its text is only checked again
// once a line holds what could close it, so it is not scanned for each of them.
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
];
