import { _getDefaults } from './defaults.ts';
import { _Lexer } from './Lexer.ts';
import { _Parser } from './Parser.ts';
import { _Hooks } from './Hooks.ts';
import { _Renderer } from './Renderer.ts';
import { _Tokenizer } from './Tokenizer.ts';
import { _TextRenderer } from './TextRenderer.ts';
import { escapeHtmlEntities } from './helpers.ts';
import type { MarkedExtension, MarkedOptions } from './MarkedOptions.ts';
import type { Token, Tokens, TokensList } from './Tokens.ts';

export type MaybePromise = void | Promise<void>;

type UnknownFunction = (...args: unknown[]) => unknown;
type GenericRendererFunction<RendererOutput> = (...args: unknown[]) => RendererOutput | false;

const IGNORED_RENDERER_PROPS = new Set(['options', 'parser']);
const IGNORED_TOKENIZER_PROPS = new Set(['options', 'rules', 'lexer']);
const IGNORED_HOOKS_PROPS = new Set(['options', 'block']);

/**
 * Append value(s) to values in place, flattening one level like concat
 */
function pushValues(values: MaybePromise[], value: MaybePromise | MaybePromise[]) {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      values.push(value[i]);
    }
  } else {
    values.push(value);
  }
}

function toNullProtoMap<T extends object>(map?: T | null): T {
  if (!map || typeof map !== 'object') {
    return Object.create(null) as T;
  }
  if (Object.getPrototypeOf(map) === null) {
    return map;
  }
  return Object.defineProperties(Object.create(null), Object.getOwnPropertyDescriptors(map)) as T;
}

export class Marked<ParserOutput = string, RendererOutput = string> {
  #syncHookDepth = 0;
  defaults = _getDefaults<ParserOutput, RendererOutput>();
  options = this.setOptions;

  /**
   * Compiles markdown to HTML.
   *
   * To configure hooks, a renderer, or a tokenizer, create a separate `Marked`
   * instance and use `Marked#use` instead of passing them on each call.
   */
  parse = this.#parseMarkdown(true);

  /**
   * Compiles inline markdown to HTML.
   *
   * To configure hooks, a renderer, or a tokenizer, create a separate `Marked`
   * instance and use `Marked#use` instead of passing them on each call.
   */
  parseInline = this.#parseMarkdown(false);

  Parser = _Parser<ParserOutput, RendererOutput>;
  Renderer = _Renderer<ParserOutput, RendererOutput>;
  TextRenderer = _TextRenderer<RendererOutput>;
  Lexer = _Lexer<ParserOutput, RendererOutput>;
  Tokenizer = _Tokenizer<ParserOutput, RendererOutput>;
  Hooks = _Hooks<ParserOutput, RendererOutput>;

  constructor(...args: MarkedExtension<ParserOutput, RendererOutput>[]) {
    this.use(...args);
  }

  /**
   * Run callback for every token
   */
  walkTokens(tokens: Token[] | TokensList, callback: (this: this, token: Token) => MaybePromise | MaybePromise[]) {
    return this.walkTokensWithExtensions(tokens, callback, this.defaults.extensions);
  }

  private walkTokensWithExtensions(tokens: Token[] | TokensList, callback: (this: this, token: Token) => MaybePromise | MaybePromise[], extensions: MarkedOptions<ParserOutput, RendererOutput>['extensions']) {
    const values: MaybePromise[] = [];
    for (const token of tokens) {
      pushValues(values, callback.call(this, token));
      switch (token.type) {
        case 'table': {
          const tableToken = token as Tokens.Table;
          for (const cell of tableToken.header) {
            pushValues(values, this.walkTokensWithExtensions(cell.tokens, callback, extensions));
          }
          for (const row of tableToken.rows) {
            for (const cell of row) {
              pushValues(values, this.walkTokensWithExtensions(cell.tokens, callback, extensions));
            }
          }
          break;
        }
        case 'list': {
          const listToken = token as Tokens.List;
          pushValues(values, this.walkTokensWithExtensions(listToken.items, callback, extensions));
          break;
        }
        default: {
          const genericToken = token as Tokens.Generic;
          const children = extensions?.childTokens && Object.hasOwn(extensions.childTokens, genericToken.type)
            ? extensions.childTokens[genericToken.type]
            : undefined;
          if (children) {
            children.forEach((childTokens) => {
              if (genericToken[childTokens]) {
                const tokens = genericToken[childTokens].flat(Infinity) as Token[] | TokensList;
                pushValues(values, this.walkTokensWithExtensions(tokens, callback, extensions));
              }
            });
          } else if (genericToken.tokens) {
            pushValues(values, this.walkTokensWithExtensions(genericToken.tokens, callback, extensions));
          }
        }
      }
    }
    return values;
  }

  /**
   * Registers extensions with this Marked instance.
   *
   * The `renderer`, `tokenizer`, and `hooks` objects may each contain only the
   * methods that should be overridden. Their methods are merged with built-in
   * behavior and extensions registered by earlier calls.
   *
   * Use this method when supplying only some hook methods.
   */
  use(...args: MarkedExtension<ParserOutput, RendererOutput>[]) {
    args.forEach((pack) => {
      // copy options to new object
      const opts = { ...pack } as MarkedOptions<ParserOutput, RendererOutput>;

      // set async to true if it was set to true before
      opts.async = this.defaults.async || opts.async || false;

      // ==-- Parse "addon" extensions --== //
      if (pack.extensions) {
        const extensions: MarkedOptions<ParserOutput, RendererOutput>['extensions'] = this.defaults.extensions
          ? { ...this.defaults.extensions }
          : { renderers: Object.create(null), childTokens: Object.create(null) };
        if (this.defaults.extensions) {
          extensions.renderers = toNullProtoMap(extensions.renderers);
          extensions.childTokens = toNullProtoMap(extensions.childTokens);
        }
        pack.extensions.forEach((ext) => {
          if (!ext.name) {
            throw new Error('extension name required');
          }
          if ('renderer' in ext && ext.renderer) { // Renderer extensions
            const extRenderer = ext.renderer;
            const prevRenderer = Object.hasOwn(extensions.renderers, ext.name)
              ? extensions.renderers[ext.name]
              : undefined;
            if (prevRenderer) {
              // Replace extension with func to run new extension but fall back if false
              extensions.renderers[ext.name] = function(...args) {
                let ret = extRenderer.apply(this, args);
                if (ret === false) {
                  ret = prevRenderer.apply(this, args);
                }
                return ret;
              };
            } else {
              extensions.renderers[ext.name] = extRenderer;
            }
          }
          if ('tokenizer' in ext && ext.tokenizer) { // Tokenizer Extensions
            if (!ext.level || (ext.level !== 'block' && ext.level !== 'inline')) {
              throw new Error("extension level must be 'block' or 'inline'");
            }
            const extLevel = extensions[ext.level];
            if (extLevel) {
              extLevel.unshift(ext.tokenizer);
            } else {
              extensions[ext.level] = [ext.tokenizer];
            }
            if (ext.start) { // Function to check for start of token
              if (ext.level === 'block') {
                if (extensions.startBlock) {
                  extensions.startBlock.push(ext.start);
                } else {
                  extensions.startBlock = [ext.start];
                }
              } else if (ext.level === 'inline') {
                if (extensions.startInline) {
                  extensions.startInline.push(ext.start);
                } else {
                  extensions.startInline = [ext.start];
                }
              }
            }
          }
          if ('childTokens' in ext && ext.childTokens) { // Child tokens to be visited by walkTokens
            extensions.childTokens[ext.name] = ext.childTokens;
          }
        });
        opts.extensions = extensions;
      } else if ('extensions' in opts) {
        delete opts.extensions;
      }

      // ==-- Parse "overwrite" extensions --== //
      if (pack.renderer) {
        const renderer = this.defaults.renderer || new _Renderer<ParserOutput, RendererOutput>(this.defaults);
        for (const prop in pack.renderer) {
          if (!(prop in renderer) || prop in Object.prototype) {
            throw new Error(`renderer '${prop}' does not exist`);
          }
          if (IGNORED_RENDERER_PROPS.has(prop)) {
            // ignore options and parser properties
            continue;
          }
          const rendererProp = prop as Exclude<keyof _Renderer<ParserOutput, RendererOutput>, 'options' | 'parser'>;
          const rendererFunc = pack.renderer[rendererProp] as GenericRendererFunction<RendererOutput> | undefined;
          if (rendererFunc === undefined) {
            continue;
          }
          const prevRenderer = renderer[rendererProp] as GenericRendererFunction<RendererOutput>;
          // Replace renderer with func to run extension, but fall back if false
          renderer[rendererProp] = (...args: unknown[]) => {
            let ret = rendererFunc.apply(renderer, args);
            if (ret === false) {
              ret = prevRenderer.apply(renderer, args);
            }
            return (ret === false ? '' : ret ?? '') as RendererOutput;
          };
        }
        opts.renderer = renderer;
      } else if ('renderer' in opts) {
        delete opts.renderer;
      }
      if (pack.tokenizer) {
        const tokenizer = this.defaults.tokenizer || new _Tokenizer<ParserOutput, RendererOutput>(this.defaults);
        for (const prop in pack.tokenizer) {
          if (!(prop in tokenizer) || prop in Object.prototype) {
            throw new Error(`tokenizer '${prop}' does not exist`);
          }
          if (IGNORED_TOKENIZER_PROPS.has(prop)) {
            // ignore options, rules, and lexer properties
            continue;
          }
          const tokenizerProp = prop as Exclude<keyof _Tokenizer<ParserOutput, RendererOutput>, 'options' | 'rules' | 'lexer'>;
          const tokenizerFunc = pack.tokenizer[tokenizerProp] as UnknownFunction | undefined;
          if (tokenizerFunc === undefined) {
            continue;
          }
          const prevTokenizer = tokenizer[tokenizerProp] as UnknownFunction;
          // Replace tokenizer with func to run extension, but fall back if false
          // @ts-expect-error cannot type tokenizer function dynamically
          tokenizer[tokenizerProp] = (...args: unknown[]) => {
            let ret = tokenizerFunc.apply(tokenizer, args);
            if (ret === false) {
              ret = prevTokenizer.apply(tokenizer, args);
            }
            return ret;
          };
        }
        opts.tokenizer = tokenizer;
      } else if ('tokenizer' in opts) {
        delete opts.tokenizer;
      }

      // ==-- Parse Hooks extensions --== //
      if (pack.hooks) {
        const hooks = this.defaults.hooks || new _Hooks<ParserOutput, RendererOutput>();
        for (const prop in pack.hooks) {
          if (!(prop in hooks) || prop in Object.prototype) {
            throw new Error(`hook '${prop}' does not exist`);
          }
          if (IGNORED_HOOKS_PROPS.has(prop)) {
            // ignore options and block properties
            continue;
          }
          const hooksProp = prop as Exclude<keyof _Hooks<ParserOutput, RendererOutput>, 'options' | 'block'>;
          const hooksFunc = pack.hooks[hooksProp] as UnknownFunction | undefined;
          if (hooksFunc === undefined) {
            continue;
          }
          const prevHook = hooks[hooksProp] as UnknownFunction;
          if (_Hooks.passThroughHooks.has(prop)) {
            const respectAsync = _Hooks.passThroughHooksRespectAsync.has(prop);
            // @ts-expect-error cannot type hook function dynamically
            hooks[hooksProp] = function(this: _Hooks<ParserOutput, RendererOutput> | { lexer: _Lexer<ParserOutput, RendererOutput> }, arg: unknown) {
              // emStrongMask is called with a lexer receiver.
              const context = (this && typeof this === 'object'
                ? 'options' in this && this.options
                  ? this
                  : 'lexer' in this ? this.lexer?.options?.hooks : undefined
                : undefined) ?? hooks;
              if (respectAsync && context.options.async) {
                return (async() => {
                  const ret = await hooksFunc.call(context, arg);
                  return prevHook.call(context, ret);
                })();
              }

              const ret = hooksFunc.call(context, arg);
              return prevHook.call(context, ret);
            };
          } else {
            // @ts-expect-error cannot type hook function dynamically
            hooks[hooksProp] = function(this: _Hooks<ParserOutput, RendererOutput>, ...args: unknown[]) {
              const context = this && typeof this === 'object' && this.options ? this : hooks;
              if (context.options.async) {
                return (async() => {
                  let ret = await hooksFunc.apply(context, args);
                  if (ret === false) {
                    ret = await prevHook.apply(context, args);
                  }
                  return ret;
                })();
              }

              let ret = hooksFunc.apply(context, args);
              if (ret === false) {
                ret = prevHook.apply(context, args);
              }
              return ret;
            };
          }
        }
        opts.hooks = hooks;
      } else if ('hooks' in opts) {
        delete opts.hooks;
      }

      // ==-- Parse WalkTokens extensions --== //
      if (pack.walkTokens) {
        const walkTokens = this.defaults.walkTokens;
        const packWalkTokens = pack.walkTokens;
        opts.walkTokens = function(token) {
          const values: MaybePromise[] = [];
          pushValues(values, packWalkTokens.call(this, token));
          if (walkTokens) {
            pushValues(values, walkTokens.call(this, token));
          }
          return values;
        };
      } else if ('walkTokens' in opts) {
        delete opts.walkTokens;
      }

      this.defaults = { ...this.defaults, ...opts };
    });

    return this;
  }

  setOptions(opt: MarkedOptions<ParserOutput, RendererOutput>) {
    this.defaults = { ...this.defaults, ...opt };
    return this;
  }

  lexer(src: string, options?: MarkedOptions<ParserOutput, RendererOutput>) {
    return _Lexer.lex(src, options ?? this.defaults);
  }

  parser(tokens: Token[], options?: MarkedOptions<ParserOutput, RendererOutput>) {
    return _Parser.parse<ParserOutput, RendererOutput>(tokens, options ?? this.defaults);
  }

  #parseMarkdown(blockType: boolean) {
    type OverloadedParse = {
      (src: string, options: MarkedOptions<ParserOutput, RendererOutput> & { async: true }): Promise<ParserOutput>;
      (src: string, options: MarkedOptions<ParserOutput, RendererOutput> & { async: false }): ParserOutput;
      (src: string, options?: MarkedOptions<ParserOutput, RendererOutput> | null): ParserOutput | Promise<ParserOutput>;
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const parse: OverloadedParse = (src: string, options?: MarkedOptions<ParserOutput, RendererOutput> | null): any => {
      const origOpt = { ...options };
      const opt = { ...this.defaults, ...origOpt };

      const throwError = this.#onError(!!opt.silent, !!opt.async);

      // throw error if an extension set async to true but parse was called with async: false
      if (this.defaults.async === true && origOpt.async === false) {
        return throwError(new Error('marked(): The async option was set to true by an extension. Remove async: false from the parse options object to return a Promise.'));
      }

      // throw error in case of non string input
      if (typeof src === 'undefined' || src === null) {
        return throwError(new Error('marked(): input parameter is undefined or null'));
      }
      if (typeof src !== 'string') {
        return throwError(new Error('marked(): input parameter is of type '
          + Object.prototype.toString.call(src) + ', string expected'));
      }

      if (opt.hooks) {
        // Keep the per-call state across awaits and nested parses. Custom
        // subclasses may use private fields on their original instance.
        if ((opt.async || this.#syncHookDepth || opt.hooks !== this.defaults.hooks) && Object.getPrototypeOf(opt.hooks) === _Hooks.prototype) {
          opt.hooks = Object.assign(Object.create(_Hooks.prototype), opt.hooks) as _Hooks<ParserOutput, RendererOutput>;
        }
        opt.hooks.options = opt;
        opt.hooks.block = blockType;
      }

      if (opt.async) {
        return (async() => {
          const processedSrc = opt.hooks ? await opt.hooks.preprocess(src) : src;
          const lexer = opt.hooks ? await opt.hooks.provideLexer(blockType) : (blockType ? _Lexer.lex : _Lexer.lexInline);
          const tokens = await lexer(processedSrc, opt);
          const processedTokens = opt.hooks ? await opt.hooks.processAllTokens(tokens) : tokens;
          if (opt.walkTokens) {
            await Promise.all(this.walkTokensWithExtensions(processedTokens, opt.walkTokens, opt.extensions));
          }
          const parser = opt.hooks ? await opt.hooks.provideParser(blockType) : (blockType ? _Parser.parse : _Parser.parseInline);
          const html = await parser(processedTokens, opt);
          return opt.hooks ? await opt.hooks.postprocess(html) : html;
        })().catch(throwError);
      }

      const hooks = opt.hooks;
      try {
        if (hooks) {
          this.#syncHookDepth++;
          src = hooks.preprocess(src) as string;
        }
        const lexer = opt.hooks ? opt.hooks.provideLexer(blockType) : (blockType ? _Lexer.lex : _Lexer.lexInline);
        let tokens = lexer(src, opt);
        if (opt.hooks) {
          tokens = opt.hooks.processAllTokens(tokens);
        }
        if (opt.walkTokens) {
          this.walkTokensWithExtensions(tokens, opt.walkTokens, opt.extensions);
        }
        const parser = opt.hooks ? opt.hooks.provideParser(blockType) : (blockType ? _Parser.parse : _Parser.parseInline);
        let html = parser(tokens, opt);
        if (opt.hooks) {
          html = opt.hooks.postprocess(html);
        }
        return html;
      } catch(e) {
        return throwError(e);
      } finally {
        if (hooks) {
          this.#syncHookDepth--;
        }
      }
    };

    return parse;
  }

  #onError(silent: boolean, async: boolean) {
    return (error: unknown): string | Promise<string> => {
      const e = error instanceof Error ? error : new Error(String(error));
      const message = e.message + '\nPlease report this to https://github.com/markedjs/marked.';

      if (silent) {
        const msg = '<p>An error occurred:</p><pre>'
          + escapeHtmlEntities(message, true)
          + '</pre>';
        if (async) {
          return Promise.resolve(msg);
        }
        return msg;
      }

      try {
        e.message = message;
      } catch {
        // A read-only message must not replace the original error.
      }

      if (async) {
        return Promise.reject(e);
      }
      throw e;
    };
  }
}
