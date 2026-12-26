// The search for the end of a link text with backticks must not read the rest of
// the source again at every bracket or backtick.
const n = 40000;

// Backtick runs in the destinations hide the brackets between them from the search.
const links = Array.from({ length: 200 }, (_, i) => ['`'.repeat(i + 1), '`'.repeat(i + 2)]);
const runs = Array.from({ length: 201 }, (_, i) => '`'.repeat(i + 202));

module.exports = [
  {
    markdown: '[a '.repeat(n) + '`',
    html: `<p>${'[a '.repeat(n)}\`</p>`,
  },
  {
    markdown: ')' + '[a`]('.repeat(n),
    html: `<p>)${'[a<code>]([a</code>]('.repeat(n / 2)}</p>`,
  },
  {
    markdown: `[${'`'.repeat(2 * n)} a](/u)`,
    html: `<p><a href="/u">${'`'.repeat(2 * n)} a</a></p>`,
  },
  {
    markdown: `${links.map(([a, b]) => `[x](${a}a${b})[`).join('')}${runs.join(' ')} a](u)${' b'.repeat(n)} ${runs.at(-1)}`,
    html: `<p>${links.map(([a, b]) => `<a href="${`${a}a${b}`.replaceAll('`', '%60')}">x</a>[`).join('')}${runs.slice(0, -1).join(' ')} <code>a](u)${' b'.repeat(n)}</code></p>`,
  },
];
