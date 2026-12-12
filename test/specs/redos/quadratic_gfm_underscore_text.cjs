const text = 'a_'.repeat(35000);

module.exports = {
  markdown: text,
  html: `<p>${text}</p>`,
};
