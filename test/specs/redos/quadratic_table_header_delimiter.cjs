const colonTable = (header) => `<table>\n<thead>\n<tr>\n<th align="left">${header}</th>\n</tr>\n</thead>\n<tbody><tr>\n<td align="left">x</td>\n</tr>\n</tbody></table>\n`;
const colonPair = (header, tail) => `${colonTable(header)}${tail}<p>:---\nx</p>\n`;

module.exports = [
  {
    markdown: '[a]: /b\n-|-\n'.repeat(10000),
    html: `<p>-|-\n${'<a href="/b">a</a>: /b\n-|-\n'.repeat(9999).slice(0, -1)}</p>\n`,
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
    markdown: 'x\n+\n:---\n'.repeat(16000),
    html: `<p>x</p>\n${colonPair('+', '<ul>\n<li></li>\n</ul>\n').repeat(7999)}${colonTable('+')}<ul>\n<li></li>\n</ul>\n<p>:---</p>\n`,
    options: { renderExact: true },
  },
  {
    markdown: 'x\n2.\n:---\n'.repeat(16000),
    html: `<p>x</p>\n${colonPair('2.', '<ol start="2">\n<li></li>\n</ol>\n').repeat(7999)}${colonTable('2.')}<ol start="2">\n<li></li>\n</ol>\n<p>:---</p>\n`,
    options: { renderExact: true },
  },
  {
    markdown: 'x\n    a\n:---\n'.repeat(12000),
    html: `<p>x</p>\n${colonPair('a', '<pre><code>a\n</code></pre>\n').repeat(5999)}${colonTable('a')}<pre><code>a\n</code></pre>\n<p>:---</p>\n`,
    options: { renderExact: true },
  },
  {
    markdown: 'x\na|b\n-|-\n+\n'.repeat(10000),
    html: '<p>x</p>\n<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n</table>\n<ul>\n<li></li>\n</ul>\n'.repeat(10000),
    options: { renderExact: true },
  },
  {
    markdown: `- - <div>\n${'  - <div>\n'.repeat(15000)}-|-\n`,
    html: `<ul>\n<li><ul>\n${'<li><div></li>\n'.repeat(15001)}</ul>\n</li>\n</ul>\n<p>-|-</p>\n`,
    options: { renderExact: true },
  },
];
