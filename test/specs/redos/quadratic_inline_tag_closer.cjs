// Unterminated inline declarations, comments, processing instructions, and
// CDATA sections inside link labels and inline text must not rescan to the end
// of the string at every opener.
const n = 35000;
const decl = '<!a '.repeat(n);
const declEsc = '&lt;!a '.repeat(n);
const comment = '<!-- '.repeat(n);
const commentEsc = '&lt;!-- '.repeat(n);
const pi = '<? '.repeat(n);
const piEsc = '&lt;? '.repeat(n);
const cdata = '<![CDATA[] ] '.repeat(n);
const cdataEsc = '&lt;![CDATA[] ] '.repeat(n);
const maskedComment = '<!--a>'.repeat(n);
const maskedCommentEsc = '&lt;!--a&gt;'.repeat(n);

module.exports = [
  {
    markdown: `[${decl}](x)`,
    html: `<p><a href="x">${declEsc}</a></p>\n`,
  },
  {
    markdown: `[${decl}][r]\n\n[r]: x`,
    html: `<p><a href="x">${declEsc}</a></p>\n`,
  },
  {
    markdown: `[<!a >${decl}](x)`,
    html: `<p><a href="x"><!a >${declEsc}</a></p>\n`,
  },
  {
    markdown: `[${comment}](x)>`,
    html: `<p><a href="x">${commentEsc}</a>&gt;</p>\n`,
  },
  {
    markdown: `[${pi}](x)>`,
    html: `<p><a href="x">${piEsc}</a>&gt;</p>\n`,
  },
  {
    markdown: `[${cdata}](x)>`,
    html: `<p><a href="x">${cdataEsc}</a>&gt;</p>\n`,
  },
  {
    markdown: `*x ${maskedComment} x*`,
    html: `<p><em>x ${maskedCommentEsc} x</em></p>\n`,
  },
];
