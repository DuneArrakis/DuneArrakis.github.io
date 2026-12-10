const ROUND_SECONDS = 45;
const MIN_SPEED = 78;
const MAX_SPEED = 365;
const PIXELS_PER_METRE = 12;

export function terrainY(x) {
  const phase = x * 0.0122 + 0.37 * Math.sin(x * 0.0038);
  return 52 * Math.sin(phase) + 15 * Math.sin(x * 0.0044) + 5 * Math.sin(x * 0.0233 + 0.35);
}

function gradeAt(x) {
  return (terrainY(x + 1) - terrainY(x - 1)) / 2;
}

function limitSpeed(speed) {
  return Math.max(MIN_SPEED, Math.min(MAX_SPEED, speed));
}

export function createRun() {
  const slope = gradeAt(0);
  return {
    x: 0, y: terrainY(0), vx: 150, vy: 150 * slope,
    grounded: true, angle: Math.atan(slope),
    remaining: ROUND_SECONDS, distance: 0, landings: 0, smoothLandings: 0,
    wasHeld: false, charge: 0, rise: 0, releaseWindow: 0, crestWindow: 0
  };
}

// Coordinates grow downwards. A positive grade is a downhill run.
function rideGround(run, held, released, dt) {
  const slope = gradeAt(run.x);
  const downhill = Math.max(0, slope);
  if (slope < 0) run.rise -= slope * run.vx * dt;
  else if (slope > 0.14) run.rise = 0;
  if (held) {
    run.charge = Math.min(1, run.charge + 3.1 * downhill * dt);
    run.releaseWindow = 0;
  }
  // A release just before the trough or just after the crest still feels deliberate.
  run.releaseWindow = released ? 0.16 : Math.max(0, run.releaseWindow - dt);
  run.crestWindow = slope < 0 ? 0.16 : Math.max(0, run.crestWindow - dt);
  if (run.releaseWindow > 0 && run.crestWindow > 0 && run.charge >= 0.15) {
    // The height climbed since the trough determines how much stored
    // momentum can become lift. Releasing at the bottom only gives a hop.
    const ramp = Math.min(1, run.rise / 82);
    run.vx = limitSpeed(run.vx + 100 * ramp * run.charge);
    run.vy = -Math.max(84 + ramp * (18 + 48 * run.charge), (0.10 - slope) * run.vx);
    run.grounded = false;
    run.charge = 0;
    run.rise = 0;
    run.releaseWindow = 0;
    run.crestWindow = 0;
    run.angle = Math.atan2(run.vy, run.vx);
    return 'launch';
  }
  if (!held && run.releaseWindow === 0) run.charge = 0;

  const gravity = 180 * slope / (1 + slope * slope);
  const pressure = held ? 205 * downhill + 90 * Math.min(0, slope) : 0;
  run.vx = limitSpeed(run.vx + (gravity + pressure - 0.50 * (run.vx - 125)) * dt);
  run.x += run.vx * dt;
  run.y = terrainY(run.x);
  const nextSlope = gradeAt(run.x);
  run.vy = run.vx * nextSlope;
  run.angle = Math.atan(nextSlope);
  return '';
}

function glide(run, held, dt) {
  run.vy += (held ? 860 : 440) * dt;
  run.vx = limitSpeed(run.vx - 10 * dt);
  run.x += run.vx * dt;
  run.y += run.vy * dt;
  run.angle = Math.atan2(run.vy, run.vx);
  const surface = terrainY(run.x);
  if (run.y < surface) return '';

  const slope = gradeAt(run.x);
  const impact = run.vy - slope * run.vx;
  const smooth = slope > 0.08 && impact < 420;
  // Project velocity onto the landing slope. A soft downhill landing carries
  // descent speed into the next dune; hitting its windward face scrubs speed.
  const projected = (run.vx + slope * run.vy) / (1 + slope * slope);
  run.vx = limitSpeed(smooth ? Math.max(run.vx, projected) + 9 : projected * 0.74);
  run.y = surface;
  run.vy = run.vx * slope;
  run.angle = Math.atan(slope);
  run.grounded = true;
  run.landings++;
  if (smooth) run.smoothLandings++;
  return smooth ? 'smooth' : 'rough';
}

export function stepRun(run, held, dt) {
  if (run.remaining <= 0 || dt <= 0) return '';
  const elapsed = Math.min(dt, run.remaining);
  const released = run.wasHeld && !held;
  run.wasHeld = held;
  const event = run.grounded ? rideGround(run, held, released, elapsed) : glide(run, held, elapsed);
  run.remaining = Math.max(0, run.remaining - elapsed);
  run.distance = Math.floor(run.x / PIXELS_PER_METRE);
  return event;
}
