// Beta V1 page layout. ONE pure function family (unitOps -> layoutUnit)
// turns the design into drawing operations in panel-local coordinates
// (origin bottom-left, y up). Two executors run the same operations: the
// PDF writer below, and a canvas painter in web/index.html for the on-screen
// preview and editor -- so the preview matches the printout.
//
// A "unit" is what gets laid out: a single page (width W), or a SPREAD
// (width 2W) when one photo is stretched across two facing pages. A unit
// has: layout ("0" = color page, "1".."4" = number of photo slots), slots
// (photos with their own fit/zoom/pan), items (free text and stickers that
// can sit anywhere), an optional caption and, for color pages, a background.

import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { getImpositionLayout } from "../zine/imposition.js";
import { PanelContext } from "./geometry.js";

export const PALETTE = {
  ink: [26, 26, 26],
  white: [255, 255, 255],
  yellow: [255, 217, 59],
  blue: [43, 59, 255],
  blush: [255, 143, 177],
};
export const FRAME_MARGIN = { none: 0, thin: 10, wide: 22 };
export const REF_W = 210; // text sizes are stored in points on an A4-width page and scaled for other papers

// Page indices (0-7 = pages 1-8) of the two pages that face each other in
// the finished booklet: [left, right]. (8,1) is the outer cover spread.
export const SPREAD_PAIRS = [[7, 0], [1, 2], [3, 4], [5, 6]];

export function panelSize(paperSize) {
  const { panelWidth, panelHeight } = getImpositionLayout(paperSize);
  return { w: panelWidth, h: panelHeight };
}

// fit: "cover" fills the box (crops), "contain" shows the whole photo.
// zoom >= 1 enlarges; panX/panY in [-1,1] slide the photo within the
// room it has (positive = right / up).
export function placePhoto(iw, ih, bw, bh, fit, zoom, panX, panY) {
  const base = fit === "cover" ? Math.max(bw / iw, bh / ih) : Math.min(bw / iw, bh / ih);
  const sc = base * Math.max(0.5, zoom || 1);
  const dw = iw * sc;
  const dh = ih * sc;
  const rx = Math.abs(bw - dw) / 2;
  const ry = Math.abs(bh - dh) / 2;
  return { dx: (bw - dw) / 2 + (panX || 0) * rx, dy: (bh - dh) / 2 + (panY || 0) * ry, dw, dh };
}

function wrap(text, size, maxW, measure) {
  const out = [];
  String(text || "").split("\n").forEach((para) => {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(""); return; }
    let line = words[0];
    for (let i = 1; i < words.length; i++) {
      const next = line + " " + words[i];
      if (measure(next, size) <= maxW) line = next;
      else { out.push(line); line = words[i]; }
    }
    out.push(line);
  });
  return out;
}

const onDark = (key) => key === "ink" || key === "blue";
const inRect = (r, x, y) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
const intersect = (a, b) => {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  return { x: x1, y: y1, w: Math.max(0, x2 - x1), h: Math.max(0, y2 - y1) };
};

function slotBoxes(layout, UW, H, m, R, g) {
  if (layout === "2") {
    const h = (H - 2 * m - g) / 2;
    return [{ x: m, y: m + h + g, w: UW - 2 * m, h }, { x: m, y: m, w: UW - 2 * m, h }];
  }
  if (layout === "3") {
    const tot = H - 2 * m - g, h1 = tot * 0.56, h2 = tot - h1, w = (UW - 2 * m - g) / 2;
    return [{ x: m, y: m + h2 + g, w: UW - 2 * m, h: h1 }, { x: m, y: m, w, h: h2 }, { x: m + w + g, y: m, w, h: h2 }];
  }
  if (layout === "4") {
    const w = (UW - 2 * m - g) / 2, h = (H - 2 * m - g) / 2;
    return [{ x: m, y: m + h + g, w, h }, { x: m + w + g, y: m + h + g, w, h }, { x: m, y: m, w, h }, { x: m + w + g, y: m, w, h }];
  }
  return [{ x: m, y: m + R, w: UW - 2 * m, h: H - 2 * m - 2 * R }];
}

function resolveFit(fit, flags, count, d, box) {
  if (fit && fit !== "auto") return fit;
  const close = Math.abs(d.iw / d.ih - box.w / box.h) / (box.w / box.h) < 0.3;
  if (count > 1) return "cover";
  if (flags.isSpread || flags.isCover) return close ? "cover" : "contain";
  return "contain";
}

// One text item or sticker (a pill with an optional clock / location icon).
function layoutItem(it, unit, design, UW, H, k, measure, photoRects) {
  const ops = [];
  const size = (it.size || 20) * k;
  const f = it.font || design.font;
  const m0 = measure;
  measure = (str, sz) => m0(str, sz, f);
  const cx = (it.cx == null ? 0.5 : it.cx) * UW;
  const cy = H * (1 - (it.cy == null ? 0.5 : it.cy));
  let txt = String(it.text == null ? "" : it.text);
  if (it.upper) txt = txt.toUpperCase();
  const pill = !!(it.bg || it.icon);
  const lines = pill ? [txt] : wrap(txt, size, UW * 0.84, measure);
  const lh = size * 1.12;
  const bw = Math.max(size * 0.8, ...lines.map((l) => measure(l, size)));
  const bh = lines.length * lh;

  let colKey;
  if (it.color && it.color !== "auto") colKey = it.color;
  else if (pill) colKey = onDark(it.bg || "white") ? "white" : "ink";
  else if (unit.layout === "0") colKey = onDark(unit.bg || "ink") ? "white" : "ink";
  else colKey = photoRects.some((r) => inRect(r, cx, cy)) ? "white" : "ink";
  const col = PALETTE[colKey] || PALETTE.ink;

  let box;
  if (pill) {
    const padX = size * 0.55, padY = size * 0.34;
    const icoW = it.icon ? size * 0.95 + size * 0.3 : 0;
    const pw = bw + icoW + 2 * padX, ph = bh + 2 * padY;
    const x0 = cx - pw / 2, y0 = cy - ph / 2;
    const bgc = PALETTE[it.bg || "white"] || PALETTE.white;
    ops.push({ t: "pill", x: x0, y: y0, w: pw, h: ph, c: bgc });
    if (it.icon) {
      const ix = x0 + padX + size * 0.45, iy = cy, r = size * 0.42;
      if (it.icon === "clock") {
        ops.push({ t: "circle", cx: ix, cy: iy, r, c: col, fill: false, sw: size * 0.12 });
        ops.push({ t: "line", x1: ix, y1: iy, x2: ix, y2: iy + r * 0.62, w: size * 0.1, c: col });
        ops.push({ t: "line", x1: ix, y1: iy, x2: ix + r * 0.5, y2: iy, w: size * 0.1, c: col });
      } else {
        ops.push({ t: "line", x1: ix, y1: iy - r * 0.2, x2: ix, y2: iy - r * 1.15, w: size * 0.2, c: col });
        ops.push({ t: "circle", cx: ix, cy: iy + r * 0.2, r: r * 0.95, c: col, fill: true });
        ops.push({ t: "circle", cx: ix, cy: iy + r * 0.2, r: r * 0.36, c: bgc, fill: true });
      }
    }
    ops.push({ t: "text", s: lines[0], x: x0 + padX + icoW, y: cy - size * 0.32, size, c: col, align: "left", f });
    box = { x: x0, y: y0, w: pw, h: ph };
  } else {
    const top = cy + bh / 2;
    lines.forEach((s, i) => ops.push({ t: "text", s, x: cx, y: top - size * 0.85 - i * lh, size, c: col, align: "center", f }));
    box = { x: cx - bw / 2 - 4 * k, y: cy - bh / 2 - 4 * k, w: bw + 8 * k, h: bh + 8 * k };
  }
  // keep very small items easy to grab
  const minS = 22 * k;
  if (box.w < minS) { box.x -= (minS - box.w) / 2; box.w = minS; }
  if (box.h < minS) { box.y -= (minS - box.h) / 2; box.h = minS; }
  return { ops, box };
}

export function layoutUnit(unit, design, UW, H, k, measure, dims, flags) {
  const ops = [];
  const hits = [];
  const photoRects = [];
  if (unit.layout === "0") {
    ops.push({ t: "rect", x: 0, y: 0, w: UW, h: H, c: PALETTE[unit.bg || design.textBg || "ink"] || PALETTE.ink });
  } else if (unit.layout === "free") {
    if (unit.bgFill) ops.push({ t: "rect", x: 0, y: 0, w: UW, h: H, c: PALETTE[unit.bg || "ink"] || PALETTE.ink });
    (unit.slots || []).forEach((slot, i) => {
      const fr = slot.frame || { fx: 0, fy: 0, fw: 1, fh: 1 };
      const box = { x: fr.fx * UW, y: H - (fr.fy + fr.fh) * H, w: fr.fw * UW, h: fr.fh * H };
      const d = dims[slot.pid];
      if (!d || box.w <= 0 || box.h <= 0) return;
      const pl = placePhoto(d.iw, d.ih, box.w, box.h, "cover", slot.zoom, slot.panX, slot.panY);
      const rect = { x: box.x + pl.dx, y: box.y + pl.dy, w: pl.dw, h: pl.dh };
      const clip = intersect(box, { x: 0, y: 0, w: UW, h: H });
      if (clip.w <= 0 || clip.h <= 0) return;
      ops.push({ t: "img", ref: slot.pid, x: rect.x, y: rect.y, w: rect.w, h: rect.h, clip });
      photoRects.push(clip);
      hits.push({ kind: "slot", i, x: box.x, y: box.y, w: box.w, h: box.h, room: { x: Math.abs(box.w - pl.dw) / 2, y: Math.abs(box.h - pl.dh) / 2 } });
    });
  } else {
    const m = (FRAME_MARGIN[design.frame] || 0) * k;
    const g = Math.max(m * 0.6, 6 * k);
    const cap = !flags.isSpread && !flags.isCover && unit.layout === "1" && unit.caption && unit.caption.trim() ? unit.caption.trim() : "";
    const capSize = (design.capSize || 10) * k;
    const R = cap ? capSize * 2.6 : 0;
    const boxes = slotBoxes(unit.layout, UW, H, m, R, g);
    (unit.slots || []).forEach((slot, i) => {
      const box = boxes[i];
      const d = dims[slot.pid];
      if (!box || !d) return;
      const fit = resolveFit(slot.fit, flags, boxes.length, d, box);
      const pl = placePhoto(d.iw, d.ih, box.w, box.h, fit, slot.zoom, slot.panX, slot.panY);
      const rect = { x: box.x + pl.dx, y: box.y + pl.dy, w: pl.dw, h: pl.dh };
      ops.push({ t: "img", ref: slot.pid, x: rect.x, y: rect.y, w: rect.w, h: rect.h, clip: box });
      photoRects.push(intersect(rect, box));
      hits.push({ kind: "slot", i, x: box.x, y: box.y, w: box.w, h: box.h, room: { x: Math.abs(box.w - pl.dw) / 2, y: Math.abs(box.h - pl.dh) / 2 } });
    });
    if (cap) {
      const lines = wrap(cap, capSize, UW - 32 * k, measure).slice(0, 2);
      const lh = capSize * 1.15;
      const top = m + R / 2 + (lines.length * lh) / 2;
      lines.forEach((s, i) => ops.push({ t: "text", s, x: UW / 2, y: top - capSize * 0.85 - i * lh, size: capSize, c: PALETTE.ink, align: "center" }));
    }
  }
  (unit.items || []).forEach((it, i) => {
    const r = layoutItem(it, unit, design, UW, H, k, measure, photoRects);
    ops.push(...r.ops);
    hits.push({ kind: "item", i, ...r.box });
  });
  return { ops, hits };
}

// Print-safe edges: most home printers can't print right to the edge of the
// sheet, so by default every page's content sits a little in from its own
// edges (a spread keeps its two halves joined across the fold).
export const SAFE_INSET = 11; // points on an A4-width page, about 4 mm
// Small line on the back page so every printed zine says where it came from.
export const CREDIT = "made with We hung out \u00b7 wehungout.vercel.app";

function shiftOps(ops, dx, dy) {
  if (!dx && !dy) return ops;
  return ops.map((o) => {
    const n = { ...o };
    if (n.x != null) n.x += dx;
    if (n.y != null) n.y += dy;
    if (n.cx != null) n.cx += dx;
    if (n.cy != null) n.cy += dy;
    if (n.x1 != null) { n.x1 += dx; n.x2 += dx; n.y1 += dy; n.y2 += dy; }
    if (n.clip) n.clip = { ...n.clip, x: n.clip.x + dx, y: n.clip.y + dy };
    return n;
  });
}

function creditOps(W, s, k, measure) {
  const size = 6.5 * k;
  const tw = measure(CREDIT, size);
  const padX = 5 * k, h = size * 1.9;
  const x0 = W / 2 - tw / 2 - padX, y0 = Math.max(s, 4 * k) + 3 * k;
  return [
    { t: "pill", x: x0, y: y0, w: tw + 2 * padX, h, c: PALETTE.white },
    { t: "text", s: CREDIT, x: x0 + padX, y: y0 + h / 2 - size * 0.32, size, c: PALETTE.ink, align: "left" },
  ];
}

// Everything needed to draw page `idx` (0-7): its unit (a page, or the
// spread it belongs to), the unit's width, and the x offset of this page
// inside that unit.
export function unitOps(design, idx, W, H, measure, dims) {
  const k = W / REF_W;
  const s = design.safe === false ? 0 : SAFE_INSET * k;
  const pr = SPREAD_PAIRS.find((p) => p[0] === idx || p[1] === idx);
  const sp = design.spreads && design.spreads[pr[0]];
  const isSpread = !!(sp && sp.on);
  const unit = isSpread ? sp : design.pages[idx];
  const UW = isSpread ? 2 * W : W;
  const r = layoutUnit(unit, design, UW - 2 * s, H - 2 * s, k, measure, dims, { isSpread, isCover: !isSpread && idx === 0 });
  const ops = shiftOps(r.ops, s, s);
  const hits = r.hits.map((h) => ({ ...h, x: h.x + s, y: h.y + s }));
  // the back page (page 8) is the left half of the outer spread, or a page of its own
  // (The back-page credit line was removed: it spoiled the look of the printed zine.)
  return { ops, hits, UW, off: isSpread && idx === pr[1] ? W : 0, isSpread, unit, key: isSpread ? "s" + pr[0] : "p" + idx };
}

export function translateOps(ops, off) {
  if (!off) return ops;
  return ops.map((o) => {
    const n = { ...o };
    if (n.x != null) n.x -= off;
    if (n.cx != null) n.cx -= off;
    if (n.x1 != null) { n.x1 -= off; n.x2 -= off; }
    if (n.clip) n.clip = { ...n.clip, x: n.clip.x - off };
    return n;
  });
}

const toRgb = (c) => rgb(c[0] / 255, c[1] / 255, c[2] / 255);

function runOps(ctx, ops, fontOf, images) {
  for (const op of ops) {
    if (op.t === "rect") ctx.drawRect(op.x, op.y, op.w, op.h, { color: toRgb(op.c) });
    else if (op.t === "pill") {
      const r = op.h / 2, c = toRgb(op.c);
      ctx.drawRect(op.x + r, op.y, op.w - op.h, op.h, { color: c });
      ctx.drawCircle(op.x + r, op.y + r, r, { color: c });
      ctx.drawCircle(op.x + op.w - r, op.y + r, r, { color: c });
    } else if (op.t === "circle") {
      if (op.fill) ctx.drawCircle(op.cx, op.cy, op.r, { color: toRgb(op.c) });
      else ctx.drawCircle(op.cx, op.cy, op.r, { borderColor: toRgb(op.c), borderWidth: op.sw });
    } else if (op.t === "line") ctx.drawLine(op.x1, op.y1, op.x2, op.y2, { thickness: op.w, color: toRgb(op.c) });
    else if (op.t === "img") {
      ctx.beginClip(op.clip.x, op.clip.y, op.clip.w, op.clip.h);
      ctx.drawImageAt(images[op.ref], op.x, op.y, op.w, op.h);
      ctx.endClip();
    } else if (op.t === "text") {
      const f = fontOf(op.f);
      const w = f.widthOfTextAtSize(op.s, op.size);
      const x = op.align === "center" ? op.x - w / 2 : op.align === "right" ? op.x - w : op.x;
      ctx.drawText(op.s, x, op.y, { size: op.size, font: f, color: toRgb(op.c) });
    }
  }
}

// Contextual letter swaps (calt/liga) make pdf-lib misplace glyphs in some
// fonts -- the handwritten one came out as "OU R NIGH T". Plain glyphs only.
const NO_FANCY_FEATURES = { liga: false, clig: false, calt: false, rlig: false, dlig: false, ccmp: false, locl: false, mark: false, mkmk: false };

// images: embedded pdf-lib images keyed by photo id; dims: { id: {iw, ih} };
// fontBytes: { slab, bold, hand, serif, type } TTFs.
export async function renderZine({ pdfDoc, design, paperSize = "A4", images, dims, fontBytes = {}, cutGuide = true }) {
  pdfDoc.registerFontkit(fontkit);
  const fonts = {};
  const used = new Set([design.font]);
  [...(design.pages || []), ...Object.values(design.spreads || {})].forEach((u) => (u && u.items || []).forEach((it) => { if (it.font) used.add(it.font); }));
  for (const key of used) {
    const b = fontBytes[key];
    if (b) fonts[key] = await pdfDoc.embedFont(b, { subset: false, features: NO_FANCY_FEATURES });
  }
  const font = fonts[design.font] || await pdfDoc.embedFont(StandardFonts.TimesRomanBold);
  const helv = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontOf = (k) => (k && fonts[k]) || font;
  const measure = (s, size, k) => fontOf(k).widthOfTextAtSize(s, size);
  const { sheet, panels, panelWidth } = getImpositionLayout(paperSize);

  const page = pdfDoc.addPage([sheet.width, sheet.height]);
  for (const panel of panels) {
    const ctx = new PanelContext(page, { x: panel.x, y: panel.y, width: panel.width, height: panel.height, rotationDeg: panel.rotationDeg });
    const u = unitOps(design, panel.page - 1, panel.width, panel.height, measure, dims);
    const ops = translateOps(u.ops, u.off);
    // a stretched photo must not spill onto the neighbouring panel; the 0.6pt overlap at the join stops a hairline showing between the two halves
    if (u.isSpread) ctx.beginClip(u.off ? -0.6 : 0, 0, panel.width + 0.6, panel.height);
    runOps(ctx, ops, fontOf, images);
    if (u.isSpread) ctx.endClip();
  }
  if (cutGuide) {
    const y = sheet.height / 2;
    page.drawLine({ start: { x: panelWidth, y }, end: { x: panelWidth * 3, y }, thickness: 0.6, color: rgb(0.55, 0.55, 0.55), dashArray: [4, 3] });
    page.drawText("cut here", { x: panelWidth + 3, y: y + 2, size: 5, font: helv, color: rgb(0.55, 0.55, 0.55) });
  }
  pdfDoc.setTitle("We hung out");
  pdfDoc.setProducer("We hung out zine engine");
  return pdfDoc.save();
}
