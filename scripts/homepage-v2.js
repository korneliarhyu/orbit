/* Public website only: no secrets, tracking, or Firebase credentials. */
(() => {
  'use strict';
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const t = value => window.orbitI18n.t(value);
  // Same manifest contract used by the existing Patch Notes download panel.
  const releaseUrl = 'https://orbit-9cd6b.web.app/release.json';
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
  let release = null, notes = [];
  const download = $('#oh-download');
  const downloadLabel = $('#oh-download-label');
  function render() {
    download.href = release ? new URL(release.apkPath, releaseUrl).href : 'patch-notes.html#latest-release';
    downloadLabel.textContent = t(release ? 'Download for Android' : 'Check release availability');
    if (release) {
      label.textContent = t('Latest release');
      title.textContent = t(release.releaseName);
      const note = notes.find(n => n && n.version === release.version && text(n.summary,500));
      summary.textContent = t(note ? note.summary : 'Discover the latest updates, improvements and fixes from ORBIT.');
    } else {
      const candidates = notes.filter(n => n && text(n.title,160) && text(n.summary,500) && typeof n.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(n.date));
      candidates.sort((a,b) => b.date.localeCompare(a.date));
      const note = candidates[0];
      label.textContent = t(note ? (note.status === 'preview' ? 'Release preview' : 'From the patch notes') : 'Latest from ORBIT');
      title.textContent = t(note ? note.title : "Explore what's new");
      summary.textContent = t(note ? note.summary : 'Read release notes, improvements, and updates from ORBIT.');
    }
    versionNodes.forEach(node => {
      node.textContent = release ? `· ${window.orbitI18n.formatVersion(release.version)} (${(release.apkBytes / 1048576).toFixed(1)} MiB)` : '';
      node.hidden = !release;
    });
  }
  async function refresh() {
    if (running) return;
    running=true;
    try {
      const [releaseResult,notesResult] = await Promise.allSettled([getJson(releaseUrl),getJson('data/patch-notes.json')]);
      if (notesResult.status === 'fulfilled' && Array.isArray(notesResult.value)) notes = notesResult.value;
      release = releaseResult.status === 'fulfilled' && validate(releaseResult.value) ? releaseResult.value : null;
      render();
    } finally {running=false;}
  }
  render();
  refresh();
  document.addEventListener('orbit:languagechange', render);
  window.addEventListener('pageshow',refresh);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden) refresh();});
  window.setInterval(()=>{if(!document.hidden) refresh();},60000);
})();
