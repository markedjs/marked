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
];
