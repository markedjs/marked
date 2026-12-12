const prefix = 'a'.repeat(30000);

module.exports = {
  markdown: `${prefix}/foo@example.com`,
  html: `<p>${prefix}/<a href="mailto:foo@example.com">foo@example.com</a></p>`,
};
