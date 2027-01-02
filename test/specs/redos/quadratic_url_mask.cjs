const email = `+${'_www.a_+'.repeat(19999)}@x.com`;

// The mask hides the `<` or whitespace that ends each url
module.exports = [
  {
    markdown: `*${'http://a.com/<br>'.repeat(20000)}*`,
    html: `<p><em>${'<a href="http://a.com/">http://a.com/</a><br>'.repeat(20000)}</em></p>`,
  },
  {
    markdown: `*${'http://a.com/[a b](c)'.repeat(20000)}*`,
    html: `<p><em>${'<a href="http://a.com/%5Ba">http://a.com/[a</a> b](c)'.repeat(20000)}</em></p>`,
  },
  {
    markdown: `*${'http://a.com/`a b`'.repeat(20000)}*`,
    html: `<p><em><a href="http://a.com/%60a">http://a.com/\`a</a> b${'<code>http://a.com/</code>a b'.repeat(19999)}\`</em></p>`,
  },
  // Not a url, and the rest of the text may be the start of an email
  {
    markdown: `*${'_www.a_+'.repeat(20000)}@x.com*`,
    html: `<p><em><em><a href="http://www.a">www.a</a></em><a href="mailto:${email}">${email}</a></em></p>`,
  },
  {
    markdown: `*${'_www.a_+'.repeat(20000)}*`,
    html: `<p><em>${'<em><a href="http://www.a">www.a</a></em>+'.repeat(20000)}</em></p>`,
  },
];
