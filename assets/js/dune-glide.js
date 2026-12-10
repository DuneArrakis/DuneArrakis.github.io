import { createRun, stepRun, terrainY } from "./dune-physics.js";
import { drawDunes } from "./dune-art.js";

const game = document.querySelector("[data-dune-game]");
const canvas = game.querySelector("[data-dune-canvas]");
const context = canvas.getContext("2d", { alpha: false });
const action = game.querySelector("[data-dune-action]");
const feedback = game.querySelector("[data-dune-feedback]");
const distance = game.querySelector("[data-dune-distance]");
const time = game.querySelector("[data-dune-time]");
const record = game.querySelector("[data-dune-best]");
const curtain = game.querySelector("[data-dune-curtain]");
const resultTitle = game.querySelector("[data-dune-result-title]");
const resultNote = game.querySelector("[data-dune-result-note]");
const announcement = game.querySelector("[data-dune-announcement]");

const bestKey = "dune-glide-best-v1";
const fixedStep = 1 / 120;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const format = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 });
let run = createRun();
let phase = "ready";
let pointer = null;
let spaceHeld = false;
let width = 0;
let height = 0;
let frameId = 0;
let lastTime = null;
let accumulated = 0;
let best = readBest();
let cue = "";
let cueUntil = 0;

function readBest() {
  try {
    const value = Number(localStorage.getItem(bestKey));
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function draw() {
  if (!width || !height) return;
  context.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
  drawDunes(context, width, height, run, { phase, held: spaceHeld || pointer !== null, reducedMotion: reducedMotion.matches });
}

function resize() {
  const bounds = canvas.getBoundingClientRect();
  width = bounds.width;
  height = bounds.height;
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  draw();
}

function updateMeters() {
  setText(distance, format.format(run.distance));
  setText(time, String(Math.max(0, Math.ceil(run.remaining))));
  setText(record, best ? format.format(best) : "—");
}

function coaching() {
  if (cue && run.remaining > cueUntil) return cue;
  const held = spaceHeld || pointer !== null;
  if (!run.grounded) return held ? "压低滑翼，准备着陆。" : "正在滑翔，找一道下坡落地。";
  const slope = terrainY(run.x + 1) - terrainY(run.x - 1);
  if (held && slope < 0 && run.charge >= 0.15) {
    // Give a short lead on low dunes where the climb never reaches 80 units.
    const ahead = run.x + run.vx * 0.24;
    const nearCrest = run.rise >= 80 || terrainY(ahead + 1) > terrainY(ahead - 1);
    return nearCrest ? "到坡肩了，松手起飞。" : "正在爬坡，等靠近坡顶再松手。";
  }
  if (held) return "贴坡滑行，带住速度。";
  return slope > 0 ? "下坡了，按住蓄速。" : "滑过坡脊，准备下一道下坡。";
}

function clearInput() {
  spaceHeld = false;
  const captured = pointer;
  pointer = null;
  if (captured !== null && canvas.hasPointerCapture(captured)) canvas.releasePointerCapture(captured);
  run.wasHeld = false;
}

function setPhase(next) {
  phase = next;
  game.dataset.phase = next;
  curtain.hidden = next === "ready" || next === "running";
  action.textContent = { ready: "开始滑翔", running: "暂停", paused: "继续滑翔", over: "再滑一次" }[next];
}

function startOrResume() {
  if (phase === "running") return;
  const resuming = phase === "paused";
  if (!resuming) {
    run = createRun();
    cue = "";
  }
  lastTime = null;
  accumulated = 0;
  setPhase("running");
  updateMeters();
  setText(feedback, coaching());
  announcement.textContent = resuming ? "继续滑翔。" : "滑翔开始，日落前有 45 秒。";
  canvas.focus({ preventScroll: true });
  frameId = requestAnimationFrame(frame);
}

function pause() {
  if (phase !== "running") return;
  cancelAnimationFrame(frameId);
  clearInput();
  setPhase("paused");
  resultTitle.textContent = "已暂停";
  resultNote.textContent = "准备好就继续。";
  setText(feedback, "滑翔已暂停。");
  announcement.textContent = "滑翔已暂停。";
  draw();
}

function finish() {
  clearInput();
  const previousBest = Math.max(best, readBest());
  best = Math.max(previousBest, run.distance);
  if (best > previousBest) {
    try { localStorage.setItem(bestKey, String(best)); } catch { /* The record still works for this visit. */ }
  }
  setPhase("over");
  resultTitle.textContent = "日落了";
  resultNote.textContent = `滑过 ${format.format(run.distance)} 米，顺坡落地 ${run.smoothLandings} 次。`;
  setText(feedback, best > previousBest ? "刷新了本机最远距离。" : "再借一道坡，试着飞得更远。");
  announcement.textContent = resultTitle.textContent + "。" + resultNote.textContent;
  updateMeters();
}

function frame(now) {
  if (phase !== "running") return;
  if (lastTime !== null) accumulated += Math.min((now - lastTime) / 1000, 0.1);
  lastTime = now;
  while (accumulated >= fixedStep && run.remaining > 0) {
    const event = stepRun(run, spaceHeld || pointer !== null, fixedStep);
    if (event === "smooth" || event === "rough") {
      cue = event === "smooth" ? "顺坡落地，速度接上了！" : "迎坡着陆，下道坡再加速。";
      cueUntil = run.remaining - 0.75;
    } else if (event === "launch") {
      cue = "起飞！";
      cueUntil = run.remaining - 0.45;
    }
    accumulated -= fixedStep;
  }
  if (run.remaining <= 0) finish();
  else {
    updateMeters();
    setText(feedback, coaching());
    frameId = requestAnimationFrame(frame);
  }
  draw();
}

function setup() {
  action.disabled = false;
  updateMeters();
  resize();
  new ResizeObserver(resize).observe(canvas);
  reducedMotion.addEventListener("change", draw);
  action.addEventListener("click", () => phase === "running" ? pause() : startOrResume());
  canvas.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    startOrResume();
    canvas.focus({ preventScroll: true });
    pointer = event.pointerId;
    canvas.setPointerCapture(pointer);
  });
  canvas.addEventListener("pointerup", (event) => {
    if (pointer === event.pointerId) pointer = null;
  });
  const interrupted = (event) => { if (pointer === event.pointerId) pause(); };
  canvas.addEventListener("pointercancel", interrupted);
  canvas.addEventListener("lostpointercapture", interrupted);
  canvas.addEventListener("contextmenu", (event) => event.preventDefault());

  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
    const target = event.target;
    if (target !== document.body && !game.contains(target)) return;
    if (event.code === "Space" && (target === document.body || target === canvas)) {
      event.preventDefault();
      if (!event.repeat) {
        startOrResume();
        spaceHeld = true;
      }
    } else if (event.code === "KeyP" || event.code === "Escape") {
      if (event.repeat || (phase !== "running" && phase !== "paused")) return;
      event.preventDefault();
      if (phase === "running") pause();
      else startOrResume();
    }
  });
  document.addEventListener("keyup", (event) => {
    if (event.code === "Space") spaceHeld = false;
  });
  window.addEventListener("blur", pause);
  window.addEventListener("pagehide", pause);
  document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });
}

if (context) setup();
else feedback.textContent = "当前浏览器无法绘制游戏画面。";
