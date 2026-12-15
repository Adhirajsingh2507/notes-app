import type { Page } from "../core/ink";
import { PAGE_H, PAGE_W } from "../core/page";
import { strokeOutline } from "./draw";

/** A page as an SVG string. Used for the read-only view on the laptop: crisp at any size, no canvas needed. */
export function pageToSvg(page: Page, height = PAGE_H): string {
  const paths = page.strokes
    .filter((s) => s.points.length > 0)
    .map((s) => {
      const d = strokeOutline(s.points, 1, s.width).map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("") + "Z";
      return `<path d="${d}" fill="rgb(${s.color.join(",")})"/>`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PAGE_W} ${height}" style="background:#fff;width:100%;height:auto">${paths}</svg>`;
}
