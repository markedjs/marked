const DEPTH = 650;
const EXTRA = 2350;

module.exports = {
  markdown: '> '.repeat(DEPTH + EXTRA) + 'x\n',
  html: '<blockquote>\n'.repeat(DEPTH) + '<p>' + '&gt; '.repeat(EXTRA) + 'x</p>\n' + '</blockquote>\n'.repeat(DEPTH),
};
