// A lazy line in a list item with a long run of tabs inside it was trimmed with
// an unanchored `[ \t]+$`, which rescanned the run from each of its tabs.
const n = 50000;

module.exports = {
  markdown: '- a\nx' + '\t'.repeat(n) + 'x\n',
  html: `<ul>\n<li>a\nx${'\t'.repeat(n)}x</li>\n</ul>\n`,
};
