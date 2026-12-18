// Deeply nested emphasis/strikethrough delimiters and unmatched mid-run /
// rule-9 scans previously overflowed the call stack or ran in quadratic time
// (issue #4286). These sizes exceed the spec harness stack/time budget on master.
module.exports = [
  {
    markdown: `${'*a '.repeat(3500)}b${' c*'.repeat(3500)}`,
    html: `<p>${'<em>a '.repeat(3500)}b${' c</em>'.repeat(3500)}</p>\n`,
  },
  {
    markdown: `${'_a '.repeat(3500)}b${' c_'.repeat(3500)}`,
    html: `<p>${'<em>a '.repeat(3500)}b${' c</em>'.repeat(3500)}</p>\n`,
  },
  {
    markdown: `${'**a '.repeat(3500)}b${' c**'.repeat(3500)}`,
    html: `<p>${'<strong>a '.repeat(3500)}b${' c</strong>'.repeat(3500)}</p>\n`,
  },
  {
    markdown: `${'~a '.repeat(3500)}b${' c~'.repeat(3500)}`,
    html: `<p>${'<del>a '.repeat(3500)}b${' c</del>'.repeat(3500)}</p>\n`,
  },
  {
    markdown: '**a*b '.repeat(3000),
    html: `<p>${'**a*b '.repeat(3000)}</p>\n`,
  },
  {
    markdown: 'x**a **b e**** '.repeat(2000),
    html: `<p>${'x**a <strong>b e</strong>** '.repeat(2000)}</p>\n`,
  },
];
