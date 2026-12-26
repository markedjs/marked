import { marked, Marked } from 'marked';
import type { MarkedExtension } from 'marked';

// Compile against the public declarations, including contextual token typing.
const extension: MarkedExtension = {
  async: true,
  walkTokens(token) {
    return [
      Promise.resolve().then(() => {
        if (token.type === 'text') {
          token.text = token.text.toUpperCase();
        }
      }),
      undefined,
    ];
  },
};

marked.use(extension);
const parser = new Marked(extension);
parser.use({
  async: true,
  walkTokens(token) {
    return [Promise.resolve().then(() => {
      token.raw = token.raw.trim();
    })];
  },
});

marked.use({ walkTokens: () => [] });
marked.use({ walkTokens: () => undefined });
marked.use({ walkTokens: () => Promise.resolve() });

const block: Promise<string> = marked.parse('text', { async: true });
const inline: Promise<string> = parser.parseInline('text', { async: true });
await Promise.all([block, inline]);

marked.walkTokens(marked.lexer('text'), function(token) {
  token.raw = this.parse(token.raw, { async: false });
});

const custom = new Marked<number[], number>();
custom.walkTokens(custom.lexer('text'), function(token) {
  const output: number[] = this.parse(token.raw, { async: false });
  token.raw = output.join('');
  // @ts-expect-error The custom parser does not return a string.
  token.raw = this.parse(token.raw, { async: false });
});

custom.use({
  walkTokens(token) {
    const output: number[] = this.parser([token]);
    token.raw = output.join('');
    // @ts-expect-error The custom parser does not return a string.
    token.raw = this.parser([token]);
  },
});

marked.parse('text', {
  walkTokens(token) {
    this.lexer(token.raw);
  },
});
