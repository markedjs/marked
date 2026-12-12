module.exports = {
  markdown: '> - a\nlazy\n'.repeat(5000),
  html: `<blockquote>\n<ul>\n${'<li>a\nlazy</li>\n'.repeat(5000)}</ul>\n</blockquote>\n`,
};
