import fs from "node:fs";
import path from "node:path";

export function loadDotEnv(envPath = path.resolve(".env")) {
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key && !process.env[key]) {
      process.env[key] = val;
    }
  }
}

function createWavBuffer(pcmBuffer, sampleRate = 24000, numChannels = 1, bitsPerSample = 16) {
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);

  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // Audio format 1 = PCM
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcmBuffer.length, 40);

  return Buffer.concat([header, pcmBuffer]);
}

function computeRmsFrames(pcmBuffer, sampleRate, windowSec = 0.02) {
  const samplesPerWin = Math.max(1, Math.floor(sampleRate * windowSec));
  const totalSamples = Math.floor(pcmBuffer.length / 2);
  const numFrames = Math.max(1, Math.floor(totalSamples / samplesPerWin));
  const rms = new Float64Array(numFrames);

  for (let f = 0; f < numFrames; f++) {
    let sumSq = 0;
    const base = f * samplesPerWin;
    for (let i = 0; i < samplesPerWin; i++) {
      const s = pcmBuffer.readInt16LE((base + i) * 2) / 32768.0;
      sumSq += s * s;
    }
    rms[f] = Math.sqrt(sumSq / samplesPerWin);
  }
  return { rms, windowSec, samplesPerWin };
}

function trimSilencePcm(pcmBuffer, sampleRate) {
  const { rms, samplesPerWin } = computeRmsFrames(pcmBuffer, sampleRate, 0.02);
  let maxRms = 0;
  for (const v of rms) if (v > maxRms) maxRms = v;
  const thresh = Math.max(0.004, maxRms * 0.035);

  let first = 0;
  while (first < rms.length - 1 && rms[first] < thresh) first++;
  let last = rms.length - 1;
  while (last > first && rms[last] < thresh) last--;

  const padLeadFrames = 3; // 60ms
  const padTailFrames = 12; // 240ms
  const startFrame = Math.max(0, first - padLeadFrames);
  const endFrame = Math.min(rms.length, last + padTailFrames + 1);

  const startByte = startFrame * samplesPerWin * 2;
  const endByte = Math.min(pcmBuffer.length, endFrame * samplesPerWin * 2);
  return pcmBuffer.subarray(startByte, endByte - (endByte % 2));
}

function findSceneBoundaries(pcmBuffer, sampleRate, spokenWeights) {
  const nScenes = spokenWeights.length;
  const totalDuration = pcmBuffer.length / 2 / sampleRate;
  if (nScenes <= 1) return [0, totalDuration];

  const { rms, windowSec } = computeRmsFrames(pcmBuffer, sampleRate, 0.02);
  const nFrames = rms.length;

  // Smooth RMS over ~140ms (7 frames) to detect true breath/sentence pauses
  const smooth = new Float64Array(nFrames);
  for (let i = 0; i < nFrames; i++) {
    let sum = 0;
    let cnt = 0;
    for (let d = -3; d <= 3; d++) {
      const j = i + d;
      if (j >= 0 && j < nFrames) {
        sum += rms[j];
        cnt++;
      }
    }
    smooth[i] = sum / cnt;
  }

  const sorted = Array.from(smooth).sort((a, b) => a - b);
  const refEnergy = Math.max(0.005, sorted[Math.floor(sorted.length * 0.7)] || 0.05);

  const totalWeight = spokenWeights.reduce((a, b) => a + b, 0);
  const cumFracs = [];
  let acc = 0;
  for (let i = 0; i < nScenes - 1; i++) {
    acc += spokenWeights[i];
    cumFracs.push(acc / totalWeight);
  }

  // Dynamic programming over candidate frames for the (nScenes - 1) cuts
  const kCuts = nScenes - 1;
  const minGapFrames = Math.max(50, Math.floor(1.8 / windowSec)); // >= 1.8s per scene
  const dp = Array.from({ length: kCuts }, () => new Float64Array(nFrames).fill(1e12));
  const parent = Array.from({ length: kCuts }, () => new Int32Array(nFrames).fill(-1));

  for (let c = 0; c < kCuts; c++) {
    const expFrame = cumFracs[c] * nFrames;
    const tolFrames = Math.max(40, nFrames * 0.14);
    const lo = Math.max((c + 1) * minGapFrames, Math.floor(expFrame - tolFrames * 1.6));
    const hi = Math.min(
      nFrames - (kCuts - c) * minGapFrames,
      Math.ceil(expFrame + tolFrames * 1.6)
    );

    for (let f = lo; f <= hi; f++) {
      const normEnergy = Math.min(2.5, smooth[f] / refEnergy);
      const distPenalty = Math.pow((f - expFrame) / tolFrames, 2);
      const localCost = 3.5 * normEnergy + 2.2 * distPenalty;

      if (c === 0) {
        dp[c][f] = localCost;
      } else {
        let bestPrev = -1;
        let bestVal = 1e12;
        const prevLo = Math.max(c * minGapFrames, Math.floor(cumFracs[c - 1] * nFrames - tolFrames * 1.6));
        const prevHi = Math.min(f - minGapFrames, Math.ceil(cumFracs[c - 1] * nFrames + tolFrames * 1.6));
        for (let pf = prevLo; pf <= prevHi; pf++) {
          if (dp[c - 1][pf] < bestVal) {
            bestVal = dp[c - 1][pf];
            bestPrev = pf;
          }
        }
        if (bestPrev !== -1) {
          dp[c][f] = bestVal + localCost;
          parent[c][f] = bestPrev;
        }
      }
    }
  }

  // Backtrack
  let bestLast = -1;
  let bestScore = 1e12;
  for (let f = 0; f < nFrames; f++) {
    if (dp[kCuts - 1][f] < bestScore) {
      bestScore = dp[kCuts - 1][f];
      bestLast = f;
    }
  }

  if (bestLast === -1) {
    // Fallback proportional boundaries
    return [0, ...cumFracs.map((fr) => fr * totalDuration), totalDuration];
  }

  const cutFrames = new Array(kCuts);
  let cur = bestLast;
  for (let c = kCuts - 1; c >= 0; c--) {
    cutFrames[c] = cur;
    cur = parent[c][cur];
  }

  return [0, ...cutFrames.map((f) => f * windowSec), totalDuration];
}

function alignWordsInSlice(pcmSlice, sampleRate, displayText, tokenExpander) {
  const rawTokens = displayText
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0 && t !== "—");
  const sliceDur = pcmSlice.length / 2 / sampleRate;
  if (rawTokens.length === 0) return [];

  // Weight each display token by its spoken syllable/char length + punctuation pause
  const weights = rawTokens.map((tok) => {
    const spoken = tokenExpander(tok).replace(/[^\p{L}\p{N}]/gu, "");
    let w = Math.max(2, spoken.length);
    if (/[।.!?]$/.test(tok) || tok.includes("...")) w += 5;
    else if (/[,;:—]$/.test(tok)) w += 3;
    return w;
  });
  const totalW = weights.reduce((a, b) => a + b, 0);

  // Use voiced activity curve inside slice so words lock to actual speech frames
  const { rms, windowSec } = computeRmsFrames(pcmSlice, sampleRate, 0.01);
  let maxR = 0;
  for (const v of rms) if (v > maxR) maxR = v;
  const floor = Math.max(0.003, maxR * 0.06);

  const activity = new Float64Array(rms.length + 1);
  for (let i = 0; i < rms.length; i++) {
    // Voiced frames advance clock fast; pause frames advance slowly
    const act = rms[i] >= floor ? 1.0 : 0.18;
    activity[i + 1] = activity[i] + act;
  }
  const totalAct = Math.max(1e-6, activity[rms.length]);

  function actFractionToTime(frac) {
    const target = frac * totalAct;
    let lo = 0;
    let hi = rms.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (activity[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    return Math.min(sliceDur, lo * windowSec);
  }

  const words = [];
  let cumW = 0;
  for (let i = 0; i < rawTokens.length; i++) {
    const startFrac = cumW / totalW;
    cumW += weights[i];
    const endFrac = cumW / totalW;
    const start = Number(actFractionToTime(startFrac).toFixed(4));
    const end = Number(Math.max(start + 0.06, actFractionToTime(endFrac)).toFixed(4));
    words.push({
      word: rawTokens[i].replace(/\.\.\./g, ""),
      start,
      end,
    });
  }
  return words;
}

export async function synthesizeGeminiSingleTake({
  scenes,
  speechTexts,
  tokenExpander,
  lang = "hi",
  voiceName = "Puck",
  model = "gemini-2.5-flash-preview-tts",
  outWavPath,
}) {
  loadDotEnv();
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is missing. Add GEMINI_API_KEY=your_key to .env (free at https://aistudio.google.com/apikey)."
    );
  }

  const stylePrompt =
    lang === "hi"
      ? `Audio Profile: Warm, charismatic Indian personal-finance creator (like Ankur Warikoo) recording a high-retention YouTube Short.
Scene & Direction: Speak naturally to a friend in conversational Indian Hinglish/Hindi with real human warmth, subtle natural breaths, curiosity on the opening hook, crisp emphasis on numbers, and a brisk, engaging conversational rhythm. Leave a clear ~0.45 second pause between each paragraph. Speak ONLY the script paragraphs below:\n\n`
      : `Audio Profile: Warm, charismatic Indian personal-finance creator (like Ankur Warikoo) recording a high-retention YouTube Short.
Scene & Direction: Speak naturally to a friend in conversational Indian English with real human warmth, subtle breaths, crisp emphasis on numbers, and an engaging brisk cadence. Leave a clear ~0.45 second pause between each paragraph. Speak ONLY the script paragraphs below:\n\n`;

  const fullPrompt = stylePrompt + speechTexts.join("\n\n");

  const payload = JSON.stringify({
    contents: [{ parts: [{ text: fullPrompt }] }],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName,
          },
        },
      },
    },
  });

  const ttsModels = [model, "gemini-2.5-pro-preview-tts"];
  let res = null;
  let lastErr = "";

  outer: for (const candidateModel of [...new Set(ttsModels)]) {
    const endpoints = [
      `https://generativelanguage.googleapis.com/v1beta/models/${candidateModel}:generateContent?key=${encodeURIComponent(apiKey)}`,
      `https://aiplatform.googleapis.com/v1/publishers/google/models/${candidateModel}:generateContent?key=${encodeURIComponent(apiKey)}`,
    ];

    for (let attemptIdx = 0; attemptIdx < 3; attemptIdx++) {
      for (const endpoint of endpoints) {
        const attempt = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: payload,
        });
        if (attempt.ok) {
          res = attempt;
          break outer;
        }
        const errBody = (await attempt.text()).slice(0, 350);
        lastErr = `${candidateModel} HTTP ${attempt.status}: ${errBody}`;

        // Rate limit or transient server overload -> wait and retry
        if (attempt.status === 429 || attempt.status === 500 || attempt.status === 503) {
          const waitMs = (attemptIdx + 1) * 18000;
          console.warn(
            `Gemini TTS (${candidateModel}) returned ${attempt.status}; retrying in ${waitMs / 1000}s...`
          );
          await new Promise((r) => setTimeout(r, waitMs));
          break;
        }
        if (
          attempt.status !== 400 &&
          attempt.status !== 401 &&
          attempt.status !== 403 &&
          attempt.status !== 404
        ) {
          break;
        }
      }
    }
  }

  if (!res) {
    throw new Error(`Gemini TTS failed — ${lastErr}`);
  }

  const json = await res.json();
  const part = json?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!part) {
    throw new Error(
      `Gemini TTS returned no audio inlineData: ${JSON.stringify(json).slice(0, 300)}`
    );
  }

  const mimeType = part.inlineData.mimeType || "audio/L16;rate=24000";
  const rateMatch = mimeType.match(/rate=(\d+)/i);
  const sampleRate = rateMatch ? parseInt(rateMatch[1], 10) : 24000;

  let rawBuf = Buffer.from(part.inlineData.data, "base64");
  if (rawBuf.subarray(0, 4).toString("ascii") === "RIFF") {
    rawBuf = rawBuf.subarray(44);
  }

  const trimmedPcm = trimSilencePcm(rawBuf, sampleRate);
  const wavBuf = createWavBuffer(trimmedPcm, sampleRate, 1, 16);
  fs.writeFileSync(outWavPath, wavBuf);

  const spokenWeights = speechTexts.map(
    (s) => Math.max(8, s.replace(/[^\p{L}\p{N}]/gu, "").length)
  );
  const boundaries = findSceneBoundaries(trimmedPcm, sampleRate, spokenWeights);

  const sceneSpecs = scenes.map((scene, idx) => {
    const startSec = boundaries[idx];
    const endSec = boundaries[idx + 1];
    const startByte = Math.floor(startSec * sampleRate) * 2;
    const endByte = Math.min(trimmedPcm.length, Math.floor(endSec * sampleRate) * 2);
    const slice = trimmedPcm.subarray(startByte, Math.max(startByte + 2, endByte));

    const words = alignWordsInSlice(slice, sampleRate, scene.narration, tokenExpander);

    return {
      scene_index: scene.scene_index,
      role: scene.role,
      headline: scene.on_screen_headline,
      component: scene.visual?.component ?? "big_stat",
      data: scene.visual?.data ?? {},
      start_sec: Number(startSec.toFixed(4)),
      duration_sec: Number((endSec - startSec).toFixed(4)),
      words,
    };
  });

  const totalDuration = boundaries[boundaries.length - 1];
  return { totalDuration, sceneSpecs };
}
