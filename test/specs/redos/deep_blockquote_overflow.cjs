module.exports = {
  markdown: '> '.repeat(5000) + 'x\n',
  html: '<blockquote>\n'.repeat(501) + `<p>${'&gt; '.repeat(4499)}x</p>\n` + '</blockquote>\n'.repeat(501),
};
