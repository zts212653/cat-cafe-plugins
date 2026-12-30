/**
 * Mobile HTML work picture identity, snapshot capture, cross-version matching,
 * interactive-click preservation, and inline ring-only overlay bridge.
 *
 * Ported verbatim for picture selection, full-page DOM indexing, display naming,
 * fingerprinting, snapshot capture, and cross-version matching from cat-cafe
 * commit 95844d4717627c1f2b075c9d2aac6c64668633f9:
 *   - packages/web/src/components/rich/html-work-picture-script.ts
 *   - packages/web/src/components/rich/picture-match.ts
 *
 * Every DOM node inserted by this bridge carries `data-cat-cafe-work-annotation-bridge`
 * so text indexing, picture scanning, and SVG fingerprinting ignore it.
 */
(function () {
  if (window.__catcafePictureBridgeInstalled) return;
  window.__catcafePictureBridgeInstalled = true;

  var MIN_PIC_SIDE = 48;
  var MIN_BUTTON_PIC_LONG = 72;
  var MAX_SNAP_SIDE = 2048;
  var ACCENT = '#b05f45';

  var fpCache = new WeakMap();
  var fpInflight = new WeakMap();
  var snapCache = new WeakMap();
  var seenCopy = new WeakMap();
  var watchedImages = new WeakSet();
  var clickableWired = new WeakSet();
  var origAddEventListener =
    typeof window.__catcafeOrigAddEventListener === 'function'
      ? window.__catcafeOrigAddEventListener
      : EventTarget.prototype.addEventListener;
  function noopClick() {}
  function ensurePictureClickable(el) {
    if (!el || clickableWired.has(el)) return;
    clickableWired.add(el);
    try {
      // iOS WebKit does not synthesize click events on plain <img>/<svg>/<canvas> unless the node
      // itself carries a click listener; bind via the un-wrapped addEventListener so the page
      // interactive-listener recorder never mistakes our hook for page interactivity.
      origAddEventListener.call(el, 'click', noopClick, false);
    } catch (_) {}
  }

  var layer = null;
  var paintedNotes = [];
  var paintedRevision = 1;
  var layoutRaf = 0;

  // ---- Style for inline ring-only picture overlays (no numbers on the work page) ----
  var style = document.createElement('style');
  style.setAttribute('data-cat-cafe-work-annotation-bridge', '');
  style.textContent = [
    'img,canvas,svg,svg *{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;}',
    '[data-cat-cafe-picture-layer]{position:fixed;inset:0;pointer-events:none;z-index:2147483645;overflow:hidden;}',
    '[data-cat-cafe-picture-clip]{position:fixed;overflow:hidden;pointer-events:none;}',
    '[data-cat-cafe-picture-ring]{position:absolute;box-sizing:border-box;border:2px solid ' + ACCENT + ';border-radius:6px;box-shadow:0 0 0 1.5px rgba(255,255,255,0.92),inset 0 0 0 1.5px rgba(255,255,255,0.85);pointer-events:none;}',
    '[data-cat-cafe-picture-ring][data-held="true"]{border-style:dashed;}',
    '[data-cat-cafe-picture-ring][data-muted="true"]{opacity:0.48;}',
    '[data-cat-cafe-picture-ink]{position:absolute;overflow:visible;fill:none;stroke-linecap:round;stroke-linejoin:round;pointer-events:none;}',
    '[data-cat-cafe-picture-ink][data-muted="true"]{opacity:0.48;}',
    '[data-cat-cafe-picture-ink] .cc-edge{stroke:rgba(255,255,255,0.9);stroke-width:4;}',
    '[data-cat-cafe-picture-ink] .cc-line{stroke:' + ACCENT + ';stroke-width:2.2;}',
  ].join('\n');
  (document.head || document.documentElement).appendChild(style);

  function postMessage(payload) {
    try {
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.catcafe) {
        window.webkit.messageHandlers.catcafe.postMessage(payload);
      }
    } catch (_) {}
  }

  function isBridgeElement(el) {
    return !!(el && el.nodeType === 1 && el.closest && el.closest('[data-cat-cafe-work-annotation-bridge]'));
  }

  // ---- Verbatim web picture identity & hashing (cat-cafe 95844d47) ----

  function cleanText(value) {
    return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
  }

  function hashString(str) {
    var h1 = 0x811c9dc5;
    var h2 = 0x9e3779b9;
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193);
      h2 = Math.imul(h2 ^ ((c << 5) | (i & 31)), 0x85ebca6b);
    }
    return 'fp_' + (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
  }

  function hashBytes(bytes, w, h) {
    var h1 = (0x811c9dc5 ^ w) >>> 0;
    var h2 = (0x9e3779b9 ^ h) >>> 0;
    var step = Math.max(1, Math.floor(bytes.length / 4096));
    for (var i = 0; i < bytes.length; i += step) {
      var b = bytes[i];
      h1 = Math.imul(h1 ^ b, 0x01000193);
      h2 = Math.imul(h2 ^ ((b + i) & 255), 0x85ebca6b);
    }
    return 'fp_' + (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
  }

  function tagOf(el) {
    var tag = el && el.tagName ? el.tagName.toLowerCase() : '';
    if (tag === 'img' || tag === 'svg' || tag === 'canvas' || tag === 'video') return tag;
    return null;
  }

  function isVisibleInTree(el) {
    for (var cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
      var cs = getComputedStyle(cur);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return false;
      var op = parseFloat(cs.opacity);
      if (op <= 0.01) return false;
      if (cur !== el && cs.pointerEvents === 'none' && op < 0.5) return false;
    }
    return true;
  }

  function intersectRect(a, b) {
    var left = Math.max(a.left, b.left);
    var top = Math.max(a.top, b.top);
    var right = Math.min(a.right, b.right);
    var bottom = Math.min(a.bottom, b.bottom);
    if (right - left < 2 || bottom - top < 2) return null;
    return { left: left, top: top, right: right, bottom: bottom, width: right - left, height: bottom - top };
  }

  function visibleClipRect(el) {
    var clip = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    var prevPos = getComputedStyle(el).position;
    for (var cur = el.parentElement; cur && cur !== document.documentElement; cur = cur.parentElement) {
      if (prevPos === 'fixed') break;
      var cs = getComputedStyle(cur);
      var ox = cs.overflowX;
      var oy = cs.overflowY;
      var clipsX = ox === 'hidden' || ox === 'clip' || ox === 'scroll' || ox === 'auto';
      var clipsY = oy === 'hidden' || oy === 'clip' || oy === 'scroll' || oy === 'auto';
      if (clipsX || clipsY) {
        var cr = cur.getBoundingClientRect();
        if (clipsX) {
          clip.left = Math.max(clip.left, cr.left);
          clip.right = Math.min(clip.right, cr.right);
        }
        if (clipsY) {
          clip.top = Math.max(clip.top, cr.top);
          clip.bottom = Math.min(clip.bottom, cr.bottom);
        }
        if (clip.right <= clip.left || clip.bottom <= clip.top) return null;
      }
      prevPos = cs.position;
    }
    return clip;
  }

  function loadImage(src, anonymous) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      if (anonymous) img.crossOrigin = 'anonymous';
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('load')); };
      img.src = src;
    });
  }

  function scheduleRelayout() {
    if (layoutRaf) return;
    layoutRaf = requestAnimationFrame(function () {
      layoutRaf = 0;
      paintRings();
    });
  }

  function isEligiblePicture(el) {
    var tag = tagOf(el);
    if (!tag || isBridgeElement(el)) return false;
    if (el.parentElement && el.parentElement.closest('svg, canvas, video')) return false;
    if (!isVisibleInTree(el)) return false;
    if (tag === 'img') {
      if (!watchedImages.has(el)) {
        watchedImages.add(el);
        el.addEventListener('load', scheduleRelayout, { once: true });
      }
      if (el.complete && el.naturalWidth === 0) return false;
    }
    var r = el.getBoundingClientRect();
    var wideDiagram = Math.max(r.width, r.height) >= 120 && Math.min(r.width, r.height) >= 24;
    if ((r.width < MIN_PIC_SIDE || r.height < MIN_PIC_SIDE) && !wideDiagram) return false;
    if (el.closest('button, summary, [role="button"]') && Math.max(r.width, r.height) < MIN_BUTTON_PIC_LONG) {
      return false;
    }
    return true;
  }

  function pictureNameOf(el, index, tag) {
    var fig = el.closest('figure');
    var svgTitle = tag === 'svg' ? el.querySelector('title') : null;
    var figCap = fig ? fig.querySelector('figcaption') : null;
    var figNamed = fig ? fig.querySelector('[class*="fig-title"], [class*="caption"]') : null;
    var candidates = [
      el.getAttribute('alt'),
      el.getAttribute('aria-label'),
      svgTitle ? svgTitle.textContent : null,
      figCap ? figCap.textContent : null,
      figNamed ? figNamed.textContent : null,
      fig ? fig.getAttribute('aria-label') : null,
      el.getAttribute('title'),
    ];
    for (var i = 0; i < candidates.length; i++) {
      var cleaned = cleanText(candidates[i]);
      if (cleaned) return cleaned;
    }
    return 'Picture ' + (index + 1);
  }

  function fingerprintOf(el, tag) {
    if (tag === 'canvas' || tag === 'video') return undefined;
    if (tag === 'img') {
      var src = el.currentSrc || el.getAttribute('src') || '';
      var cached = fpCache.get(el);
      if (cached && cached.key === src) return cached.fp;
      var fp;
      if (src.indexOf('data:') === 0) {
        fp = hashString(src);
      } else if (el.complete && el.naturalWidth > 0 && el.naturalHeight > 0) {
        var startAsyncCorsFp = function () {
          if (/^https?:\/\//i.test(src) && fpInflight.get(el) !== src) {
            fpInflight.set(el, src);
            loadImage(src, true)
              .then(function (corsImg) {
                var max = Math.max(corsImg.naturalWidth, corsImg.naturalHeight);
                var scale = max > 256 ? 256 / max : 1;
                var cw = Math.max(1, Math.round(corsImg.naturalWidth * scale));
                var ch = Math.max(1, Math.round(corsImg.naturalHeight * scale));
                var c = document.createElement('canvas');
                c.width = cw;
                c.height = ch;
                var ctx = c.getContext('2d');
                ctx.drawImage(corsImg, 0, 0, cw, ch);
                var data = ctx.getImageData(0, 0, cw, ch).data;
                var asyncFp = hashBytes(data, corsImg.naturalWidth, corsImg.naturalHeight);
                seenCopy.set(el, { key: src, img: corsImg });
                fpCache.set(el, { key: src, fp: asyncFp });
                scheduleRelayout();
              })
              .catch(function () {});
          }
        };
        var opaqueCrossOrigin =
          window.origin === 'null' && /^https?:\/\//i.test(src) && el.crossOrigin !== 'anonymous';
        if (opaqueCrossOrigin) {
          startAsyncCorsFp();
          fp = undefined;
        } else {
          try {
            var max = Math.max(el.naturalWidth, el.naturalHeight);
            var scale = max > 256 ? 256 / max : 1;
            var cw = Math.max(1, Math.round(el.naturalWidth * scale));
            var ch = Math.max(1, Math.round(el.naturalHeight * scale));
            var c = document.createElement('canvas');
            c.width = cw;
            c.height = ch;
            var ctx = c.getContext('2d');
            ctx.drawImage(el, 0, 0, cw, ch);
            var data = ctx.getImageData(0, 0, cw, ch).data;
            fp = hashBytes(data, el.naturalWidth, el.naturalHeight);
          } catch (_) {
            startAsyncCorsFp();
            fp = undefined;
          }
        }
      } else if (src) {
        fp = undefined;
      }
      if (fp) fpCache.set(el, { key: src, fp: fp });
      return fp;
    }
    if (tag === 'svg') {
      try {
        var xml = new XMLSerializer().serializeToString(el);
        return hashString(xml);
      } catch (_) {
        return undefined;
      }
    }
    return undefined;
  }

  function scanPictures() {
    if (!document.body) return [];
    var found = [];
    var nodes = document.body.querySelectorAll('img, svg, canvas, video');
    var domIndex = 0;
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var tag = tagOf(el);
      if (!tag || isBridgeElement(el)) continue;
      if (el.parentElement && el.parentElement.closest('svg, canvas, video')) continue;
      // Full-page DOM slot: hidden or small pictures still hold their index so unnamed pictures in separate tabs
      // never share pictureIndex 0. Display fallback names ("Picture N") still count only visible pictures.
      var index = domIndex++;
      if (!isEligiblePicture(el)) continue;
      if (tag !== 'video') ensurePictureClickable(el);
      var visibleIndex = found.length;
      var rect = el.getBoundingClientRect();
      found.push({
        el: el,
        index: index,
        tag: tag,
        name: pictureNameOf(el, visibleIndex, tag),
        rect: {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        },
      });
    }
    return found;
  }

  // ---- Verbatim picture-match.ts (cat-cafe 95844d47) ----

  function isGenericPictureName(name) {
    return /^Picture \d+$/.test(name);
  }

  function pickNearestByIndex(matches, targetIndex) {
    var best = null;
    var bestDist = Infinity;
    for (var i = 0; i < matches.length; i++) {
      var candidate = matches[i];
      var dist = Math.abs(candidate.index - targetIndex);
      if (dist < bestDist || (dist === bestDist && best !== null && candidate.index < best.index)) {
        best = candidate;
        bestDist = dist;
      }
    }
    return best;
  }

  function matchPictureNote(note, pictures) {
    if (note.fingerprint) {
      var byFp = pictures.filter(function (pic) { return pic.fingerprint === note.fingerprint; });
      var bestFp = pickNearestByIndex(byFp, note.pictureIndex);
      if (bestFp) return { pic: bestFp, status: 'here' };
    }

    var isChanged = function (pic) {
      return Boolean(
        note.otherVersion ||
          (note.fingerprintStrict && note.fingerprint && pic.fingerprint && pic.fingerprint !== note.fingerprint)
      );
    };

    var generic = isGenericPictureName(note.pictureName);
    if (note.pictureName && !generic) {
      var byName = pictures.filter(function (pic) { return pic.name === note.pictureName; });
      var bestName = pickNearestByIndex(byName, note.pictureIndex);
      if (bestName) return { pic: bestName, status: isChanged(bestName) ? 'changed' : 'here' };
      return null;
    }

    if (generic) {
      var byIndex = null;
      for (var i = 0; i < pictures.length; i++) {
        if (pictures[i].index === note.pictureIndex) {
          byIndex = pictures[i];
          break;
        }
      }
      if (byIndex) return { pic: byIndex, status: isChanged(byIndex) ? 'changed' : 'here' };
    }

    return null;
  }

  // ---- Snapshot capture (matching html-work-picture-script.ts) ----

  function clampDims(w, h) {
    var rw = Math.max(1, Math.round(w));
    var rh = Math.max(1, Math.round(h));
    var max = Math.max(rw, rh);
    if (max <= MAX_SNAP_SIDE) return { w: rw, h: rh };
    var ratio = MAX_SNAP_SIDE / max;
    return { w: Math.max(1, Math.round(rw * ratio)), h: Math.max(1, Math.round(rh * ratio)) };
  }

  async function captureSnapshot(pic) {
    var el = pic.el;
    var tag = pic.tag;
    var fp = fingerprintOf(el, tag);
    if (tag === 'img' && fp) {
      var cached = snapCache.get(el);
      if (cached && cached.fp === fp) return cached;
    }
    var r = el.getBoundingClientRect();
    var w = 0;
    var h = 0;
    var dataUrl = '';
    var resolvedFp = fp;

    if (tag === 'img') {
      var rawSrc = el.currentSrc || el.getAttribute('src') || '';
      var natW = el.naturalWidth || Math.round(r.width * 2);
      var natH = el.naturalHeight || Math.round(r.height * 2);
      var dims = clampDims(natW, natH);
      w = dims.w;
      h = dims.h;
      var c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      var ctx = c.getContext('2d');
      ctx.drawImage(el, 0, 0, w, h);
      try {
        dataUrl = c.toDataURL('image/png');
      } catch (_) {
        if (/^https?:\/\//i.test(rawSrc)) {
          var seen = seenCopy.get(el);
          var corsImg = seen && seen.key === rawSrc ? seen.img : await loadImage(rawSrc, true);
          var clean = document.createElement('canvas');
          clean.width = w;
          clean.height = h;
          clean.getContext('2d').drawImage(corsImg, 0, 0, w, h);
          dataUrl = clean.toDataURL('image/png');
          if (corsImg.naturalWidth > 0 && corsImg.naturalHeight > 0) {
            var maxSide = Math.max(corsImg.naturalWidth, corsImg.naturalHeight);
            var sc = maxSide > 256 ? 256 / maxSide : 1;
            var cw = Math.max(1, Math.round(corsImg.naturalWidth * sc));
            var ch = Math.max(1, Math.round(corsImg.naturalHeight * sc));
            var fc = document.createElement('canvas');
            fc.width = cw;
            fc.height = ch;
            var fctx = fc.getContext('2d');
            fctx.drawImage(corsImg, 0, 0, cw, ch);
            resolvedFp = hashBytes(fctx.getImageData(0, 0, cw, ch).data, corsImg.naturalWidth, corsImg.naturalHeight);
            fpCache.set(el, { key: rawSrc, fp: resolvedFp });
          }
        } else {
          throw new Error('cross-origin');
        }
      }
    } else if (tag === 'svg') {
      var clone = el.cloneNode(true);
      var srcNodes = [el].concat(Array.prototype.slice.call(el.querySelectorAll('*')));
      var dstNodes = [clone].concat(Array.prototype.slice.call(clone.querySelectorAll('*')));
      for (var i = 0; i < srcNodes.length && i < dstNodes.length; i++) {
        var cs = getComputedStyle(srcNodes[i]);
        var css = '';
        for (var j = 0; j < cs.length; j++) {
          var prop = cs[j];
          css += prop + ':' + cs.getPropertyValue(prop) + ';';
        }
        dstNodes[i].setAttribute('style', css);
      }
      clone.setAttribute('width', String(r.width));
      clone.setAttribute('height', String(r.height));
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      if (!clone.getAttribute('viewBox') && r.width > 0 && r.height > 0) {
        clone.setAttribute('viewBox', '0 0 ' + r.width + ' ' + r.height);
      }
      var scale = Math.max(2, Math.min(3, 1400 / Math.max(r.width, r.height, 1)));
      var sDims = clampDims(r.width * scale, r.height * scale);
      w = sDims.w;
      h = sDims.h;
      var svgUri = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(clone));
      var svgImg = await loadImage(svgUri, false);
      var scCanvas = document.createElement('canvas');
      scCanvas.width = w;
      scCanvas.height = h;
      scCanvas.getContext('2d').drawImage(svgImg, 0, 0, w, h);
      dataUrl = scCanvas.toDataURL('image/png');
    } else if (tag === 'canvas') {
      var baseW = Math.max(el.width || 0, Math.round(r.width * 2));
      var baseH = Math.max(el.height || 0, Math.round(r.height * 2));
      var cDims = clampDims(baseW, baseH);
      w = cDims.w;
      h = cDims.h;
      if (w === el.width && h === el.height) {
        dataUrl = el.toDataURL('image/png');
      } else {
        var cc = document.createElement('canvas');
        cc.width = w;
        cc.height = h;
        cc.getContext('2d').drawImage(el, 0, 0, w, h);
        dataUrl = cc.toDataURL('image/png');
      }
    }

    if (!dataUrl || dataUrl.indexOf('data:image/png;base64,') !== 0) {
      throw new Error('capture-empty');
    }
    var result = { dataUrl: dataUrl, width: w, height: h, fp: resolvedFp };
    if (tag === 'img' && resolvedFp) snapCache.set(el, result);
    return result;
  }

  // ---- Interactive-picture detection (web clicks stay with the web page; long-press always circles) ----

  function getBodyCursor() {
    try {
      if (document.body) return getComputedStyle(document.body).cursor || '';
    } catch (_) {}
    return '';
  }

  function isNodeInteractive(cur, bodyCursor) {
    if (!cur || cur.nodeType !== 1) return false;
    var t = cur.tagName;
    if (t === 'BODY' || t === 'HTML') return false;
    if (t === 'A' && cur.hasAttribute('href')) return true;
    if (t === 'BUTTON' || t === 'SUMMARY' || t === 'LABEL' || t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT') return true;
    var role = cur.getAttribute && cur.getAttribute('role');
    if (
      role === 'button' ||
      role === 'link' ||
      role === 'tab' ||
      role === 'menuitem' ||
      role === 'checkbox' ||
      role === 'radio' ||
      role === 'switch' ||
      role === 'option'
    ) {
      return true;
    }
    if (
      cur.hasAttribute('onclick') ||
      cur.hasAttribute('onpointerdown') ||
      cur.hasAttribute('onmousedown') ||
      cur.hasAttribute('ontouchstart') ||
      typeof cur.onclick === 'function' ||
      typeof cur.onpointerdown === 'function' ||
      typeof cur.onmousedown === 'function' ||
      typeof cur.ontouchstart === 'function'
    ) {
      return true;
    }
    var recorded = window.__catcafeInteractiveTargets;
    if (recorded && recorded.has(cur)) return true;
    try {
      if (bodyCursor !== 'pointer' && getComputedStyle(cur).cursor === 'pointer') return true;
    } catch (_) {}
    return false;
  }

  function isWebInteractivePicture(el) {
    var bodyCursor = getBodyCursor();
    for (var cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
      var t = cur.tagName;
      if (t === 'BODY' || t === 'HTML') break;
      if (isNodeInteractive(cur, bodyCursor)) return true;
    }
    return false;
  }

  function findDirectPicture(target, pictures) {
    var startEl = target && target.nodeType === 1 ? target : target && target.parentElement;
    if (!startEl || isBridgeElement(startEl)) return null;
    var direct = startEl.closest('img, svg, canvas, video');
    if (!direct) return null;
    var bodyCursor = getBodyCursor();
    for (var cur = startEl; cur && cur !== direct && cur.nodeType === 1; cur = cur.parentElement) {
      if (isNodeInteractive(cur, bodyCursor)) return null;
    }
    for (var i = 0; i < pictures.length; i++) {
      if (pictures[i].el === direct) {
        return pictures[i].tag === 'video' ? null : pictures[i];
      }
    }
    return null;
  }

  function findLongPressPicture(target, clientX, clientY) {
    var pictures = scanPictures();
    var direct = findDirectPicture(target, pictures);
    if (direct) return direct;
    if (typeof clientX !== 'number' || typeof clientY !== 'number') return null;
    if (typeof document.elementsFromPoint !== 'function') return null;

    var rawStack = document.elementsFromPoint(clientX, clientY);
    var stack = [];
    for (var i = 0; i < rawStack.length; i++) {
      var node = rawStack[i];
      if (!node || node.nodeType !== 1 || isBridgeElement(node)) continue;
      stack.push(node);
    }
    if (stack.length < 2) return null;

    var top = stack[0];
    if (top.tagName === 'BODY' || top.tagName === 'HTML') return null;
    if (((top.textContent || '').trim()).length > 0) return null;

    var below = stack[1];
    if (below.tagName === 'BODY' || below.tagName === 'HTML') return null;
    var belowPic = findDirectPicture(below, pictures);
    if (!belowPic) return null;

    // Ensure neither the covering veil nor any wrapper strictly above the picture (not containing it) is interactive or has text.
    var bodyCursor = getBodyCursor();
    for (var cur = top; cur && cur.nodeType === 1; cur = cur.parentElement) {
      if (cur.tagName === 'BODY' || cur.tagName === 'HTML') break;
      if (cur.contains(belowPic.el)) break;
      if (isNodeInteractive(cur, bodyCursor)) return null;
      if (((cur.textContent || '').trim()).length > 0) return null;
    }
    return belowPic;
  }

  async function buildPicturePayload(pic) {
    var fp = fingerprintOf(pic.el, pic.tag);
    var rawSrc = pic.tag === 'img' ? pic.el.currentSrc || pic.el.getAttribute('src') || '' : '';
    try {
      var snap = await captureSnapshot(pic);
      return {
        index: pic.index,
        name: pic.name,
        tag: pic.tag,
        fingerprint: snap.fp || fp || null,
        width: snap.width,
        height: snap.height,
        dataUrl: snap.dataUrl,
        rawSrc: rawSrc || null,
        captureFailed: false,
      };
    } catch (_) {
      var r = pic.el.getBoundingClientRect();
      return {
        index: pic.index,
        name: pic.name,
        tag: pic.tag,
        fingerprint: fp || null,
        width: Math.max(1, Math.round(pic.el.naturalWidth || r.width)),
        height: Math.max(1, Math.round(pic.el.naturalHeight || r.height)),
        dataUrl: null,
        rawSrc: rawSrc || null,
        captureFailed: true,
      };
    }
  }

  // ---- Tap & Long-Press handling inside WKWebView ----

  var touchState = null;
  var suppressNextClickUntil = 0;
  var touchStartAttached = false;
  var activeTouchTrackersAttached = false;
  var PASSIVE_CAPTURE = { capture: true, passive: true };

  function clearTouchTimer() {
    if (touchState && touchState.timer) {
      clearTimeout(touchState.timer);
      touchState.timer = 0;
    }
  }

  function detachActiveTouchTrackers() {
    if (!activeTouchTrackersAttached) return;
    activeTouchTrackersAttached = false;
    document.removeEventListener('touchmove', onTouchMove, PASSIVE_CAPTURE);
    document.removeEventListener('touchend', onTouchEnd, PASSIVE_CAPTURE);
    document.removeEventListener('touchcancel', onTouchCancel, PASSIVE_CAPTURE);
  }

  function attachActiveTouchTrackers() {
    if (activeTouchTrackersAttached) return;
    activeTouchTrackersAttached = true;
    origAddEventListener.call(document, 'touchmove', onTouchMove, PASSIVE_CAPTURE);
    origAddEventListener.call(document, 'touchend', onTouchEnd, PASSIVE_CAPTURE);
    origAddEventListener.call(document, 'touchcancel', onTouchCancel, PASSIVE_CAPTURE);
  }

  function onTouchMove(ev) {
    if (!touchState || ev.touches.length !== 1) {
      clearTouchTimer();
      touchState = null;
      detachActiveTouchTrackers();
      return;
    }
    var t = ev.touches[0];
    if (Math.hypot(t.clientX - touchState.startX, t.clientY - touchState.startY) > 10) {
      touchState.moved = true;
      clearTouchTimer();
      touchState = null;
      detachActiveTouchTrackers();
    }
  }

  function onTouchEnd() {
    clearTouchTimer();
    if (touchState && touchState.longPressed) {
      suppressNextClickUntil = Date.now() + 600;
    }
    touchState = null;
    detachActiveTouchTrackers();
  }

  function onTouchCancel() {
    clearTouchTimer();
    touchState = null;
    detachActiveTouchTrackers();
  }

  function onTouchStart(ev) {
    if (ev.touches.length !== 1) {
      clearTouchTimer();
      touchState = null;
      detachActiveTouchTrackers();
      return;
    }
    var t = ev.touches[0];
    var pic = findLongPressPicture(ev.target, t.clientX, t.clientY);
    if (!pic) {
      clearTouchTimer();
      touchState = null;
      detachActiveTouchTrackers();
      return;
    }
    clearTouchTimer();
    var state = {
      pic: pic,
      startX: t.clientX,
      startY: t.clientY,
      moved: false,
      longPressed: false,
      timer: 0,
    };
    state.timer = setTimeout(function () {
      if (touchState !== state || state.moved) return;
      state.longPressed = true;
      suppressNextClickUntil = Date.now() + 800;
      var sel = window.getSelection && window.getSelection();
      if (sel && sel.removeAllRanges) {
        try { sel.removeAllRanges(); } catch (_) {}
      }
      var rect = state.pic.el.getBoundingClientRect();
      buildPicturePayload(state.pic).then(function (payload) {
        postMessage({
          type: 'pictureLongPress',
          clientX: state.startX,
          clientY: state.startY,
          rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
          picture: payload,
        });
      });
    }, 430);
    touchState = state;
    attachActiveTouchTrackers();
  }

  function ensureTouchStartAttached() {
    if (touchStartAttached) return;
    if (!document.body || !document.body.querySelector('img, svg, canvas, video')) return;
    touchStartAttached = true;
    origAddEventListener.call(document, 'touchstart', onTouchStart, PASSIVE_CAPTURE);
  }

  origAddEventListener.call(
    document,
    'click',
    function (ev) {
      if (Date.now() < suppressNextClickUntil) {
        ev.preventDefault();
        ev.stopPropagation();
        return;
      }
      var sel = window.getSelection && window.getSelection();
      if (sel && !sel.isCollapsed) return;
      var pic = findDirectPicture(ev.target, scanPictures());
      if (!pic) return;
      var startEl = ev.target && ev.target.nodeType === 1 ? ev.target : ev.target && ev.target.parentElement;
      if (isWebInteractivePicture(startEl || pic.el)) {
        // Click belongs to the web page; long-press opens Comment -> Select.
        return;
      }
      ev.preventDefault();
      ev.stopPropagation();
      buildPicturePayload(pic).then(function (payload) {
        postMessage({ type: 'pictureTap', picture: payload });
      });
    },
    true
  );

  // Wire initial pictures on load so iOS WebKit synthesizes click events for plain images/SVGs/canvases.
  try {
    ensureTouchStartAttached();
    scanPictures();
  } catch (_) {}

  // ---- Inline ring-only overlay layer (no numbers on the work page) ----

  function ensureLayer() {
    if (layer && layer.isConnected) return layer;
    var el = document.createElement('div');
    el.setAttribute('data-cat-cafe-work-annotation-bridge', '');
    el.setAttribute('data-cat-cafe-picture-layer', '');
    el.setAttribute('aria-hidden', 'true');
    (document.documentElement || document.body).appendChild(el);
    layer = el;
    return el;
  }

  function buildInkSvg(strokes, widthPx, heightPx, snapW, snapH, muted) {
    var svgNS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('data-cat-cafe-work-annotation-bridge', '');
    svg.setAttribute('data-cat-cafe-picture-ink', '');
    if (muted) svg.setAttribute('data-muted', 'true');
    svg.style.left = '0px';
    svg.style.top = '0px';
    svg.style.width = widthPx + 'px';
    svg.style.height = heightPx + 'px';
    var sx = widthPx / Math.max(1, snapW);
    var sy = heightPx / Math.max(1, snapH);
    var d = '';
    for (var i = 0; i < strokes.length; i++) {
      var pts = strokes[i];
      if (!Array.isArray(pts) || pts.length < 2) continue;
      for (var j = 0; j < pts.length; j++) {
        var x = (pts[j][0] * sx).toFixed(1);
        var y = (pts[j][1] * sy).toFixed(1);
        d += (j === 0 ? 'M' : 'L') + x + ' ' + y;
      }
    }
    if (!d) return null;
    var edge = document.createElementNS(svgNS, 'path');
    edge.setAttribute('class', 'cc-edge');
    edge.setAttribute('d', d);
    var line = document.createElementNS(svgNS, 'path');
    line.setAttribute('class', 'cc-line');
    line.setAttribute('d', d);
    svg.appendChild(edge);
    svg.appendChild(line);
    return svg;
  }

  function paintRings() {
    ensureTouchStartAttached();
    var pictures = scanPictures();
    if (!paintedNotes.length || !pictures.length) {
      if (layer && layer.isConnected) layer.remove();
      layer = null;
      return;
    }
    var hostLayer = ensureLayer();
    hostLayer.replaceChildren();
    var candidates = pictures.map(function (p) {
      return {
        pic: p,
        index: p.index,
        name: p.name,
        fingerprint: fingerprintOf(p.el, p.tag),
      };
    });

    var byPic = new Map();
    for (var i = 0; i < paintedNotes.length; i++) {
      var note = paintedNotes[i];
      if (!note || !note.picture) continue;
      var matched = matchPictureNote(
        {
          pictureIndex: note.picture.index,
          pictureName: note.picture.name,
          fingerprint: note.picture.fingerprint,
          otherVersion: note.ownerRevision !== paintedRevision,
        },
        candidates
      );
      // Changed pictures on a newer version do NOT get rings stamped onto the new image.
      if (!matched || matched.status !== 'here') continue;
      var list = byPic.get(matched.pic.pic);
      if (!list) {
        list = [];
        byPic.set(matched.pic.pic, list);
      }
      list.push(note);
    }

    byPic.forEach(function (notes, pic) {
      var rect = pic.el.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4) return;
      var clipBase = visibleClipRect(pic.el);
      if (!clipBase) return;
      var clip = intersectRect(rect, clipBase);
      if (!clip) return;

      var clipEl = document.createElement('div');
      clipEl.setAttribute('data-cat-cafe-work-annotation-bridge', '');
      clipEl.setAttribute('data-cat-cafe-picture-clip', '');
      clipEl.style.left = clip.left + 'px';
      clipEl.style.top = clip.top + 'px';
      clipEl.style.width = clip.width + 'px';
      clipEl.style.height = clip.height + 'px';

      var inner = document.createElement('div');
      inner.style.position = 'absolute';
      inner.style.left = rect.left - clip.left + 'px';
      inner.style.top = rect.top - clip.top + 'px';
      inner.style.width = rect.width + 'px';
      inner.style.height = rect.height + 'px';

      for (var k = 0; k < notes.length; k++) {
        var n = notes[k];
        var pInfo = n.picture;
        var snapW = Math.max(1, pInfo.width || rect.width);
        var snapH = Math.max(1, pInfo.height || rect.height);
        var reg = pInfo.region;
        if (!reg) continue; // Whole-picture annotations stay quiet on the document; visible in viewer & list.
        if (reg.kind === 'image-region' && Array.isArray(reg.ink) && reg.ink.length) {
          var inkSvg = buildInkSvg(reg.ink, rect.width, rect.height, snapW, snapH, Boolean(n.resolved));
          if (inkSvg) inner.appendChild(inkSvg);
        } else if (reg.kind === 'image-region') {
          var rx = (reg.x / snapW) * rect.width;
          var ry = (reg.y / snapH) * rect.height;
          var rw = (reg.width / snapW) * rect.width;
          var rh = (reg.height / snapH) * rect.height;
          var ring = document.createElement('div');
          ring.setAttribute('data-cat-cafe-work-annotation-bridge', '');
          ring.setAttribute('data-cat-cafe-picture-ring', '');
          if (n.held) ring.setAttribute('data-held', 'true');
          if (n.resolved) ring.setAttribute('data-muted', 'true');
          ring.style.left = Math.max(0, rx - 2) + 'px';
          ring.style.top = Math.max(0, ry - 2) + 'px';
          ring.style.width = Math.max(8, rw + 4) + 'px';
          ring.style.height = Math.max(8, rh + 4) + 'px';
          inner.appendChild(ring);
        } else if (reg.kind === 'image-point') {
          var px = (reg.x / snapW) * rect.width;
          var py = (reg.y / snapH) * rect.height;
          var dot = document.createElement('div');
          dot.setAttribute('data-cat-cafe-work-annotation-bridge', '');
          dot.setAttribute('data-cat-cafe-picture-ring', '');
          if (n.held) dot.setAttribute('data-held', 'true');
          if (n.resolved) dot.setAttribute('data-muted', 'true');
          dot.style.left = px - 9 + 'px';
          dot.style.top = py - 9 + 'px';
          dot.style.width = '18px';
          dot.style.height = '18px';
          dot.style.borderRadius = '999px';
          inner.appendChild(dot);
        }
      }

      if (inner.childNodes.length > 0) {
        clipEl.appendChild(inner);
        hostLayer.appendChild(clipEl);
      }
    });
  }

  origAddEventListener.call(window, 'scroll', scheduleRelayout, PASSIVE_CAPTURE);
  origAddEventListener.call(window, 'resize', scheduleRelayout, false);
  origAddEventListener.call(
    document,
    'load',
    function (ev) {
      if (ev.target && ev.target.tagName === 'IMG') {
        ensureTouchStartAttached();
        scheduleRelayout();
      }
    },
    true
  );
  if (typeof MutationObserver !== 'undefined' && document.body) {
    var mo = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i++) {
        if (!isBridgeElement(mutations[i].target)) {
          ensureTouchStartAttached();
          scheduleRelayout();
          return;
        }
      }
    });
    mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'class', 'hidden', 'src'] });
  }

  // ---- Public bridge APIs for Swift & parity tests ----

  window.__catcafeRenderPictureRings = function (notes, activeRevision) {
    paintedNotes = Array.isArray(notes) ? notes : [];
    paintedRevision = typeof activeRevision === 'number' && activeRevision > 0 ? activeRevision : 1;
    paintRings();
  };

  window.__catcafeInspectPictures = function () {
    return scanPictures().map(function (p) {
      return {
        index: p.index,
        name: p.name,
        tag: p.tag,
        fingerprint: fingerprintOf(p.el, p.tag) || null,
        interactive: p.tag === 'video' ? true : isWebInteractivePicture(p.el),
        rect: p.rect,
      };
    });
  };

  window.__catcafeMatchPictureNote = function (note) {
    var candidates = scanPictures().map(function (p) {
      return {
        index: p.index,
        name: p.name,
        tag: p.tag,
        fingerprint: fingerprintOf(p.el, p.tag),
      };
    });
    var res = matchPictureNote(note, candidates);
    if (!res) return null;
    return { index: res.pic.index, name: res.pic.name, tag: res.pic.tag, fingerprint: res.pic.fingerprint || null, status: res.status };
  };

  window.__catcafeCapturePicture = async function (domIndex) {
    var pictures = scanPictures();
    for (var i = 0; i < pictures.length; i++) {
      if (pictures[i].index === domIndex && pictures[i].tag !== 'video') {
        return buildPicturePayload(pictures[i]);
      }
    }
    return null;
  };

  window.__catcafeScrollToPicture = function (domIndex) {
    var pictures = scanPictures();
    for (var i = 0; i < pictures.length; i++) {
      if (pictures[i].index === domIndex) {
        pictures[i].el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return true;
      }
    }
    return false;
  };
})();
