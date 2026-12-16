// Every level scans the lines of all deeper levels, so the work done on the
// indentation of each line has to stay small.
const n = 800;
const items = Array.from({ length: n }, (_, i) => `${'  '.repeat(i)}- a`);

module.exports = {
  markdown: items.join('\n'),
  html: `${'<ul><li>a'.repeat(n)}${'</li></ul>'.repeat(n)}`,
};
