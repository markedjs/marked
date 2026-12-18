// A long lazy line in a list item was checked for a tab after its text with an
// unanchored pattern, which backtracked over the whole line from each start.
const n = 50000;

module.exports = {
  markdown: '- a\n  ' + 'a'.repeat(n) + '\noutside\n',
  html: `<ul>\n<li>a\n${'a'.repeat(n)}\noutside</li>\n</ul>\n`,
  options: { gfm: true },
};
