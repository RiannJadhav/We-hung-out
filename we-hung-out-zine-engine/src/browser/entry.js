// Browser entry point: bundled by esbuild into web/zine-engine.js and
// exposed as window.ZineEngine. Everything runs in the person's browser.

import { PDFDocument } from "pdf-lib";
import { renderZine, unitOps, translateOps, placePhoto, panelSize, PALETTE, FRAME_MARGIN, REF_W, SPREAD_PAIRS, SAFE_INSET, CREDIT } from "../render/v1.js";

export { unitOps, translateOps, placePhoto, panelSize, PALETTE, FRAME_MARGIN, REF_W, SPREAD_PAIRS, SAFE_INSET, CREDIT };

// photos: [{ id, bytes }] (JPEG byte arrays). design: see src/render/v1.js.
export async function buildZine({ photos, design, paperSize = "A4", fontBytes = {} }) {
  const pdfDoc = await PDFDocument.create();
  const images = {};
  const dims = {};
  for (const p of photos) {
    const im = await pdfDoc.embedJpg(p.bytes);
    images[p.id] = im;
    dims[p.id] = { iw: im.width, ih: im.height };
  }
  const printBytes = await renderZine({ pdfDoc, design, paperSize, images, dims, fontBytes });
  return { printBytes };
}
