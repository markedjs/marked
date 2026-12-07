module.exports = {
  // Entity references at the end of a GFM autolink are not part of it. They
  // used to be removed one per pass over the whole link, making this quadratic.
  markdown: `http://a.b/${'&a;'.repeat(20000)}`,
  html: `<p><a href="http://a.b/">http://a.b/</a>${'&a;'.repeat(20000)}</p>`,
};
