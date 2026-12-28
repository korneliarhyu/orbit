/* Public metadata only. No Firebase credentials or SDK needed. */
(() => {
  'use strict';
  const t = value => window.orbitI18n.t(value);
  const manifest = new URL('https://orbit-9cd6b-releases.web.app/release.json');
  const byId = id => document.getElementById(id);
  const root = byId('latest-release');
  if (!root) return;
  const name = byId('pn-release-name');
  const meta = byId('pn-release-meta');
  const status = byId('pn-release-status');
  const download = byId('pn-release-download');
  const retry = byId('pn-release-retry');
  let running = false;
  function parse(m) {
    const text = (x, max) => typeof x === 'string' && x.trim().length > 0 && x.length <= max;
    if (!m || m.schema !== 1 || m.packageName !== 'com.example.orbit' ||
        !Number.isSafeInteger(m.build) || m.build < 1 || m.build > 2100000000 ||
        !Number.isSafeInteger(m.minimumBuild) || m.minimumBuild < 1 || m.minimumBuild > m.build ||
        !text(m.version, 60) || !text(m.releaseName, 120) ||
        m.apkPath !== `/apk/orbit-${m.build}.apk` ||
        !Number.isSafeInteger(m.apkBytes) || m.apkBytes < 1 || m.apkBytes > 1073741824 ||
        typeof m.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(m.sha256)) {
      throw new Error('Invalid release manifest');
    }
    return m;
  }
  async function refresh() {
    if (running) return;
    running = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(manifest.href, {
        cache: 'no-store', credentials: 'omit', redirect: 'error', signal: controller.signal
      });
      if (!response.ok) throw new Error('Release unavailable');
      const m = parse(await response.json());
      name.textContent = t(m.releaseName);
      meta.textContent = `${t('Version')} ${m.version} (${m.build}) · ${t('Android APK')} · ${(m.apkBytes / 1048576).toFixed(1)} MiB`;
      download.href = new URL(m.apkPath, manifest).href;
      download.hidden = false;
      status.textContent = '';
      retry.hidden = true;
    } catch (_) {
      download.removeAttribute('href');
      download.hidden = true;
      name.textContent = t('ORBIT for Android');
      meta.textContent = t('Android APK');
      status.textContent = t('Latest release is temporarily unavailable.');
      retry.hidden = false;
    } finally {
      clearTimeout(timeout);
      running = false;
    }
  }
  retry.addEventListener('click', refresh);
  document.addEventListener('orbit:languagechange', refresh);
  window.addEventListener('pageshow', refresh);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  window.setInterval(() => { if (!document.hidden) refresh(); }, 60000);
  refresh();
})();
