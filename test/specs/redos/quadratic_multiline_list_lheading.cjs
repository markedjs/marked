module.exports = [
  {
    markdown: `- a\n${'a\n'.repeat(25000)}`,
    html: `<ul>\n<li>a\n${'a\n'.repeat(24999)}a</li>\n</ul>\n`,
  },
  {
    markdown: `- a\n${'  a\n'.repeat(25000)}`,
    html: `<ul>\n<li>a\n${'a\n'.repeat(24999)}a</li>\n</ul>\n`,
  },
];
