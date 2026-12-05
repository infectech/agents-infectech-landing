/*
 * Chrome bar: turns a scrolling text strip into a moving 3D chrome bar with engraved lettering.
 * Plain WebGL2, no libraries. Drop in with <script src="chrome-bar.js" defer></script>.
 * It upgrades every .marquee on the page and keeps the original strip if WebGL2 is unavailable.
 *
 * Options, as data- attributes on the strip:
 *   data-tone="chrome" | "cobalt"   data-speed="55" (pixels a second)   data-height="112"
 */
(function () {
  "use strict";

  var ATLAS_W = 2048, PAD = 24, CHUNK = ATLAS_W - PAD * 2;

  var BAR_VS = `#version 300 es
  layout(location=0) in float a_s;
  layout(location=1) in vec4 a_profile;   // y, z, normal y, normal z
  layout(location=2) in vec2 a_face;      // 0..1 down the front face, front flag
  uniform vec2 u_view;                    // half width, half height in css pixels
  uniform float u_half, u_bow, u_roll, u_dist;
  out vec3 v_pos, v_normal, v_tangent;
  out vec2 v_face;
  out float v_x;
  vec3 roll(vec3 p) {
    float c = cos(u_roll), s = sin(u_roll);
    return vec3(p.x, p.y * c - p.z * s, p.y * s + p.z * c);
  }
  void main() {
    float x = a_s * u_half;
    float k = x / u_view.x;
    float bend = -u_bow * k * k;
    vec3 T = normalize(vec3(1.0, 0.0, -2.0 * u_bow * k / u_view.x));
    vec3 Z = vec3(-T.z, 0.0, T.x);
    vec3 P = vec3(x, 0.0, bend) + vec3(0.0, a_profile.x, 0.0) + Z * a_profile.y;
    vec3 N = vec3(0.0, a_profile.z, 0.0) + Z * a_profile.w;
    P = roll(P);
    v_pos = P; v_normal = roll(N); v_tangent = roll(T);
    v_face = a_face; v_x = x;
    float w = u_dist - P.z;
    gl_Position = vec4(P.x * u_dist / u_view.x, P.y * u_dist / u_view.y, -P.z / u_dist * 2.0 * w, w);
  }`;

  var BAR_FS = `#version 300 es
  precision highp float;
  in vec3 v_pos, v_normal, v_tangent;
  in vec2 v_face;
  in float v_x;
  uniform sampler2D u_engrave;
  uniform vec2 u_view;
  uniform float u_dist, u_scroll, u_time, u_tpp, u_length, u_rowH, u_atlasH, u_faceH, u_glint, u_tone;
  out vec4 o;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  float band(float e, float lo, float hi, float soft) {
    return smoothstep(lo - soft, lo + soft, e) * (1.0 - smoothstep(hi - soft, hi + soft, e));
  }
  // A black-and-white photo studio, seen in the mirror. e: elevation in radians, a: sideways position.
  float studio(float e, float a) {
    float wob = 0.036 * sin(a * 3.3 + 0.7) + 0.015 * sin(a * 9.1 - 1.3);
    e += wob;
    float l = 0.66;
    l = mix(l, 0.90, smoothstep(-0.34, 0.30, e));
    l += 0.17 * band(e, 0.34, 0.43, 0.030);
    l -= 0.62 * band(e, 0.54, 0.70, 0.045);
    l = mix(l, 1.02, smoothstep(0.74, 0.86, e));
    l -= 0.16 * smoothstep(1.15, 1.5, e);
    float floorMix = 1.0 - smoothstep(-0.60, -0.54, e);
    float ground = 0.07 + 0.13 * smoothstep(-0.68, -0.95, e) + 0.66 * band(e, -1.16, -0.92, 0.07);
    l = mix(l, ground, floorMix);
    // soft boxes standing round the room
    float box = exp(-pow((a + 0.72) / 0.16, 2.0)) + 0.8 * exp(-pow((a - 0.20) / 0.07, 2.0))
              + 0.9 * exp(-pow((a - 0.86) / 0.24, 2.0));
    float gap = exp(-pow((a + 0.28) / 0.13, 2.0)) + exp(-pow((a - 0.50) / 0.09, 2.0));
    l += box * 0.15 - gap * 0.13 * (1.0 - floorMix * 0.7);
    return l;
  }
  vec3 tint(float l) {
    l = clamp(l, 0.0, 1.25);
    vec3 silver = vec3(l) * vec3(0.965, 0.975, 0.995);
    vec3 c = mix(vec3(0.018, 0.045, 0.20), vec3(0.055, 0.16, 0.66), smoothstep(0.0, 0.40, l));
    c = mix(c, vec3(0.36, 0.46, 0.93), smoothstep(0.36, 0.68, l));
    c = mix(c, vec3(0.804, 0.733, 0.945), smoothstep(0.66, 0.90, l));
    c = mix(c, vec3(0.975, 0.965, 1.0), smoothstep(0.88, 1.12, l));
    return mix(silver, c, u_tone);
  }

  void main() {
    vec3 N = normalize(v_normal);
    vec3 T = normalize(v_tangent);
    vec3 B = normalize(cross(N, T));
    vec3 V = normalize(vec3(0.0, 0.0, u_dist) - v_pos);

    // position along the endless engraving, in atlas texels
    float along = (v_x + u_scroll) * u_tpp;
    float down = clamp(v_face.x, 0.0, 1.0) * u_faceH * u_tpp;
    float wrapped = mod(along, u_length);
    float row = floor(wrapped / ${CHUNK}.0);
    vec2 uv = vec2((wrapped - row * ${CHUNK}.0 + ${PAD}.0) / ${ATLAS_W}.0, (row * u_rowH + down) / u_atlasH);
    vec2 dx = vec2(dFdx(along) / ${ATLAS_W}.0, dFdx(down) / u_atlasH);
    vec2 dy = vec2(dFdy(along) / ${ATLAS_W}.0, dFdy(down) / u_atlasH);
    float front = step(0.5, v_face.y);
    vec4 g = textureGrad(u_engrave, uv, dx, dy);
    vec4 above = textureGrad(u_engrave, uv - vec2(0.0, 1.5 * u_tpp / u_atlasH), dx, dy);
    vec2 slope = (g.rg * 255.0 - 128.0) / 127.0 * 2.0 * front;
    float inside = g.b * front;
    float depth = g.a * front;

    vec3 n = normalize(T * slope.x + B * slope.y + N);
    vec3 R = reflect(-V, n);
    float e = asin(clamp(R.y, -1.0, 1.0));
    // brushing that travels with the metal
    float grain = noise(vec2(along * 0.0022, v_face.x * 150.0)) - 0.5;
    e += (grain * 0.040 + (noise(vec2(along * 0.012, v_face.x * 420.0)) - 0.5) * 0.020) * front;
    float a = R.x * 0.9 + v_x / u_view.x * 0.92;
    float l = studio(e, a);
    l += 0.34 * exp(-pow((a - u_glint) / 0.055, 2.0)) * (0.35 + 0.65 * smoothstep(-0.4, 0.2, e));
    l += grain * 0.028;
    // a darker rim keeps the bar's outline against a white page
    float rim = 1.0 - smoothstep(0.05, 0.42, dot(N, V));
    l -= rim * 0.34;

    // the cut: blackened floor, walls that still catch the light, a bright lip under each stroke
    float wallUp = clamp(slope.y, 0.0, 1.2);
    float cut = 0.030 + 0.085 * l + 0.24 * wallUp * wallUp;
    l = mix(l, cut, inside * (0.80 + 0.20 * smoothstep(0.0, 0.5, depth)));
    l += 0.24 * above.b * (1.0 - g.b) * front;
    l -= 0.10 * textureGrad(u_engrave, uv + vec2(0.0, 1.2 * u_tpp / u_atlasH), dx, dy).b * (1.0 - g.b) * front;

    vec3 c = tint(l) + (hash(gl_FragCoord.xy) - 0.5) / 255.0;
    o = vec4(c, 1.0);
  }`;

  var SHADE_VS = `#version 300 es
  void main() {
    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
  }`;
  var SHADE_FS = `#version 300 es
  precision highp float;
  uniform vec2 u_size;
  uniform float u_bar, u_bow, u_dist, u_dpr, u_tone;
  out vec4 o;
  void main() {
    vec2 p = gl_FragCoord.xy / u_dpr - u_size * 0.5;
    float k = p.x / (u_size.x * 0.5);
    float s = u_dist / (u_dist + u_bow * k * k);
    float d = p.y + u_bar * 0.5 * s + 7.0;
    float alpha = 0.15 * exp(-pow(d / (7.0 * s), 2.0)) + 0.07 * exp(-pow((d + 5.0) / 15.0, 2.0));
    vec3 c = mix(vec3(0.04, 0.04, 0.06), vec3(0.05, 0.11, 0.42), u_tone);
    o = vec4(c * alpha, alpha);
  }`;

  function program(gl, vs, fs) {
    var p = gl.createProgram();
    [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(function (pair) {
      var s = gl.createShader(pair[0]);
      gl.shaderSource(s, pair[1]);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    });
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    var uniforms = {};
    var n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (var i = 0; i < n; i++) {
      var name = gl.getActiveUniform(p, i).name;
      uniforms[name] = gl.getUniformLocation(p, name);
    }
    return { id: p, u: uniforms };
  }

  /* Cross-section of the bar, walked from the back of the top face round the front to the bottom. */
  function profile(height) {
    var half = height / 2, radius = height * 0.17, depth = height * 0.2;
    var flat = half - radius, crown = 0.44;          // front face tips this far up and down
    var pts = [], i, n;
    function push(y, z, angle, face, front) { pts.push([y, z, Math.sin(angle), Math.cos(angle), face, front]); }
    // z of the crowned front face
    function faceZ(y) { return depth + (flat / crown) * Math.log(Math.cos(crown * y / flat)); }
    var edgeZ = faceZ(flat);
    var cy = flat, cz = edgeZ - radius * Math.cos(crown);
    cy = flat - 0;
    var topY = cy + radius * (1 - Math.sin(crown));
    var scale = half / topY;                          // keep the outer height exact
    push(topY * scale, cz - depth * 1.6, Math.PI / 2, 0, 0);
    for (i = 0, n = 14; i <= n; i++) {
      var q = Math.PI / 2 + (crown - Math.PI / 2) * (i / n);
      push((cy + radius * (Math.sin(q) - Math.sin(crown))) * scale, cz + radius * Math.cos(q), q, 0, 0);
    }
    for (i = 0, n = 40; i <= n; i++) {
      var y = flat - 2 * flat * (i / n);
      push(y * scale, faceZ(y), crown * y / flat, i / n, 1);
    }
    for (i = 0, n = 14; i <= n; i++) {
      var r = -crown + (-Math.PI / 2 + crown) * (i / n);
      push((-cy + radius * (Math.sin(r) + Math.sin(crown))) * scale, cz + radius * Math.cos(r), r, 1, 0);
    }
    push(-topY * scale, cz - depth * 1.6, -Math.PI / 2, 1, 0);
    return { points: pts, faceHeight: 2 * flat * scale };
  }

  /* Squared distance transform of one line (Felzenszwalb and Huttenlocher). */
  function edt1(f, n, d, v, z) {
    var k = 0;
    v[0] = 0; z[0] = -1e20; z[1] = 1e20;
    for (var q = 1; q < n; q++) {
      var s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s; z[k + 1] = 1e20;
    }
    k = 0;
    for (var p = 0; p < n; p++) {
      while (z[k + 1] < p) k++;
      d[p] = (p - v[k]) * (p - v[k]) + f[v[k]];
    }
  }

  /* From a white-on-black drawing, make the V-shaped cut: slopes, coverage and depth. */
  function carve(alpha, w, h, maxDepth) {
    var size = Math.max(w, h);
    var f = new Float64Array(size), d = new Float64Array(size), v = new Int32Array(size), z = new Float64Array(size + 1);
    var grid = new Float64Array(w * h), x, y, i;
    for (i = 0; i < w * h; i++) grid[i] = alpha[i] > 127 ? 1e12 : 0;
    for (x = 0; x < w; x++) {
      for (y = 0; y < h; y++) f[y] = grid[y * w + x];
      edt1(f, h, d, v, z);
      for (y = 0; y < h; y++) grid[y * w + x] = d[y];
    }
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) f[x] = grid[y * w + x];
      edt1(f, w, d, v, z);
      for (x = 0; x < w; x++) grid[y * w + x] = d[x];
    }
    var cut = new Float32Array(w * h), soft = new Float32Array(w * h);
    for (i = 0; i < w * h; i++) {
      var dist = alpha[i] > 127 ? Math.sqrt(grid[i]) - 0.5 : 0;
      cut[i] = Math.min(Math.max(dist, alpha[i] / 255 * 0.5), maxDepth);
    }
    for (y = 1; y < h - 1; y++) for (x = 1; x < w - 1; x++) {
      i = y * w + x;
      soft[i] = (cut[i] * 4 + (cut[i - 1] + cut[i + 1] + cut[i - w] + cut[i + w]) * 2
        + cut[i - w - 1] + cut[i - w + 1] + cut[i + w - 1] + cut[i + w + 1]) / 16;
    }
    var out = new Uint8Array(w * h * 4);
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      i = y * w + x;
      var l = soft[x > 0 ? i - 1 : i], r = soft[x < w - 1 ? i + 1 : i];
      var u = soft[y > 0 ? i - w : i], b = soft[y < h - 1 ? i + w : i];
      var sx = (r - l) * 0.62, sy = -(b - u) * 0.62;   // sy: positive where the surface faces up
      out[i * 4] = Math.max(0, Math.min(255, Math.round(128 + sx * 63.5)));
      out[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(128 + sy * 63.5)));
      out[i * 4 + 2] = alpha[i];
      out[i * 4 + 3] = Math.round(soft[i] / maxDepth * 255);
    }
    return out;
  }

  /* The astrolabe mark that separates the names. */
  function sphere(ctx, x, y, size) {
    var k = size / 24;
    ctx.save();
    ctx.translate(x, y); ctx.scale(k, k);
    ctx.lineWidth = 1.15;
    function ring(rx, ry, turn) { ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, turn, 0, Math.PI * 2); ctx.stroke(); }
    ring(9.5, 9.5, 0); ring(9.5, 3.2, 0); ring(9.5, 3.2, -28 * Math.PI / 180); ring(3.4, 9.5, 0);
    ctx.beginPath(); ctx.arc(0, 0, 1.9, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  /* Lay the whole sentence out once, then fold it into rows of an atlas. */
  function engraving(items, family, barHeight, faceHeight, tpp) {
    var px = barHeight * 0.305 * tpp, track = px * 0.18, gap = px * 1.35, mark = px * 1.08;
    var font = "500 " + px + "px " + family;
    var probe = document.createElement("canvas").getContext("2d");
    probe.font = font;
    var words = items.map(function (t) { return t.toUpperCase(); });
    var widths = words.map(function (t) {
      return Array.from(t).reduce(function (sum, ch) { return sum + probe.measureText(ch).width + track; }, -track);
    });
    var length = Math.ceil(widths.reduce(function (s, w) { return s + w + gap * 2 + mark; }, 0));
    var rowH = Math.ceil(faceHeight * tpp) + 8;
    var rows = Math.ceil(length / CHUNK);

    var canvas = document.createElement("canvas");
    canvas.width = ATLAS_W; canvas.height = rows * rowH;
    var ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#000"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    var face = faceHeight * tpp;
    for (var row = 0; row < rows; row++) {
      ctx.save();
      ctx.beginPath(); ctx.rect(0, row * rowH, ATLAS_W, rowH); ctx.clip();
      ctx.fillStyle = ctx.strokeStyle = "#fff";
      // pinstripes ruled along both edges of the face
      ctx.fillRect(0, row * rowH + face * 0.105, ATLAS_W, 1.5 * tpp);
      ctx.fillRect(0, row * rowH + face * 0.895 - 1.5 * tpp, ATLAS_W, 1.5 * tpp);
      ctx.font = font; ctx.textBaseline = "alphabetic";
      ctx.lineWidth = px * 0.030; ctx.lineJoin = "round";
      var cap = probe.measureText("H").actualBoundingBoxAscent || px * 0.72;
      var mid = row * rowH + face / 2;
      for (var lap = -1; lap <= 1; lap++) {
        var x = PAD - row * CHUNK + lap * length;
        for (var i = 0; i < words.length; i++) {
          x += gap * 0.5;
          if (x + widths[i] > -px && x < ATLAS_W + px) {
            var cx = x;
            Array.from(words[i]).forEach(function (ch) {
              ctx.fillText(ch, cx, mid + cap / 2);
              ctx.strokeText(ch, cx, mid + cap / 2);
              cx += probe.measureText(ch).width + track;
            });
          }
          x += widths[i] + gap;
          if (x + mark > -mark && x - mark < ATLAS_W) sphere(ctx, x + mark / 2, mid, mark);
          x += mark + gap * 0.5;
        }
      }
      ctx.restore();
    }
    var rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    var alpha = new Uint8Array(canvas.width * canvas.height);
    for (var j = 0; j < alpha.length; j++) alpha[j] = rgba[j * 4];
    return { data: carve(alpha, canvas.width, canvas.height, 1.35 * tpp), w: canvas.width, h: canvas.height,
             rowH: rowH, length: length };
  }

  function mount(host, options) {
    var opts = options || {};
    var list = host.querySelector("ul");
    var items = opts.items || (list ? Array.from(list.children).map(function (li) { return li.textContent.trim(); }) : []);
    items = items.filter(Boolean);
    if (!items.length) return null;

    var canvas = document.createElement("canvas");
    canvas.className = "chrome-bar__canvas";
    canvas.setAttribute("aria-hidden", "true");
    var gl = canvas.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: true,
                                          preserveDrawingBuffer: !!opts.still });
    if (!gl) return null;

    var bar, shade;
    try {
      bar = program(gl, BAR_VS, BAR_FS);
      shade = program(gl, SHADE_VS, SHADE_FS);
    } catch (err) {
      console.warn("chrome bar: keeping the flat strip.", err);
      return null;
    }

    var speed = Number(opts.speed || host.dataset.speed || 55);
    var tone = (opts.tone || host.dataset.tone) === "cobalt" ? 1 : 0;
    var fixedHeight = Number(opts.height || host.dataset.height || 0);
    var still = matchMedia("(prefers-reduced-motion: reduce)").matches || !!opts.still;
    var sample = list && list.firstElementChild;
    var family = opts.fontFamily || (sample ? getComputedStyle(sample).fontFamily : "ui-monospace, monospace");

    host.appendChild(canvas);
    host.classList.add("is-chrome");

    var vao = gl.createVertexArray(), vbo = gl.createBuffer(), ibo = gl.createBuffer(), empty = gl.createVertexArray();
    var texture = gl.createTexture();
    var SEG = 120;
    var state = { w: 0, h: 0, dpr: 1, barH: 0, half: 0, count: 0, tpp: 3, atlas: null, built: "" };

    function geometry() {
      var prof = profile(state.barH), P = prof.points, n = P.length;
      var data = new Float32Array((SEG + 1) * n * 7), at = 0, i, j;
      for (i = 0; i <= SEG; i++) for (j = 0; j < n; j++) {
        data.set([i / SEG * 2 - 1, P[j][0], P[j][1], P[j][2], P[j][3], P[j][4], P[j][5]], at);
        at += 7;
      }
      var index = new Uint16Array(SEG * (n - 1) * 6);
      at = 0;
      for (i = 0; i < SEG; i++) for (j = 0; j < n - 1; j++) {
        var a = i * n + j, b = a + n;
        index.set([a, a + 1, b, b, a + 1, b + 1], at);
        at += 6;
      }
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
      [[0, 1, 0], [1, 4, 4], [2, 2, 20]].forEach(function (l) {
        gl.enableVertexAttribArray(l[0]);
        gl.vertexAttribPointer(l[0], l[1], gl.FLOAT, false, 28, l[2]);
      });
      gl.bindVertexArray(null);
      state.count = index.length;
      state.faceH = prof.faceHeight;
    }

    function letters() {
      var key = state.barH + "|" + state.tpp;
      if (key === state.built) return;
      state.built = key;
      var atlas = engraving(items, family, state.barH, state.faceH, state.tpp);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, atlas.w, atlas.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, atlas.data);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      var aniso = gl.getExtension("EXT_texture_filter_anisotropic");
      if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4);
      state.atlas = atlas;
    }

    function resize() {
      var narrow = window.innerWidth < 640;
      var h = fixedHeight || (narrow ? 88 : 116);
      host.style.setProperty("--chrome-bar-height", h + "px");
      var w = canvas.clientWidth || host.clientWidth;
      if (!w) return;
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var barH = Math.round(h * 0.66);
      var rebuild = barH !== state.barH || dpr !== state.dpr;
      state.w = w; state.h = h; state.dpr = dpr; state.barH = barH;
      state.tpp = dpr > 1.25 ? 4 : 3;
      state.half = w * 0.62;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      if (rebuild) { geometry(); letters(); }
      draw();
    }

    var scroll = Number(opts.offset || 0), clock = Number(opts.time || 2.2);
    var pace = 1, momentum = 0, hover = false, drag = null, visible = true, frame = 0, last = 0;
    var tilt = 0, tiltGoal = 0, lamp = null;

    function draw() {
      if (!state.atlas) return;
      var bow = Math.min(120, state.w * 0.07), dist = 900;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(shade.id);
      gl.bindVertexArray(empty);
      gl.uniform2f(shade.u.u_size, state.w, state.h);
      gl.uniform1f(shade.u.u_bar, state.barH);
      gl.uniform1f(shade.u.u_bow, bow);
      gl.uniform1f(shade.u.u_dist, dist);
      gl.uniform1f(shade.u.u_dpr, state.dpr);
      gl.uniform1f(shade.u.u_tone, tone);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.disable(gl.BLEND);
      gl.enable(gl.DEPTH_TEST);
      gl.useProgram(bar.id);
      gl.bindVertexArray(vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      var u = bar.u;
      gl.uniform1i(u.u_engrave, 0);
      gl.uniform2f(u.u_view, state.w / 2, state.h / 2);
      gl.uniform1f(u.u_half, state.half);
      gl.uniform1f(u.u_bow, bow);
      gl.uniform1f(u.u_dist, dist);
      gl.uniform1f(u.u_roll, 0.045 + (still ? 0 : 0.050 * Math.sin(clock * 0.55)) + tilt);
      gl.uniform1f(u.u_scroll, scroll);
      gl.uniform1f(u.u_time, clock);
      gl.uniform1f(u.u_tpp, state.tpp);
      gl.uniform1f(u.u_length, state.atlas.length);
      gl.uniform1f(u.u_rowH, state.atlas.rowH);
      gl.uniform1f(u.u_atlasH, state.atlas.h);
      gl.uniform1f(u.u_faceH, state.faceH);
      gl.uniform1f(u.u_glint, lamp === null ? 1.35 * Math.sin(clock * 0.31) : lamp);
      gl.uniform1f(u.u_tone, tone);
      gl.drawElements(gl.TRIANGLES, state.count, gl.UNSIGNED_SHORT, 0);
      gl.bindVertexArray(null);
    }

    function tick(now) {
      frame = 0;
      var dt = Math.min((now - (last || now)) / 1000, 0.05);
      last = now;
      if (!still) {
        pace += ((hover || drag ? 0 : 1) - pace) * Math.min(1, dt * 5);
        if (pace < 0.002) pace = 0;
        clock += dt * pace;                 // hovering brings the whole bar to rest
        scroll += speed * pace * dt;
      }
      if (!drag) {
        scroll += momentum * dt;
        momentum *= Math.exp(-dt * 2.6);
      }
      tilt += (tiltGoal - tilt) * Math.min(1, dt * 6);
      draw();
      if (Math.abs(momentum) < 0.5) momentum = 0;
      if (Math.abs(tiltGoal - tilt) < 0.0002) tilt = tiltGoal;
      var settling = drag || momentum !== 0 || tilt !== tiltGoal;
      if (visible && !document.hidden && (!still || settling)) frame = requestAnimationFrame(tick);
    }
    function wake() {
      if (!frame && visible && !document.hidden && !opts.still) { last = 0; frame = requestAnimationFrame(tick); }
    }

    function onMove(ev) {
      var box = canvas.getBoundingClientRect();
      var px = (ev.clientX - box.left) / box.width * 2 - 1;
      var py = (ev.clientY - box.top) / box.height * 2 - 1;
      if (ev.pointerType === "mouse") { hover = true; lamp = px * 0.95; tiltGoal = py * 0.12; }
      if (drag) {
        var now = performance.now(), moved = ev.clientX - drag.x;
        scroll -= moved;
        momentum = Math.max(-1400, Math.min(1400, -moved / Math.max((now - drag.t) / 1000, 0.008)));
        drag.x = ev.clientX; drag.t = now;
      }
      wake();
    }
    function onDown(ev) {
      drag = { x: ev.clientX, t: performance.now() };
      momentum = 0;
      try { host.setPointerCapture(ev.pointerId); } catch (e) { /* synthetic events */ }
      wake();
    }
    function onUp() {
      if (drag && performance.now() - drag.t > 90) momentum = 0;
      drag = null;
      wake();
    }
    function onLeave() { hover = false; lamp = null; tiltGoal = 0; wake(); }

    host.addEventListener("pointermove", onMove);
    host.addEventListener("pointerdown", onDown);
    host.addEventListener("pointerup", onUp);
    host.addEventListener("pointercancel", onUp);
    host.addEventListener("pointerleave", onLeave);
    document.addEventListener("visibilitychange", wake);

    var seen = new IntersectionObserver(function (entries) {
      visible = entries[entries.length - 1].isIntersecting;
      wake();
    });
    seen.observe(host);
    var sized = new ResizeObserver(resize);
    sized.observe(host);

    function destroy() {
      cancelAnimationFrame(frame);
      seen.disconnect(); sized.disconnect();
      document.removeEventListener("visibilitychange", wake);
      host.removeEventListener("pointermove", onMove);
      host.removeEventListener("pointerdown", onDown);
      host.removeEventListener("pointerup", onUp);
      host.removeEventListener("pointercancel", onUp);
      host.removeEventListener("pointerleave", onLeave);
      canvas.remove();
      host.classList.remove("is-chrome");
    }
    canvas.addEventListener("webglcontextlost", destroy);

    function start() {
      state.built = "";
      state.barH = 0;
      resize();
      wake();
    }
    start();
    // Draw the letters again once the web font has arrived.
    if (document.fonts && document.fonts.load) {
      document.fonts.load("500 32px " + family).then(function () { return document.fonts.ready; }).then(function () {
        if (canvas.isConnected) start();
      }, function () {});
    }
    return { destroy: destroy, redraw: draw };
  }

  var STYLE = ".marquee.is-chrome{display:block;position:relative;overflow:hidden;height:var(--chrome-bar-height,116px);"
    + "cursor:grab;touch-action:pan-y;user-select:none;-webkit-user-select:none}"
    + ".marquee.is-chrome:active{cursor:grabbing}"
    + ".marquee.is-chrome .marquee__track{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);animation:none}"
    + ".chrome-bar__canvas{position:absolute;inset:0;width:100%;height:100%;display:block}";

  function init() {
    if (!document.getElementById("chrome-bar-style")) {
      var style = document.createElement("style");
      style.id = "chrome-bar-style";
      style.textContent = STYLE;
      document.head.appendChild(style);
    }
    document.querySelectorAll(".marquee:not(.is-chrome):not([data-manual])").forEach(function (el) { mount(el); });
  }

  window.ChromeBar = { mount: mount, init: init };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
