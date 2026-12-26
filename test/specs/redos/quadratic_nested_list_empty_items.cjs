// Regression: an empty item and a lazy line at every level of a deep list must
// not lex the nested text again and again. This only checks the time: a list
// this deep needs more lookahead than there is.
const depth = 200;
let markdown = '';
for (let i = 0; i < depth; i++) {
  markdown += `${'  '.repeat(i)}- a\n`;
}
for (let i = depth; i > 0; i--) {
  markdown += `${'  '.repeat(i)}-\n${'  '.repeat(i - 1)}x\n`;
}

module.exports = {
  markdown,
  options: { renderOk: true },
};
