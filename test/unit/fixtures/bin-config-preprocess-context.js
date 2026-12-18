import { marked } from '../../../lib/marked.esm.js';

export default {
  hooks: {
    preprocess(markdown) {
      if (!this.block) {
        return markdown;
      }
      marked.parseInline('nested');
      this.options.breaks = this.options.breaks && this.block;
      return this.options.breaks ? markdown.replace('TITLE', '# Example') : markdown;
    },
  },
};
