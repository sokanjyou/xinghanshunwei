/* =========================================================
   Cursor wake field
   Moving the pointer sweeps nearby grid dots, sky stars and page
   content along its direction of travel; everything springs back.
   A click sends a ring outward through the same field.
   ========================================================= */
(() => {
  "use strict";

  const doc = document;
  const main = doc.querySelector("main");
  if (!main || !doc.createElement("canvas").getContext) return;

  const root = doc.documentElement;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");

  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (a, b, v) => {
    const t = clamp((v - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const hypot = Math.hypot;
  const rgba = (r, g, b, a) => `rgba(${r},${g},${b},${a})`;

  // Deterministic generator, so the sky looks the same on every load.
  let seed = 0x2f6e2b1;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 0x3c6ef35f) >>> 0;
    return seed / 4294967296;
  };
  const gauss = () => {
    let u = 0;
    while (u === 0) u = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * rnd());
  };

  // Damped springs with decay rates a and b. `gain` turns px of pointer travel
  // into velocity, so a fast sweep and a slow drag stay consistent; `max` caps
  // how far a node may leave its resting position.
  const KIND = {
    dot: { a: 5, b: 13, r: 190, gain: 4.5, max: 26, ea: 1, eb: 1 },
    star: { a: 4, b: 10, r: 200, gain: 4, max: 40, ea: 1, eb: 1 },
    token: { a: 16, b: 44, r: 150, gain: 11.7, max: 10, ea: 1, eb: 1 },
    block: { a: 10, b: 26, r: 210, gain: 4.33, max: 7, ea: 1, eb: 1 },
  };

  const TOKEN_SEL = "h1, h2, h3, .hero-sub, .page-hero > p:not(.eyebrow), .big-quote p";
  const GRAD_SEL = "h1 em, h2 em";
  const BLOCK_SEL = [
    ".eyebrow",
    "p",
    "li",
    ".btn",
    ".link-more",
    ".metric",
    ".tile",
    ".redline",
    ".tl-item",
    ".threat",
    ".site-nav a",
    ".logo",
    ".footer-nav a",
    ".footer-brand b",
    ".footer-legal",
  ].join(",");

  const TOKEN_RE = /[^\s\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]+|\s+|[\s\S]/gu;
  const OPEN_PUNCT = "「『（【《〈“‘";
  const CLOSE_PUNCT = "，。、；：！？）」』】》〉”’…—";

  // ---------- star sprites (ice / white / amber) ----------

  function radialSprite(size, stops) {
    const c = doc.createElement("canvas");
    c.width = c.height = size;
    const g = c.getContext("2d");
    if (!g) return c;
    g.translate(size / 2, size / 2);
    g.scale(size / 2, size / 2);
    const grad = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (const [at, color] of stops) grad.addColorStop(at, color);
    g.fillStyle = grad;
    g.fillRect(-1, -1, 2, 2);
    return c;
  }

  // core, edge, halo per tint
  const DUST = [
    [230, 250, 255, 79, 186, 255, 0, 123, 255],
    [255, 255, 255, 213, 237, 255, 137, 200, 255],
    [255, 253, 251, 255, 229, 212, 255, 177, 139],
  ];
  // edge, halo per tint
  const ORB = [
    [213, 238, 255, 112, 185, 255],
    [248, 249, 255, 204, 223, 255],
    [255, 241, 231, 255, 185, 137],
  ];
  const BASE_COLORS = ["rgb(140,205,255)", "rgb(235,242,255)", "rgb(255,205,170)"];

  const dustSprites = DUST.map(([cr, cg, cb, er, eg, eb, hr, hg, hb]) => {
    const base = radialSprite(64, [
      [0, "#fff"],
      [0.15, `rgb(${cr},${cg},${cb})`],
      [0.24, rgba(er, eg, eb, 0.85)],
      [0.35, rgba(hr, hg, hb, 0.45)],
      [0.58, rgba(hr, hg, hb, 0.14)],
      [1, rgba(hr, hg, hb, 0)],
    ]);
    return [8, 16, 32, 64].map((size) => {
      const mip = doc.createElement("canvas");
      mip.width = mip.height = size;
      const g = mip.getContext("2d");
      if (g) {
        g.imageSmoothingQuality = "high";
        g.translate(size / 2, size / 2);
        g.scale(size / 2, size / 2);
        g.drawImage(base, -1, -1, 2, 2);
      }
      return mip;
    });
  });

  const orbSprites = ORB.map(([er, eg, eb, hr, hg, hb]) =>
    radialSprite(256, [
      [0, "#fff"],
      [0.15, "#fff"],
      [0.23, `rgb(${er},${eg},${eb})`],
      [0.36, rgba(hr, hg, hb, 0.78)],
      [0.52, rgba(hr, hg, hb, 0.34)],
      [0.72, rgba(er, eg, eb, 0.09)],
      [1, rgba(er, eg, eb, 0)],
    ])
  );

  // ---------- helpers ----------

  // Split text into inline-block tokens: one per CJK character, one per run of
  // Latin letters. Closing punctuation hugs the token before it and opening
  // punctuation the one after, so line breaks stay legal.
  function tokenize(el) {
    const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => (/^\s*$/.test(node.data) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    const texts = [];
    while (walker.nextNode()) texts.push(walker.currentNode);

    for (const node of texts) {
      const frag = doc.createDocumentFragment();
      let prev = null;
      let hold = null;
      for (const part of node.data.match(TOKEN_RE) || []) {
        if (/^\s+$/.test(part)) {
          frag.appendChild(doc.createTextNode(" "));
          prev = hold = null;
        } else if (part.length === 1 && CLOSE_PUNCT.includes(part) && prev) {
          prev.textContent += part;
        } else if (part.length === 1 && OPEN_PUNCT.includes(part)) {
          prev = hold = doc.createElement("span");
          prev.className = "rp-tk";
          prev.textContent = part;
          frag.appendChild(prev);
        } else if (hold) {
          hold.textContent += part;
          prev = hold;
          hold = null;
        } else {
          prev = doc.createElement("span");
          prev.className = "rp-tk";
          prev.textContent = part;
          frag.appendChild(prev);
        }
      }
      node.parentNode.replaceChild(frag, node);
    }
    if (/^H[1-6]$/.test(el.tagName)) {
      el.setAttribute("aria-label", el.textContent.replace(/\s+/g, " ").trim());
    }
  }

  // Layout position via the offsetParent chain: ignores transforms, so nodes
  // can be measured before their reveal transition has run. Elements inside the
  // fixed header come back in viewport coordinates.
  function box(el) {
    let x = 0;
    let y = 0;
    for (let n = el; n && n !== doc.body; n = n.offsetParent) {
      x += n.offsetLeft;
      y += n.offsetTop;
    }
    return { x, y, w: el.offsetWidth, h: el.offsetHeight };
  }

  // Exact step of x'' + (a + b)x' + ab·x = 0, offset capped at k.max.
  // Returns the remaining energy.
  function springNode(n, k) {
    const a = k.a;
    const b = k.b;
    const Ax = (n.vx + b * n.ox) / (b - a);
    const Ay = (n.vy + b * n.oy) / (b - a);
    const Bx = n.ox - Ax;
    const By = n.oy - Ay;
    const Aex = Ax * k.ea;
    const Aey = Ay * k.ea;
    const Bex = Bx * k.eb;
    const Bey = By * k.eb;
    let ox = Aex + Bex;
    let oy = Aey + Bey;
    const m = Math.sqrt(ox * ox + oy * oy);
    if (m > k.max) {
      ox *= k.max / m;
      oy *= k.max / m;
    }
    n.ox = ox;
    n.oy = oy;
    n.vx = -(a * Aex + b * Bex);
    n.vy = -(a * Aey + b * Bey);
    return Math.abs(ox) + Math.abs(oy) + Math.abs(n.vx) + Math.abs(n.vy);
  }

  function springAt(xs, ys, vxs, vys, i, k) {
    const a = k.a;
    const b = k.b;
    const Ax = (vxs[i] + b * xs[i]) / (b - a);
    const Ay = (vys[i] + b * ys[i]) / (b - a);
    const Bx = xs[i] - Ax;
    const By = ys[i] - Ay;
    const Aex = Ax * k.ea;
    const Aey = Ay * k.ea;
    const Bex = Bx * k.eb;
    const Bey = By * k.eb;
    let x = Aex + Bex;
    let y = Aey + Bey;
    const m = Math.sqrt(x * x + y * y);
    if (m > k.max) {
      x *= k.max / m;
      y *= k.max / m;
    }
    xs[i] = x;
    ys[i] = y;
    vxs[i] = -(a * Aex + b * Bex);
    vys[i] = -(a * Aey + b * Bey);
    return Math.abs(x) + Math.abs(y) + Math.abs(vxs[i]) + Math.abs(vys[i]);
  }

  function fit(c, host) {
    const w = Math.max(1, Math.round(host.w * host.dpr));
    const h = Math.max(1, Math.round(host.h * host.dpr));
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
  }

  // ---------- setup ----------

  function setup() {
    const live = finePointer.matches && !reducedMotion.matches;
    const nodes = [];
    const grads = [];
    const active = [];
    const hosts = [];
    const pulses = [];
    const hostByEl = new Map();
    const disposeFns = [];
    const ptr = { inside: false, cx: 0, cy: 0, x: 0, y: 0, dx: 0, dy: 0, sdx: 0, sdy: 0 };
    let raf = 0;
    let lastTime = 0;
    let scrollX = null;
    let scrollY = null;
    let resizeTimer = 0;

    const on = (target, type, fn, opt) => {
      target.addEventListener(type, fn, opt);
      disposeFns.push(() => target.removeEventListener(type, fn, opt));
    };

    // ----- content nodes -----
    if (live) {
      doc.querySelectorAll(TOKEN_SEL).forEach((el) => {
        if (!el.querySelector(".rp-tk")) tokenize(el);
        const ems = Array.from(el.querySelectorAll(GRAD_SEL));
        el.querySelectorAll(".rp-tk").forEach((tk) => {
          let gi = -1;
          for (const em of ems) {
            if (!em.contains(tk)) continue;
            gi = grads.findIndex((g) => g.em === em);
            if (gi < 0) {
              gi = grads.length;
              grads.push({ em, list: [] });
            }
            grads[gi].list.push(nodes.length);
            break;
          }
          nodes.push({ el: tk, k: KIND.token, grad: gi, fixed: false });
        });
      });

      doc.querySelectorAll(BLOCK_SEL).forEach((el) => {
        if (el.matches(TOKEN_SEL)) return;
        // outermost matching element wins
        if (el.parentElement && el.parentElement.closest(BLOCK_SEL)) return;
        nodes.push({ el, k: KIND.block, grad: -1, fixed: !!el.closest(".site-header") });
      });

      for (const n of nodes) {
        n.ox = n.oy = n.vx = n.vy = 0;
        n.hot = false;
        n.skip = false;
        n.bx = n.by = n.w = n.h = n.cx = n.cy = 0;
      }
    }

    // ----- section hosts (one canvas layer each, mounted when near the viewport) -----
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const host = hostByEl.get(entry.target);
          if (!host) continue;
          host.visible = entry.isIntersecting;
          if (host.visible) {
            mount(host);
            wake();
          } else {
            unmount(host);
          }
        }
      },
      { rootMargin: "360px 0px" }
    );

    main.querySelectorAll(":scope > section").forEach((el) => {
      const sky = el.classList.contains("sky-section");
      if (!live && !sky) return;
      el.classList.add("rp-host");
      const host = {
        el,
        sky,
        dark: sky || el.classList.contains("dark-section"),
        hero: el.classList.contains("home-hero"),
        left: 0,
        top: 0,
        w: 0,
        h: 0,
        dpr: 1,
        visible: false,
        mounted: false,
        hp: -1,
        dots: null,
        skyData: null,
        gridDirty: false,
      };
      hosts.push(host);
      hostByEl.set(el, host);
      io.observe(el);
    });

    root.classList.add("rp-on");

    function mount(host) {
      if (!host.layer) {
        const layer = doc.createElement("div");
        layer.className = "rp-layer" + (host.sky ? " rp-sky" : "");
        layer.setAttribute("aria-hidden", "true");
        host.c1 = doc.createElement("canvas");
        layer.appendChild(host.c1);
        if (host.sky) {
          host.c2 = doc.createElement("canvas");
          layer.appendChild(host.c2);
        }
        host.el.insertBefore(layer, host.el.firstChild);
        host.layer = layer;
        host.g1 = host.c1.getContext("2d");
        host.g2 = host.c2 ? host.c2.getContext("2d") : null;
      }
      const b = box(host.el);
      host.left = b.x;
      host.top = b.y;
      host.w = b.w;
      host.h = b.h;
      host.dpr = Math.min(window.devicePixelRatio || 1, live ? 1.75 : 2);
      fit(host.c1, host);
      if (host.c2) fit(host.c2, host);
      host.mounted = true;
      build(host);
    }

    function unmount(host) {
      if (!host.mounted) return;
      host.mounted = false;
      // Free the backing stores; everything is redrawn on the way back in.
      host.c1.width = 1;
      host.c1.height = 1;
      if (host.c2) {
        host.c2.width = 1;
        host.c2.height = 1;
      }
    }

    function build(host) {
      if (host.sky) {
        host.skyData = buildSky(host, host.skyData ? host.skyData.introAt : undefined);
        drawSkyBase(host);
        drawSky(host, performance.now() / 1000);
      } else {
        host.dots = buildDots(host);
        drawGrid(host);
      }
    }

    // ----- dot grid on plain sections -----
    function buildDots(host) {
      const S = host.w < 734 ? 22 : 26;
      const cols = Math.max(1, Math.ceil(host.w / S));
      const rows = Math.max(1, Math.ceil(host.h / S));
      const n = cols * rows;
      return {
        S,
        cols,
        rows,
        n,
        x0: (host.w - (cols - 1) * S) / 2,
        // rows line up with the document grid, so neighbouring sections match
        y0: S - (((host.top % S) + S) % S),
        ox: new Float32Array(n),
        oy: new Float32Array(n),
        vx: new Float32Array(n),
        vy: new Float32Array(n),
        on: new Uint8Array(n),
        act: [],
      };
    }

    function drawGrid(host) {
      const ctx = host.g1;
      const d = host.dots;
      if (!ctx || !d) return;
      ctx.setTransform(host.dpr, 0, 0, host.dpr, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, host.w, host.h);
      const rgb = host.dark ? "245,245,247" : "29,29,31";
      const rest = host.dark ? 0.2 : 0.13;
      ctx.fillStyle = `rgba(${rgb},${rest})`;
      ctx.beginPath();
      for (let row = 0, i = 0; row < d.rows; row++) {
        const y = d.y0 + row * d.S;
        for (let col = 0; col < d.cols; col++, i++) {
          if (d.on[i]) continue;
          const x = d.x0 + col * d.S;
          ctx.moveTo(x + 1, y);
          ctx.arc(x, y, 1, 0, TAU);
        }
      }
      ctx.fill();
      for (let q = 0; q < d.act.length; q++) {
        const i = d.act[q];
        const col = i % d.cols;
        const row = (i - col) / d.cols;
        const k = Math.min(1, hypot(d.ox[i], d.oy[i]) / KIND.dot.max);
        ctx.fillStyle = `rgba(${rgb},${rest + 0.55 * k})`;
        ctx.beginPath();
        ctx.arc(d.x0 + col * d.S + d.ox[i], d.y0 + row * d.S + d.oy[i], 1 + 1.3 * k, 0, TAU);
        ctx.fill();
      }
    }

    function stepGrid(host) {
      const d = host.dots;
      for (let q = d.act.length - 1; q >= 0; q--) {
        const i = d.act[q];
        if (springAt(d.ox, d.oy, d.vx, d.vy, i, KIND.dot) < 0.6) {
          d.ox[i] = d.oy[i] = d.vx[i] = d.vy[i] = 0;
          d.on[i] = 0;
          d.act[q] = d.act[d.act.length - 1];
          d.act.pop();
        }
      }
    }

    function wakeGrid(host, ax, ay) {
      const d = host.dots;
      const R = KIND.dot.r;
      const g = KIND.dot.gain;
      const px = ptr.x - host.left;
      const py = ptr.y - host.top;
      const c0 = Math.max(0, Math.floor((px - R - d.x0) / d.S));
      const c1 = Math.min(d.cols - 1, Math.ceil((px + R - d.x0) / d.S));
      const r0 = Math.max(0, Math.floor((py - R - d.y0) / d.S));
      const r1 = Math.min(d.rows - 1, Math.ceil((py + R - d.y0) / d.S));
      for (let row = r0; row <= r1; row++) {
        for (let col = c0; col <= c1; col++) {
          const i = row * d.cols + col;
          const dd = hypot(px - (d.x0 + col * d.S + d.ox[i]), py - (d.y0 + row * d.S + d.oy[i]));
          if (dd >= R) continue;
          const s = (1 - dd / R) ** 2;
          d.vx[i] += ax * g * s;
          d.vy[i] += ay * g * s;
          if (!d.on[i]) {
            d.on[i] = 1;
            d.act.push(i);
          }
        }
      }
    }

    // ----- night sky: stars on a wide ellipse rising from the lower corners
    // to an apex near the top, like a ring seen edge-on -----
    function buildSky(host, introAt) {
      const w = host.w;
      const h = host.h;
      const S = clamp(h / 1080, 0.62, 1.1);
      const cx = w / 2;
      const cy = h * 1.9;
      const A = Math.max(w * 0.62, 420);
      const B = Math.max(h * 1.6, 520);
      const thMax = Math.acos(clamp((cy - h * 1.06) / B, -1, 1));
      // amber near the apex, ice towards the horns
      const tintAt = (u) => {
        const r = rnd();
        if (u < 0.2) return r < 0.5 ? 2 : r < 0.78 ? 1 : 0;
        if (u < 0.55) return r < 0.42 ? 1 : r < 0.82 ? 0 : 2;
        return r < 0.78 ? 0 : 1;
      };
      const place = (k, i, th, off) => {
        const st = Math.sin(th);
        const ct = Math.cos(th);
        const mx = st / A;
        const my = -ct / B;
        const ml = hypot(mx, my) || 1;
        k.th[i] = th;
        k.st[i] = st;
        k.ct[i] = ct;
        k.nx[i] = mx / ml;
        k.ny[i] = my / ml;
        k.off[i] = off;
      };
      seed = 0x2f6e2b1;

      const nOrb = Math.round(clamp(w / 22, 30, 76));
      const nDust = Math.round(clamp((w * h) / (live ? 1600 : 2200), 240, 1000));
      const n = nOrb + nDust;
      const f = () => new Float32Array(n);
      const k = {
        cx,
        cy,
        A,
        B,
        n,
        nOrb,
        introAt: introAt === undefined ? (live ? performance.now() / 1000 : null) : introAt,
        th: f(),
        st: f(),
        ct: f(),
        nx: f(),
        ny: f(),
        off: f(),
        px: f(),
        py: f(),
        r0: f(),
        a0: f(),
        ph: f(),
        life: f(),
        delay: f(),
        ox: f(),
        oy: f(),
        vx: f(),
        vy: f(),
        tint: new Uint8Array(n),
        orb: new Uint8Array(n),
        on: new Uint8Array(n),
        act: [],
      };
      const band = (th) => S * (9 + 112 * Math.pow(Math.abs(th) / thMax, 2.2));

      let i = 0;
      for (; i < nOrb; i++) {
        const th = (((i + rnd() * 0.9) / nOrb) * 2 - 1) * thMax * 0.96;
        place(k, i, th, gauss() * band(th) * 1.25);
        k.r0[i] = S * (5 + 15 * Math.pow(rnd(), 1.5));
        k.a0[i] = 0.82 + 0.18 * rnd();
        k.ph[i] = rnd() * TAU;
        k.life[i] = 5 + 6 * rnd();
        k.delay[i] = rnd() * 0.4;
        k.tint[i] = tintAt(Math.abs(th) / thMax);
        k.orb[i] = 1;
      }
      for (; i < n; i++) {
        const th = (rnd() * 2 - 1) * thMax;
        const core = rnd() < 0.72;
        place(k, i, th, gauss() * band(th) * (core ? 1 : 3.1));
        k.r0[i] = S * (1.1 + 1.7 * Math.pow(rnd(), 3)) * (core ? 1 : 0.8);
        k.a0[i] = (0.42 + 0.58 * rnd()) * (core ? 1 : 0.6);
        k.ph[i] = rnd();
        k.life[i] = 9 + 16 * rnd();
        k.delay[i] = rnd() * 0.5;
        k.tint[i] = tintAt(Math.abs(th) / thMax);
      }

      // far dust, drawn once
      const nb = Math.round(clamp((w * h) / 430, 1200, 4200));
      k.nb = nb;
      k.bx = new Float32Array(nb);
      k.by = new Float32Array(nb);
      k.br = new Float32Array(nb);
      k.ba = new Float32Array(nb);
      k.btint = new Uint8Array(nb);
      for (let j = 0; j < nb; j++) {
        const th = (rnd() * 2 - 1) * thMax;
        const st = Math.sin(th);
        const ct = Math.cos(th);
        const mx = st / A;
        const my = -ct / B;
        const ml = hypot(mx, my) || 1;
        const off = gauss() * band(th) * 2.4;
        k.bx[j] = cx + A * st + (mx / ml) * off;
        k.by[j] = cy - B * ct + (my / ml) * off;
        k.br[j] = S * (0.35 + 0.55 * rnd());
        k.ba[j] = 0.1 + 0.3 * rnd();
        k.btint[j] = tintAt(Math.abs(th) / thMax);
      }
      return k;
    }

    function drawSkyBase(host) {
      const ctx = host.g1;
      const k = host.skyData;
      if (!ctx || !k) return;
      ctx.setTransform(host.dpr, 0, 0, host.dpr, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, host.w, host.h);
      ctx.globalCompositeOperation = "lighter";
      for (let j = 0; j < k.nb; j++) {
        ctx.globalAlpha = k.ba[j];
        ctx.fillStyle = BASE_COLORS[k.btint[j]];
        ctx.beginPath();
        ctx.arc(k.bx[j], k.by[j], k.br[j], 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    function drawSky(host, time) {
      const ctx = host.g2;
      const k = host.skyData;
      if (!ctx || !k) return;
      const K = KIND.star;
      const intro = k.introAt === null ? 1 : smooth(0, 1, (time - k.introAt) / 1.7);
      if (intro >= 1) k.introAt = null;
      const spread = 1 + 2.6 * (1 - intro);

      ctx.setTransform(host.dpr, 0, 0, host.dpr, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, host.w, host.h);
      ctx.globalCompositeOperation = "lighter";

      for (let q = k.act.length - 1; q >= 0; q--) {
        const i = k.act[q];
        if (springAt(k.ox, k.oy, k.vx, k.vy, i, K) < 0.6) {
          k.ox[i] = k.oy[i] = k.vx[i] = k.vy[i] = 0;
          k.on[i] = 0;
          k.act[q] = k.act[k.act.length - 1];
          k.act.pop();
        }
      }

      for (let i = 0; i < k.n; i++) {
        const off = k.off[i] * spread;
        const x = k.cx + k.A * k.st[i] + k.nx[i] * off + k.ox[i];
        const y = k.cy - k.B * k.ct[i] + k.ny[i] * off + k.oy[i];
        k.px[i] = x;
        k.py[i] = y;
        let alpha;
        let r;
        if (k.orb[i]) {
          alpha = k.a0[i] * (0.86 + 0.14 * Math.sin(time * 1.3 + k.ph[i]));
          r = k.r0[i];
        } else {
          const cycle = (time / k.life[i] + k.ph[i]) % 1;
          const f = smooth(0, 0.07, cycle) * (1 - smooth(0.16, 0.62, cycle));
          alpha = k.a0[i] * (0.4 + 0.6 * f);
          r = k.r0[i] * (0.72 + 0.5 * f);
        }
        ctx.globalAlpha = alpha * smooth(k.delay[i], k.delay[i] + 0.6, intro);
        if (k.orb[i]) {
          ctx.drawImage(orbSprites[k.tint[i]], x - r, y - r, r * 2, r * 2);
        } else {
          const d = r * 2;
          const mip = d < 6 ? 0 : d < 12 ? 1 : d < 24 ? 2 : 3;
          ctx.drawImage(dustSprites[k.tint[i]][mip], x - r, y - r, d, d);
        }
      }
      ctx.globalAlpha = 1;
    }

    function wakeSky(host, ax, ay) {
      const k = host.skyData;
      const R = KIND.star.r;
      const g = KIND.star.gain;
      const px = ptr.x - host.left;
      const py = ptr.y - host.top;
      for (let i = 0; i < k.n; i++) {
        const dd = hypot(px - k.px[i], py - k.py[i]);
        if (dd >= R) continue;
        const s = (1 - dd / R) ** 2;
        k.vx[i] += ax * g * s;
        k.vy[i] += ay * g * s;
        if (!k.on[i]) {
          k.on[i] = 1;
          k.act.push(i);
        }
      }
    }

    // ----- click ripple: an outward ring travelling through the field -----
    function applyPulse(p, r0, r1) {
      const reach = 46;
      for (const n of nodes) {
        if (n.fixed || n.skip) continue;
        const dx = n.cx - p.x;
        const dy = n.cy - p.y;
        const d = hypot(dx, dy);
        if (d <= r0 || d > r1 || d > p.R || d < 1) continue;
        const v = reach * n.k.gain * (1 - d / p.R) ** 2 * 1.1;
        n.vx += (dx / d) * v;
        n.vy += (dy / d) * v;
        if (!n.hot) {
          n.hot = true;
          active.push(n);
        }
      }
      for (const host of hosts) {
        if (!host.mounted) continue;
        const d = host.dots;
        const k = host.skyData;
        if (!d && !k) continue;
        const xs = d ? d.ox : k.ox;
        const ys = d ? d.oy : k.oy;
        const vxs = d ? d.vx : k.vx;
        const vys = d ? d.vy : k.vy;
        const flags = d ? d.on : k.on;
        const list = d ? d.act : k.act;
        const count = d ? d.n : k.n;
        for (let i = 0; i < count; i++) {
          const dx = host.left + (d ? d.x0 + (i % d.cols) * d.S : k.px[i]) + xs[i] - p.x;
          const dy = host.top + (d ? d.y0 + Math.floor(i / d.cols) * d.S : k.py[i]) + ys[i] - p.y;
          const dd = hypot(dx, dy);
          if (dd <= r0 || dd > r1 || dd > p.R || dd < 1) continue;
          const v = reach * (d ? KIND.dot.gain : KIND.star.gain) * (1 - dd / p.R) ** 2;
          vxs[i] += (dx / dd) * v;
          vys[i] += (dy / dd) * v;
          if (!flags[i]) {
            flags[i] = 1;
            list.push(i);
          }
        }
      }
    }

    // ----- measurement -----
    function remeasure() {
      for (const host of hosts) {
        const b = box(host.el);
        host.left = b.x;
        host.top = b.y;
        if (host.mounted && (b.w !== host.w || b.h !== host.h)) {
          host.w = b.w;
          host.h = b.h;
          fit(host.c1, host);
          if (host.c2) fit(host.c2, host);
          build(host);
        }
      }
      for (const n of nodes) {
        const b = box(n.el);
        n.bx = b.x;
        n.by = b.y;
        n.w = b.w;
        n.h = b.h;
        n.cx = b.x + b.w / 2;
        n.cy = b.y + b.h / 2;
        n.skip = !(b.w && b.h);
      }
      // each token of a gradient heading carries its slice of the gradient
      for (const g of grads) {
        let x0 = Infinity;
        let y0 = Infinity;
        let x1 = -Infinity;
        let y1 = -Infinity;
        // g.list holds indexes into nodes
        for (const idx of g.list) {
          const n = nodes[idx];
          if (n.skip) continue;
          x0 = Math.min(x0, n.bx);
          y0 = Math.min(y0, n.by);
          x1 = Math.max(x1, n.bx + n.w);
          y1 = Math.max(y1, n.by + n.h);
        }
        const ok = isFinite(x0) && x1 > x0 && y1 > y0;
        g.em.classList.toggle("rp-split", ok);
        for (const idx of g.list) {
          const n = nodes[idx];
          n.el.classList.toggle("rp-gd", ok);
          if (!ok) continue;
          n.el.style.setProperty("--gw", x1 - x0 + "px");
          n.el.style.setProperty("--gh", y1 - y0 + "px");
          n.el.style.setProperty("--gx", x0 - n.bx + "px");
          n.el.style.setProperty("--gy", y0 - n.by + "px");
        }
      }
    }

    // ----- frame loop -----
    function frame(now) {
      raf = 0;
      const dt = lastTime ? clamp((now - lastTime) / 1000, 0.001, 0.05) : 1 / 60;
      lastTime = now;
      const time = now / 1000;
      for (const key in KIND) {
        const k = KIND[key];
        k.ea = Math.exp(-k.a * dt);
        k.eb = Math.exp(-k.b * dt);
      }

      const sx = window.scrollX;
      const sy = window.scrollY;
      if (scrollX === null) scrollX = sx;
      if (scrollY === null) scrollY = sy;
      ptr.x = ptr.cx + sx;
      ptr.y = ptr.cy + sy;

      // Scrolling moves content past a resting pointer: treat it as relative motion.
      if (ptr.inside) {
        const ddx = (sx - scrollX) * 0.5;
        const ddy = (sy - scrollY) * 0.5;
        ptr.dx += ddx;
        ptr.dy += ddy;
        ptr.sdx += ddx;
        ptr.sdy += ddy;
      }
      scrollX = sx;
      scrollY = sy;

      for (const host of hosts) {
        if (host.hero && host.visible) {
          const hp = clamp(sy / (host.h * 0.72), 0, 1);
          if (Math.abs(hp - host.hp) > 0.003) {
            host.hp = hp;
            host.el.style.setProperty("--hp", hp.toFixed(3));
          }
        }
      }

      // wake: nodes within reach are pushed along the pointer's travel
      let ax = ptr.dx;
      let ay = ptr.dy;
      ptr.dx = ptr.dy = 0;
      const sdx = ptr.sdx;
      const sdy = ptr.sdy;
      ptr.sdx = ptr.sdy = 0;
      const mag = hypot(ax, ay);
      if (ptr.inside && mag > 0.2) {
        const cap = Math.min(mag, 90) / mag;
        ax *= cap;
        ay *= cap;
        const fx = ax - sdx * cap;
        const fy = ay - sdy * cap;
        for (const n of nodes) {
          if (n.skip) continue;
          let px = ptr.x;
          let py = ptr.y;
          let ux = ax;
          let uy = ay;
          if (n.fixed) {
            px = ptr.cx;
            py = ptr.cy;
            ux = fx;
            uy = fy;
          }
          if (!ux && !uy) continue;
          const k = n.k;
          const qx = clamp(px, n.bx, n.bx + n.w);
          const qy = clamp(py, n.by, n.by + n.h);
          const d = hypot(px - qx, py - qy);
          if (d >= k.r) continue;
          const s = (1 - d / k.r) ** 2;
          n.vx += ux * k.gain * s;
          n.vy += uy * k.gain * s;
          if (!n.hot) {
            n.hot = true;
            active.push(n);
          }
        }
        for (const host of hosts) {
          if (!host.mounted) continue;
          if (host.skyData) wakeSky(host, ax, ay);
          else if (host.dots) wakeGrid(host, ax, ay);
        }
      }

      for (let q = pulses.length - 1; q >= 0; q--) {
        const p = pulses[q];
        const r0 = p.r;
        p.r += 1500 * dt;
        applyPulse(p, r0, p.r);
        if (p.r >= p.R) pulses.splice(q, 1);
      }

      for (let q = active.length - 1; q >= 0; q--) {
        const n = active[q];
        if (springNode(n, n.k) < 0.6) {
          n.ox = n.oy = n.vx = n.vy = 0;
          n.hot = false;
          n.el.style.transform = "";
          active[q] = active[active.length - 1];
          active.pop();
          continue;
        }
        n.el.style.transform = "translate3d(" + n.ox.toFixed(2) + "px," + n.oy.toFixed(2) + "px,0)";
      }

      let busy = active.length > 0 || pulses.length > 0;
      for (const host of hosts) {
        if (!host.mounted) continue;
        if (host.dots) {
          if (host.dots.act.length || host.gridDirty) {
            stepGrid(host);
            drawGrid(host);
            host.gridDirty = host.dots.act.length > 0;
          }
          if (host.dots.act.length) busy = true;
        } else if (host.skyData) {
          drawSky(host, time);
          busy = true;
        }
      }

      if (busy) raf = requestAnimationFrame(frame);
    }

    function wake() {
      if (live && !raf) raf = requestAnimationFrame(frame);
    }

    // ----- events -----
    if (live) {
      on(
        doc,
        "pointermove",
        (e) => {
          if (e.pointerType && e.pointerType !== "mouse" && e.pointerType !== "pen") return;
          if (ptr.inside) {
            ptr.dx += e.clientX - ptr.cx;
            ptr.dy += e.clientY - ptr.cy;
          }
          ptr.cx = e.clientX;
          ptr.cy = e.clientY;
          ptr.inside = true;
          wake();
        },
        { passive: true }
      );
      on(doc, "mouseout", (e) => {
        if (!e.relatedTarget) ptr.inside = false;
      });
      on(window, "blur", () => {
        ptr.inside = false;
      });
      on(
        doc,
        "pointerdown",
        (e) => {
          if (e.button !== 0) return;
          pulses.push({ x: e.clientX + window.scrollX, y: e.clientY + window.scrollY, r: 0, R: 520 });
          wake();
        },
        { passive: true }
      );
      on(window, "scroll", wake, { passive: true });
      on(window, "resize", () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(remeasure, 160);
      });
      if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(remeasure).catch(() => {});
    }

    remeasure();

    return () => {
      clearTimeout(resizeTimer);
      cancelAnimationFrame(raf);
      io.disconnect();
      disposeFns.forEach((fn) => fn());
      for (const n of nodes) n.el.style.transform = "";
      for (const host of hosts) {
        host.el.classList.remove("rp-host");
        if (host.layer) host.layer.remove();
        host.el.style.removeProperty("--hp");
      }
      root.classList.remove("rp-on");
    };
  }

  let dispose = null;
  const start = () => {
    if (!dispose) dispose = setup();
  };
  const restart = () => {
    if (dispose) {
      dispose();
      dispose = null;
    }
    start();
  };
  reducedMotion.addEventListener?.("change", restart);
  finePointer.addEventListener?.("change", restart);
  start();
})();
