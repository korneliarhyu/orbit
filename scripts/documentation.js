/* Documentation pages: active section links. */
(() => {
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
