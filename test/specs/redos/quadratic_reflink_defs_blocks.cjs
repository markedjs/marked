// Regression: checking whether any link definitions exist listed all of them
// again for every block with an emphasis delimiter, so a long changelog with a
// definition per entry was quadratic.
const n = 13000;
let markdown = '';
let html = '';
for (let i = 0; i < n; i++) {
  markdown += `*[v${i}]*\n\n[v${i}]: /${i}\n\n`;
  html += `<p><em><a href="/${i}">v${i}</a></em></p>\n`;
}

module.exports = {
  markdown,
  html,
};
