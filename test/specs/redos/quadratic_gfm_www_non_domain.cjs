const text = 'www..'.repeat(15000);

module.exports = {
  markdown: text,
  html: `<p>${text}</p>`,
};
