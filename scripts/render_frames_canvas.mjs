import fs from "node:fs";
import path from "node:path";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fontsDir = path.resolve(__dirname, "..", "assets", "fonts");

GlobalFonts.registerFromPath(path.join(fontsDir, "Poppins-ExtraBold.ttf"), "PoppinsBlack");
GlobalFonts.registerFromPath(path.join(fontsDir, "Poppins-Bold.ttf"), "PoppinsBold");
GlobalFonts.registerFromPath(path.join(fontsDir, "Hind-Bold.ttf"), "HindBold");

const FONT_STACK = '"PoppinsBlack", "HindBold", "PoppinsBold", sans-serif';
const FONT_BODY = '"HindBold", "PoppinsBold", sans-serif';

const WIDTH = 1080;
const HEIGHT = 1920;

function clamp(x, lo = 0, hi = 1) {
  return Math.min(hi, Math.max(lo, x));
}

function easeOutCubic(t) {
  const x = clamp(t);
  return 1 - Math.pow(1 - x, 3);
}

function easeOutBack(t) {
  const x = clamp(t);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

function hexRgba(hexStr, alpha = 1) {
  const h = hexStr.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function formatIndian(value) {
  const v = Math.round(value);
  const sign = v < 0 ? "-" : "";
  const s = String(Math.abs(v));
  if (s.length <= 3) return `${sign}₹${s}`;
  const last3 = s.slice(-3);
  let rest = s.slice(0, -3);
  const groups = [];
  while (rest.length > 2) {
    groups.unshift(rest.slice(-2));
    rest = rest.slice(0, -2);
  }
  if (rest.length > 0) groups.unshift(rest);
  return `${sign}₹${groups.join(",")},${last3}`;
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawRoundedBox(ctx, x, y, w, h, r, fill, stroke = null, lineWidth = 2) {
  roundRectPath(ctx, x, y, w, h, r);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

function drawGlow(ctx, cx, cy, radius, hexColor, alpha) {
  const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
  grad.addColorStop(0, hexRgba(hexColor, alpha));
  grad.addColorStop(1, hexRgba(hexColor, 0));
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();
}

function wrapLines(ctx, text, maxWidth) {
  const paragraphs = String(text || "").split("\n");
  const lines = [];
  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const test = `${current} ${words[i]}`;
      if (ctx.measureText(test).width <= maxWidth) {
        current = test;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines;
}

function drawWrappedText(ctx, text, x, y, maxWidth, lineHeight, {
  font,
  color,
  align = "left",
  shadow = false,
  maxLines = 4,
}) {
  ctx.save();
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textBaseline = "top";
  ctx.textAlign = align;
  if (shadow) {
    ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
    ctx.shadowBlur = 12;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 4;
  }
  const lines = wrapLines(ctx, text, maxWidth).slice(0, maxLines);
  const drawX = align === "center" ? x + maxWidth / 2 : align === "right" ? x + maxWidth : x;
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], drawX, y + i * lineHeight);
  }
  ctx.restore();
}

function drawAnimatedVisual(ctx, component, data, area, localT, duration) {
  const enter = easeOutCubic(localT / 0.45);
  const yOffset = (1 - enter) * 48;
  const cx = area.x;
  const cy = area.y + yOffset;
  const cw = area.w;
  const ch = area.h;

  drawRoundedBox(ctx, cx, cy, cw, ch, 40, hexRgba("#11192C", 0.92), "#2A3B5E", 2.5);

  const green = "#22C55E";
  const amber = "#F59E0B";
  const red = "#EF4444";
  const cyan = "#38BDF8";
  const muted = "#94A3B8";
  const white = "#F8FAFC";

  const isDanger = data?.theme === "danger";
  const accentStroke = isDanger ? red : green;
  const accentBg = isDanger ? "#3B1219" : "#143326";
  const accentText = isDanger ? "#FCA5A5" : "#86EFAC";

  switch (component) {
    case "big_stat": {
      const targetVal = data?.value ?? 447156;
      const countP = easeOutCubic((localT - 0.1) / Math.min(1.8, duration * 0.55));
      const val = Math.round(targetVal * countP);
      const pulse = 1 + 0.025 * Math.sin(localT * 6);

      const badgeW = 580;
      const badgeX = cx + (cw - badgeW) / 2;
      const badgeY = cy + 64;
      drawRoundedBox(ctx, badgeX, badgeY, badgeW, 58, 29, accentBg, accentStroke, 2);
      drawWrappedText(ctx, data?.badge || "KEY FINANCIAL INSIGHT", badgeX + 16, badgeY + 13, badgeW - 32, 34, {
        font: `800 24px ${FONT_STACK}`,
        color: accentText,
        align: "center",
        maxLines: 1,
      });

      const bigSize = Math.round(104 * pulse);
      drawWrappedText(ctx, formatIndian(val), cx + 24, cy + ch / 2 - 68, cw - 48, bigSize + 14, {
        font: `900 ${bigSize}px ${FONT_STACK}`,
        color: white,
        align: "center",
        shadow: true,
        maxLines: 1,
      });

      drawWrappedText(ctx, data?.subtitle || "", cx + 52, cy + ch - 135, cw - 104, 42, {
        font: `700 30px ${FONT_BODY}`,
        color: muted,
        align: "center",
        maxLines: 2,
      });
      break;
    }

    case "callout_card": {
      const items = (data?.rows || []).slice(0, 3);
      const rowColors = [cyan, white, green];
      const delays = [0.05, 0.45, 0.9];
      let ry = cy + 64;

      items.forEach((item, idx) => {
        const delay = delays[idx] ?? 0.5;
        const p = easeOutBack((localT - delay) / 0.45);
        const slideX = (1 - clamp((localT - delay) / 0.35)) * -110;
        const alpha = clamp((localT - delay) / 0.25);
        if (alpha > 0.01) {
          const rx = cx + 48 + slideX;
          const rw = cw - 96;
          drawRoundedBox(
            ctx,
            rx,
            ry,
            rw,
            132,
            24,
            hexRgba("#1B2742", alpha),
            hexRgba("#334770", alpha),
            2
          );
          drawWrappedText(ctx, item.label, rx + 34, ry + 44, 380, 44, {
            font: `700 31px ${FONT_BODY}`,
            color: hexRgba(muted, alpha),
            align: "left",
            maxLines: 1,
          });
          const vSize = Math.round(39 * Math.min(1.04, Math.max(0.82, p)));
          drawWrappedText(ctx, item.value, rx + rw - 440, ry + 40, 406, 52, {
            font: `800 ${vSize}px ${FONT_STACK}`,
            color: hexRgba(rowColors[idx % rowColors.length], alpha),
            align: "right",
            maxLines: 1,
          });
        }
        ry += 162;
      });
      break;
    }

    case "line_growth": {
      const targetVal = data?.target ?? 1000000;
      const growthRate = Math.max(1.01, data?.rate ?? 1.11);
      const drawP = easeOutCubic((localT - 0.1) / Math.min(2.4, duration * 0.65));
      const currentVal = Math.round(targetVal * drawP);
      const lineCol = isDanger ? red : green;

      drawWrappedText(ctx, data?.header || "COMPOUNDING CURVE", cx + 48, cy + 44, cw - 96, 40, {
        font: `800 27px ${FONT_STACK}`,
        color: lineCol,
        align: "left",
        maxLines: 1,
      });

      const chartX = cx + 64;
      const chartY = cy + 120;
      const chartW = cw - 128;
      const chartH = ch - 250;

      ctx.strokeStyle = "#23314D";
      ctx.lineWidth = 1.5;
      for (let i = 0; i <= 4; i++) {
        const gy = chartY + (chartH * i) / 4;
        ctx.beginPath();
        ctx.moveTo(chartX, gy);
        ctx.lineTo(chartX + chartW, gy);
        ctx.stroke();
      }

      const steps = 60;
      const maxStep = Math.max(1, Math.round(steps * drawP));
      const pts = [];
      for (let s = 0; s <= maxStep; s++) {
        const t = s / steps;
        const yr = t * 15;
        const norm = (Math.pow(growthRate, yr) - 1) / (Math.pow(growthRate, 15) - 1);
        const px = chartX + chartW * t;
        const py = chartY + chartH - chartH * norm * 0.9;
        pts.push({ x: px, y: py });
      }

      // Area fill
      ctx.beginPath();
      ctx.moveTo(chartX, chartY + chartH);
      for (const pt of pts) ctx.lineTo(pt.x, pt.y);
      const lastPt = pts[pts.length - 1];
      ctx.lineTo(lastPt.x, chartY + chartH);
      ctx.closePath();
      ctx.fillStyle = hexRgba(lineCol, 0.22);
      ctx.fill();

      // Curve stroke
      ctx.beginPath();
      pts.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
      ctx.strokeStyle = lineCol;
      ctx.lineWidth = 8;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke();

      drawGlow(ctx, lastPt.x, lastPt.y, 34, lineCol, 0.55);
      ctx.fillStyle = white;
      ctx.beginPath();
      ctx.arc(lastPt.x, lastPt.y, 12, 0, Math.PI * 2);
      ctx.fill();

      drawWrappedText(ctx, data?.startLabel || "Year 1", chartX, cy + ch - 90, 220, 40, {
        font: `700 26px ${FONT_BODY}`,
        color: muted,
        align: "left",
        maxLines: 1,
      });
      drawWrappedText(ctx, formatIndian(currentVal), chartX + chartW - 400, cy + ch - 96, 400, 48, {
        font: `900 39px ${FONT_STACK}`,
        color: white,
        align: "right",
        maxLines: 1,
      });
      break;
    }

    case "bar_compare": {
      const lVal = Math.max(1, data?.leftValue ?? 50000);
      const rVal = Math.max(1, data?.rightValue ?? 141021);
      const maxVal = Math.max(lVal, rVal, 1);
      const lowP = easeOutCubic((localT - 0.05) / 0.9);
      const highP = easeOutCubic((localT - 0.45) / 1.0);

      drawWrappedText(ctx, data?.header || "COMPARISON", cx + 48, cy + 42, cw - 96, 42, {
        font: `800 28px ${FONT_BODY}`,
        color: muted,
        align: "left",
        maxLines: 1,
      });

      const barAreaX = cx + 90;
      const barBaseY = cy + ch - 115;
      const barAreaW = cw - 180;
      const barMaxH = ch - 280;
      const barW = 230;

      const lowH = Math.max(14, barMaxH * (lVal / maxVal) * 0.88 * lowP);
      const highH = Math.max(14, barMaxH * (rVal / maxVal) * 0.88 * highP);

      const leftX = barAreaX + 34;
      const rightX = barAreaX + barAreaW - barW - 34;

      const leftCol = isDanger ? cyan : amber;
      const rightCol = isDanger ? red : green;

      drawRoundedBox(ctx, leftX, barBaseY - lowH, barW, lowH, 20, leftCol);
      drawRoundedBox(ctx, rightX, barBaseY - highH, barW, highH, 20, rightCol);

      drawWrappedText(ctx, data?.leftShort || "", leftX - 35, barBaseY - lowH - 54, barW + 70, 46, {
        font: `900 36px ${FONT_STACK}`,
        color: leftCol,
        align: "center",
        maxLines: 1,
      });
      if (highP > 0.05) {
        drawWrappedText(ctx, data?.rightShort || "", rightX - 35, barBaseY - highH - 54, barW + 70, 46, {
          font: `900 36px ${FONT_STACK}`,
          color: white,
          align: "center",
          maxLines: 1,
        });
      }

      drawWrappedText(ctx, data?.leftLabel || "", leftX - 35, barBaseY + 20, barW + 70, 40, {
        font: `700 27px ${FONT_BODY}`,
        color: muted,
        align: "center",
        maxLines: 1,
      });
      drawWrappedText(ctx, data?.rightLabel || "", rightX - 35, barBaseY + 20, barW + 70, 40, {
        font: `700 27px ${FONT_BODY}`,
        color: muted,
        align: "center",
        maxLines: 1,
      });

      if (localT > 1.25 && data?.gapBadge) {
        const badgeA = clamp((localT - 1.25) / 0.35);
        const pillW = 360;
        const pillX = cx + (cw - pillW) / 2;
        const pillY = cy + 102;
        drawRoundedBox(
          ctx,
          pillX,
          pillY,
          pillW,
          56,
          28,
          hexRgba(accentBg, badgeA),
          hexRgba(accentStroke, badgeA),
          2
        );
        drawWrappedText(ctx, data.gapBadge, pillX + 12, pillY + 12, pillW - 24, 36, {
          font: `800 25px ${FONT_STACK}`,
          color: hexRgba(accentText, badgeA),
          align: "center",
          maxLines: 1,
        });
      }
      break;
    }

    default: {
      const pulse = 1 + 0.02 * Math.sin(localT * 7);
      drawWrappedText(ctx, data?.header || "KEY TAKEAWAY", cx + 48, cy + 56, cw - 96, 42, {
        font: `800 28px ${FONT_STACK}`,
        color: cyan,
        align: "center",
        maxLines: 1,
      });

      const pillX = cx + 74;
      const pillY = cy + 200;
      const pillW = cw - 148;
      drawRoundedBox(ctx, pillX, pillY, pillW, 122, 28, accentBg, accentStroke, 3);

      const pSize = Math.round(58 * pulse);
      drawWrappedText(ctx, data?.pill || "", pillX + 20, pillY + 26, pillW - 40, pSize + 12, {
        font: `900 ${pSize}px ${FONT_STACK}`,
        color: accentText,
        align: "center",
        shadow: true,
        maxLines: 1,
      });

      drawWrappedText(ctx, data?.body || "", cx + 56, cy + ch - 230, cw - 112, 48, {
        font: `700 33px ${FONT_BODY}`,
        color: white,
        align: "center",
        maxLines: 3,
      });
      break;
    }
  }
}

function drawKineticCaptions(ctx, words, localT) {
  if (!words || words.length === 0) return;

  const chunkSize = 4;
  const chunks = [];
  for (let i = 0; i < words.length; i += chunkSize) {
    chunks.push(words.slice(i, i + chunkSize));
  }

  let activeChunk = chunks[0];
  let activeWordIndex = 0;
  for (const chunk of chunks) {
    const first = chunk[0];
    const last = chunk[chunk.length - 1];
    if (localT >= first.start - 0.05 && localT <= last.end + 0.35) {
      activeChunk = chunk;
      break;
    } else if (localT > last.end) {
      activeChunk = chunk;
    }
  }
  activeChunk.forEach((w, idx) => {
    if (localT >= w.start - 0.04) activeWordIndex = idx;
  });

  // Layout words across 1 or 2 centered lines inside 940px safe zone
  const maxWidth = WIDTH - 140;
  const tokens = activeChunk.map((w, idx) => ({
    text: String(w.word || "").toUpperCase(),
    active: idx === activeWordIndex,
  }));

  ctx.save();
  ctx.textBaseline = "middle";
  ctx.shadowColor = "rgba(0, 0, 0, 0.95)";
  ctx.shadowBlur = 14;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 4;

  const measureToken = (tok) => {
    ctx.font = `${tok.active ? 900 : 800} ${tok.active ? 60 : 53}px ${FONT_STACK}`;
    return ctx.measureText(tok.text).width;
  };

  const spaceW = 20;
  const lines = [];
  let curLine = [];
  let curW = 0;
  for (const tok of tokens) {
    const w = measureToken(tok);
    const nextW = curLine.length === 0 ? w : curW + spaceW + w;
    if (curLine.length > 0 && nextW > maxWidth) {
      lines.push({ items: curLine, width: curW });
      curLine = [{ ...tok, width: w }];
      curW = w;
    } else {
      curLine.push({ ...tok, width: w });
      curW = nextW;
    }
  }
  if (curLine.length > 0) lines.push({ items: curLine, width: curW });

  const baseCenterY = lines.length === 1 ? 1425 : 1395;
  const lineGap = 76;

  lines.forEach((line, lIdx) => {
    let x = (WIDTH - line.width) / 2;
    const y = baseCenterY + lIdx * lineGap;
    line.items.forEach((item) => {
      ctx.font = `${item.active ? 900 : 800} ${item.active ? 60 : 53}px ${FONT_STACK}`;
      ctx.fillStyle = item.active ? "#FDE047" : "#FFFFFF";
      ctx.textAlign = "left";
      ctx.fillText(item.text, x, y);
      x += item.width + spaceW;
    });
  });

  ctx.restore();
}

export function renderSingleFrame(ctx, plan, t) {
  let activeScene = plan.scenes[0];
  for (const s of plan.scenes) {
    if (t >= s.start_sec) activeScene = s;
  }
  const localT = Math.max(0, t - activeScene.start_sec);
  const progress = clamp(t / plan.total_duration, 0.02, 1.0);

  // Background gradient (top-down canvas coordinates: y=0 is top!)
  const bgGrad = ctx.createLinearGradient(0, 0, 0, HEIGHT);
  bgGrad.addColorStop(0, "#090E1C");
  bgGrad.addColorStop(1, "#040710");
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // Drifting ambient glow orbs
  const isDanger = activeScene.data?.theme === "danger";
  const moodHex =
    activeScene.component === "bar_compare" && !isDanger
      ? "#F59E0B"
      : isDanger
        ? "#EF4444"
        : activeScene.component === "line_growth"
          ? "#22C55E"
          : "#38BDF8";

  const orbX = 540 + 180 * Math.sin(t * 0.7);
  const orbY = 670 + 120 * Math.cos(t * 0.5);
  drawGlow(ctx, orbX, orbY, 520, moodHex, 0.16);
  drawGlow(ctx, WIDTH - orbX, 1420, 420, "#38BDF8", 0.1);

  // Top progress bar
  drawRoundedBox(ctx, 64, 86, WIDTH - 128, 10, 5, "#1E293B");
  drawRoundedBox(ctx, 64, 86, (WIDTH - 128) * progress, 10, 5, "#FDE047");

  // Role badge
  const roleLabel = String(activeScene.role || "").replace(/_/g, " ").toUpperCase();
  drawRoundedBox(ctx, 64, 140, 280, 52, 26, "#172554", "#38BDF8", 2);
  drawWrappedText(ctx, roleLabel, 64, 152, 280, 34, {
    font: `800 23px ${FONT_STACK}`,
    color: "#7DD3FC",
    align: "center",
    maxLines: 1,
  });

  // Headline
  const hEnter = easeOutCubic(localT / 0.3);
  const hY = 225 - (1 - hEnter) * 26;
  drawWrappedText(ctx, activeScene.headline, 64, hY, WIDTH - 128, 86, {
    font: `900 72px ${FONT_STACK}`,
    color: hexRgba("#F8FAFC", hEnter),
    align: "left",
    shadow: true,
    maxLines: 2,
  });

  // Animated Center Visual Card
  drawAnimatedVisual(
    ctx,
    activeScene.component,
    activeScene.data,
    { x: 64, y: 520, w: WIDTH - 128, h: 660 },
    localT,
    activeScene.duration_sec
  );

  // Kinetic Word-by-Word Captions
  drawKineticCaptions(ctx, activeScene.words, localT);

  // Footer educational disclaimer
  drawWrappedText(ctx, plan.disclaimer, 64, 1615, WIDTH - 128, 30, {
    font: `700 22px ${FONT_BODY}`,
    color: "#64748B",
    align: "center",
    maxLines: 2,
  });
}

async function main() {
  const planPath = process.argv[2];
  const previewPngPath = process.argv[3]; // Optional single-frame test mode
  if (!planPath) {
    console.error("Usage: node render_frames_canvas.mjs <plan.json> [preview.png] [timeSec]");
    process.exit(1);
  }

  const plan = JSON.parse(fs.readFileSync(planPath, "utf8"));
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext("2d");

  if (previewPngPath) {
    const t = Number(process.argv[4] ?? 2.5);
    renderSingleFrame(ctx, plan, t);
    fs.writeFileSync(previewPngPath, canvas.toBuffer("image/png"));
    return;
  }

  const fps = plan.fps || 30;
  const totalFrames = Math.ceil(plan.total_duration * fps);

  for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
    const t = frameIdx / fps;
    renderSingleFrame(ctx, plan, t);
    const rawRgba = canvas.data();
    if (!process.stdout.write(rawRgba)) {
      await once(process.stdout, "drain");
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error("Canvas renderer failed:", err.message);
    process.exit(1);
  });
}
