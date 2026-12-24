// Each quote ends before the unquoted line, so the rest of the document must
// not be scanned for lazy continuation lines.
const quotes = {
  '> # h': '<h1>h</h1>\n',
  '>\t# h': '<h1>h</h1>\n',
  '> a\n> # h': '<p>a</p>\n<h1>h</h1>\n',
  '> a\n> ===': '<h1>a</h1>\n',
  '> ***': '<hr>\n',
  '> ```\n> x': '<pre><code>x\n</code></pre>\n',
  '> <!-- c -->': '<!-- c -->',
  '> |a|\n> |-|': '<table>\n<thead>\n<tr>\n<th>a</th>\n</tr>\n</thead>\n</table>\n',
  '> - # h': '<ul>\n<li><h1>h</h1>\n</li>\n</ul>\n',
  '> > # h': '<blockquote>\n<h1>h</h1>\n</blockquote>\n',
  '> > a\n> >': '<blockquote>\n<p>a</p>\n</blockquote>\n',
};

module.exports = Object.entries(quotes).map(([markdown, html]) => ({
  markdown: `${markdown}\nb\n`.repeat(10000),
  html: `<blockquote>\n${html}</blockquote>\n<p>b</p>\n`.repeat(10000),
}));
