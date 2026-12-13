// A run of `*` or `_` openers followed by a single reachable closer. The
// #4099 fast path only collapses a delimiter run when no closer lies ahead;
// one trailing closer re-enabled emStrong at every opener position, and each
// call rescans the whole run, so parsing was quadratic in the run length.
module.exports = [
  {
    markdown: '*'.repeat(20000) + 'a*',
    html: `<p>${'*'.repeat(19999)}<em>a</em></p>`,
  },
  {
    markdown: '_'.repeat(20000) + 'a_',
    html: `<p>${'_'.repeat(19999)}<em>a</em></p>`,
  },
  {
    markdown: '**'.repeat(10000) + 'a**',
    html: `<p>${'*'.repeat(19998)}<strong>a</strong></p>`,
  },
];
