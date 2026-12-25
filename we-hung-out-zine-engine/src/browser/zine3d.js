// The zine as a real object: it rises into view, and you turn its pages with your finger.
// Built on three.js. Bundled to web/zine3d.js (global Zine3D) by `npm run build:3d`.
import * as THREE from "three";

const PAGE_ORDER = [[1, 2], [3, 4], [5, 6], [7, 8]]; // [front, back] of each leaf, page numbers 1-8

export function supported() {
  try {
    const c = document.createElement("canvas");
    return !!(window.WebGLRenderingContext && (c.getContext("webgl2") || c.getContext("webgl")));
  } catch (e) { return false; }
}

// pages: 8 canvases (page 1..8, in order). aspect: page width / height.
// opts: { emerge: bool, startLeaf: 0-4, onHold(pageIndex0to7), onTurn(leafCount) }
export function mount(container, pages, aspect, opts = {}) {
  const PW = 74.25, PH = PW / aspect, T = 0.32, NS = 32;
  let W = container.clientWidth, H = container.clientHeight;

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2.5));
  renderer.setSize(W, H);
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.VSMShadowMap;
  const cv = renderer.domElement;
  cv.style.cssText = "display:block;width:100%;height:100%;touch-action:pan-y;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none";
  container.appendChild(cv);

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0xd8dcff, 1.72));
  const key = new THREE.DirectionalLight(0xffffff, 1.1);
  key.position.set(-90, 380, -120);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.radius = 12; key.shadow.blurSamples = 16; key.shadow.bias = -0.0008;
  Object.assign(key.shadow.camera, { left: -200, right: 200, top: 200, bottom: -200, near: 10, far: 900 });
  scene.add(key);
  // a low light from the side, so creases catch it as a page moves
  const rake = new THREE.DirectionalLight(0xfff8ef, 0.45); rake.position.set(-320, 90, 60); scene.add(rake);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1200, 1200), new THREE.ShadowMaterial({ opacity: 0.28 }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);

  // soft contact shadow right under the paper
  const sc = document.createElement("canvas"); sc.width = sc.height = 128;
  { const c = sc.getContext("2d"); c.filter = "blur(9px)"; c.fillStyle = "rgba(10,14,60,0.55)"; c.fillRect(22, 22, 84, 84); }
  const contact = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false }));
  contact.geometry.rotateX(-Math.PI / 2); contact.position.y = 0.04; scene.add(contact);

  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const tex = pages.map((c) => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso; return t; });

  // Paper surface: fine grain everywhere, a few soft creases that gather near the edges. It's a bump map,
  // so the creases only show as the light catches them while a page moves, like real paper. Never printed.
  function paperBump(seed) {
    const S = 512, c = document.createElement("canvas"); c.width = S; c.height = Math.round(S / aspect);
    const x = c.getContext("2d"), w = c.width, h = c.height;
    let r = seed * 9301 + 49297; const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
    x.fillStyle = "rgb(128,128,128)"; x.fillRect(0, 0, w, h);
    const im = x.getImageData(0, 0, w, h), d = im.data;
    for (let i = 0; i < d.length; i += 4) { const v = 128 + (rnd() - 0.5) * 3; d[i] = d[i + 1] = d[i + 2] = v; }
    x.putImageData(im, 0, 0);
    // longer paper fibres
    x.globalAlpha = 0.02; x.lineWidth = 1;
    for (let i = 0; i < 260; i++) { const px = rnd() * w, py = rnd() * h, a = rnd() * Math.PI, l = 4 + rnd() * 12; x.strokeStyle = rnd() < 0.5 ? "#fff" : "#000"; x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l); x.stroke(); }
    // creases: a ridge (light) beside a valley (dark), short and mostly near the edges
    const crease = (x0, y0, x1, y1, k) => {
      x.globalAlpha = k; x.lineCap = "round";
      const nx = -(y1 - y0), ny = x1 - x0, L = Math.hypot(nx, ny) || 1, ox = (nx / L) * 1.2, oy = (ny / L) * 1.2;
      x.lineWidth = 2.2; x.strokeStyle = "#fff"; x.beginPath(); x.moveTo(x0 + ox, y0 + oy); x.lineTo(x1 + ox, y1 + oy); x.stroke();
      x.strokeStyle = "#000"; x.beginPath(); x.moveTo(x0 - ox, y0 - oy); x.lineTo(x1 - ox, y1 - oy); x.stroke();
    };
    for (let i = 0; i < 9; i++) {
      const side = Math.floor(rnd() * 4), t = rnd(), depth = Math.pow(rnd(), 2.2) * 0.16; let px, py, a;
      if (side === 0) { px = t * w; py = depth * h; a = Math.PI / 2 + (rnd() - 0.5) * 1.3; }
      else if (side === 1) { px = w - depth * w; py = t * h; a = Math.PI + (rnd() - 0.5) * 1.3; }
      else if (side === 2) { px = t * w; py = h - depth * h; a = -Math.PI / 2 + (rnd() - 0.5) * 1.3; }
      else { px = depth * w; py = t * h; a = (rnd() - 0.5) * 1.3; }
      const l = (0.05 + rnd() * 0.13) * w;
      crease(px, py, px + Math.cos(a) * l, py + Math.sin(a) * l, 0.10 + rnd() * 0.10);
    }
    // one long, very faint crease across the page, like it was once pressed in a pocket
    const yy = h * (0.3 + rnd() * 0.4); crease(-10, yy, w + 10, yy + (rnd() - 0.5) * h * 0.12, 0.05);
    x.globalAlpha = 1;
    const t = new THREE.CanvasTexture(c); t.anisotropy = maxAniso; return t;
  }
  const bumps = opts.bumps ? opts.bumps.map((c) => { const t = new THREE.CanvasTexture(c); t.anisotropy = maxAniso; return t; }) : [1, 2, 3, 4, 5, 6, 7, 8].map((i) => paperBump(i * 7 + 3));

  function leafGeometry(mirror) {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array((NS + 1) * 2 * 3), uv = new Float32Array((NS + 1) * 2 * 2), idx = [];
    for (let i = 0; i <= NS; i++) for (let j = 0; j < 2; j++) { const k = i * 2 + j; uv[k * 2] = mirror ? 1 - i / NS : i / NS; uv[k * 2 + 1] = 1 - j; }
    for (let i = 0; i < NS; i++) { const a = i * 2, b = a + 1, c = a + 2, d = a + 3; idx.push(a, b, c, b, d, c); }
    g.setIndex(idx); g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    return g;
  }
  const book = new THREE.Group(); scene.add(book);
  const leaves = PAGE_ORDER.map((fb, k) => {
    const gF = leafGeometry(false), gB = leafGeometry(true);
    const mat = (t, side, b) => new THREE.MeshStandardMaterial({ map: t, bumpMap: b, bumpScale: 1.6, roughness: 0.78, metalness: 0, side, polygonOffset: true, polygonOffsetFactor: -1 - k, polygonOffsetUnits: -1 - k });
    const mF = new THREE.Mesh(gF, mat(tex[fb[0] - 1], THREE.FrontSide, bumps[fb[0] - 1])), mB = new THREE.Mesh(gB, mat(tex[fb[1] - 1], THREE.BackSide, bumps[fb[1] - 1]));
    mF.userData.page = fb[0] - 1; mB.userData.page = fb[1] - 1;
    [mF, mB].forEach((m) => { m.castShadow = true; m.receiveShadow = true; book.add(m); });
    return { gF, gB, mF, mB };
  });
  // the paper's thickness under each pile
  const edgeMat = new THREE.MeshStandardMaterial({ color: 0xf6f5f2, roughness: 0.9 });
  const pileR = new THREE.Mesh(new THREE.BoxGeometry(PW, 1, PH), edgeMat), pileL = pileR.clone();
  [pileR, pileL].forEach((m) => { m.castShadow = true; book.add(m); });

  // Zine pages are small and stiff: they bend only a little as they turn.
  function bend(leaf, theta, y0) {
    const s = Math.sin(theta), ds = PW / NS;
    for (const g of [leaf.gF, leaf.gB]) {
      const p = g.attributes.position.array;
      let x = 0, y = y0;
      for (let i = 0; i <= NS; i++) {
        const u = i / NS;
        const a = Math.min(Math.PI, Math.max(0, theta + 0.3 * s * Math.pow(u, 1.5) - 0.08 * s * u));
        if (i > 0) { x += Math.cos(a) * ds; y += Math.sin(a) * ds; }
        for (let j = 0; j < 2; j++) { const k = (i * 2 + j) * 3; p[k] = x; p[k + 1] = y; p[k + 2] = j === 0 ? -PH / 2 : PH / 2; }
      }
      g.attributes.position.needsUpdate = true; g.computeVertexNormals(); g.computeBoundingSphere();
    }
  }

  const camera = new THREE.PerspectiveCamera(26, W / H, 1, 5000);
  let restOpen = 400, restClosed = 300;
  function fit() {
    // open: the spread fills ~88% of the width; closed: the cover fills ~64%. Both stay inside ~84% of the height.
    const vfov = (camera.fov * Math.PI) / 180, tanH = Math.tan(vfov / 2);
    const byH = (PH / 0.84) / (2 * tanH);
    restOpen = Math.max(byH, ((2 * PW) / 0.88) / (2 * tanH * camera.aspect));
    restClosed = Math.max(byH, (PW / 0.64) / (2 * tanH * camera.aspect));
  }
  fit();

  // ---- state ----
  const n = leaves.length;
  const angle = new Array(n).fill(0);
  // where each leaf is headed (0 = right side, PI = turned over). The page you're on comes from this,
  // never from a separate counter, so a fling or a cancelled drag can't leave it out of step.
  const target = new Array(n).fill(0);
  const start0 = Math.max(0, Math.min(n, opts.startLeaf || 0));
  for (let k = 0; k < start0; k++) { angle[k] = Math.PI; target[k] = Math.PI; }
  const turnedCount = () => target.filter((a) => a > 0).length;
  let emerge = opts.emerge === false ? 1 : 0, emergeStart = performance.now();
  const anims = []; // {k, from, to, t0, dur}

  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const lerp = (a, b, x) => a + (b - a) * x;
  const eOutExpo = (x) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x));
  const eOutCubic = (x) => 1 - Math.pow(1 - x, 3);
  const eSoft = (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);

  function draw() {
    angle.forEach((a, k) => bend(leaves[k], a, lerp((n - 1 - k) * T, k * T, a / Math.PI) + T * 0.5 + 0.6));
    const right = angle.filter((a) => a < Math.PI / 2).length, left = n - right;
    pileR.scale.y = Math.max(0.01, right * T * 0.9); pileR.position.set(PW / 2, pileR.scale.y / 2, 0); pileR.visible = right > 0;
    pileL.scale.y = Math.max(0.01, left * T * 0.9); pileL.position.set(-PW / 2, pileL.scale.y / 2, 0); pileL.visible = left > 0;
    // keep what you're looking at centred: cover, spread, or back cover
    const o1 = eSoft(angle[0] / Math.PI), o4 = eSoft(angle[n - 1] / Math.PI);
    book.position.x = lerp(-PW / 2, 0, o1) + lerp(0, PW / 2, o4);
    const open = o1 * (1 - o4);
    contact.scale.set(PW * (1.22 + open), 1, PH * 1.18);
    contact.position.x = 1.5;
    // the zine rises towards you and settles
    const e = eOutExpo(emerge);
    const dist = lerp(restClosed, restOpen, eSoft(open)) * lerp(2.6, 1, e);
    const tilt = lerp(0.42, 0.1, e); // a little perspective at rest keeps it feeling like an object
    camera.position.set(0, Math.cos(tilt) * dist, Math.sin(tilt) * dist);
    camera.lookAt(0, 0, 0);
    book.rotation.y = lerp(-0.22, 0, eOutCubic(emerge));
    cv.style.opacity = String(clamp(emerge * 4));
    renderer.render(scene, camera);
  }

  let raf = 0, dragging = false, dead = false, lastT = 0, slowN = 0, fastN = 0, slowDone = !opts.onSlow;
  const sound = (kind, k) => { if (opts.sound) try { opts.sound(kind, k); } catch (e) {} };
  function tick() {
    raf = 0; if (dead) return;
    const now = performance.now();
    // if this phone can't keep up (long frames while it's moving), hand over to the light flipbook
    if (!slowDone && lastT && now - lastT < 400) { if (now - lastT > 55) slowN++; else fastN++; if (slowN >= 8 && slowN > fastN) { slowDone = true; opts.onSlow(); return; } if (fastN > 40) slowDone = true; }
    lastT = now;
    if (emerge < 1) emerge = clamp((now - emergeStart) / 1100);
    for (let i = anims.length - 1; i >= 0; i--) {
      const A = anims[i], p = clamp((now - A.t0) / A.dur);
      angle[A.k] = lerp(A.from, A.to, eOutCubic(p));
      if (p >= 1) { anims.splice(i, 1); if (A.land) sound("land", A.land); }
    }
    draw();
    if (emerge < 1 || anims.length || dragging) raf = requestAnimationFrame(tick); else lastT = 0;
  }
  function kick() { if (!raf && !dead) raf = requestAnimationFrame(tick); }

  function animateTo(k, to, speed = 1) {
    for (let i = anims.length - 1; i >= 0; i--) if (anims[i].k === k) anims.splice(i, 1);
    const from = angle[k], frac = Math.abs(to - from) / Math.PI;
    const dur = Math.max(140, 520 * frac / speed);
    // the soft "fff" of a page moving through the air, then a light tap as it lands
    const land = (to === 0 || to === Math.PI) && frac > 0.2 ? Math.min(1, frac * 1.2) : 0;
    if (frac > 0.25) sound("swish", { strength: Math.min(1, frac * speed), dur: dur / 1000 });
    anims.push({ k, from, to, t0: performance.now(), dur, land });
    kick();
  }
  function setTarget(k, to, speed) { target[k] = to; animateTo(k, to, speed); if (opts.onTurn) opts.onTurn(turnedCount()); }
  function next() { const k = turnedCount(); if (k < n) setTarget(k, Math.PI); }
  function prev() { const k = turnedCount(); if (k > 0) setTarget(k - 1, 0); }

  // ---- touch: drag a page to turn it, tap a side to turn, hold or double-tap to edit ----
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function pageAt(ev) {
    const r = cv.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const meshes = []; leaves.forEach((l) => { meshes.push(l.mF, l.mB); });
    const hit = ray.intersectObjects(meshes, false)[0];
    return hit ? hit.object.userData.page : null;
  }
  let g = null, lastTap = 0, holdT = 0, tapT = 0;
  const TAP_GAP = 260; // a second tap within this time is a double-tap (edit), so a single tap waits this long to turn
  cv.addEventListener("pointerdown", (ev) => {
    const now = performance.now();
    if (g) {
      // a second finger while the first is still busy: ignore it (no accidental turns while pinching)
      if (now - g.le < 900) { clearTimeout(holdT); return; }
      // an earlier gesture that never got its "finger up" (the phone took it over): close it off
      end({ pointerId: g.id, clientX: g.lx, clientY: g.y }, true);
    }
    try { cv.setPointerCapture(ev.pointerId); } catch (e) {}
    g = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, k: null, moved: false, lx: ev.clientX, le: now, hist: [[now, ev.clientX]] };
    clearTimeout(holdT);
    holdT = setTimeout(() => { if (g && !g.moved && opts.onHold) { const p = pageAt(ev); clearTimeout(tapT); lastTap = 0; g = null; if (p != null) opts.onHold(p); } }, 480);
  });
  cv.addEventListener("pointermove", (ev) => {
    if (!g || ev.pointerId !== g.id) return;
    const now = performance.now(); g.le = now;
    const dx = ev.clientX - g.x, dy = ev.clientY - g.y;
    if (!g.moved && Math.hypot(dx, dy) < 8) return;
    if (!g.moved) {
      g.moved = true; clearTimeout(holdT);
      if (Math.abs(dy) > Math.abs(dx)) { g.k = null; return; } // vertical: that's a scroll, not a turn
      const dir = dx < 0 ? 1 : -1, tc = turnedCount();
      g.k = dir === 1 ? (tc < n ? tc : null) : (tc > 0 ? tc - 1 : null);
      if (g.k != null) {
        for (let i = anims.length - 1; i >= 0; i--) if (anims[i].k === g.k) anims.splice(i, 1);
        // the page edge follows your finger: work out where along the turn the page already is
        g.pagePx = cv.getBoundingClientRect().width * 0.42;
        g.c0 = Math.cos(angle[g.k]); g.x0 = ev.clientX;
        dragging = true; sound("lift", 0.6);
      }
    }
    if (g.k == null) return;
    ev.preventDefault && ev.preventDefault();
    g.lx = ev.clientX; g.hist.push([now, ev.clientX]); while (g.hist.length > 2 && now - g.hist[0][0] > 90) g.hist.shift();
    const c = clamp(g.c0 + (ev.clientX - g.x0) / g.pagePx, -1, 1);
    angle[g.k] = Math.acos(c);
    kick();
  });
  function end(ev, cancel) {
    if (!g || ev.pointerId !== g.id) return;
    clearTimeout(holdT);
    const G = g; g = null; dragging = false;
    if (cancel) { if (G.k != null) setTarget(G.k, angle[G.k] > Math.PI / 2 ? Math.PI : 0); return; }
    if (!G.moved) {
      const now = performance.now();
      if (now - lastTap < TAP_GAP) { clearTimeout(tapT); lastTap = 0; const p = pageAt(ev); if (p != null && opts.onHold) opts.onHold(p); return; }
      lastTap = now;
      const r = cv.getBoundingClientRect(), xr = (ev.clientX - r.left) / r.width;
      clearTimeout(tapT); tapT = setTimeout(() => { lastTap = 0; if (xr > 0.5) next(); else prev(); }, TAP_GAP);
      return;
    }
    if (G.k == null) return;
    // speed over the last ~90ms, so a tiny wobble as you lift your finger can't send the page the wrong way
    const h = G.hist, a0 = h[0], a1 = h[h.length - 1], v = (a1[1] - a0[1]) / Math.max(16, a1[0] - a0[0]);
    const a = angle[G.k];
    let to = a > Math.PI / 2 ? Math.PI : 0;
    if (v < -0.45 && a > 0.12) to = Math.PI; else if (v > 0.45 && a < Math.PI - 0.12) to = 0;
    setTarget(G.k, to, Math.abs(v) > 0.45 ? 1.5 : 1);
  }
  cv.addEventListener("pointerup", (e) => end(e, false));
  cv.addEventListener("pointercancel", (e) => end(e, true));
  cv.addEventListener("lostpointercapture", (e) => { if (g && e.pointerId === g.id) end(e, true); });
  window.addEventListener("blur", () => { if (g) end({ pointerId: g.id, clientX: g.lx, clientY: g.y }, true); });
  // the page edge follows the finger, so stop the browser treating a sideways drag as anything else
  cv.addEventListener("touchmove", (e) => { if (g && g.k != null && e.cancelable) e.preventDefault(); }, { passive: false });
  cv.addEventListener("contextmenu", (e) => e.preventDefault());

  const ro = new ResizeObserver(() => {
    W = container.clientWidth; H = container.clientHeight; if (!W || !H) return;
    renderer.setSize(W, H); camera.aspect = W / H; camera.updateProjectionMatrix(); fit(); kick();
  });
  ro.observe(container);
  camera.aspect = W / H; camera.updateProjectionMatrix(); fit();
  emergeStart = performance.now(); kick();

  return {
    next, prev,
    get turned() { return turnedCount(); },
    get angles() { return angle.slice(); },
    // redraw one page after it was edited (pageIndex 0-7)
    update(i) { tex[i].needsUpdate = true; kick(); },
    // for tests and video capture: draw a given moment without the clock
    frame(emergeAt) { emerge = emergeAt; draw(); },
    destroy() { dead = true; clearTimeout(holdT); clearTimeout(tapT); ro.disconnect(); cancelAnimationFrame(raf); tex.forEach((t) => t.dispose()); bumps.forEach((t) => t.dispose()); renderer.dispose(); try { renderer.forceContextLoss(); } catch (e) {} cv.remove(); },
  };
}
