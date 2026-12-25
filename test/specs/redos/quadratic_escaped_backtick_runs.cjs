// An escaped backtick cuts a backtick run short. Runs left without a closer of
// the same length must not each rescan to the end of the string.
const n = 50000;
const runs = '\\``'.repeat(n);
const html = '``'.repeat(n);

module.exports = [
  {
    markdown: runs,
    html: `<p>${html}</p>\n`,
  },
  {
    markdown: `*x* ${runs}`,
    html: `<p><em>x</em> ${html}</p>\n`,
  },
  {
    markdown: `[${runs}](x)`,
    html: `<p><a href="x">${html}</a></p>\n`,
  },
  {
    markdown: `[${runs}\\[](x)`,
    html: `<p><a href="x">${html}[</a></p>\n`,
  },
  {
    markdown: `[${runs}<a](x)>`,
    html: `<p><a href="x">${html}&lt;a</a>&gt;</p>\n`,
  },
];
