// Link reference definitions followed by many rows that look like a GFM table
// header and delimiter but have mismatched column counts. The list item tracker
// stripped the definitions again for each of those rows, so it was quadratic.
const n = 5000;
// The first case uses fewer rows and more definitions, so the definition
// stripping stays the quadratic part (definitions x rows). Long table-like
// paragraphs in list items are also slow in lheading (see #4334).
const defs = 25000;
const rows = 1500;

module.exports = [
  {
    markdown: '- [a]: /u\n' + '  [a]: /u\n'.repeat(defs) + '  a | b | c\n  ---|---\n'.repeat(rows) + 'outside\n',
    html: `<ul>\n<li>${'a | b | c\n---|---\n'.repeat(rows)}outside</li>\n</ul>\n`,
    options: { gfm: true },
  },
  {
    markdown: '- > [a]: /u\n' + '  > [a]: /u\n'.repeat(n) + '  > a | b | c\n  > ---|---\n'.repeat(n) + 'outside\n',
    html: `<ul>\n<li><blockquote>\n<p>${'a | b | c\n---|---\n'.repeat(n)}outside</p>\n</blockquote>\n</li>\n</ul>\n`,
    options: { gfm: true },
  },
];
