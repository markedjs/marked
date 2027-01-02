const versionCache = {};
const gfmModes = {
  'gfm-comment': 'gfm',
  'gfm-readme': 'markdown',
};

function isGfmVersion(ver) {
  return Object.hasOwn(gfmModes, ver);
}

function isExternalVersion(ver) {
  return ver === 'commonmark' || isGfmVersion(ver);
}

onunhandledrejection = (e) => {
  throw e.reason;
};

onmessage = function(e) {
  if (Object.hasOwn(versionCache, e.data.version)) {
    parse(e);
  } else {
    loadVersion(e.data.version).then(() => {
      parse(e);
    });
  }
};

function getDefaults(version) {
  if (isExternalVersion(version)) {
    return {};
  }
  const marked = versionCache[version];
  let defaults = {};
  if (typeof marked.getDefaults === 'function') {
    defaults = marked.getDefaults();
    delete defaults.renderer;
  } else if ('defaults' in marked) {
    for (const prop in marked.defaults) {
      if (prop !== 'renderer') {
        defaults[prop] = marked.defaults[prop];
      }
    }
  }
  return defaults;
}

function mergeOptions(options, version) {
  const defaults = getDefaults(version);
  const opts = {};
  const invalidOptions = [
    'renderer',
    'tokenizer',
    'walkTokens',
    'extensions',
    'hooks',
    'highlight',
    'sanitizer',
  ];
  for (const prop in defaults) {
    opts[prop] = invalidOptions.includes(prop) || !Object.hasOwn(options, prop)
      ? defaults[prop]
      : options[prop];
  }
  return opts;
}

function parse(e) {
  const version = e.data.version;
  switch (e.data.task) {
    case 'defaults': {
      postMessage({
        id: e.data.id,
        task: e.data.task,
        defaults: getDefaults(version),
      });
      break;
    }
    case 'parse': {
      if (isExternalVersion(version)) {
        const startTime = new Date();
        Promise.resolve(versionCache[version].parse(e.data.markdown))
          .then((parsed) => {
            const endTime = new Date();
            postMessage({
              id: e.data.id,
              task: e.data.task,
              version,
              lexed: '',
              parsed,
              time: endTime - startTime,
            });
          })
          .catch((err) => {
            postMessage({
              id: e.data.id,
              task: e.data.task,
              version,
              lexed: '',
              parsed: `Error: ${err.message}`,
              time: 0,
              error: true,
            });
          });
        break;
      }
      const marked = versionCache[version];
      // marked 0.0.1 had tokens array as the second parameter of lexer and no options
      const options = version.endsWith('@0.0.1') ? [] : mergeOptions(e.data.options, version);
      const startTime = new Date();
      const lexed = marked.lexer(e.data.markdown, options);
      const lexedList = jsonString(lexed);
      const parsed = marked.parser(lexed, options);
      const endTime = new Date();
      postMessage({
        id: e.data.id,
        task: e.data.task,
        version,
        lexed: lexedList,
        parsed,
        time: endTime - startTime,
      });
      break;
    }
  }
}

function jsonString(input, level) {
  level = level || 0;
  if (Array.isArray(input)) {
    if (input.length === 0) {
      return '[]';
    }
    const items = [];
    let i;
    if (!Array.isArray(input[0]) && typeof input[0] === 'object' && input[0] !== null) {
      for (i = 0; i < input.length; i++) {
        items.push(' '.repeat(2 * level) + jsonString(input[i], level + 1));
      }
      return '[\n' + items.join('\n') + '\n]';
    }
    for (i = 0; i < input.length; i++) {
      items.push(jsonString(input[i], level));
    }
    return '[' + items.join(', ') + ']';
  } else if (typeof input === 'object' && input !== null) {
    const props = [];
    for (const prop in input) {
      props.push(prop + ':' + jsonString(input[prop], level));
    }
    return '{' + props.join(', ') + '}';
  } else {
    return JSON.stringify(input);
  }
}

function fetchMarked(file) {
  return () =>
    fetch(file)
      .then((res) => {
        if (!res.ok) {
          throw new Error(`Cannot find ${file}`);
        }
        return res.text();
      })
      .then((text) => {
        const g = globalThis || global;
        // Legacy bundles can export through either global. Don't reuse the previous release.
        g.marked = undefined;
        g.module = { };
        try {
          // eslint-disable-next-line no-new-func
          Function(text)();
        } catch {
          throw new Error(`Cannot find ${file}`);
        }
        const marked = g.marked || g.module.exports;
        if (!marked) {
          throw new Error(`Cannot find ${file}`);
        }
        return marked;
      });
}

function loadVersion(ver) {
  let promise;
  if (Object.hasOwn(versionCache, ver)) {
    promise = Promise.resolve();
  } else if (ver === 'commonmark') {
    promise = import('https://cdn.jsdelivr.net/npm/commonmark@0.31.2/+esm')
      .then((cm) => {
        const reader = new cm.Parser();
        const writer = new cm.HtmlRenderer();
        versionCache[ver] = {
          parse: (markdown) => writer.render(reader.parse(markdown)),
        };
      });
  } else if (isGfmVersion(ver)) {
    const mode = gfmModes[ver];
    const cache = new Map();
    versionCache[ver] = {
      parse: async(markdown) => {
        if (markdown === '') {
          return '';
        }
        if (cache.has(markdown)) {
          return cache.get(markdown);
        }
        const res = await fetch('https://api.github.com/markdown', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            text: markdown,
            mode,
          }),
        });
        const text = await res.text();
        if (!res.ok) {
          let errorMsg = `HTTP Error ${res.status}`;
          try {
            const json = JSON.parse(text);
            if (json.message) {
              errorMsg = json.message;
            }
          } catch {}
          throw new Error(errorMsg);
        }
        cache.set(markdown, text);
        return text;
      },
    };
    promise = Promise.resolve();
  } else {
    promise = import(ver + '/lib/marked.esm.js')
      .catch(fetchMarked(ver + '/marked.min.js'))
      .catch(fetchMarked(ver + '/lib/marked.umd.js'))
      .catch(fetchMarked(ver + '/lib/marked.js'))
      .then((marked) => {
        if (!marked) {
          throw Error('No marked');
        } else if (marked.marked) {
          versionCache[ver] = marked.marked;
        } else if (marked.default) {
          versionCache[ver] = marked.default;
        } else if (marked.lexer && marked.parser) {
          versionCache[ver] = marked;
        } else {
          throw new Error('Cannot find marked');
        }
      });
  }
  return promise.catch((err) => {
    console.error(err);
    let errorMsg = 'Cannot load that version of marked';
    if (ver === 'commonmark') {
      errorMsg = 'Cannot load commonmark';
    } else if (isGfmVersion(ver)) {
      errorMsg = `Cannot load ${ver}`;
    }
    throw new Error(errorMsg);
  });
}
