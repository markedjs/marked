import { _Renderer } from './Renderer.ts';
import { _TextRenderer } from './TextRenderer.ts';
import { _defaults } from './defaults.ts';
import type { MarkedToken, Token, Tokens } from './Tokens.ts';
import type { MarkedOptions } from './MarkedOptions.ts';

const FLAT_INLINE_DEPTH = 16;

interface ParseInlineFrame {
  tokens: Token[];
  i: number;
  out: string;
  close: string;
}

/**
 * Parsing & Compiling
 */
export class _Parser<ParserOutput = string, RendererOutput = string> {
  options: MarkedOptions<ParserOutput, RendererOutput>;
  renderer: _Renderer<ParserOutput, RendererOutput>;
  textRenderer: _TextRenderer<RendererOutput>;
  #inlineDepth = 0;
  constructor(options?: MarkedOptions<ParserOutput, RendererOutput>) {
    this.options = options || _defaults;
    this.options.renderer = this.options.renderer || new _Renderer<ParserOutput, RendererOutput>();
    this.renderer = this.options.renderer;
    this.renderer.options = this.options;
    this.renderer.parser = this;
    this.textRenderer = new _TextRenderer<RendererOutput>();
    this.textRenderer.parser = this;
  }

  /**
   * Static Parse Method
   */
  static parse<ParserOutput = string, RendererOutput = string>(tokens: Token[], options?: MarkedOptions<ParserOutput, RendererOutput>): NoInfer<ParserOutput> {
    const parser = new _Parser<ParserOutput, RendererOutput>(options);
    return parser.parse(tokens);
  }

  /**
   * Static Parse Inline Method
   */
  static parseInline<ParserOutput = string, RendererOutput = string>(tokens: Token[], options?: MarkedOptions<ParserOutput, RendererOutput>): NoInfer<ParserOutput> {
    const parser = new _Parser<ParserOutput, RendererOutput>(options);
    return parser.parseInline(tokens);
  }

  /**
   * Parse Loop
   */
  parse(tokens: Token[]): ParserOutput {
    this.renderer.parser = this;
    let out = '';

    for (let i = 0; i < tokens.length; i++) {
      const anyToken = tokens[i];

      // Run any renderer extensions
      const rendererExt = this.options.extensions?.renderers;
      if (rendererExt && Object.hasOwn(rendererExt, anyToken.type) && rendererExt[anyToken.type]) {
        const genericToken = anyToken as Tokens.Generic;
        const ret = rendererExt[genericToken.type].call({ parser: this }, genericToken);
        if (ret !== false || !['space', 'hr', 'heading', 'code', 'table', 'blockquote', 'list', 'checkbox', 'html', 'def', 'paragraph', 'text'].includes(genericToken.type)) {
          out += ret === false ? '' : ret ?? '';
          continue;
        }
      }

      const token = anyToken as MarkedToken;

      switch (token.type) {
        case 'space': {
          out += this.renderer.space(token);
          break;
        }
        case 'hr': {
          out += this.renderer.hr(token);
          break;
        }
        case 'heading': {
          out += this.renderer.heading(token);
          break;
        }
        case 'code': {
          out += this.renderer.code(token);
          break;
        }
        case 'table': {
          out += this.renderer.table(token);
          break;
        }
        case 'blockquote': {
          out += this.renderer.blockquote(token);
          break;
        }
        case 'list': {
          out += this.renderer.list(token);
          break;
        }
        case 'checkbox': {
          out += this.renderer.checkbox(token);
          break;
        }
        case 'html': {
          out += this.renderer.html(token);
          break;
        }
        case 'def': {
          out += this.renderer.def(token);
          break;
        }
        case 'paragraph': {
          out += this.renderer.paragraph(token);
          break;
        }
        case 'text': {
          out += this.renderer.text(token);
          break;
        }

        default: {
          const errMsg = 'Token with "' + token.type + '" type was not found.';
          if (this.options.silent) {
            console.error(errMsg);
            return '' as ParserOutput;
          } else {
            throw new Error(errMsg);
          }
        }
      }
    }

    return out as ParserOutput;
  }

  /**
   * Parse Inline Tokens
   */
  parseInline(tokens: Token[], renderer: _Renderer<ParserOutput, RendererOutput> | _TextRenderer<RendererOutput> = this.renderer): ParserOutput {
    renderer.parser = this;
    this.#inlineDepth++;
    const flatten = this.#inlineDepth >= FLAT_INLINE_DEPTH && this.parseInline === defaultParseInline;
    const rendererExt = this.options.extensions?.renderers;
    let stack: ParseInlineFrame[] | undefined;
    let i = 0;
    let out = '';

    try {
      while (true) {
        if (i >= tokens.length) {
          if (!stack || stack.length === 0) {
            return out as ParserOutput;
          }
          const parent = stack.pop()!;
          out = parent.out + out + parent.close;
          tokens = parent.tokens;
          i = parent.i;
          continue;
        }
        const anyToken = tokens[i++];

        // Run any renderer extensions
        if (rendererExt && Object.hasOwn(rendererExt, anyToken.type) && rendererExt[anyToken.type]) {
          const ret = rendererExt[anyToken.type].call({ parser: this }, anyToken);
          if (ret !== false || !['escape', 'html', 'link', 'image', 'checkbox', 'strong', 'em', 'codespan', 'br', 'del', 'text'].includes(anyToken.type)) {
            out += ret === false ? '' : ret ?? '';
            continue;
          }
        }

        const token = anyToken as MarkedToken;
        switch (token.type) {
          case 'escape': {
            out += renderer.text(token);
            break;
          }
          case 'html': {
            out += renderer.html(token);
            break;
          }
          case 'link': {
            out += renderer.link(token);
            break;
          }
          case 'image': {
            out += renderer.image(token);
            break;
          }
          case 'checkbox': {
            out += renderer.checkbox(token);
            break;
          }
          case 'strong':
          case 'em':
          case 'del': {
            const fn = renderer[token.type] as (tok: never) => RendererOutput;
            if (flatten && token.tokens) {
              const isHtml = fn === (token.type === 'em' ? defaultRendererEm : token.type === 'strong' ? defaultRendererStrong : defaultRendererDel);
              if (isHtml || fn === (token.type === 'em' ? defaultTextEm : token.type === 'strong' ? defaultTextStrong : defaultTextDel)) {
                stack ??= [];
                stack.push({ tokens, i, out: isHtml ? `${out}<${token.type}>` : out, close: isHtml ? `</${token.type}>` : '' });
                out = '';
                tokens = token.tokens;
                i = 0;
                continue;
              }
            }
            out += fn.call(renderer, token as never);
            break;
          }
          case 'codespan': {
            out += renderer.codespan(token);
            break;
          }
          case 'br': {
            out += renderer.br(token);
            break;
          }
          case 'text': {
            out += renderer.text(token);
            break;
          }
          default: {
            const errMsg = 'Token with "' + token.type + '" type was not found.';
            if (this.options.silent) {
              console.error(errMsg);
              if (!stack || stack.length === 0) {
                return '' as ParserOutput;
              }
              out = '';
              i = tokens.length;
              break;
            } else {
              throw new Error(errMsg);
            }
          }
        }
      }
    } finally {
      this.#inlineDepth--;
    }
  }
}

const defaultParseInline = _Parser.prototype.parseInline;
const defaultRendererEm = _Renderer.prototype.em;
const defaultRendererStrong = _Renderer.prototype.strong;
const defaultRendererDel = _Renderer.prototype.del;
const defaultTextEm = _TextRenderer.prototype.em;
const defaultTextStrong = _TextRenderer.prototype.strong;
const defaultTextDel = _TextRenderer.prototype.del;
