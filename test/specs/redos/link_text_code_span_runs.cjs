module.exports = [
  {
    // Link text whose code span closes on a backtick run of the same length:
    // finding where the text ends must stay linear over many such links.
    markdown: '[`` ` ``](u)[\\`](u)'.repeat(10000),
    html: `<p>${'<a href="u"><code>`</code></a><a href="u">`</a>'.repeat(10000)}</p>`,
  },
  {
    // A backtick run in the link text may close past the regex match. Only
    // the match is scanned, so later links don't rescan the rest of the
    // paragraph, and these keep the regex result.
    markdown: '[`a``](x)`'.repeat(10001),
    html: `<p><a href="x">\`a\`\`</a>${'<code>[</code>a<code>](x)`[`a</code>](x)'.repeat(5000)}\`</p>`,
  },
  {
    markdown: '[``a`](x)` ['.repeat(8001),
    html: `<p><a href="x">\`\`a\`</a>${'<code> [[``a</code>](x)'.repeat(8000)}\` [</p>`,
  },
  {
    markdown: '[``[`](x) '.repeat(10000),
    html: `<p>${'<a href="x">``[`</a> '.repeat(10000)}</p>`,
  },
  {
    markdown: '[` [ ``](x) '.repeat(8001),
    html: `<p>${'<a href="x">` [ ``</a> '.repeat(8001)}</p>`,
  },
];
