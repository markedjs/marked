import type { Token, Tokens, TokensList } from './Tokens.ts';
import type { _Parser } from './Parser.ts';
import type { _Lexer } from './Lexer.ts';
import type { _Renderer } from './Renderer.ts';
import type { _Tokenizer } from './Tokenizer.ts';
import type { _Hooks } from './Hooks.ts';

export interface TokenizerThis<ParserOutput = string, RendererOutput = string> {
  lexer: _Lexer<ParserOutput, RendererOutput>;
}

export type TokenizerExtensionFunction<ParserOutput = string, RendererOutput = string> = (this: TokenizerThis<ParserOutput, RendererOutput>, src: string, tokens: Token[] | TokensList) => Tokens.Generic | undefined;

export type TokenizerStartFunction<ParserOutput = string, RendererOutput = string> = (this: TokenizerThis<ParserOutput, RendererOutput>, src: string) => number | void;

export interface TokenizerExtension<ParserOutput = string, RendererOutput = string> {
  name: string;
  level: 'block' | 'inline';
  start?: TokenizerStartFunction<ParserOutput, RendererOutput>;
  tokenizer: TokenizerExtensionFunction<ParserOutput, RendererOutput>;
  childTokens?: string[];
}

export interface RendererThis<ParserOutput = string, RendererOutput = string> {
  parser: _Parser<ParserOutput, RendererOutput>;
}

export type RendererExtensionFunction<ParserOutput = string, RendererOutput = string> = (this: RendererThis<ParserOutput, RendererOutput>, token: Tokens.Generic) => RendererOutput | false | undefined;

export interface RendererExtension<ParserOutput = string, RendererOutput = string> {
  name: string;
  renderer: RendererExtensionFunction<ParserOutput, RendererOutput>;
}

export type TokenizerAndRendererExtension<ParserOutput = string, RendererOutput = string> = TokenizerExtension<ParserOutput, RendererOutput> | RendererExtension<ParserOutput, RendererOutput> | (TokenizerExtension<ParserOutput, RendererOutput> & RendererExtension<ParserOutput, RendererOutput>);

export type HooksApi<ParserOutput = string, RendererOutput = string> = Omit<_Hooks<ParserOutput, RendererOutput>, 'constructor' | 'options' | 'block'>;
export type HooksObject<ParserOutput = string, RendererOutput = string> = {
  [K in keyof HooksApi<ParserOutput, RendererOutput>]?: (this: _Hooks<ParserOutput, RendererOutput>, ...args: Parameters<HooksApi<ParserOutput, RendererOutput>[K]>) =>
    | ReturnType<HooksApi<ParserOutput, RendererOutput>[K]>
    // Inline lexing needs the mask immediately, even when parsing is async.
    | (K extends 'emStrongMask' ? never : Promise<ReturnType<HooksApi<ParserOutput, RendererOutput>[K]>>)
    // Async parsing awaits both the provider and the function it supplies.
    | (K extends 'provideLexer' | 'provideParser'
      ? ReturnType<HooksApi<ParserOutput, RendererOutput>[K]> extends (...args: infer Args) => infer R
        ? ((...args: Args) => R | Promise<R>) | Promise<(...args: Args) => R | Promise<R>>
        : never
      : never)
};

export type RendererApi<ParserOutput = string, RendererOutput = string> = Omit<_Renderer<ParserOutput, RendererOutput>, 'constructor' | 'options' | 'parser'>;
export type RendererObject<ParserOutput = string, RendererOutput = string> = {
  [K in keyof RendererApi<ParserOutput, RendererOutput>]?: (this: _Renderer<ParserOutput, RendererOutput>, ...args: Parameters<RendererApi<ParserOutput, RendererOutput>[K]>) => ReturnType<RendererApi<ParserOutput, RendererOutput>[K]> | false
};

export type TokenizerApi<ParserOutput = string, RendererOutput = string> = Omit<_Tokenizer<ParserOutput, RendererOutput>, 'constructor' | 'options' | 'rules' | 'lexer'>;
export type TokenizerObject<ParserOutput = string, RendererOutput = string> = {
  [K in keyof TokenizerApi<ParserOutput, RendererOutput>]?: (this: _Tokenizer<ParserOutput, RendererOutput>, ...args: Parameters<TokenizerApi<ParserOutput, RendererOutput>[K]>) => ReturnType<TokenizerApi<ParserOutput, RendererOutput>[K]> | false
};

export interface MarkedExtension<ParserOutput = string, RendererOutput = string> {
  /**
   * True will tell marked to await any walkTokens functions before parsing the tokens and returning an HTML string.
   */
  async?: boolean;

  /**
   * Enable GFM line breaks. This option requires the gfm option to be true.
   */
  breaks?: boolean;

  /**
   * Add tokenizers and renderers to marked
   */
  extensions?:
    | TokenizerAndRendererExtension<ParserOutput, RendererOutput>[]
    | null;

  /**
   * Enable GitHub flavored markdown.
   */
  gfm?: boolean;

  /**
   * Hooks are methods that hook into some part of marked.
   * preprocess is called to process markdown before sending it to marked.
   * processAllTokens is called with the TokensList before walkTokens.
   * postprocess is called to process html after marked has finished parsing.
   * emStrongMask is called to mask contents that should not be interpreted as em/strong delimiters.
   * provideLexer is called to provide a function to tokenize markdown.
   * provideParser is called to provide a function to parse tokens.
   */
  hooks?: HooksObject<ParserOutput, RendererOutput> | null;

  /**
   * Conform to obscure parts of markdown.pl as much as possible. Don't fix any of the original markdown bugs or poor behavior.
   */
  pedantic?: boolean;

  /**
   * Type: object Default: new Renderer()
   *
   * An object containing functions to render tokens to HTML.
   */
  renderer?: RendererObject<ParserOutput, RendererOutput> | null;

  /**
   * If true, errors caught by `marked.parse` / `marked.parseInline` are returned as an HTML error message instead of being thrown. An unknown token type is logged with `console.error` and that `parse` / `parseInline` call returns an empty string, so nothing else from that call is rendered. The infinite-loop guard is logged with `console.error` instead of thrown.
   */
  silent?: boolean;

  /**
   * The tokenizer defines how to turn markdown text into tokens.
   */
  tokenizer?: TokenizerObject<ParserOutput, RendererOutput> | null;

  /**
   * The walkTokens function gets called with every token.
   * Child tokens are called before moving on to sibling tokens.
   * Each token is passed by reference so updates are persisted when passed to the parser.
   * When async is true, returned promises, including arrays of promises, are awaited before parsing.
   */
  walkTokens?: ((token: Token) => void | Promise<void> | (void | Promise<void>)[]) | null;
}

export interface MarkedOptions<ParserOutput = string, RendererOutput = string> extends Omit<MarkedExtension<ParserOutput, RendererOutput>, 'hooks' | 'renderer' | 'tokenizer' | 'extensions'> {
  /**
   * Hooks are methods that hook into some part of marked.
   */
  hooks?: _Hooks<ParserOutput, RendererOutput> | null;

  /**
   * Type: object Default: new Renderer()
   *
   * An object containing functions to render tokens to HTML.
   */
  renderer?: _Renderer<ParserOutput, RendererOutput> | null;

  /**
   * The tokenizer defines how to turn markdown text into tokens.
   */
  tokenizer?: _Tokenizer<ParserOutput, RendererOutput> | null;

  /**
   * Custom extensions
   */
  extensions?: null | {
    renderers: {
      [name: string]: RendererExtensionFunction<ParserOutput, RendererOutput>;
    };
    childTokens: {
      [name: string]: string[];
    };
    inline?: TokenizerExtensionFunction<ParserOutput, RendererOutput>[];
    block?: TokenizerExtensionFunction<ParserOutput, RendererOutput>[];
    startInline?: TokenizerStartFunction<ParserOutput, RendererOutput>[];
    startBlock?: TokenizerStartFunction<ParserOutput, RendererOutput>[];
  };
}
