// The search for the end of a link text with backticks must not read the rest of
// the source again at every bracket.
const n = 40000;

module.exports = [
  {
    markdown: '[a '.repeat(n) + '`',
    html: `<p>${'[a '.repeat(n)}\`</p>`,
  },
  {
    markdown: '[a`]('.repeat(n),
    html: `<p>${'[a<code>]([a</code>]('.repeat(n / 2)}</p>`,
  },
  {
    markdown: '*[a ``` b*](u)*' + ' `c`'.repeat(n),
    html: `<p><em><a href="u">a \`\`\` b*</a></em>${' <code>c</code>'.repeat(n)}</p>`,
  },
];
