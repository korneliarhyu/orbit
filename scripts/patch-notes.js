(() => {
  "use strict";
  const $ = selector => document.querySelector(selector);
  const feed = $("#pn-feed"), status = $("#pn-status"), dialog = $("#pn-dialog");
  const filters = [...document.querySelectorAll("[data-filter]")];
  const t = value => window.orbitI18n.t(value);
  const labels = {major: "Major update", hotfix: "Hotfix", dev: "Dev notes"};
  let notes = [], active = "all", opened = null, previousFocus = null, loadState = "loading";

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  function category(note) {
    return t(note.status === "preview" ? "Release preview" : labels[note.category]);
  }
  function dateLabel(note) {
    if (note.dateLabel) return t(note.dateLabel);
    if (!note.date) return t("Date not specified");
    const language = window.orbitI18n.getLocale() === "id" ? "id-ID" : "en-US";
    return new Intl.DateTimeFormat(language, {year:"numeric", month:"long", day:"numeric", timeZone:"UTC"})
      .format(new Date(note.date + "T00:00:00Z"));
  }
  function valid(note) {
    return note && /^[a-z0-9-]+$/.test(note.id) && Object.hasOwn(labels,note.category)
      && typeof note.title === "string" && typeof note.summary === "string"
      && typeof note.version === "string" && (!note.date || /^\d{4}-\d{2}-\d{2}$/.test(note.date) && !Number.isNaN(Date.parse(note.date)));
  }
  function makeCard(note) {
    const card = el("button", "pn-card");
    card.type = "button";
    card.dataset.noteId = note.id;
    card.setAttribute("aria-haspopup","dialog");
    const thumb = el("span","pn-thumb");
    thumb.setAttribute("aria-hidden","true");
    const img = el("img");
    img.alt = "";
    img.loading = "lazy";
    const art = typeof note.image === "string" && /^assets\/[a-zA-Z0-9_./-]+\.(png|jpg|jpeg|webp|svg)$/i.test(note.image) && !note.image.includes("..");
    img.src = art ? note.image : "assets/orbit_wordmark.png";
    if (art) img.classList.add("pn-art");
    img.addEventListener("error", () => {
      if (img.classList.contains("pn-art")) {
        img.classList.remove("pn-art");
        img.src = "assets/orbit_wordmark.png";
        thumb.append(el("span", "", t(note.thumbnailLabel || category(note))));
      } else { img.replaceWith(el("span", "", "ORBIT")); }
    });
    thumb.append(img);
    if (!art) thumb.append(el("span","",t(note.thumbnailLabel || category(note))));
    const copy = el("span","pn-card-copy");
    const meta = el("span","pn-card-meta");
    const tag = el("span","pn-tag",category(note));
    tag.dataset.preview = String(note.status === "preview");
    meta.append(tag,el("span","pn-version",window.orbitI18n.formatVersion(note.version)));
    copy.append(meta,el("span","pn-card-title",t(note.title)),el("span","pn-summary",t(note.summary)));
    const arrow = el("span","pn-chevron","›");
    arrow.setAttribute("aria-hidden","true");
    card.append(thumb,copy,arrow);
    card.addEventListener("click", () => openNote(note, card));
    return card;
  }
  function render() {
    const selected = notes.filter(n => active === "all" || n.category === active);
    feed.replaceChildren();
    status.textContent = selected.length ? "" : t("No updates in this category yet.");
    let lastDate = null, group;
    selected.forEach(note => {
      const date = dateLabel(note);
      if (date !== lastDate) {
        group = el("section","pn-group");
        group.append(el("h2","pn-date",date));
        feed.append(group);
        lastDate = date;
      }
      group.append(makeCard(note));
    });
  }
  filters.forEach(btn => btn.addEventListener("click", () => {
    active = btn.dataset.filter;
    filters.forEach(b => b.setAttribute("aria-pressed", String(b === btn)));
    render();
  }));
  function updateHash(id) {
    const url = new URL(location.href);
    url.hash = id ? "note=" + id : "";
    history.replaceState(null,"",url);
  }
  function openNote(note, trigger = null, writeHash = true, focusClose = true) {
    if (!dialog.open) previousFocus = trigger || document.activeElement;
    opened = note;
    $("#pn-detail-category").textContent = category(note);
    $("#pn-detail-category").dataset.preview = String(note.status === "preview");
    $("#pn-detail-title").textContent = t(note.title);
    $("#pn-detail-meta").textContent = window.orbitI18n.formatVersion(note.version)+"  ·  "+dateLabel(note);
    $("#pn-copy-status").textContent = "";
    const body = $("#pn-detail-body");
    body.replaceChildren();
    (Array.isArray(note.intro) ? note.intro : []).forEach(p => body.append(el("p","",t(p))));
    (Array.isArray(note.sections) ? note.sections : []).forEach(section => {
      if (!section || !Array.isArray(section.items) || !section.items.length) return;
      const part = el("section"), list = el("ul");
      part.append(el("h3","",t(section.title)));
      section.items.forEach(item => list.append(el("li","",t(item))));
      part.append(list); body.append(part);
    });
    if (writeHash) updateHash(note.id);
    document.body.classList.add("pn-modal-open");
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    if (focusClose) $(".pn-close").focus();
  }
  function closeNote() { if (dialog.open) dialog.close(); }
  $(".pn-close").addEventListener("click",closeNote);
  $("#pn-back").addEventListener("click",closeNote);
  dialog.addEventListener("click",e => { if(e.target === dialog) closeNote(); });
  dialog.addEventListener("close",() => {
    document.body.classList.remove("pn-modal-open");
    if (location.hash.startsWith("#note=")) updateHash(null);
    opened = null;
    if (previousFocus && previousFocus.isConnected) previousFocus.focus();
  });
  $("#pn-copy").addEventListener("click",async () => {
    if (!opened) return;
    const url = new URL(location.href);
    url.hash = "note=" + opened.id;
    try {
      await navigator.clipboard.writeText(url.href);
      $("#pn-copy-status").textContent = t("Link copied.");
    } catch {
      $("#pn-copy-status").textContent = t("Copy the URL from your address bar.");
    }
  });
  function fromHash() {
    const note = notes.find(n => location.hash === "#note=" + n.id);
    if (note) openNote(note,null,false);
    else if (dialog.open) closeNote();
  }
  window.addEventListener("hashchange",fromHash);
  document.addEventListener("orbit:languagechange", () => {
    if (loadState === "ready") render();
    else status.textContent = t(loadState === "loading" ? "Loading updates…" : "Unable to load updates. Please refresh the page.");
    $("#pn-copy-status").textContent = "";
    if (opened) {
      const trigger = feed.querySelector(`[data-note-id="${opened.id}"]`);
      if (trigger) previousFocus = trigger;
      openNote(opened, null, false, false);
    }
  });
  async function load() {
    try {
      const response = await fetch("data/patch-notes.json",{cache:"no-cache"});
      if (!response.ok) throw Error("HTTP " + response.status);
      const data = await response.json();
      if (!Array.isArray(data)) throw Error("Invalid patch notes");
      const seen = new Set();
      notes = data.filter(n => {
        if (!valid(n) || seen.has(n.id)) return false;
        seen.add(n.id); return true;
      }).sort((a,b) => (b.date || "").localeCompare(a.date || ""));
      loadState = "ready"; render(); fromHash();
    } catch (error) {
      loadState = "error";
      console.error("Patch notes:", error);
      status.textContent = t("Unable to load updates. Please refresh the page.");
    }
  }
  status.textContent = t("Loading updates…");
  load();
})();
