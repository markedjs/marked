const url = 'https://a.co/x';
const entities = '&a;'.repeat(18000);
const punct = '?'.repeat(30000);

module.exports = {
  markdown: `${url}${entities}${punct}`,
  html: `<p><a href="${url}">${url}</a>${entities}${punct}</p>`,
};
