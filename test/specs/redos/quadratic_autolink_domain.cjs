const domain = `www.a${'_www.a'.repeat(20000)}`;

module.exports = {
  markdown: `_${domain}`,
  html: `<p>_<a href="http://${domain}">${domain}</a></p>`,
};
