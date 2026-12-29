(() => {
  'use strict';

  const locales = window.ORBIT_LOCALES;
  const defaultLocale = 'en';
  const storageKey = 'orbit-language';
  const supportedLocales = new Set(Object.keys(locales));
  const textOriginals = new WeakMap();
  const attributeOriginals = new WeakMap();
  let locale = defaultLocale;

  function readLocale() {
    try {
      const saved = window.localStorage.getItem(storageKey);
      return supportedLocales.has(saved) ? saved : defaultLocale;
    } catch (error) {
      console.warn('Unable to read the saved language preference.', error);
      return defaultLocale;
    }
  }

  function rememberAttribute(element, attribute) {
    let originals = attributeOriginals.get(element);
    if (!originals) {
      originals = Object.create(null);
      attributeOriginals.set(element, originals);
    }
    if (!(attribute in originals)) originals[attribute] = element.getAttribute(attribute);
    return originals[attribute];
  }

  function translate(source, language = locale) {
    return locales[language]?.[source] ?? source;
  }

  function applyTranslations() {
    document.documentElement.lang = locale;
    const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (node.parentElement.closest('script, style, svg, [data-i18n-ignore]')) continue;
      if (!textOriginals.has(node)) textOriginals.set(node, node.nodeValue);
      const original = textOriginals.get(node);
      const source = original.trim().replace(/\s+/g, ' ');
      if (!source) continue;
      const leading = original.match(/^\s*/)[0];
      const trailing = original.match(/\s*$/)[0];
      node.nodeValue = leading + translate(source) + trailing;
    }

    document.querySelectorAll('[aria-label], [alt], [title], [placeholder], meta[name="description"]')
      .forEach(element => {
        const attributes = element.matches('meta[name="description"]')
          ? ['content']
          : ['aria-label', 'alt', 'title', 'placeholder'];
        attributes.forEach(attribute => {
          if (!element.hasAttribute(attribute)) return;
          const original = rememberAttribute(element, attribute);
          element.setAttribute(attribute, translate(original));
        });
      });

    document.querySelectorAll('[data-language-switcher]').forEach(switcher => {
      const selected = switcher.querySelector(`[data-locale="${locale}"]`);
      switcher.querySelector('[data-language-code]').textContent = locale.toUpperCase();
      switcher.querySelectorAll('[data-locale]').forEach(option => {
        option.setAttribute('aria-checked', String(option === selected));
      });
    });
  }

  function setLanguage(nextLocale) {
    if (!supportedLocales.has(nextLocale) || nextLocale === locale) return;
    locale = nextLocale;
    try {
      window.localStorage.setItem(storageKey, locale);
    } catch (error) {
      console.warn('Unable to save the language preference.', error);
    }
    applyTranslations();
    document.dispatchEvent(new CustomEvent('orbit:languagechange', {
      detail: { locale }
    }));
  }

  function initSwitcher(switcher) {
    const toggle = switcher.querySelector('.language-switcher__toggle');
    const menu = switcher.querySelector('.language-switcher__menu');
    const options = [...switcher.querySelectorAll('[data-locale]')];

    function close(restoreFocus = false) {
      switcher.classList.remove('is-open');
      menu.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
      if (restoreFocus) toggle.focus();
    }

    toggle.addEventListener('click', () => {
      const open = menu.hidden;
      menu.hidden = !open;
      switcher.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', String(open));
      if (open) {
        const selected = options.find(option => option.dataset.locale === locale);
        (selected || options[0]).focus();
      }
    });

    options.forEach(option => {
      option.addEventListener('click', () => {
        setLanguage(option.dataset.locale);
        close(true);
      });
    });

    switcher.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !menu.hidden) {
        event.stopPropagation();
        close(true);
        return;
      }
      if (menu.hidden || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const focused = options.indexOf(document.activeElement);
      let index = focused < 0 ? 0 : focused;
      if (event.key === 'ArrowDown') index = (index + 1) % options.length;
      if (event.key === 'ArrowUp') index = (index - 1 + options.length) % options.length;
      if (event.key === 'Home') index = 0;
      if (event.key === 'End') index = options.length - 1;
      options[index].focus();
    });

    document.addEventListener('click', event => {
      if (!switcher.contains(event.target) && !menu.hidden) close();
    });
  }

  locale = readLocale();
  document.querySelectorAll('[data-language-switcher]').forEach(initSwitcher);
  window.orbitI18n = {
    t: translate,
    formatVersion(version) {
      if (version === '0.2.0') return 'v2-Beta';
      if (version === '0.8.3.3-BETA') return 'v1-Beta';
      return 'v' + version;
    },
    getLocale: () => locale,
    setLanguage
  };
  applyTranslations();
})();
