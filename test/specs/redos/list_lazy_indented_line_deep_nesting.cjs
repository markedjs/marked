module.exports = {
  markdown: '1.   - ' + '1.  '.repeat(600) + 'a\n' + '    b\n'.repeat(300),
  html: '<ol><li><ul><li>' + '<ol><li>'.repeat(600) + 'a' + '\nb'.repeat(300) + '</li></ol>'.repeat(600) + '</li></ul></li></ol>',
};
