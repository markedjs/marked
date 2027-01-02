module.exports = {
  markdown: '  ~~~\n' + 'one\n two\n  three\n   four\n\n'.repeat(500) + '  end\n  ~~~',
  html: '<pre><code>' + 'one\ntwo\nthree\n four\n\n'.repeat(500) + 'end\n</code></pre>\n',
  renderExact: true,
};
