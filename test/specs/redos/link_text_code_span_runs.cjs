let distinctRuns = '';
let distinctRunsHtml = '';
for (let k = 1; k <= 400; k++) {
  distinctRuns += `[${'`'.repeat(k)}](x)`;
  distinctRunsHtml += `<a href="x">${'`'.repeat(k)}</a>`;
}

module.exports = [
  {
    // Link text whose code span closes on a backtick run of the same length:
    // finding where the text ends must stay linear over many such links.
    markdown: '[`` ` ``](u)[\\`](u)'.repeat(10000),
    html: `<p>${'<a href="u"><code>`</code></a><a href="u">`</a>'.repeat(10000)}</p>`,
  },
  {
    // Every backtick run has a different length, so none closes a code span
    // and each search for a closing run reaches the end of the paragraph.
    markdown: distinctRuns,
    html: `<p>${distinctRunsHtml}</p>`,
  },
  {
    // The regex and the code spans disagree on where each link text ends, and
    // the code span closes past the regex match. Only the match is scanned,
    // so later links don't rescan the rest of the paragraph.
    markdown: '[`a``](x)`'.repeat(10001),
    html: `<p><a href="x">\`a\`\`</a>${'<code>[</code>a<code>](x)`[`a</code>](x)'.repeat(5000)}\`</p>`,
  },
  {
    markdown: '[``a`](x)` ['.repeat(8001),
    html: `<p><a href="x">\`\`a\`</a>${'<code> [[``a</code>](x)'.repeat(8000)}\` [</p>`,
  },
  {
    markdown: '[``[`](x) '.repeat(10000),
    html: `<p>${'[<code>[`](x) [</code>[<code>](x) [``[</code>](x) '.repeat(3333)}[\`\`[\`](x) </p>`,
  },
  {
    markdown: '[` [ ``](x) '.repeat(8001),
    html: `<p>${'[<code> [ ``](x) [</code> <a href="x"> ``</a> '.repeat(4000)}[\` <a href="x"> \`\`</a> </p>`,
  },
];
