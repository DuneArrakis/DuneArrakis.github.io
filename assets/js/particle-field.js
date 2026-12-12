(() => {
  "use strict";

  const maxParticles = 1320;

  function canvasBrush(ctx) {
    // Batch by opacity so each current needs only a few paths.
    const bins = Array.from({ length: 6 }, () => new Float32Array(maxParticles * 4));
    const offsets = new Uint16Array(bins.length);
    let opacity;
    return {
      kind: "2d",
      resize(canvas, width, height) {
        ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
        ctx.lineCap = "round";
      },
      clear(paper, width, height) {
        ctx.globalAlpha = 1;
        ctx.fillStyle = paper;
        ctx.fillRect(0, 0, width, height);
      },
      layer(layer, width) {
        if (layer.gradientWidth !== width) {
          layer.gradient = ctx.createLinearGradient(0, 0, width, 0);
          layer.inks.forEach((ink, i) => layer.gradient.addColorStop(i / (layer.inks.length - 1), ink));
          layer.gradientWidth = width;
        }
        ctx.strokeStyle = layer.gradient;
        opacity = layer.alpha;
        ctx.lineWidth = layer.weight;
      },
      mark(x, y, dx, dy, visibility) {
        if (visibility < 0.04) return;
        const i = Math.min(bins.length - 1, Math.floor(visibility * bins.length));
        const coords = bins[i];
        let offset = offsets[i];
        coords[offset++] = x - dx;
        coords[offset++] = y - dy;
        coords[offset++] = x + dx;
        coords[offset++] = y + dy;
        offsets[i] = offset;
      },
      stroke() {
        for (let i = 0; i < bins.length; i++) {
          const end = offsets[i];
          if (!end) continue;
          const coords = bins[i];
          ctx.globalAlpha = opacity * (i + 0.5) / bins.length;
          ctx.beginPath();
          for (let j = 0; j < end; j += 4) {
            ctx.moveTo(coords[j], coords[j + 1]);
            ctx.lineTo(coords[j + 2], coords[j + 3]);
          }
          ctx.stroke();
          offsets[i] = 0;
        }
      }
    };
  }

  // Pack the gradient once per current, leaving the last byte for opacity.
  function colorRamp(inks) {
    const colors = inks.map(css => parseInt(css.slice(1), 16));
    const ramp = new Uint32Array(256);
    const bytes = new Uint8ClampedArray(ramp.buffer);
    for (let i = 0; i < ramp.length; i++) {
      const t = i * (colors.length - 1) / (ramp.length - 1);
      const stop = Math.min(Math.floor(t), colors.length - 2);
      const mix = t - stop;
      for (let c = 0; c < 3; c++) {
        const shift = 16 - 8 * c;
        const a = (colors[stop] >> shift) & 255;
        const b = (colors[stop + 1] >> shift) & 255;
        bytes[4 * i + c] = a + mix * (b - a);
      }
    }
    return ramp;
  }

  // One point sprite per brush mark. Only the bounding squares of the
  // marks run the fragment shader, even when the marks are far apart.
  function gpuBrush(gl) {
    const program = gl.createProgram();
    function attachShader(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    attachShader(gl.VERTEX_SHADER, `
      attribute vec4 mark;
      attribute vec4 ink;
      attribute float radius;
      uniform vec2 viewport;
      uniform vec2 pixelScale;
      varying mediump vec2 tip;
      varying mediump vec4 color;
      varying mediump float halfWidth;
      varying mediump float size;
      void main() {
        vec2 clip = (mark.xy * pixelScale + 16.0) * 2.0 / viewport - 1.0;
        gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
        tip = mark.zw * pixelScale;
        halfWidth = radius * pixelScale.x;
        size = ceil(2.0 * (max(abs(tip.x), abs(tip.y)) + halfWidth + 1.0));
        gl_PointSize = size;
        color = ink;
      }`);
    attachShader(gl.FRAGMENT_SHADER, `
      precision mediump float;
      varying vec2 tip;
      varying vec4 color;
      varying float halfWidth;
      varying float size;
      void main() {
        vec2 p = (gl_PointCoord - 0.5) * size;
        float along = clamp(dot(p, tip) / max(dot(tip, tip), 0.0001), -1.0, 1.0);
        float coverage = clamp(halfWidth + 0.5 - length(p - along * tip), 0.0, 1.0);
        gl_FragColor = vec4(color.rgb, color.a * coverage);
      }`);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("Particle shader unavailable");
    gl.useProgram(program);
    const viewport = gl.getUniformLocation(program, "viewport");
    const pixelScale = gl.getUniformLocation(program, "pixelScale");
    const wordsPerMark = 6;
    const vertices = new Float32Array(maxParticles * wordsPerMark);
    const bytes = new Uint8Array(vertices.buffer);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, vertices.byteLength, gl.STREAM_DRAW);
    function attribute(name, count, type, offset) {
      const index = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(index);
      gl.vertexAttribPointer(index, count, type, type === gl.UNSIGNED_BYTE, wordsPerMark * 4, offset);
    }
    attribute("mark", 4, gl.FLOAT, 0);
    attribute("radius", 1, gl.FLOAT, 16);
    attribute("ink", 4, gl.UNSIGNED_BYTE, 20);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    let paperColor, radius, opacity, ramp, colorScale, offset = 0;
    const packedVertices = new Uint32Array(vertices.buffer);
    return {
      kind: "webgl",
      resize(canvas, width, height) {
        // Pad the clip volume so strokes crossing the edge stay visible
        // until the whole mark leaves the screen.
        gl.viewport(-16, -16, canvas.width + 32, canvas.height + 32);
        gl.uniform2f(viewport, canvas.width + 32, canvas.height + 32);
        gl.uniform2f(pixelScale, canvas.width / width, canvas.height / height);
      },
      clear(paper) {
        if (paper !== paperColor) {
          const sample = typeof OffscreenCanvas === "function" ? new OffscreenCanvas(1, 1) : document.createElement("canvas");
          const swatch = sample.getContext("2d");
          swatch.fillStyle = paper;
          swatch.fillRect(0, 0, 1, 1);
          const [r, g, b] = swatch.getImageData(0, 0, 1, 1).data;
          gl.clearColor(r / 255, g / 255, b / 255, 1);
          paperColor = paper;
        }
        offset = 0;
        gl.clear(gl.COLOR_BUFFER_BIT);
      },
      layer(layer, width) {
        if (!layer.ramp) layer.ramp = colorRamp(layer.inks);
        ramp = layer.ramp;
        colorScale = (ramp.length - 1) / width;
        opacity = layer.alpha * 255;
        radius = layer.weight / 2;
      },
      mark(x, y, dx, dy, visibility, tint) {
        const tone = Math.max(0, Math.min(255, Math.round(x * colorScale + tint)));
        vertices[offset++] = x;
        vertices[offset++] = y;
        vertices[offset++] = dx;
        vertices[offset++] = dy;
        vertices[offset++] = radius;
        packedVertices[offset++] = ramp[tone];
        bytes[offset * 4 - 1] = Math.round(opacity * visibility);
      },
      finish() {
        if (!offset) return;
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, bytes.subarray(0, offset * 4));
        gl.drawArrays(gl.POINTS, 0, offset / wordsPerMark);
      }
    };
  }

  function createBrush(canvas, onContextLost, staticMode) {
    const gl = !staticMode && canvas.getContext("webgl", {
      alpha: false, depth: false, stencil: false, antialias: false,
      powerPreference: "low-power", failIfMajorPerformanceCaveat: true
    });
    if (gl) {
      if (gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1] < 32) return null;
      const brush = gpuBrush(gl);
      canvas.addEventListener("webglcontextlost", onContextLost, { once: true });
      return brush;
    }
    const ctx = canvas.getContext("2d", { alpha: false });
    return ctx && canvasBrush(ctx);
  }

  function createField(canvas, brush, timeOffset = 0) {
    // Paint back to front. Each current has its own palette, wavelength,
    // signed speed and response to the pointer, even at reduced density.
    const layers = [
      { depth: 0.05, speed: 7, length: 3.1, weight: 1.05, alpha: 0.48,
        base: 0.215, phase: 0.164, cycles: 0.94, bend: 0.60, inks: ["#1cb7b4", "#529ee9", "#7c7ceb", "#c069d5"] },
      { depth: 0.09, speed: -9, length: 3.5, weight: 1.10, alpha: 0.49,
        base: 0.84, phase: 0.70, cycles: 0.82, bend: 0.63, inks: ["#8179da", "#db6cac", "#f09566", "#ea6989"] },
      { depth: 0.13, speed: -11, length: 3.6, weight: 1.18, alpha: 0.68,
        base: 0.26, phase: 0.67, cycles: 0.86, bend: 0.70, inks: ["#7355e6", "#b554e0", "#6963ed", "#368deb"] },
      { depth: 0.22, speed: 15, length: 4.1, weight: 1.28, alpha: 0.69,
        base: 0.80, phase: 0.227, cycles: 0.90, bend: 0.78, inks: ["#e053ab", "#9950da", "#e74c96", "#fd8960"] },
      { depth: 0.27, speed: 17, length: 4.2, weight: 1.16, alpha: 0.53,
        base: 0.39, phase: 0.727, cycles: 0.72, bend: 0.90, inks: ["#268ee8", "#18b3b1", "#92b843", "#2ab497"] },
      { depth: 0.32, speed: -19, length: 4.4, weight: 1.24, alpha: 0.56,
        base: 0.716, phase: 0.568, cycles: 0.685, bend: 0.97, inks: ["#ec8952", "#eab220", "#ff8b33", "#e35380"] },
      { depth: 0.46, speed: -24, length: 5.0, weight: 1.45, alpha: 0.76,
        base: 0.52, phase: 0.839, cycles: 0.91, bend: 0.94, inks: ["#00acbb", "#00a980", "#84bd31", "#00a990"] },
      { depth: 0.60, speed: 28, length: 5.6, weight: 1.38, alpha: 0.62,
        base: 0.476, phase: 0.045, cycles: 0.97, bend: 0.89, inks: ["#6356d6", "#158dda", "#04b7b1", "#1b83d8"] },
      { depth: 0.68, speed: -31, length: 5.9, weight: 1.42, alpha: 0.61,
        base: 0.57, phase: 0.414, cycles: 0.80, bend: 1.02, inks: ["#cc5da5", "#8866e0", "#497ee9", "#00a9c5"] },
      { depth: 0.79, speed: 35, length: 6.5, weight: 1.70, alpha: 0.85,
        base: 0.318, phase: 0.335, cycles: 0.755, bend: 1.08, inks: ["#2465ef", "#00b5d7", "#147eee", "#7750da"] },
      { depth: 1, speed: -45, length: 7.45, weight: 2.00, alpha: 0.90,
        base: 0.631, phase: 0.97, cycles: 0.677, bend: 1.08, inks: ["#f64976", "#fa7926", "#e9a108", "#f45251"] }
    ];
    let width = 0, height = 0, ratio = 0, previous = 0, frame = 0, time = 0;
    let pointer = null, lastTip = null, bend = null, pointerDistance = 0;
    let visible = false, reduced = false, dpr = 1;
    let selecting = false, columns = [], dim = 0;
    // The pixel cap controls the cost of painting the full viewport; density
    // controls simulation and paths.
    const detail = [
      { pixels: 230400, dpr: 0.75, density: 0.22 },
      { pixels: 360000, dpr: 0.85, density: 0.34 },
      { pixels: 650000, dpr: 1, density: 0.54 },
      { pixels: 1500000, dpr: 1.5, density: 1 }
    ];
    const modestDevice = navigator.hardwareConcurrency <= 4 || navigator.deviceMemory <= 4;
    const minimumLevel = brush.kind === "2d" ? 0 : 1;
    let ceiling = modestDevice ? 2 : 3;
    let level = typeof document !== "undefined" ? Math.min(2, ceiling) : ceiling;
    if (modestDevice && brush.kind === "2d") level = 1;
    let paper, windowStart = 0, frames = 0, late = 0, fast = 0, veryFast = 0;
    let busyMs = 0, lastDrawMs = 0, stableWindows = 0, slowWindows = 0, trial = false;
    let frameBudget = 1000 / 60;
    const margin = 64;

    // Reuse one interpolated sine table for both waves and their tangents.
    const turn = 2 * Math.PI;
    const samples = 1024;
    const sine = Float64Array.from({ length: samples + 1 }, (_, i) => Math.sin(turn * i / samples));
    function wave(sample) {
      const whole = Math.floor(sample), i = whole & (samples - 1);
      return sine[i] + (sine[i + 1] - sine[i]) * (sample - whole);
    }
    let travel = 0, activeCount = 0, fullCount = 0;
    let cover = new Float32Array(0);

    function populate() {
      let seed = 92749;
      function random() {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      }
      for (const layer of layers) {
        layer.particles = [];
        // Vary the timing once, never add random displacement during a frame.
        layer.tempo = Math.sign(layer.speed) * (0.50 + 0.55 * layer.depth) * (0.88 + Math.random() * 0.24);
        layer.timeOffset = (Math.random() - 0.5) * 12;
      }
      for (let i = 0; i < maxParticles; i++) {
        // Interleave depths so every prefix keeps every current. Spread
        // the first few grains evenly on narrow screens and slower devices.
        const layer = layers[i % layers.length];
        const start = Math.floor(i / layers.length) * 0.618034 + layer.phase + random() * 0.032;
        const core = random() < 0.61;
        const dust = !core && random() < 0.58;
        layer.particles.push({
          rank: i, start: start % 1,
          tint: (random() - 0.5) * (core ? 44 : 84),
          base: layer.base + (random() - 0.5) * (dust ? 0.14 : 0.012),
          strand: (random() - 0.5) * (core ? 0.24 : 2.7),
          speed: layer.speed * (1 + (random() - 0.5) * (core ? 0.13 : 0.68)),
          // At 1.5x the longest stroke, including its caps, fits a 32px sprite.
          length: dust ? 0.25 : layer.length * (0.62 + random() * 0.56),
          opacity: (core ? 0.73 : 0.46) + random() * 0.27,
          offsetX: 0, offsetY: 0, vx: 0, vy: 0, awake: false
        });
      }
    }
    populate();

    // The column boundaries only change on layout changes. Precompute a soft
    // transition instead of testing the DOM or snapping strokes off at an edge.
    function shadeColumns() {
      const feather = Math.min(105, width * 0.15);
      cover = new Float32Array(Math.ceil(width) + 1);
      for (const [left, right] of columns) {
        for (let x = 0; x < cover.length; x++) {
          const edge = Math.min(x - left, right - x);
          const t = Math.min(1, Math.max(0, 0.56 + edge / feather));
          cover[x] = Math.max(cover[x], t * t * (3 - 2 * t));
        }
      }
    }

    function resetPointer() { pointer = lastTip = bend = null; }

    function track(next) {
      const edge = Math.min(next.x, next.y, width - next.x, height - next.y);
      if (edge < 0) return resetPointer();
      // Scrolling can deliver a pointer event without any actual pointer travel.
      if (pointer && pointer.x === next.x && pointer.y === next.y) return;
      // The first sample is an anchor, never a motion from outside the page.
      if (!pointer || next.t - pointer.t > 240) {
        pointerDistance = 0;
        lastTip = next;
        bend = null;
      } else {
        pointerDistance += Math.hypot(next.x - pointer.x, next.y - pointer.y);
        if (!bend && pointer !== lastTip) bend = pointer;
      }
      // Fade in both the sweep and pull after real movement inside the page.
      const t = Math.max(0, Math.min(1, (edge - 22) / 72, (pointerDistance - 4) / 72));
      next.influence = t * t * (3 - 2 * t);
      pointer = next;
    }

    function segment(start, end) {
      if (!start || !end || start === end) return null;
      const influence = Math.min(start.influence, end.influence);
      if (!influence) return null;
      const dx = end.x - start.x, dy = end.y - start.y;
      const distance2 = dx * dx + dy * dy;
      if (distance2 < 0.25) return null;
      const distance = Math.sqrt(distance2);
      const speed = distance * 1000 / Math.max(1, end.t - start.t);
      const fast = speed / (speed + 480);
      const radius = (64 + 70 * fast) * Math.min(1, width / 540);
      const extent = 1.8 * radius;
      return { x: start.x, y: start.y, dx, dy, inverseLength2: 1 / distance2,
        left: Math.min(start.x, end.x) - extent, right: Math.max(start.x, end.x) + extent,
        top: Math.min(start.y, end.y) - extent, bottom: Math.max(start.y, end.y) + extent,
        inverseExtent: 1 / extent, impulse: influence * Math.min(distance, 1.5 * radius),
        carryX: dx / distance * (0.35 + 1.75 * fast), carryY: dy / distance * (0.35 + 1.75 * fast) };
    }

    function sweep(p, x, y, s, gain) {
      if (!s || x < s.left || x > s.right || y < s.top || y > s.bottom) return;
      const dx = x - s.x, dy = y - s.y;
      const along = Math.max(0, Math.min(1, (dx * s.dx + dy * s.dy) * s.inverseLength2));
      const u = (dx - along * s.dx) * s.inverseExtent, v = (dy - along * s.dy) * s.inverseExtent;
      const falloff = 1 - u * u - v * v;
      if (falloff <= 0) return;
      const impulse = falloff * falloff * s.impulse * gain;
      p.vx += impulse * (s.carryX - 2.4 * u);
      p.vy += impulse * (s.carryY - 2.4 * v);
      p.awake = true;
    }

    function draw(dt, now) {
      time += dt;
      const first = segment(lastTip, bend || pointer), second = segment(bend, pointer);
      lastTip = pointer;
      bend = null;
      const ease = 1 - Math.exp(-4 * dt);
      const reach = Math.min(165, width * 0.28);
      const attraction = pointer ? pointer.influence * Math.exp(-Math.max(0, now - pointer.t - 85) / 270) : 0;
      const damping = selecting ? 12 : 6, decay = Math.exp(-damping * dt);
      const span = width + 2 * margin;
      // Normalized travel preserves positions across resize and detail changes.
      travel += dt / span;
      const target = Math.max(18 * layers.length, fullCount * detail[level].density);
      activeCount = !activeCount || reduced ? target : activeCount + (target - activeCount) * ease;
      const visibleCount = Math.ceil(activeCount);
      const fadeRanks = 1 / (activeCount * 0.14);
      brush.clear(paper, width, height);
      for (const layer of layers) {
        const strength = 0.16 + layer.depth * 0.94;
        // Two waves travel through each other. Their changing relative phases
        // split and merge crests without moving the canvas with the document.
        const samplesPerPixel = samples * layer.cycles / Math.max(450, width);
        const amplitude = Math.min(height, width * 1.24) * layer.bend;
        const clock = (time + layer.timeOffset) * layer.tempo;
        const phase = turn * layer.phase;
        const heightA = 0.128 + 0.024 * Math.sin(clock * 0.147 + phase);
        const phaseA = (phase + clock * 0.055 + 0.37 * Math.sin(clock * 0.128)) * samples / turn;
        const phaseB = (2 * phase - 0.5 - clock * 0.174) * samples / turn;
        const slopeScale = amplitude * samplesPerPixel * turn / samples;
        brush.layer(layer, width);
        for (let i = 0; i < layer.particles.length; i++) {
          const p = layer.particles[i];
          if (p.rank >= visibleCount) break;
          const position = p.start + p.speed * travel;
          const x = (position - Math.floor(position)) * span - margin;
          const within = cover[Math.max(0, Math.min(width, Math.floor(x)))];
          const a = samplesPerPixel * x + phaseA, b = 2 * samplesPerPixel * x + phaseB;
          const sinA = wave(a), sinB = wave(b), cosB = wave(b + samples / 4);
          const spread = 0.051 + 0.038 * cosB;
          const y = p.base * height + amplitude * (heightA * sinA + 0.052 * sinB + spread * p.strand);
          const gain = strength * (1 - 0.72 * within);
          if (first) sweep(p, x, y, first, gain);
          if (second) sweep(p, x, y, second, gain);
          let targetX = 0, targetY = 0;
          if (attraction > 0.002 && Math.abs(pointer.x - x) < reach && Math.abs(pointer.y - y) < reach) {
            const dx = pointer.x - x, dy = pointer.y - y;
            const falloff = 1 - (dx * dx + dy * dy) / (reach * reach);
            if (falloff > 0) {
              const pull = attraction * gain * falloff * falloff;
              targetX = (dx - 0.35 * dy) * pull;
              targetY = (dy + 0.35 * dx) * pull;
              p.awake = true;
            }
          }
          if (p.awake) {
            const ex = p.offsetX - targetX, ey = p.offsetY - targetY;
            const ax = p.vx + damping * ex, ay = p.vy + damping * ey;
            p.offsetX = targetX + (ex + dt * ax) * decay;
            p.offsetY = targetY + (ey + dt * ay) * decay;
            p.vx = (p.vx - damping * dt * ax) * decay;
            p.vy = (p.vy - damping * dt * ay) * decay;
            if (!targetX && !targetY && Math.abs(p.offsetX) + Math.abs(p.offsetY) + Math.abs(p.vx) + Math.abs(p.vy) < 0.05) {
              p.offsetX = p.offsetY = p.vx = p.vy = 0;
              p.awake = false;
            }
          }
          const px = x + p.offsetX, py = y + p.offsetY;
          if (px < -10 || px > width + 10 || py < -10 || py > height + 10) continue;
          const vx = p.speed + p.vx;
          // Follow the current tangent even as the crest moves sideways.
          const slope = slopeScale * (heightA * wave(a + samples / 4) + 2 * (0.052 * cosB - 0.038 * sinB * p.strand));
          const vy = p.vy + p.speed * slope;
          const shade = p.awake ? cover[Math.max(0, Math.min(width, Math.floor(px)))] : within;
          const opacity = p.opacity * Math.min(1, (activeCount - p.rank) * fadeRanks);
          const length = p.length * (1 - shade * 0.26);
          // Shorten a mark as it turns through zero speed under the pointer.
          const scale = length / Math.sqrt(vx * vx + vy * vy + 0.08 * p.speed * p.speed);
          brush.mark(px, py, vx * scale, vy * scale, opacity * (1 - shade * dim), p.tint);
        }
        brush.stroke?.();
      }
      brush.finish?.();
    }

    function setResolution() {
      const quality = detail[level];
      const next = Math.min(dpr, quality.dpr, Math.sqrt(quality.pixels / (width * height)));
      if (next === ratio && canvas.width === Math.round(width * next) && canvas.height === Math.round(height * next)) return;
      ratio = next;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      brush.resize(canvas, width, height);
      return true;
    }

    function resize(viewport) {
      width = viewport.width;
      height = viewport.height;
      dpr = viewport.dpr;
      paper = viewport.paper;
      if (!width || !height) return;
      fullCount = Math.min(maxParticles, Math.max(363, Math.round(width * Math.max(800, height) / 1000)));
      return setResolution();
    }

    function resetWindow(now) {
      windowStart = now;
      frames = late = fast = veryFast = busyMs = 0;
    }

    function trackCadence(now, interval, drawMs) {
      if (interval <= 0) return;
      frames++;
      busyMs += drawMs;
      if (interval < 12.5) fast++;
      if (interval < 9.5) veryFast++;
      if (interval > frameBudget * 1.45) late++;
      if (now - windowStart < 1000) return;
      if (veryFast >= 6) frameBudget = 1000 / 120;
      else if (fast >= 6) frameBudget = Math.min(frameBudget, 1000 / 90);
      const averageWork = busyMs / frames;
      const meanInterval = (now - windowStart) / frames;
      const overloaded = meanInterval > frameBudget * 1.22 || late > frames * 0.16 || averageWork > frameBudget * 0.55;
      slowWindows = overloaded ? slowWindows + 1 : 0;
      const stable = meanInterval <= frameBudget * 1.12 && late <= frames * 0.03 && averageWork < frameBudget * 0.28;
      stableWindows = stable ? stableWindows + 1 : 0;
      if (slowWindows >= 2 && level > minimumLevel) {
        level--;
        if (trial) ceiling = level;
        trial = false;
        slowWindows = stableWindows = 0;
      } else if (stableWindows >= 12 && level < ceiling) {
        level++;
        trial = true;
        stableWindows = 0;
      } else if (stableWindows >= 12) {
        trial = false;
      }
      resetWindow(now);
    }

    function tick(timestamp) {
      const now = timestamp + timeOffset;
      const interval = now - previous;
      const oldLevel = level;
      trackCadence(now, interval, lastDrawMs);
      const started = performance.now();
      // Resizing clears the canvas, so always draw in the same callback.
      if (oldLevel !== level) setResolution();
      draw(Math.max(0, Math.min(interval, 50)) / 1000, now);
      lastDrawMs = performance.now() - started;
      previous = now;
      frame = requestAnimationFrame(tick);
    }

    function update(state) {
      const resized = state.viewport && resize(state.viewport);
      if (state.text) ({ columns, dim } = state.text);
      if (width && (state.text || state.viewport)) shadeColumns();
      if (state.selecting !== undefined) selecting = state.selecting;
      if (state.reset) resetPointer();
      if (state.first) track(state.first);
      if (state.last) track(state.last);

      if (state.visible !== undefined) visible = state.visible;
      if (state.reduced !== undefined) reduced = state.reduced;
      if (!visible || reduced || !width || !height) {
        cancelAnimationFrame(frame);
        frame = 0;
        if (!visible || !width || !height) return;
        for (const layer of layers) {
          for (const p of layer.particles) {
            p.offsetX = p.offsetY = p.vx = p.vy = 0;
            p.awake = false;
          }
        }
        draw(0, performance.now() + timeOffset);
      } else if (!frame) {
        previous = performance.now() + timeOffset;
        resetWindow(previous);
        frameBudget = 1000 / 60;
        lastDrawMs = 0;
        slowWindows = stableWindows = 0;
        draw(0, previous);
        frame = requestAnimationFrame(tick);
      } else if (resized) {
        draw(0, performance.now() + timeOffset);
      }
    }

    return update;
  }

  function attach(initialCanvas, scriptURL) {
    let canvas = initialCanvas;
    const prose = document.querySelector("[data-post-content]");
    const home = document.body.classList.contains("is-home");
    const readingAreas = [prose || document.querySelector("main"), home && document.querySelector(".profile")].filter(Boolean);
    const staticMode = matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active), print");
    let worker, timeout, transferred = false, send, flushFrame = 0;
    let measureViewport = true, measureText = true, selecting = false, pointerActive = false, pending = {};

    function flush() {
      flushFrame = 0;
      if (!send) return;
      const state = pending;
      pending = {};
      if (measureViewport) {
        state.viewport = {
          width: canvas.clientWidth, height: canvas.clientHeight,
          dpr: window.devicePixelRatio || 1,
          paper: getComputedStyle(document.body).backgroundColor
        };
        measureViewport = false;
      }
      if (measureText) {
        const columns = readingAreas.map(area => {
          const { left, right } = area.getBoundingClientRect();
          return [left, right];
        });
        state.text = { columns, dim: home ? 0.63 : 0.76 };
        measureText = false;
      }
      send(state);
    }

    function schedule() {
      if (send && !flushFrame) flushFrame = requestAnimationFrame(flush);
    }

    function resetPointer() {
      if (!pointerActive) return;
      pointerActive = false;
      pending.first = pending.last = undefined;
      pending.reset = true;
      schedule();
    }

    function sync() {
      pending.visible = !document.hidden;
      pending.reduced = staticMode.matches;
      resetPointer();
      measureViewport = measureText = true;
      // A hidden tab may never run its pending animation frame.
      cancelAnimationFrame(flushFrame);
      flush();
    }

    function replaceCanvas() {
      const replacement = canvas.cloneNode(false);
      canvas.replaceWith(replacement);
      canvas = replacement;
      transferred = false;
    }

    function recoverCanvas2D() {
      send?.({ visible: false });
      replaceCanvas();
      const ctx = canvas.getContext("2d", { alpha: false });
      send = ctx && createField(canvas, canvasBrush(ctx));
      sync();
    }

    function useMainThread() {
      clearTimeout(timeout);
      worker?.terminate();
      worker = null;
      send = null;
      if (transferred) {
        // A failed worker may already own the only context on the element.
        recoverCanvas2D();
        return;
      }
      let brush;
      try {
        brush = createBrush(canvas, recoverCanvas2D, staticMode.matches);
      } catch {
        // An element with a failed WebGL program needs a fresh 2D surface.
      }
      if (!brush) return recoverCanvas2D();
      send = createField(canvas, brush);
      sync();
    }

    if (scriptURL && typeof Worker === "function" && canvas.transferControlToOffscreen) {
      try {
        worker = new Worker(scriptURL);
        worker.addEventListener("error", useMainThread, { once: true });
        worker.addEventListener("message", ({ data }) => {
          if (!worker) return;
          if (data === "unavailable") useMainThread();
          if (data === "supported") {
            try {
              const offscreen = canvas.transferControlToOffscreen();
              transferred = true;
              worker.postMessage({ canvas: offscreen, timeOrigin: performance.timeOrigin, reduced: staticMode.matches }, [offscreen]);
            } catch {
              useMainThread();
            }
          }
          if (data === "ready") {
            clearTimeout(timeout);
            send = state => worker.postMessage(state);
            sync();
          }
        });
        timeout = setTimeout(useMainThread, 2000);
      } catch {
        useMainThread();
      }
    } else {
      useMainThread();
    }

    window.addEventListener("pointermove", event => {
      if (event.pointerType === "touch" || event.buttons || selecting || staticMode.matches || document.hidden) {
        resetPointer();
        return;
      }
      const point = { x: event.clientX, y: event.clientY, t: event.timeStamp };
      pointerActive = true;
      if (!pending.first) pending.first = point;
      else pending.last = point;
      schedule();
    }, { passive: true });
    document.documentElement.addEventListener("pointerenter", resetPointer);
    document.documentElement.addEventListener("pointerleave", resetPointer);
    window.addEventListener("pointercancel", resetPointer);
    window.addEventListener("blur", resetPointer);
    window.addEventListener("resize", () => {
      measureViewport = measureText = true;
      schedule();
    });
    document.addEventListener("visibilitychange", sync);
    staticMode.addEventListener("change", sync);

    if (typeof ResizeObserver === "function") {
      const observer = new ResizeObserver(() => {
        measureText = true;
        schedule();
      });
      for (const area of readingAreas) observer.observe(area);
    }
    if (prose) {
      document.addEventListener("selectionchange", () => {
        const selection = document.getSelection();
        const next = !!selection?.rangeCount && !selection.isCollapsed && selection.containsNode(prose, true);
        if (next === selecting) return;
        selecting = pending.selecting = next;
        if (selecting) resetPointer();
        schedule();
      });
    }
  }

  if (typeof document === "undefined") {
    let update;
    self.addEventListener("message", ({ data }) => {
      if (update) {
        update(data);
        return;
      }
      const canvas = data.canvas;
      let brush;
      try {
        brush = createBrush(canvas, () => self.postMessage("unavailable"), data.reduced);
      } catch {
        // The page replaces a transferred canvas if its context cannot start.
      }
      if (!brush) {
        self.postMessage("unavailable");
        return;
      }
      update = createField(canvas, brush, performance.timeOrigin - data.timeOrigin);
      self.postMessage("ready");
    });
    self.postMessage(typeof requestAnimationFrame === "function" ? "supported" : "unavailable");
  } else {
    const canvas = document.querySelector(".particle-field");
    if (canvas) attach(canvas, document.currentScript?.src);
  }
})();
