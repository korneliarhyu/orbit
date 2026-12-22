/* Documentation pages: responsive site navigation and active section links. */
(() => {
  const menu = document.querySelector('.menu-toggle');
  const nav = document.querySelector('#nav');
  if (menu && nav) {
    const close = () => {
      nav.classList.remove('open');
      menu.setAttribute('aria-expanded', 'false');
      menu.setAttribute('aria-label', 'Open navigation');
    };
    menu.addEventListener('click', () => {
      if (nav.classList.contains('open')) return close();
      nav.classList.add('open');
      menu.setAttribute('aria-expanded', 'true');
      menu.setAttribute('aria-label', 'Close navigation');
    });
    nav.querySelectorAll('a').forEach(link => link.addEventListener('click', close));
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && nav.classList.contains('open')) { close(); menu.focus(); }
    });
  }
  const links = [...document.querySelectorAll('.doc-toc a')];
  const sections = [...document.querySelectorAll('.doc-section')];
  if (!links.length || !sections.length) return;
  function update() {
    let current = sections[0].id;
    for (const section of sections) {
      if (section.getBoundingClientRect().top <= Math.min(190, window.innerHeight * 0.28)) current = section.id;
    }
    if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4) current = sections.at(-1).id;
    links.forEach(link => {
      if (link.hash === '#' + current) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
  }
  let queued = false;
  window.addEventListener('scroll', () => {
    if (!queued) { queued = true; requestAnimationFrame(() => { update(); queued = false; }); }
  }, {passive: true});
  window.addEventListener('resize', update);
  update();
})();
