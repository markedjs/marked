module.exports = [
  {
    markdown: '[a]: /b\n-|-\n'.repeat(7000),
    html: `<p>-|-\n${'<a href="/b">a</a>: /b\n-|-\n'.repeat(6999).slice(0, -1)}</p>\n`,
    options: { renderExact: true },
  },
  {
    markdown: 'x\n[a]: /b\n-|-\n'.repeat(7000),
    html: `<p>${'x\n[a]: /b\n-|-\n'.repeat(7000).slice(0, -1)}</p>\n`,
    options: { renderExact: true },
  },
  {
    markdown: 'x\n+\n-|-\n'.repeat(7000),
    html: `<p>${'x\n+\n-|-\n'.repeat(7000).slice(0, -1)}</p>\n`,
    options: { renderExact: true },
  },
  {
    markdown: 'x\n2.\n-|-\n'.repeat(7000),
    html: `<p>${'x\n2.\n-|-\n'.repeat(7000).slice(0, -1)}</p>\n`,
    options: { renderExact: true },
  },
  {
    markdown: `- - <div>\n${'  - <div>\n'.repeat(15000)}-|-\n`,
    html: `<ul>\n<li><ul>\n${'<li><div></li>\n'.repeat(15001)}</ul>\n</li>\n</ul>\n<p>-|-</p>\n`,
    options: { renderExact: true },
  },
];
