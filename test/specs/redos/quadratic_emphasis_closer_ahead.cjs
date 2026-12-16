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
  // A short emphasis span can close on the first delimiter of a long run, so the
  // run is entered partway through. A previous-character guard treated that as
  // mid-run and skipped the surplus check, leaving the rest of the run quadratic.
  {
    markdown: '*a' + '*'.repeat(20001) + 'b*',
    html: `<p><em>a</em>${'*'.repeat(19999)}<em>b</em></p>`,
  },
  {
    markdown: '*a' + '*'.repeat(20001) + 'b**',
    html: `<p><em>a</em>${'*'.repeat(19998)}<strong>b</strong></p>`,
  },
];
