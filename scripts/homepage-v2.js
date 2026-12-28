/* Public website only: no secrets, tracking, or Firebase credentials. */
(() => {
  'use strict';
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const menu = $('#oh-menu');
  const nav = $('#oh-nav');
  const setMenu = open => {
    nav.classList.toggle('is-open', open);
    menu.setAttribute('aria-expanded', String(open));
    menu.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
  };
  menu.addEventListener('click', () => setMenu(!nav.classList.contains('is-open')));
  nav.addEventListener('click', e => { if (e.target.closest('a')) setMenu(false); });
  document.addEventListener('click', e => { if (!nav.contains(e.target) && !menu.contains(e.target)) setMenu(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && nav.classList.contains('is-open')) { setMenu(false); menu.focus(); } });
  const characters = [
    ['Kael',25,'kael','Looking for romance'], ['Freya',23,'freya','Meet new friends'],
    ['Riven',24,'riven','See what happens'], ['Selene',24,'selene','Meet new friends'],
    ['Adrian',26,'adrian','Something casual'], ['Darren',26,'darren','Something casual']
  ];
  let active = 0;
  const count = characters.length;
  function render(index) {
    active = (index + count) % count;
    const slots = {left:(active-1+count)%count,center:active,right:(active+1)%count};
    for (const [slot, i] of Object.entries(slots)) {
      const [name,age,file,intent] = characters[i];
      const card = $(`[data-hero-card="${slot}"]`);
      const image = $('img', card);
      image.src = `assets/homepage/${file}.webp`;
      image.alt = `Illustrative AI character ${name}`;
      $('.oh-hero-card-caption strong',card).textContent = `${name}, ${age}`;
      $('.oh-hero-card-caption > span',card).textContent = intent;
    }
    $$('[data-hero-index]').forEach((button,i) => button.setAttribute('aria-pressed',String(i===active)));
  }
  $('[data-hero-prev]').addEventListener('click', () => render(active-1));
  $('[data-hero-next]').addEventListener('click', () => render(active+1));
  $$('[data-hero-index]').forEach(button => button.addEventListener('click', () => render(Number(button.dataset.heroIndex))));
  render(0);

  // Same manifest contract used by the existing Patch Notes download panel.
  const releaseUrl = 'https://orbit-9cd6b-releases.web.app/release.json';
  const title = $('#oh-release-title');
  const label = $('#oh-release-label');
  const summary = $('#oh-release-summary');
  const versionNodes = $$('[data-release-version]');
  const text = (v,max) => typeof v === 'string' && v.trim().length>0 && v.length<=max;
  function validate(m) {
    return m && m.schema===1 && m.packageName==='com.example.orbit' &&
      Number.isSafeInteger(m.build) && m.build>=1 && m.build<=2100000000 &&
      Number.isSafeInteger(m.minimumBuild) && m.minimumBuild>=1 && m.minimumBuild<=m.build &&
      text(m.releaseName,120) && text(m.version,60) && m.apkPath===`/apk/orbit-${m.build}.apk` &&
      Number.isSafeInteger(m.apkBytes) && m.apkBytes>=1 && m.apkBytes<=1073741824 &&
      typeof m.sha256==='string' && /^[a-f0-9]{64}$/i.test(m.sha256);
  }
  async function getJson(url) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(url,{cache:'no-store',credentials:'omit',redirect:'error',signal:controller.signal});
      if (!response.ok) throw new Error('Unavailable');
      return await response.json();
    } finally { clearTimeout(timeout); }
  }
  let running = false;
  let lastRelease = null;
  async function refresh() {
    if (running) return;
    running=true;
    try {
      const [releaseResult,notesResult] = await Promise.allSettled([getJson(releaseUrl),getJson('data/patch-notes.json')]);
      const notes = notesResult.status==='fulfilled' && Array.isArray(notesResult.value) ? notesResult.value : [];
      const m = releaseResult.status==='fulfilled' && validate(releaseResult.value) ? releaseResult.value : null;
      if (m) lastRelease=m;
      if (m || lastRelease) {
        const r=m||lastRelease;
        label.textContent=m?'Latest release':'Last checked release';
        title.textContent=r.releaseName;
        const note=notes.find(n=>n && n.version===r.version && text(n.summary,500));
        summary.textContent=note?note.summary:'Discover the latest updates, improvements and fixes from ORBIT.';
        versionNodes.forEach(node => {node.textContent=`· v${r.version} (${(r.apkBytes/1048576).toFixed(1)} MiB)`;node.hidden=false;});
      } else {
        const candidates=notes.filter(n=>n && text(n.title,160) && text(n.summary,500) && typeof n.date==='string' && /^\d{4}-\d{2}-\d{2}$/.test(n.date));
        candidates.sort((a,b)=>b.date.localeCompare(a.date));
        const note=candidates[0];
        if (note) {label.textContent=note.status==='preview'?'Release preview':'From the patch notes'; title.textContent=note.title; summary.textContent=note.summary;}
        versionNodes.forEach(node=>{node.hidden=true;});
      }
    } finally {running=false;}
  }
  refresh();
  window.addEventListener('pageshow',refresh);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden) refresh();});
  window.setInterval(()=>{if(!document.hidden) refresh();},60000);
})();
