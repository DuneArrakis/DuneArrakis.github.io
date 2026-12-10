import { terrainY } from "./dune-physics.js";

// Small variations are tied to the world, so the print stays still on the paper.
function variation(index, salt) {
  let value = Math.imul(index ^ salt, 0x45d9f3b);
  value = Math.imul(value ^ (value >>> 16), 0x45d9f3b);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}

let grainTile;
function paperGrain(ctx) {
  if (!grainTile) {
    const tile = document.createElement("canvas");
    tile.width = tile.height = 128;
    const ink = tile.getContext("2d");
    const pixels = ink.createImageData(tile.width, tile.height);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const noise = variation(i, 9749);
      const tone = noise < 0.5 ? 40 : 255;
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = tone;
      pixels.data[i + 3] = Math.round(Math.abs(noise - 0.5) * 26);
    }
    ink.putImageData(pixels, 0, 0);
    grainTile = ctx.createPattern(tile, "repeat");
  }
  return grainTile;
}

function sky(ctx, w, h, progress) {
  const wash = ctx.createLinearGradient(0, 0, 0, h * 0.65);
  wash.addColorStop(0, "#e8dfbe");
  wash.addColorStop(0.55, "#f4e2ba");
  wash.addColorStop(1, "#f5c98e");
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, w, h);

  const x = w * 0.76;
  const y = h * (0.28 + progress * 0.19);
  const radius = Math.min(w * 0.087, h * 0.122);
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = "#c45e3c";
  ctx.fill();
  ctx.clip();
  ctx.fillStyle = "#e59260";
  for (let i = 0; i < 7; i++) {
    const lineY = y + radius * (0.05 + i * 0.14);
    ctx.fillRect(x - radius, lineY, radius * (0.7 + variation(i, 1981) * 1.3), radius * 0.012 + 0.4);
  }
  ctx.restore();
}

function mesas(ctx, w, h, drift) {
  const base = h * 0.53;
  const spacing = h * 0.91;
  const first = Math.floor(drift / spacing) - 1;
  for (let i = first; i <= first + Math.ceil(w / spacing) + 2; i++) {
    const x = i * spacing - drift;
    const rise = h * (0.048 + variation(i, 7753) * 0.095);
    const top = base - rise;
    const ledge = x + spacing * 0.29;
    const end = ledge + spacing * (0.11 + variation(i, 53) * 0.16);
    ctx.fillStyle = "#9a9d8e";
    ctx.beginPath();
    ctx.moveTo(x - 2, base);
    ctx.lineTo(x + spacing * 0.15, base - rise * 0.32);
    ctx.lineTo(ledge - 5, top + rise * 0.32);
    ctx.lineTo(ledge, top);
    ctx.lineTo(end, top - rise * 0.06);
    ctx.lineTo(end + 5, top + rise * 0.27);
    ctx.lineTo(end + spacing * 0.09, top + rise * 0.31);
    ctx.lineTo(end + spacing * 0.13, base - rise * 0.31);
    ctx.lineTo(x + spacing * 0.92, base);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#81918b";
    ctx.beginPath();
    ctx.moveTo(ledge, top);
    ctx.lineTo(ledge + (end - ledge) * 0.26, top);
    ctx.lineTo(ledge + 2, top + rise * 0.59);
    ctx.lineTo(x + spacing * 0.06, base);
    ctx.lineTo(x + spacing * 0.15, base - rise * 0.32);
    ctx.lineTo(ledge - 5, top + rise * 0.32);
    ctx.fill();
  }
  ctx.fillStyle = "#9a9d8e";
  ctx.fillRect(0, base - 0.6, w, h - base + 1);
}

function duneBand(ctx, w, h, drift, base, amplitude, span, lit, shade) {
  const first = Math.floor(drift / span) - 1;
  const last = Math.ceil((drift + w) / span);
  for (let i = first; i <= last; i++) {
    const x = i * span - drift;
    const crest = x + span * (0.49 + variation(i, 6553) * 0.25);
    const top = base - amplitude * (0.65 + 0.35 * variation(i, 9347));
    ctx.fillStyle = lit;
    ctx.beginPath();
    ctx.moveTo(x - 1, base);
    ctx.bezierCurveTo(x + span * 0.23, base, crest - span * 0.15, top + 2, crest, top);
    ctx.bezierCurveTo(crest + span * 0.08, top + 1, x + span * 0.89, base, x + span + 1, base);
    ctx.lineTo(x + span + 1, h);
    ctx.lineTo(x - 1, h);
    ctx.fill();
    ctx.fillStyle = shade;
    ctx.beginPath();
    ctx.moveTo(crest, top);
    ctx.bezierCurveTo(crest + span * 0.08, top + 1, x + span * 0.89, base, x + span, base);
    ctx.bezierCurveTo(x + span * 0.87, base + amplitude * 0.15, crest + span * 0.07, base - amplitude * 0.51, crest, top);
    ctx.fill();
  }
}

function foreground(ctx, w, h, left, ground, scale) {
  const ridge = new Path2D();
  const peaks = [];
  const step = 8;
  const start = Math.floor((left - 300) / step) * step;
  const end = left + w / scale + step;
  let last = terrainY(start);
  let ascending = false;
  ridge.moveTo((start - left) * scale, ground + last * scale);
  for (let x = start + step; x <= end; x += step) {
    const y = terrainY(x);
    if (ascending && y > last) peaks.push({ x: (x - step - left) * scale, y: ground + last * scale });
    ascending = y < last;
    ridge.lineTo((x - left) * scale, ground + y * scale);
    last = y;
  }
  const sand = new Path2D(ridge);
  sand.lineTo(w + 10, h + 2);
  sand.lineTo((start - left) * scale, h + 2);
  sand.closePath();
  const wash = ctx.createLinearGradient(0, ground - 66 * scale, 0, h);
  wash.addColorStop(0, "#efb776");
  wash.addColorStop(0.65, "#d59560");
  wash.addColorStop(1, "#bc7955");
  ctx.fillStyle = wash;
  ctx.fill(sand);
  ctx.save();
  ctx.clip(sand);

  // The shaded slip face peels away from each real, playable crest.
  for (const peak of peaks) {
    ctx.save();
    ctx.translate(peak.x, peak.y);
    ctx.scale(scale, scale);
    ctx.fillStyle = "#c38352";
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(46, 14, 58, 119, 214, 194);
    ctx.bezierCurveTo(148, 139, 79, 46, 0, 0);
    ctx.fill();
    ctx.strokeStyle = "#dfaa72";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = 1; i < 8; i++) {
      const t = i / 8;
      const x = 22 + 138 * t;
      const y = 12 + 140 * t;
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + 9, y + 7, x + 17 + t * 8, y + 18);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Broken strokes near the board give a passing sense of speed.
  const first = Math.floor(left / 25) - 1;
  ctx.strokeStyle = "rgba(109, 70, 49, .33)";
  ctx.lineWidth = Math.max(0.55, scale * 0.85);
  ctx.beginPath();
  for (let i = first; i < first + w / (25 * scale) + 3; i++) {
    const worldX = i * 25;
    const x = (worldX - left) * scale;
    const depth = 13 + variation(i, 4081) * 135;
    const y = ground + (terrainY(worldX) + depth) * scale;
    const length = (7 + variation(i, 5917) * 23) * scale;
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + length * 0.63, y - 1.5 * scale, x + length, y - 2 * scale);
  }
  ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = "#985b3d";
  ctx.lineWidth = Math.max(1.15, scale * 1.6);
  ctx.stroke(ridge);
}

function sandSpray(ctx, screenX, ground, scale, run) {
  const length = Math.min(78, run.vx * 0.22);
  ctx.lineCap = "round";
  for (let i = 0; i < 6; i++) {
    const age = (run.x / 81 + i / 6) % 1;
    const behind = 7 + age * length;
    const x = screenX - behind * scale;
    const hop = Math.sin(age * Math.PI) * (4 + i * 1.2);
    const y = ground + (terrainY(run.x - behind) - hop) * scale;
    ctx.strokeStyle = `rgba(255,233,184,${0.8 * (1 - age)})`;
    ctx.lineWidth = Math.max(1, scale * 1.6);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - (2 + age * 5) * scale, y + scale);
    ctx.stroke();
  }
}

function rider(ctx, x, y, size, run, held) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(run.angle);
  ctx.scale(size, size);
  const tuck = held ? 3 : 0;
  const ink = "#223d43";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // Board, boots and the rider's bent legs share the same contact point.
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.moveTo(-17, -2);
  ctx.quadraticCurveTo(-4, 0.2, 9, -2.3);
  ctx.quadraticCurveTo(16, -3.3, 19, -6);
  ctx.quadraticCurveTo(16, -0.6, 9, 0);
  ctx.quadraticCurveTo(-9, 2.6, -17, -2);
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-9, -1);
  ctx.lineTo(-3, -8 + tuck);
  ctx.lineTo(-4, -14 + tuck);
  ctx.moveTo(-4, -14 + tuck);
  ctx.lineTo(5, -9 + tuck);
  ctx.lineTo(6.5, -2);
  ctx.stroke();
  ctx.translate(0, tuck);

  // Rigging and folded paper-like panels keep the wing readable at phone size.
  ctx.lineWidth = 0.95;
  ctx.beginPath();
  ctx.moveTo(-21, -29);
  ctx.lineTo(6, -16);
  ctx.lineTo(17, -36);
  ctx.moveTo(-2, -32);
  ctx.lineTo(6, -16);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-28, -28);
  ctx.lineTo(-11, -35);
  ctx.lineTo(18, -38);
  ctx.lineTo(8, -29);
  ctx.lineTo(-8, -30);
  ctx.closePath();
  ctx.fillStyle = "#31575a";
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-20, -30);
  ctx.lineTo(-11, -35);
  ctx.lineTo(16, -37);
  ctx.lineTo(-7, -31);
  ctx.fillStyle = "#f5d99e";
  ctx.fill();

  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.moveTo(-9, -12);
  ctx.lineTo(-5, -21);
  ctx.lineTo(-1, -23);
  ctx.lineTo(3, -16);
  ctx.lineTo(-1, -12);
  ctx.closePath();
  ctx.fill();
  ctx.lineWidth = 2.3;
  ctx.beginPath();
  ctx.moveTo(-1, -20);
  ctx.lineTo(3, -16);
  ctx.lineTo(7, -18);
  ctx.stroke();
  ctx.fillStyle = "#f4d8a2";
  ctx.beginPath();
  ctx.arc(-1.6, -24.4, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = "#a34030";
  ctx.beginPath();
  ctx.moveTo(-1, -23);
  ctx.lineTo(-8, -21);
  ctx.lineTo(-16, -23);
  ctx.lineTo(-22, -21);
  ctx.lineTo(-15, -20);
  ctx.lineTo(-8, -18);
  ctx.fill();
  ctx.restore();
}

export function drawDunes(ctx, width, height, run, visual) {
  if (width <= 0 || height <= 0) return;
  const scale = Math.min(width / 730, height / 350, 1.4);
  const screenX = width * 0.235;
  const left = run.x - screenX / scale;
  const ground = height * 0.72;
  const riderY = ground + run.y * scale;
  // Follow a particularly high flight without letting the ground disappear.
  const lift = Math.max(0, height * 0.25 - riderY);
  const drift = visual.reducedMotion ? 0 : run.x * scale;
  const progress = Math.max(0, Math.min(1, 1 - run.remaining / 45));

  ctx.save();
  sky(ctx, width, height, progress);
  mesas(ctx, width, height, drift * 0.065);
  duneBand(ctx, width, height, drift * 0.15, height * 0.585, height * 0.072, height * 0.71, "#dfb785", "#ada58c");
  duneBand(ctx, width, height, drift * 0.32, height * 0.68, height * 0.13, height * 0.99, "#e9bb87", "#c59b74");
  foreground(ctx, width, height, left, ground + lift, scale);
  ctx.fillStyle = paperGrain(ctx);
  ctx.fillRect(0, 0, width, height);
  if (visual.phase === "running" && visual.held && run.grounded && !visual.reducedMotion) {
    sandSpray(ctx, screenX, ground + lift, scale, run);
  }
  const riderSize = Math.max(0.77, Math.min(1.55, scale * 1.35));
  rider(ctx, screenX, riderY + lift, riderSize, run, visual.held);
  ctx.restore();
}
