/* Tension: elastic cords and stretchy wordmarks. Vanilla JS, no dependencies.
   Each cord is one damped spring on its control point. Grab the cord (or a wordmark) and it rubber-bands;
   let go and it swings back. The letters of a wordmark use the variable width axis: the pulled side stretches,
   the other side bunches, and as the cord swings the other way the letters swing with it.
   Values are written straight to the DOM (no framework state), and the loop stops once everything is at rest. */
(function () {
'use strict';
var reduce = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
var K = 170, C = 9;                         // spring stiffness and damping (about a third of critical: a few swings)
var WMIN = 62, WMAX = 125;                  // Archivo width axis

function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function rubber(d, r) { return r * Math.tanh(d / r); }

/* Split an element's text into one inline-block span per character. Returns [{el, u}] with u from -1 (left) to 1 (right). */
function letters(el) {
  if (!el) return [];
  if (el._tl) return el._tl;
  var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), nodes = [], n, out = [];
  while ((n = walker.nextNode())) if (n.nodeValue) nodes.push(n);
  nodes.forEach(function (tn) {
    var frag = document.createDocumentFragment();
    Array.from(tn.nodeValue).forEach(function (ch) {
      var s = document.createElement('span'); s.className = 'tl'; s.textContent = ch; frag.appendChild(s); out.push({ el: s, u: 0 });
    });
    tn.parentNode.replaceChild(frag, tn);
  });
  out.forEach(function (L, i) { L.u = out.length > 1 ? (i / (out.length - 1)) * 2 - 1 : 0; });
  el._tl = out;
  return out;
}

/* o: svg, path, hit, A{x,y}, B{x,y}, rest{x,y} (control point at rest), reach{x,y} (full-pull distance), start{x,y} (offset to begin from),
      sw (stroke width), letters [[{el,u}]], grabs [{el, mode:'abs'|'rel'}], key (button for keyboard), hint (bool), onPaint(c, n, mid) */
function rig(o) {
  var A = o.A, B = o.B, rest = o.rest, reach = o.reach;
  var c = { x: rest.x, y: rest.y }, v = { x: 0, y: 0 };
  var raf = 0, last = 0, drag = null, touched = false;
  if (o.start && !reduce) { c.x += o.start.x; c.y += o.start.y; }

  function mid() { return { x: 0.25 * A.x + 0.5 * c.x + 0.25 * B.x, y: 0.25 * A.y + 0.5 * c.y + 0.25 * B.y }; }
  function norm() {
    var px = (c.x - rest.x) / reach.x, py = (c.y - rest.y) / reach.y;
    return { p: clamp(px, -1, 1), s: Math.min(1, Math.hypot(px, py)) };
  }
  function paint() {
    var d = 'M' + A.x + ' ' + A.y + ' Q ' + c.x.toFixed(1) + ' ' + c.y.toFixed(1) + ' ' + B.x + ' ' + B.y, n = norm();
    o.path.setAttribute('d', d); if (o.hit) o.hit.setAttribute('d', d);
    if (o.sw) o.path.style.strokeWidth = (o.sw * (1 - 0.3 * n.s)).toFixed(2);
    (o.letters || []).forEach(function (group) {
      group.forEach(function (L) { L.el.style.fontVariationSettings = '"wdth" ' + clamp(100 + 30 * n.s * n.p * L.u + 14 * n.s, WMIN, WMAX).toFixed(1); });
    });
    if (o.onPaint) o.onPaint(c, n, mid());
  }
  function tick(ts) {
    raf = 0;
    if (!o.path.isConnected) return;
    if (!last) last = ts;
    var dt = Math.min(0.05, (ts - last) / 1000); last = ts;
    if (!drag) {
      var h = 1 / 120, steps = Math.max(1, Math.round(dt / h));
      for (var i = 0; i < steps; i++) {
        v.x += (-K * (c.x - rest.x) - C * v.x) * h; v.y += (-K * (c.y - rest.y) - C * v.y) * h;
        c.x += v.x * h; c.y += v.y * h;
      }
      if (Math.abs(v.x) + Math.abs(v.y) < 0.4 && Math.abs(c.x - rest.x) + Math.abs(c.y - rest.y) < 0.15) {
        c.x = rest.x; c.y = rest.y; v.x = v.y = 0; last = 0; paint(); return;
      }
    }
    paint(); raf = requestAnimationFrame(tick);
  }
  function run() { if (!raf) { last = 0; raf = requestAnimationFrame(tick); } }

  function toSvg(e) {
    var m = o.svg.getScreenCTM(); if (!m) return null;
    var pt = o.svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY; return pt.matrixTransform(m.inverse());
  }
  function follow(e) {
    var pt = toSvg(e); if (!pt || !drag) return;
    var tx, ty;
    if (drag.mode === 'abs') { tx = 2 * pt.x - 0.5 * (A.x + B.x); ty = 2 * pt.y - 0.5 * (A.y + B.y); }           // the cord's middle follows the pointer
    else { tx = drag.c0.x + 1.4 * (pt.x - drag.start.x); ty = drag.c0.y + 1.4 * (pt.y - drag.start.y); }       // grabbing the wordmark: pull by distance moved
    var nx = rest.x + rubber(tx - rest.x, reach.x * 1.1), ny = rest.y + rubber(ty - rest.y, reach.y * 1.1);
    var now = performance.now(), dtm = (now - drag.t) / 1000;
    if (dtm > 0.001) { v.x = 0.5 * v.x + 0.5 * (nx - c.x) / dtm; v.y = 0.5 * v.y + 0.5 * (ny - c.y) / dtm; }
    drag.t = now; c.x = nx; c.y = ny; paint();
  }
  function down(mode) {
    return function (e) {
      if (e.button > 0) return;
      var pt = toSvg(e); if (!pt) return;
      touched = true; try { e.currentTarget.setPointerCapture(e.pointerId); } catch (x) { /* not capturable */ }
      drag = { mode: mode, start: pt, c0: { x: c.x, y: c.y }, t: performance.now() };
      v.x = v.y = 0; document.documentElement.classList.add('pulling'); e.preventDefault(); follow(e);
    };
  }
  function up() {
    if (!drag) return;
    drag = null; document.documentElement.classList.remove('pulling');
    if (reduce) { c.x = rest.x; c.y = rest.y; v.x = v.y = 0; paint(); } else run();
  }
  (o.grabs || []).forEach(function (g) {
    g.el.addEventListener('pointerdown', down(g.mode));
    g.el.addEventListener('pointermove', follow);
    g.el.addEventListener('pointerup', up);
    g.el.addEventListener('pointercancel', up);
    g.el.addEventListener('lostpointercapture', up);
  });
  if (o.key && !reduce) {
    o.key.addEventListener('keydown', function (e) {
      var k = { ArrowDown: [0, 320], ArrowUp: [0, -320], ArrowLeft: [-700, 0], ArrowRight: [700, 0], Enter: [0, 320], ' ': [0, 320] }[e.key];
      if (!k) return; e.preventDefault(); touched = true; v.x += k[0]; v.y += k[1]; run();
    });
  }
  paint();
  if (!reduce) {
    if (o.start) run();
    if (o.hint) setTimeout(function () { if (!touched && o.path.isConnected) { v.y += 240; run(); } }, 2400);  // one tug to show the bead moves
  }
  return { paint: paint, kick: function (x, y) { v.x += x; v.y += y; run(); } };
}

/* Bands on the test pages: svg.bcord holds a path "M x0 y0 Q cx cy x1 y1", two anchors and a bead. */
function scan(root) {
  Array.prototype.forEach.call((root || document).querySelectorAll('.band'), function (b) {
    if (b._tn) return;
    var svg = b.querySelector('svg.bcord'); if (!svg) return;
    var path = svg.querySelector('path'), bead = svg.querySelector('.bead');
    var m = /M\s*([-\d.]+)\s+([-\d.]+)\s*Q\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)/.exec(path.getAttribute('d') || '');
    if (!m) return;
    b._tn = true;
    var A = { x: +m[1], y: +m[2] }, rest = { x: +m[3], y: +m[4] }, B = { x: +m[5], y: +m[6] };
    var t = 0.5;
    if (bead) {                                                   // find where along the curve the bead sits
      var bx = +bead.getAttribute('cx'), lo = 0, hi = 1;
      for (var i = 0; i < 24; i++) { t = (lo + hi) / 2; var x = (1 - t) * (1 - t) * A.x + 2 * t * (1 - t) * rest.x + t * t * B.x; if (x < bx) lo = t; else hi = t; }
    }
    var hit = path.cloneNode(); hit.setAttribute('class', 'hit'); svg.appendChild(hit);
    var wm = b.querySelector('.bmark');
    rig({
      svg: svg, path: path, hit: hit, A: A, B: B, rest: rest, reach: { x: 220, y: 36 }, sw: 4.5,
      letters: wm ? [letters(wm)] : [],
      grabs: [{ el: hit, mode: 'abs' }].concat(wm ? [{ el: wm, mode: 'rel' }] : []),
      onPaint: function (c) {
        if (!bead) return;
        var u = 1 - t;
        bead.setAttribute('cx', (u * u * A.x + 2 * u * t * c.x + t * t * B.x).toFixed(1));
        bead.setAttribute('cy', (u * u * A.y + 2 * u * t * c.y + t * t * B.y).toFixed(1));
      }
    });
  });
}

window.Tension = { rig: rig, letters: letters, scan: scan, reduce: reduce };
})();
