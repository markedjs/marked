// An embedded image is one long run of characters. Rules that repeated a group for
// every one of them used up the backtracking stack of the regex engine, and V8 threw
// "RangeError: Maximum call stack size exceeded".
const image = `data:image/png;base64,${'A'.repeat(9000000)}`;
const img = `<img src="${image}" alt="photo">`;
const options = { renderExact: true };

module.exports = [
  {
    // inline.link and block.lheading
    markdown: `![photo](${image})\n\ntext`,
    html: `<p>${img}</p>\n<p>text</p>\n`,
    options,
  },
  {
    // a link destination in angle brackets
    markdown: `![photo](<${image}>)`,
    html: `<p>${img}</p>\n`,
    options,
  },
  {
    // the destination of a definition
    markdown: `![photo][image]\n\n[image]: <${image}>`,
    html: `<p>${img}</p>\n`,
    options,
  },
  {
    // block.lheadingAfterDef and the destination in inline.blockSkip
    markdown: `[a]: /b\n![photo](${image})\n*text*`,
    html: `<p>${img}\n<em>text</em></p>\n`,
    options,
  },
  {
    // parentheses in the destination, in inline.blockSkip
    markdown: `![photo](/resize(${image})) *text*`,
    html: `<p><img src="/resize(${image})" alt="photo"> <em>text</em></p>\n`,
    options,
  },
  {
    // the label of a definition and the link text in inline.blockSkip
    markdown: `[${img}](/photo) *text*`,
    html: `<p><a href="/photo">${img}</a> <em>text</em></p>\n`,
    options,
  },
  {
    // brackets in the link text, in inline.link and inline.reflinkSearch
    markdown: `[see [![photo](${image})]](/photo) *text*\n\n[a]: /b`,
    html: `<p><a href="/photo">see [${img}]</a> <em>text</em></p>\n`,
    options,
  },
  {
    // the setext heading in block.pedantic.paragraph
    markdown: `text\n![photo](${image})`,
    html: `<p>text\n${img}</p>\n`,
    options: { ...options, pedantic: true },
  },
];
