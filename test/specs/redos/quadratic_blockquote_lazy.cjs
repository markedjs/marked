module.exports = {
  markdown: '> y\nlazy\n'.repeat(50000),
  html: `<blockquote>\n<p>${'y\nlazy\n'.repeat(50000).trimEnd()}</p>\n</blockquote>\n`,
};
