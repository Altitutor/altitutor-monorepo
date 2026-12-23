import type { Json } from "@altitutor/shared";
import type { UcatCastInkRegion, UcatCastRegionBounds } from "./ucat-cast-ink";

export type UcatCastRichProjection = {
  stem: string;
  prompt: string;
  options: readonly string[];
  stemRich: Json | null;
  promptRich: Json | null;
  optionsRich: readonly (Json | null)[];
};

type Node = { type: string; text?: string; attrs?: Record<string, Json | undefined>; marks?: { type: string }[]; content?: Node[] };
type Draw = (context: CanvasRenderingContext2D, x: number, y: number) => void;
type Layout = { height: number; width?: number; draw: Draw };
type Run = { text?: string; image?: HTMLImageElement; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; code?: boolean; script?: "super" | "sub"; break?: boolean };

function node(value: Json): Node {
  if (!value || typeof value !== "object" || Array.isArray(value) || typeof value.type !== "string") throw new Error("Invalid cast document");
  return value as Node;
}

function children(value: Node): Node[] {
  if (value.content === undefined) return [];
  if (!Array.isArray(value.content)) throw new Error("Invalid cast document");
  return value.content.map((child) => node(child as Json));
}

function font(run: Run, heading = false): string {
  return `${run.italic ? "italic " : ""}${run.bold || heading ? "bold " : ""}${run.script ? 15 : heading ? 25 : 20}px ${run.code ? "monospace" : "sans-serif"}`;
}

async function loadImage(src: unknown, math: boolean): Promise<HTMLImageElement> {
  if (typeof src !== "string") throw new Error("Cast image unavailable");
  if (math) {
    if (!src.startsWith("data:image/png;base64,")) throw new Error("Cast mathematics unavailable");
  } else {
    const url = new URL(src, document.baseURI);
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Cast image unavailable");
  }
  const image = new Image();
  if (!math) image.crossOrigin = "anonymous";
  image.src = src;
  await image.decode();
  if (!image.naturalWidth || !image.naturalHeight) throw new Error("Cast image unavailable");
  return image;
}

async function inlineRuns(value: Node): Promise<Run[]> {
  if (value.type === "text") {
    if (typeof value.text !== "string") throw new Error("Invalid cast text");
    const marks = value.marks?.map((mark) => mark.type) ?? [];
    return [{ text: value.text, bold: marks.includes("bold"), italic: marks.includes("italic"), underline: marks.includes("underline"), strike: marks.includes("strike"), code: marks.includes("code"), script: marks.includes("superscript") ? "super" : marks.includes("subscript") ? "sub" : undefined }];
  }
  if (value.type === "hardBreak") return [{ break: true }];
  if (value.type === "inlineMath" || value.type === "blockMath") return [{ image: await loadImage(value.attrs?.pdfMathSrc, true) }];
  if (value.type === "image") return [{ image: await loadImage(value.attrs?.src, false) }];
  if (!["doc", "paragraph", "heading"].includes(value.type)) throw new Error("Unsupported inline cast content");
  return (await Promise.all(children(value).map(inlineRuns))).flat();
}

function layoutRuns(context: CanvasRenderingContext2D, runs: Run[], width: number, heading = false): Layout {
  type Item = { run: Run; x: number; y: number; width: number; height: number };
  const items: Item[] = [];
  let x = 0, y = 0, lineHeight = heading ? 34 : 28;
  const nextLine = () => { y += lineHeight; x = 0; lineHeight = heading ? 34 : 28; };
  for (const run of runs) {
    if (run.break) { nextLine(); continue; }
    if (run.image) {
      const maxHeight = 120;
      const scale = Math.min(1, width / run.image.naturalWidth, maxHeight / run.image.naturalHeight);
      const imageWidth = run.image.naturalWidth * scale, imageHeight = run.image.naturalHeight * scale;
      if (x && x + imageWidth > width) nextLine();
      items.push({ run, x, y, width: imageWidth, height: imageHeight });
      x += imageWidth; lineHeight = Math.max(lineHeight, imageHeight + 6);
      continue;
    }
    context.font = font(run, heading);
    for (const part of (run.text ?? "").split(/(\s+)/).filter(Boolean)) {
      if (/^\s+$/.test(part) && x === 0) continue;
      let remaining = part;
      while (remaining) {
        let take = remaining.length;
        let measured = context.measureText(remaining).width;
        if (x && x + measured > width) { nextLine(); if (/^\s+$/.test(remaining)) break; }
        while (take > 1 && measured > width) { take--; measured = context.measureText(remaining.slice(0, take)).width; }
        const piece = remaining.slice(0, take);
        items.push({ run: { ...run, text: piece }, x, y, width: measured, height: 28 });
        x += measured; remaining = remaining.slice(take);
        if (remaining) nextLine();
      }
    }
  }
  const height = y + lineHeight;
  return { height, width: Math.max(0, ...items.map((item) => item.x + item.width)), draw: (target, left, top) => {
    target.textBaseline = "top";
    for (const item of items) {
      if (item.run.image) { target.drawImage(item.run.image, left + item.x, top + item.y, item.width, item.height); continue; }
      target.font = font(item.run, heading); target.fillStyle = "#111827";
      const textY = top + item.y + (item.run.script === "super" ? -3 : item.run.script === "sub" ? 7 : 0);
      target.fillText(item.run.text ?? "", left + item.x, textY);
      if (item.run.underline || item.run.strike) {
        target.strokeStyle = "#111827"; target.lineWidth = 1; target.beginPath();
        const lineY = textY + (item.run.strike ? 11 : 23);
        target.moveTo(left + item.x, lineY); target.lineTo(left + item.x + item.width, lineY); target.stroke();
      }
    }
  } };
}

async function layoutBlocks(context: CanvasRenderingContext2D, values: Node[], width: number): Promise<Layout> {
  const blocks: { layout: Layout; x: number; y: number }[] = [];
  let y = 0;
  for (const value of values) {
    if (["doc", "listItem"].includes(value.type)) {
      const nested = await layoutBlocks(context, children(value), width); blocks.push({ layout: nested, x: 0, y }); y += nested.height; continue;
    }
    if (value.type === "table") {
      const table = await layoutTable(context, value, width); blocks.push({ layout: table, x: 0, y }); y += table.height + 10; continue;
    }
    if (value.type === "bulletList" || value.type === "orderedList" || value.type === "blockquote") {
      const indent = 24; const nodes = children(value);
      for (let i = 0; i < nodes.length; i++) {
        const nested = await layoutBlocks(context, value.type === "blockquote" ? [nodes[i]] : children(nodes[i]), width - indent);
        const prefix = value.type === "bulletList" ? "•" : value.type === "orderedList" ? `${i + 1}.` : "│";
        blocks.push({ x: 0, y, layout: { height: nested.height, draw: (target, left, top) => { target.font = "20px sans-serif"; target.fillStyle = "#111827"; target.fillText(prefix, left, top); nested.draw(target, left + indent, top); } } }); y += nested.height;
      }
      continue;
    }
    if (value.type === "horizontalRule") {
      blocks.push({ x: 0, y, layout: { height: 18, draw: (target, left, top) => { target.strokeStyle = "#9ca3af"; target.beginPath(); target.moveTo(left, top + 8); target.lineTo(left + width, top + 8); target.stroke(); } } }); y += 18; continue;
    }
    const layout = layoutRuns(context, await inlineRuns(value), width, value.type === "heading");
    blocks.push({ layout, x: 0, y }); y += layout.height + 6;
  }
  return { height: y, width: Math.max(0, ...blocks.map((block) => block.x + (block.layout.width ?? width))), draw: (target, left, top) => blocks.forEach((block) => block.layout.draw(target, left + block.x, top + block.y)) };
}

async function layoutTable(context: CanvasRenderingContext2D, value: Node, width: number): Promise<Layout> {
  const rows = children(value);
  if (!rows.length || rows.some((row) => row.type !== "tableRow")) throw new Error("Invalid cast table");
  type Cell = { row: number; col: number; rowspan: number; colspan: number; value: Node; layout?: Layout };
  const occupied: boolean[][] = rows.map(() => []), cells: Cell[] = [];
  for (let row = 0; row < rows.length; row++) {
    let col = 0;
    for (const cell of children(rows[row])) {
      if (cell.type !== "tableCell" && cell.type !== "tableHeader") throw new Error("Invalid cast table");
      while (occupied[row][col]) col++;
      const span = (n: Json | undefined) => typeof n === "number" && Number.isInteger(n) && n > 0 && n <= 20 ? n : n === undefined ? 1 : 0;
      const colspan = span(cell.attrs?.colspan), rowspan = span(cell.attrs?.rowspan);
      if (!colspan || !rowspan || row + rowspan > rows.length) throw new Error("Invalid cast table span");
      for (let r = row; r < row + rowspan; r++) for (let c = col; c < col + colspan; c++) {
        if (occupied[r][c]) throw new Error("Invalid cast table span");
        occupied[r][c] = true;
      }
      cells.push({ row, col, rowspan, colspan, value: cell }); col += colspan;
    }
  }
  const columns = Math.max(...occupied.map((row) => row.length));
  if (!columns || columns > 20 || occupied.some((row) => Array.from({ length: columns }, (_, i) => row[i]).some((v) => !v))) throw new Error("Invalid cast table");
  const unit = width / columns, heights = rows.map(() => 34);
  for (const cell of cells) {
    cell.layout = await layoutBlocks(context, children(cell.value), unit * cell.colspan - 16);
    const needed = cell.layout.height + 16, current = heights.slice(cell.row, cell.row + cell.rowspan).reduce((a, b) => a + b, 0);
    if (needed > current) heights[cell.row + cell.rowspan - 1] += needed - current;
  }
  const offsets = heights.map((_, index) => heights.slice(0, index).reduce((a, b) => a + b, 0));
  return { height: heights.reduce((a, b) => a + b, 0), draw: (target, left, top) => {
    for (const cell of cells) {
      const x = left + cell.col * unit, y = top + offsets[cell.row], h = heights.slice(cell.row, cell.row + cell.rowspan).reduce((a, b) => a + b, 0);
      if (cell.value.type === "tableHeader") { target.fillStyle = "#f3f4f6"; target.fillRect(x, y, cell.colspan * unit, h); }
      target.strokeStyle = "#6b7280"; target.lineWidth = 1; target.strokeRect(x, y, cell.colspan * unit, h);
      cell.layout?.draw(target, x + 8, y + 8);
    }
  } };
}

export async function drawUcatRichCast(canvas: HTMLCanvasElement, projection: UcatCastRichProjection, signal?: AbortSignal, regions?: { optionIds: readonly string[]; tight?: boolean; onLayout: (bounds: ReadonlyMap<UcatCastInkRegion, UcatCastRegionBounds>) => void }): Promise<void> {
  const context = canvas.getContext("2d");
  if (!context || canvas.width < 120 || canvas.height < 120) throw new Error("Cast canvas is unavailable");
  const textNode = (text: string): Node => ({ type: "paragraph", content: [{ type: "text", text }] });
  const docs = [projection.stemRich ? node(projection.stemRich) : textNode(projection.stem), projection.promptRich ? node(projection.promptRich) : textNode(projection.prompt)];
  for (let i = 0; i < projection.options.length; i++) {
    const label = `${String.fromCharCode(65 + i)}. `;
    if (!projection.optionsRich[i]) { docs.push(textNode(label + projection.options[i])); continue; }
    const option = node(projection.optionsRich[i] as Json);
    const parts = option.type === "doc" ? children(option) : [option];
    if (parts[0]?.type === "paragraph") {
      parts[0] = { ...parts[0], content: [{ type: "text", text: label }, ...children(parts[0])] };
    } else if (parts[0] && ["text", "inlineMath", "hardBreak"].includes(parts[0].type)) {
      let end = 0;
      while (end < parts.length && ["text", "inlineMath", "hardBreak"].includes(parts[end].type)) end++;
      parts.splice(0, end, { type: "paragraph", content: [{ type: "text", text: label }, ...parts.slice(0, end)] });
    } else parts.unshift(textNode(label));
    docs.push({ type: "doc", content: parts });
  }
  if (regions && (regions.optionIds.length !== projection.options.length || new Set(regions.optionIds).size !== regions.optionIds.length || regions.optionIds.some((id) => !id))) throw new Error("Cast regions are unavailable");
  const margin = 24, width = canvas.width - margin * 2;
  const layouts: Layout[] = [];
  for (const doc of docs) layouts.push(await layoutBlocks(context, [doc], width));
  if (signal?.aborted) return;
  const height = layouts.reduce((total, layout) => total + layout.height, 0);
  const scale = Math.min(1, (canvas.height - margin * 2) / Math.max(height, 1));
  context.fillStyle = "#ffffff"; context.fillRect(0, 0, canvas.width, canvas.height);
  const contentWidth = Math.max(1, ...layouts.map((layout) => layout.width ?? width));
  const left = regions?.tight ? Math.max(margin, (canvas.width - contentWidth * scale) / 2) : margin;
  const topMargin = regions?.tight ? Math.max(margin, (canvas.height - height * scale) / 2) : margin;
  context.save(); context.translate(left, topMargin); context.scale(scale, scale);
  const bounds = new Map<UcatCastInkRegion, UcatCastRegionBounds>();
  if (regions?.tight) bounds.set("surface", { x: margin, y: margin, width: canvas.width - margin * 2, height: canvas.height - margin * 2 });
  let top = 0;
  layouts.forEach((layout, index) => {
    const region: UcatCastInkRegion = index === 0 ? "stem" : index === 1 ? "prompt" : `option:${regions?.optionIds[index - 2] ?? ""}`;
    bounds.set(region, { x: left, y: topMargin + top * scale, width: (regions?.tight ? Math.max(layout.width ?? width, 1) : width) * scale, height: layout.height * scale });
    layout.draw(context, 0, top); top += layout.height;
  });
  context.restore();
  regions?.onLayout(bounds);
}
