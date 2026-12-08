(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else {
    root.StudyBridgeIllustrations = api;
    api.install(root);
  }
})(globalThis, function () {
  "use strict";

  function subject(href) {
    const match = /^https:\/\/(en|zh)\.wikipedia\.org\/wiki\/([^/?#]+)$/.exec(href);
    if (!match) return null;
    try {
      const title = decodeURIComponent(match[2]).replace(/_/g, " ").trim();
      if (!title || title.length > 96 || !/^[\p{L}\p{M}\p{N} (),'.’·–-]+$/u.test(title)) return null;
      return { lang: match[1], title };
    } catch { return null; }
  }

  function articleUrl(lang, title) {
    return `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;
  }

  function thumbnail(page) {
    if (!page?.pageimage || page.missing || page.pageprops?.disambiguation !== undefined) return null;
    const item = page.thumbnail;
    if (!item || ![item.width, item.height].every(n => Number.isInteger(n) && n > 0)) return null;
    const url = new URL(item.source);
    if (url.protocol !== "https:" || !["upload.wikimedia.org", "thumb.wikimedia.org"].includes(url.host)
        || !url.pathname.startsWith("/wikipedia/commons/") || url.username || url.password || url.search || url.hash) return null;
    return { src: url.href, width: item.width, height: item.height,
      credit: "https://commons.wikimedia.org/wiki/File:" + encodeURIComponent(page.pageimage) };
  }

  // Verified thumbnails for the three-card example also work without an article lookup.
  const cardThumbnails = new Map([
    ["page of wands", ["6/6a/Wands11.jpg", 571]],
    ["page of cups", ["a/ad/Cups11.jpg", 568]],
    ["five of pentacles", ["9/96/Pents05.jpg", 570]]
  ]);

  function lookup(request) {
    const cache = new Map();
    return (lang, title) => {
      const card = lang === "en" && cardThumbnails.get(title.toLowerCase().replace(/ \(tarot card\)$/, ""));
      if (card) {
        const [path, height] = card, name = path.split("/").pop();
        return Promise.resolve({ src: `https://thumb.wikimedia.org/wikipedia/commons/thumb/${path}/330px-${name}`,
          width: 330, height, tarot: true, credit: "https://commons.wikimedia.org/wiki/File:" + name });
      }
      const key = articleUrl(lang, title), cached = cache.get(key);
      if (cached && cached.expires > Date.now()) return cached.result;
      const query = new URLSearchParams({ action: "query", format: "json", formatversion: "2", origin: "*",
        titles: title, redirects: "1", prop: "pageimages|pageprops", ppprop: "disambiguation",
        piprop: "thumbnail|name", pithumbsize: "500", pilicense: "free" });
      const entry = { expires: Date.now() + 3600000 };
      entry.result = request(`https://${lang}.wikipedia.org/w/api.php?${query}`, {
        credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(6000)
      }).then(async response => response.ok ? thumbnail((await response.json()).query?.pages?.[0]) : null)
        .catch(() => null).then(image => {
          if (!image) entry.expires = Date.now() + 60000;
          return image;
        });
      if (!cache.has(key) && cache.size >= 128) cache.delete(cache.keys().next().value);
      cache.set(key, entry);
      return entry.result;
    };
  }

  function install(win) {
    if (!win.customElements || win.customElements.get("sb-reply-image")) return;
    const fetchImage = lookup(win.fetch.bind(win));
    const observer = win.IntersectionObserver && new win.IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) {
        observer.unobserve(entry.target);
        entry.target.load();
      }
    }, { rootMargin: "150px" });

    win.customElements.define("sb-reply-image", class extends win.HTMLElement {
      connectedCallback() {
        if (observer) observer.observe(this);
        else queueMicrotask(() => this.load());
      }
      disconnectedCallback() { observer?.unobserve(this); }
      async load() {
        const link = this.querySelector("a"), topic = subject(link?.href);
        if (this.loading || !this.isConnected || !topic || this.querySelector("img")) return;
        this.loading = true;
        try {
          const picture = await fetchImage(topic.lang, topic.title);
          if (!picture || !this.isConnected) return;
          const image = win.document.createElement("img");
          image.alt = topic.title;
          image.width = picture.width;
          image.height = picture.height;
          image.referrerPolicy = "no-referrer";
          image.decoding = "async";
          if ((picture.tarot || /tarot/i.test(topic.title)) && /逆位|\breversed\b/i.test(link.textContent)) {
            image.classList.add("reversed-tarot");
          }
          const credit = win.document.createElement("small");
          credit.textContent = "Wikimedia Commons ↗";
          const original = link.href;
          image.addEventListener("error", () => {
            image.remove();
            credit.remove();
            link.href = original;
          }, { once: true });
          link.href = picture.credit;
          image.src = picture.src;
          link.prepend(image);
          link.append(credit);
        } finally { this.loading = false; }
      }
    });
  }

  return { subject, articleUrl, lookup, install };
});
