// Link reference definitions followed by many rows that look like a GFM table
// header and delimiter but have mismatched column counts. The list item tracker
// stripped the definitions again for each of those rows, so it was quadratic.
const n = 5000;

module.exports = [
  {
    markdown: '- [a]: /u\n' + '  [a]: /u\n'.repeat(n) + '  a | b | c\n  ---|---\n'.repeat(n) + 'outside\n',
    html: `<ul>\n<li>${'a | b | c\n---|---\n'.repeat(n)}outside</li>\n</ul>\n`,
    options: { gfm: true },
  },
  {
    markdown: '- > [a]: /u\n' + '  > [a]: /u\n'.repeat(n) + '  > a | b | c\n  > ---|---\n'.repeat(n) + 'outside\n',
    html: `<ul>\n<li><blockquote>\n<p>${'a | b | c\n---|---\n'.repeat(n)}outside</p>\n</blockquote>\n</li>\n</ul>\n`,
    options: { gfm: true },
  },
];
