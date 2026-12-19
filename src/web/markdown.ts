import MarkdownIt from "markdown-it";

const md = new MarkdownIt({ linkify: true, breaks: true }); // raw HTML stays off: a note can never run script

/** Preview only. The file keeps everything, including Obsidian syntax this view does not draw. */
export function renderMarkdown(text: string): string {
  return md.render(text.replace(/%%[\s\S]*?%%/g, "").replace(/!\[\[[^\]]*\]\]/g, "")); // comments are hidden, files are under Files
}
