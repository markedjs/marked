module.exports = {
  // Matching a code span in link text must stay linear over many such links.
  markdown: '[`` ` ``](u)[\\`](u)'.repeat(10000),
  html: `<p>${'<a href="u"><code>`</code></a><a href="u">`</a>'.repeat(10000)}</p>`,
};
