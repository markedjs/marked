module.exports = [
  {
    // Unanchored multi-branch `^`-prefixed inline.url rescanned the rest of the
    // paragraph on JavaScriptCore for every non-matching inline token (#4326).
    markdown: '['.repeat(40000),
    html: `<p>${'['.repeat(40000)}</p>`,
  },
  {
    markdown: '<'.repeat(40000),
    html: `<p>${'&lt;'.repeat(40000)}</p>`,
  },
  {
    markdown: 'a@b'.repeat(13333),
    html: `<p>${'a@b'.repeat(13333)}</p>`,
  },
];
