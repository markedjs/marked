module.exports = {
  markdown: '> - a\nlazy\n'.repeat(15000),
  html: `<blockquote>\n<ul>\n${'<li>a\nlazy</li>\n'.repeat(15000)}</ul>\n</blockquote>\n`,
  options: { renderExact: true },
};
