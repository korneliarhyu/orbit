(() => {
  'use strict';

  const scriptUrl = document.currentScript.src;
  const siteRoot = new URL('../', scriptUrl);

  class OrbitNavigation extends HTMLElement {
    connectedCallback() {
      if (this.hasAttribute('data-rendered')) return;
      this.setAttribute('data-rendered', '');

      const activePage = this.getAttribute('active');
      const current = page => activePage === page ? ' aria-current="page"' : '';
      this.innerHTML = `
        <header class="oh-header" aria-label="Site header">
          <a class="oh-brand" href="index.html" data-site-path="index.html" aria-label="ORBIT home">
            <img src="assets/homepage/wordmark.webp" data-site-path="assets/homepage/wordmark.webp" alt="ORBIT" width="156" height="52">
          </a>
          <button type="button" class="oh-menu" aria-controls="orbit-site-nav" aria-expanded="false" aria-label="Open navigation">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
          </button>
          <nav class="oh-nav" id="orbit-site-nav" aria-label="Main navigation">
            <a href="index.html" data-site-path="index.html"${current('home')}>Home</a>
            <a href="patch-notes.html" data-site-path="patch-notes.html"${current('patch-notes')}>Patch Notes</a>
            <a href="player-guide.html" data-site-path="player-guide.html"${current('documentation')}>Documentation</a>
            <div class="language-switcher" data-language-switcher>
              <button class="language-switcher__toggle" type="button" aria-label="Change language" aria-haspopup="menu" aria-expanded="false">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"></path></svg>
                <span data-language-code>EN</span>
                <svg class="language-switcher__chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>
              </button>
              <div class="language-switcher__menu" role="menu" aria-label="Choose language" hidden>
                <button class="language-switcher__option" type="button" role="menuitemradio" data-locale="en" aria-checked="true"><span>English</span><span class="language-switcher__check" aria-hidden="true">✓</span></button>
                <button class="language-switcher__option" type="button" role="menuitemradio" data-locale="id" aria-checked="false"><span>Bahasa Indonesia</span><span class="language-switcher__check" aria-hidden="true">✓</span></button>
              </div>
            </div>
          </nav>
        </header>`;

      this.querySelectorAll('[data-site-path]').forEach(link => {
        const url = new URL(link.dataset.sitePath, siteRoot).href;
        if (link instanceof HTMLImageElement) link.src = url;
        else link.href = url;
      });

      const menu = this.querySelector('.oh-menu');
      const nav = this.querySelector('.oh-nav');
      const translate = value => window.orbitI18n?.t(value) ?? value;
      const setMenu = open => {
        nav.classList.toggle('is-open', open);
        menu.setAttribute('aria-expanded', String(open));
        menu.setAttribute('aria-label', translate(open ? 'Close navigation' : 'Open navigation'));
      };

      menu.addEventListener('click', () => setMenu(!nav.classList.contains('is-open')));
      nav.addEventListener('click', event => {
        if (event.target.closest('a')) setMenu(false);
      });
      document.addEventListener('click', event => {
        if (!this.contains(event.target) && nav.classList.contains('is-open')) setMenu(false);
      });
      document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && nav.classList.contains('is-open')) {
          setMenu(false);
          menu.focus();
        }
      });
      document.addEventListener('orbit:languagechange', () => {
        menu.setAttribute('aria-label', translate(nav.classList.contains('is-open') ? 'Close navigation' : 'Open navigation'));
      });
      window.addEventListener('resize', () => {
        if (window.matchMedia('(min-width: 761px)').matches) setMenu(false);
      });
    }
  }

  customElements.define('orbit-navigation', OrbitNavigation);
})();
