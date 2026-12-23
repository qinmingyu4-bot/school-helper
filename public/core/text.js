"use strict";

window.StudyBridgeModules.coreText = function ({
  esc, ui
}) {
  function formatDate(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleString(ui.locale(), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  function dueText(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const diff = date.getTime() - Date.now();
    if (diff <= 0) return ui.text("已到期");
    const minutes = Math.max(1, Math.ceil(diff / 60000));
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    const restHours = hours % 24;
    if (days > 0) return ui.message`${days}天${restHours}小时`;
    return hours ? ui.message`${hours}小时${minutes % 60}分钟` : ui.message`${minutes}分钟`;
  }

  function formatInlineText(text) {
    let safe = esc(text || "");
    safe = safe.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    safe = safe.replace(/\[(.+?)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
    safe = safe.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noreferrer">$1</a>');
    return safe;
  }

  function parseMarkdownTable(lines, start) {
    const header = lines[start];
    const divider = lines[start + 1];
    if (!header || !divider) return null;
    const hasTableShape = (line) => {
      const trimmed = String(line || "").trim();
      return trimmed.startsWith("|") && trimmed.endsWith("|") && (trimmed.match(/\|/g) || []).length >= 2;
    };
    const isDivider = (line) => /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(String(line || "").trim());
    if (!hasTableShape(header) || !hasTableShape(divider) || !isDivider(divider)) return null;

    const rows = [];
    let index = start;
    while (index < lines.length && hasTableShape(lines[index])) {
      if (!isDivider(lines[index])) {
        rows.push(lines[index].trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim()));
      }
      index += 1;
    }
    if (rows.length < 2) return null;
    const head = rows[0];
    const body = rows.slice(1);
    const html = `
      <div class="markdown-table-wrap">
        <table class="markdown-table">
          <thead><tr>${head.map((cell) => `<th>${formatInlineText(cell)}</th>`).join("")}</tr></thead>
          <tbody>${body.map((row) => `<tr>${head.map((_, cellIndex) => `<td>${formatInlineText(row[cellIndex] || "")}</td>`).join("")}</tr>`).join("")}</tbody>
        </table>
      </div>
    `;
    return { html, next: index };
  }

  function formatText(text) {
    const lines = String(text || "").split(/\r?\n/);
    const blocks = [];
    let paragraph = [];
    const flushParagraph = () => {
      if (!paragraph.length) return;
      blocks.push(`<p>${paragraph.map(formatInlineText).join("<br>")}</p>`);
      paragraph = [];
    };

    for (let index = 0; index < lines.length; index += 1) {
      const table = parseMarkdownTable(lines, index);
      if (table) {
        flushParagraph();
        blocks.push(table.html);
        index = table.next - 1;
        continue;
      }

      if (!lines[index].trim()) {
        flushParagraph();
        continue;
      }
      paragraph.push(lines[index]);
    }
    flushParagraph();
    return blocks.join("");
  }

  return {
    formatDate, dueText, formatText
  };
};
