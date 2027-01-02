onunhandledrejection = (e) => {
  throw e.reason;
};

const $loadingElem = document.querySelector('#loading');
const $mainElem = document.querySelector('#main');
const $markdownElem = document.querySelector('#markdown');
const $markedVerElem = document.querySelector('#markedVersion');
const $versionStatusElem = document.querySelector('#versionStatus');
const $optionsElem = document.querySelector('#options');
const $optionsStatusElem = document.querySelector('#optionsStatus');
const $outputTypeElem = document.querySelector('#outputType');
const $inputTypeElem = document.querySelector('#inputType');
const $responseTimeElem = document.querySelector('#responseTime');
const $previewElem = document.querySelector('#preview');
const $previewIframe = document.querySelector('#preview iframe');
const $permalinkElem = document.querySelector('#permalink');
const $clearElem = document.querySelector('#clear');
const $htmlElem = document.querySelector('#html');
const $lexerElem = document.querySelector('#lexer');
const $panes = document.querySelectorAll('.pane');
const $inputPanes = document.querySelectorAll('.inputPane');
let lastInput = null;
let inputDirty = true;
let activeDefaultsId = 0;
let $activeOutputElem = null;
let scrollBeforeWarning;
let latestVersion = 'master';
let releaseListStatus = '';
const search = searchToObject();
const markedVersions = {
  master: '../',
  commonmark: 'commonmark',
  'gfm-comment': 'gfm-comment',
  'gfm-readme': 'gfm-readme',
};
const versionAliases = {
  gfm: 'gfm-readme',
};
const gfmVersions = new Set(['gfm-comment', 'gfm-readme']);
let delayTime = 1;
let checkChangeTimeout = null;
let markedWorker;

$previewIframe.addEventListener('load', handleIframeLoad);

$outputTypeElem.addEventListener('change', handleOutputChange, false);

$inputTypeElem.addEventListener('change', handleInputChange, false);

$markedVerElem.addEventListener('change', handleVersionChange, false);

$markdownElem.addEventListener('input', handleInput, false);

$optionsElem.addEventListener('input', () => {
  activeDefaultsId = 0;
  handleInput();
}, false);

$clearElem.addEventListener('click', handleClearClick, false);

// Opening or copying the link can happen before the GFM debounce ends.
for (const event of ['click', 'auxclick', 'contextmenu']) {
  $permalinkElem.addEventListener(event, setPermalinkHref);
}

// --- Theme Toggle Setup ---
const $themeToggle = document.getElementById('theme-toggle');
const $themeToggleIcon = $themeToggle ? $themeToggle.querySelector('[data-theme-icon]') : null;
const $themeToggleText = $themeToggle ? $themeToggle.querySelector('[data-theme-text]') : null;

const THEME_STORAGE_KEY = 'theme-preference';
const LEGACY_STORAGE_KEY = 'theme';
const THEME_ORDER = ['system', 'light', 'dark'];
const TOGGLE_UI = {
  system: { icon: 'brightness_auto', text: 'System' },
  light: { icon: 'light_mode', text: 'Light' },
  dark: { icon: 'dark_mode', text: 'Dark' },
};

function applyTheme(theme) {
  if (theme === 'dark') {
    document.documentElement.classList.add('dark');
  } else {
    document.documentElement.classList.remove('dark');
  }
  document.documentElement.setAttribute('data-theme', theme);

  try {
    if ($previewIframe && $previewIframe.contentDocument) {
      if (theme === 'dark') {
        $previewIframe.contentDocument.documentElement.classList.add('dark');
      } else {
        $previewIframe.contentDocument.documentElement.classList.remove('dark');
      }
    }
  } catch {
    // Ignore cross-origin errors
  }
}

function getSystemTheme() {
  if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

function sanitisePreference(value) {
  return THEME_ORDER.includes(value) ? value : null;
}

function readStoredPreference() {
  try {
    const stored = sanitisePreference(localStorage.getItem(THEME_STORAGE_KEY));
    if (stored) {
      return stored;
    }
    return sanitisePreference(localStorage.getItem(LEGACY_STORAGE_KEY));
  } catch {
    return null;
  }
}

function writeStoredPreference(preference) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, preference);
    if (preference === 'light' || preference === 'dark') {
      localStorage.setItem(LEGACY_STORAGE_KEY, preference);
    } else {
      localStorage.removeItem(LEGACY_STORAGE_KEY);
    }
  } catch {
    // Storage might be unavailable; ignore
  }
}

function getEffectiveTheme(preference) {
  return preference === 'system' ? getSystemTheme() : preference;
}

function updateToggle(preference) {
  if (!$themeToggle) {
    return;
  }
  const details = TOGGLE_UI[preference] || TOGGLE_UI.system;
  if ($themeToggleIcon) {
    $themeToggleIcon.textContent = details.icon;
  }
  if ($themeToggleText) {
    $themeToggleText.textContent = details.text;
  }
  $themeToggle.setAttribute('data-theme-mode', preference);
  const label = `Switch theme (current: ${details.text})`;
  $themeToggle.setAttribute('aria-label', label);
  $themeToggle.title = label;
}

let currentPreference = readStoredPreference() || 'system';

function applyPreference(preference, persist) {
  currentPreference = preference;
  const effectiveTheme = getEffectiveTheme(preference);
  applyTheme(effectiveTheme);
  document.documentElement.setAttribute('data-theme-preference', preference);
  updateToggle(preference);
  if (persist) {
    writeStoredPreference(preference);
  }
}

applyPreference(currentPreference, true);

if ($themeToggle) {
  $themeToggle.addEventListener('click', function() {
    const index = THEME_ORDER.indexOf(currentPreference);
    const nextIndex = (index + 1) % THEME_ORDER.length;
    const nextPreference = THEME_ORDER[nextIndex];
    applyPreference(nextPreference, true);
  });
}

const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
const systemMatcher = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
if (systemMatcher) {
  const handleSystemChange = function() {
    if (currentPreference === 'system') {
      applyPreference('system', false);
    }
  };

  if (typeof systemMatcher.addEventListener === 'function') {
    systemMatcher.addEventListener('change', handleSystemChange);
  } else if (typeof systemMatcher.addListener === 'function') {
    systemMatcher.addListener(handleSystemChange);
  }
}

setInitialQuickref();
Promise.all([
  setInitialOutputType(),
  setInitialText(),
  setInitialVersion().then(setInitialOptions),
])
  .then(() => {
    handleInputChange();
    handleOutputChange();
    checkForChanges();
    setScrollPercent(0);
    $loadingElem.style.display = 'none';
    $mainElem.style.display = 'block';
  })
  .catch(() => {
    $loadingElem.classList.add('loadingError');
    $loadingElem.textContent =
      'Failed to load marked. Refresh the page to try again.';
  });

function fetchDemoText(path) {
  return fetch(path)
    .then(res => res.ok ? res.text() : null)
    .catch(() => null);
}

async function setInitialText() {
  if ('text' in search) {
    $markdownElem.value = search.text;
  } else {
    const text = await fetchDemoText('./initial.md');
    if (text !== null && $markdownElem.value === '') {
      $markdownElem.value = text;
    }
  }
}

async function setInitialQuickref() {
  const text = await fetchDemoText('./quickref.md');
  document.querySelector('#quickref').value = text ?? 'Quick reference unavailable.';
}

async function setInitialVersion() {
  const catalog = await fetch('https://data.jsdelivr.com/v1/package/npm/marked')
    .then((res) => res.ok ? res.json() : null)
    .catch(() => null);

  if (Array.isArray(catalog?.versions) && catalog.versions.length > 0) {
    for (const ver of catalog.versions) {
      markedVersions[ver] = 'https://cdn.jsdelivr.net/npm/marked@' + ver;
      $markedVerElem.add(new Option(ver, ver));
    }
    if (location.host === 'marked.js.org' && Object.hasOwn(markedVersions, catalog.tags?.latest)) {
      latestVersion = catalog.tags.latest;
    }
  } else {
    releaseListStatus = 'Release list unavailable.';
  }

  const requestedVersion = Object.hasOwn(versionAliases, search.version)
    ? versionAliases[search.version]
    : search.version;
  const hasVersion = Object.hasOwn(markedVersions, requestedVersion);
  if (search.version && !hasVersion) {
    const fallback = latestVersion === 'master' ? 'the bundled build' : `version ${latestVersion}`;
    $versionStatusElem.textContent =
      `${releaseListStatus} Opened ${fallback} because version ${search.version} could not be selected.`.trim();
  } else {
    $versionStatusElem.textContent = releaseListStatus;
  }

  if (location.host !== 'marked.js.org') {
    $markedVerElem.querySelector('option[value="master"]').textContent = 'This Build';
  }
  $markedVerElem.value = hasVersion ? requestedVersion : latestVersion;
  updateVersion();
}

function setInitialOptions() {
  if ('options' in search) {
    $optionsElem.value = search.options;
  } else {
    return setDefaultOptions();
  }
}

function setInitialOutputType() {
  if (Array.from($panes).some(pane => pane.id === search.outputType)) {
    $outputTypeElem.value = search.outputType;
  }
}

function handleIframeLoad() {
  // The Worker may have replied before the iframe was ready.
  setPreview($htmlElem.value, $previewElem.classList.contains('error'));

  // Apply current theme to the iframe
  try {
    const currentTheme = document.documentElement.classList.contains('dark')
      ? 'dark'
      : 'light';
    if ($previewIframe && $previewIframe.contentDocument) {
      if (currentTheme === 'dark') {
        $previewIframe.contentDocument.documentElement.classList.add('dark');
      } else {
        $previewIframe.contentDocument.documentElement.classList.remove('dark');
      }
    }
  } catch {
    // Ignore cross-origin errors
  }
}

let debounceInputDirty;
function handleInput() {
  clearTimeout(debounceInputDirty);
  if (checkChangeTimeout !== null && gfmVersions.has($markedVerElem.value)) {
    // A previous debounce may have fired since the last poll. Wait for
    // the latest edit before spending a GitHub API request.
    inputDirty = false;
    debounceInputDirty = setTimeout(() => {
      inputDirty = true;
    }, 500);
  } else {
    inputDirty = true;
  }
}

function handleVersionChange() {
  activeDefaultsId = 0;
  $versionStatusElem.textContent = releaseListStatus;
  updateVersion();
}

function handleClearClick() {
  scrollBeforeWarning = undefined;
  $markdownElem.value = '';
  $markedVerElem.value = latestVersion;
  clearTimeout(debounceInputDirty);
  inputDirty = false;
  lastInput = undefined;
  $versionStatusElem.textContent = releaseListStatus;
  updateLink();
  setDefaultOptions();
}

function handleInputChange() {
  handleChange($inputPanes, $inputTypeElem.value);
}

function handleOutputChange() {
  scrollBeforeWarning = undefined;
  $activeOutputElem = handleChange($panes, $outputTypeElem.value);
  updateLink();
}

function handleChange(panes, visiblePane) {
  let active = null;
  for (let i = 0; i < panes.length; i++) {
    if (panes[i].id === visiblePane) {
      panes[i].style.display = '';
      active = panes[i];
    } else {
      panes[i].style.display = 'none';
    }
  }
  return active;
}

function setDefaultOptions() {
  const defaults = messageWorker({
    task: 'defaults',
    version: markedVersions[$markedVerElem.value],
  });
  // The Clear button leaves this request in the background. Startup awaits it.
  defaults.catch(() => {});
  return defaults;
}

function setOptions(opts) {
  $optionsElem.value = JSON.stringify(
    opts,
    (key, value) => {
      if (value !== null
        && typeof value === 'object'
        && Object.getPrototypeOf(value) !== Object.prototype
      ) {
        return undefined;
      }
      return value;
    },
    ' ',
  );
}

function decodeParameter(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    // Keep malformed input editable without losing the other permalink fields.
    return value;
  }
}

function searchToObject() {
  // modified from https://stackoverflow.com/a/7090123/806777
  const pairs = location.search.slice(1).split('&');
  const obj = {};

  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i] === '') {
      continue;
    }

    const pair = pairs[i].split('=');

    obj[decodeParameter(pair.shift())] = decodeParameter(pair.join('='));
  }

  return obj;
}

function getScrollElement() {
  // Neither the parse result nor a warning replaces the Quick Reference.
  if ($activeOutputElem?.id === 'quickref') {
    return null;
  }
  // The preview scrolls inside the iframe.
  return $activeOutputElem?.id === 'preview'
    ? $previewIframe.contentDocument?.body
    : $activeOutputElem;
}

function getScrollPercent() {
  const elem = getScrollElement();
  if (!elem) {
    return 0;
  }

  const size = elem.scrollHeight - elem.clientHeight;
  return size > 0 ? elem.scrollTop / size : 0;
}

function setScrollPercent(percent) {
  const elem = getScrollElement();
  if (elem) {
    elem.scrollTop = percent * (elem.scrollHeight - elem.clientHeight);
  }
}

function setPermalinkHref() {
  let outputType = '';
  if ($outputTypeElem.value !== 'preview') {
    outputType = 'outputType='
      + $outputTypeElem.value
      + '&';
  }

  $permalinkElem.href = '?'
    + outputType
    + 'text='
    + encodeURIComponent($markdownElem.value.toWellFormed())
    + '&options='
    + encodeURIComponent($optionsElem.value.toWellFormed())
    + '&version='
    + encodeURIComponent($markedVerElem.value);
}

function updateLink() {
  setPermalinkHref();
  try {
    history.replaceState('', document.title, $permalinkElem.href);
  } catch {
    // Browsers can throttle history updates. Keep the permalink and preview usable.
  }
}

function updateVersion() {
  handleInput();
}

function checkForChanges() {
  if (inputDirty) {
    inputDirty = false;

    updateLink();

    const optionsString = $optionsElem.value || '{}';
    let options;
    try {
      const parsedOptions = JSON.parse(optionsString);
      if (parsedOptions !== null && typeof parsedOptions === 'object' && !Array.isArray(parsedOptions)) {
        options = parsedOptions;
      }
    } catch {}
    const invalid = options === undefined;
    $optionsElem.classList.toggle('error', invalid);
    if ($optionsElem.ariaInvalid !== String(invalid)) {
      $optionsElem.ariaInvalid = String(invalid);
      $optionsStatusElem.textContent = invalid ? 'Options ignored. Enter a JSON object.' : '';
    }

    // The defaults reply schedules a parse with the latest Markdown.
    if (!activeDefaultsId) {
      const version = markedVersions[$markedVerElem.value];
      const markdown = $markdownElem.value;
      if (!lastInput || lastInput.version !== version || lastInput.markdown !== markdown || lastInput.optionsString !== optionsString) {
        lastInput = { version, markdown, optionsString };
        delayTime = 100;
        messageWorker({
          task: 'parse',
          version,
          markdown,
          options: options ?? {},
        }).catch(() => {});
      }
    }
  }
  checkChangeTimeout = window.setTimeout(checkForChanges, delayTime);
}

function setResponseTime(ms) {
  let amount = ms;
  let suffix = 'ms';
  if (ms > 1000 * 60 * 60) {
    amount = 'Too Long';
    suffix = '';
  } else if (ms > 1000 * 60) {
    amount = '>'
      + Math.floor(ms / (1000 * 60));
    suffix = 'm';
  } else if (ms > 1000) {
    amount = '>'
      + Math.floor(ms / 1000);
    suffix = 's';
  }
  $responseTimeElem.textContent = amount + suffix;
  if (reducedMotion?.matches) {
    return;
  }
  $responseTimeElem.animate(
    [{ transform: 'scale(1.2)' }, { transform: 'scale(1)' }],
    200,
  );
}

function setPreview(parsed, isError) {
  try {
    const body = $previewIframe.contentDocument.body;
    if (isError) {
      body.textContent = parsed;
    } else {
      body.innerHTML = parsed;
    }
  } catch {}
}

function setParsed(parsed, lexed, isError = false) {
  setPreview(parsed, isError);
  $htmlElem.value = parsed;
  $lexerElem.value = lexed;
}

const workerPromises = new Map();
let workerMessageId = 0;

function stopWorker(error) {
  const worker = markedWorker;
  markedWorker = undefined;
  activeDefaultsId = 0;
  clearTimeout(worker.timeout);
  worker.terminate();
  for (const { reject } of workerPromises.values()) {
    reject(error);
  }
  workerPromises.clear();
}

function showWorkerError(error) {
  $previewElem.classList.add('error');
  $htmlElem.classList.add('error');
  $lexerElem.classList.add('error');
  setParsed(error, error, true);
  setScrollPercent(0);
}

async function messageWorker(message) {
  if (markedWorker?.working) {
    stopWorker(new Error('Worker request superseded'));
  }
  if (!markedWorker) {
    let worker;
    try {
      worker = new Worker('worker.js');
    } catch(err) {
      lastInput = undefined;
      scrollBeforeWarning = undefined;
      showWorkerError('Failed to start the Worker. Try opening the demo in its own tab.');
      throw err;
    }
    markedWorker = worker;
    worker.onmessage = (e) => {
      if (markedWorker !== worker) {
        return;
      }
      const pending = workerPromises.get(e.data.id);
      if (!pending) {
        return;
      }
      workerPromises.delete(e.data.id);
      switch (e.data.task) {
        case 'defaults': {
          if (e.data.id === activeDefaultsId) {
            activeDefaultsId = 0;
            setOptions(e.data.defaults);
            handleInput();
          }
          break;
        }
        case 'parse': {
          clearTimeout(worker.timeout);
          worker.working = false;
          if (e.data.error) {
            lastInput = undefined;
            $previewElem.classList.add('error');
            $htmlElem.classList.add('error');
            $lexerElem.classList.add('error');
          } else {
            $previewElem.classList.remove('error');
            $htmlElem.classList.remove('error');
            $lexerElem.classList.remove('error');
          }
          const scrollPercent = scrollBeforeWarning ?? getScrollPercent();
          scrollBeforeWarning = undefined;
          setParsed(e.data.parsed, e.data.lexed, e.data.error);
          setScrollPercent(scrollPercent);
          setResponseTime(e.data.time);
          break;
        }
      }
      pending.resolve(e.data);
      // Startup waits for both defaults and sample Markdown before starting the poll.
      if (checkChangeTimeout !== null) {
        clearTimeout(checkChangeTimeout);
        delayTime = 10;
        checkForChanges();
      }
    };
    worker.onerror = worker.onmessageerror = (err) => {
      if (markedWorker !== worker) {
        return;
      }
      const error = (err?.message || 'There was an error in the Worker').replace(/^Uncaught Error: /, '');
      stopWorker(new Error(error));
      lastInput = undefined;
      scrollBeforeWarning = undefined;
      showWorkerError(error);
    };
  }
  const worker = markedWorker;
  const id = ++workerMessageId;
  if (message.task === 'defaults') {
    activeDefaultsId = id;
  } else {
    worker.working = true;
    workerTimeout(0);
  }
  return new Promise((resolve, reject) => {
    workerPromises.set(id, { resolve, reject });
    try {
      worker.postMessage({ ...message, id });
    } catch(err) {
      worker.onerror(err);
    }
  });
}

function workerTimeout(seconds) {
  markedWorker.timeout = setTimeout(() => {
    seconds++;
    // The first warning replaces the output and scrolls it to the top.
    scrollBeforeWarning ??= getScrollPercent();
    showWorkerError(
      'Marked has taken longer than '
        + seconds
        + ' second'
        + (seconds > 1 ? 's' : '')
        + ' to respond...',
    );
    workerTimeout(seconds);
  }, 1000);
}
