"use strict";
const fs = require("node:fs");
const path = require("node:path");

// Public HTML and its linked styles. Resolve URLs as the browser would, without making requests.
function checkEntryAssets(directory) {
  const pages = fs.readdirSync(directory, { recursive: true })
    .filter(name => /\.html$/i.test(name)).map(name => name.split(path.sep).join("/")).sort();
  const routes = new Map([["/", "landing.html"], ["/app", "index.html"],
    ["/login", "login.html"], ["/sample-course", "sample-course.html"]]);
  const assets = new Set();
  function check(from, value, navigation = false) {
    const ref = value.trim();
    if (!ref || /^(?:#|\?|\/\/|[a-z][a-z\d+.-]*:)/i.test(ref)) return;
    const url = new URL(ref, new URL(from, "https://local.invalid/"));
    const name = decodeURIComponent(url.pathname);
    const file = (navigation && routes.get(name)) || name.slice(1);
    const target = path.join(directory, file);
    if (file.split(/[\\/]/).includes("..") || !fs.statSync(target, { throwIfNoEntry: false })?.isFile()) {
      throw new Error('Missing asset in public/' + from + ': ' + ref + ' (expected public/' + file + ')');
    }
    if (assets.has(file)) return;
    assets.add(file);
    if (/\.css$/i.test(file)) styles(file, fs.readFileSync(target, "utf8"));
  }

  function styles(from, css) {
    const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const match of clean.matchAll(/(?:url\(\s*|@import\s+(?=["']))(?:"([^"]+)"|'([^']+)'|([^\s)"']+))/gi)) {
      check(from, match[1] || match[2] || match[3]);
    }
  }

  for (const page of pages) {
    const html = fs.readFileSync(path.join(directory, page), "utf8")
      .replace(/<!--[\s\S]*?-->/g, "").replace(/(<script\b[^>]*>)[\s\S]*?<\/script>/gi, "$1");
    for (const [, css] of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) styles(page, css);
    for (const [tag] of html.matchAll(/<[a-z][^>]*>/gi)) {
      for (const [, attr, double, single, bare] of tag.matchAll(/\s(src|href|poster|srcset)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
        const value = double ?? single ?? bare;
        if (attr.toLowerCase() === "srcset") {
          for (const [, src] of value.matchAll(/(?:^|,)\s*(data:[^\s]+|[^\s,]+)(?:\s+[^,]*)?/gi)) check(page, src);
        } else check(page, value, /^<a\b/i.test(tag) && attr.toLowerCase() === "href");
      }
    }
  }
  return { pages, assets: assets.size };
}

module.exports = { checkEntryAssets };
