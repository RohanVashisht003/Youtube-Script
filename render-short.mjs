import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync, spawn } from "node:child_process";
import { loadDotEnv, synthesizeGeminiSingleTake } from "./scripts/tts_gemini.mjs";

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const key = argv[i];
    if (key.startsWith("--")) {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        args[key.slice(2)] = true;
      } else {
        args[key.slice(2)] = next;
        i++;
      }
    }
  }
  return args;
}

function indianNumberToSpeech(numStr, lang = "en") {
  const n = Number(numStr.replace(/,/g, ""));
  if (!Number.isFinite(n)) return numStr;
  const hi = lang === "hi";
  const parts = [];
  let rem = Math.floor(n);
  if (rem >= 10000000) {
    parts.push(`${Math.floor(rem / 10000000)} ${hi ? "करोड़" : "crore"}`);
    rem %= 10000000;
  }
  if (rem >= 100000) {
    parts.push(`${Math.floor(rem / 100000)} ${hi ? "लाख" : "lakh"}`);
    rem %= 100000;
  }
  if (rem >= 1000) {
    parts.push(`${Math.floor(rem / 1000)} ${hi ? "हज़ार" : "thousand"}`);
    rem %= 1000;
  }
  if (rem > 0 || parts.length === 0) {
    parts.push(String(rem));
  }
  return parts.join(" ");
}

function toSpeechText(narration, lang = "en") {
  if (lang === "hi") {
    return narration
      .replace(/₹\s*([\d,]+)/g, (_, num) => `${indianNumberToSpeech(num, "hi")} रुपये`)
      .replace(/%/g, " परसेंट");
  }
  return narration
    .replace(/₹\s*([\d,]+)/g, (_, num) => `${indianNumberToSpeech(num, "en")} rupees`)
    .replace(/%/g, " percent");
}

function getAudioDuration(filePath) {
  const out = execFileSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      filePath,
    ],
    { encoding: "utf8" }
  ).trim();
  return parseFloat(out);
}

async function renderPipeToMp4(planPath, audioPath, outPath, fps) {
  const canvasScript = path.resolve("scripts/render_frames_canvas.mjs");
  return new Promise((resolve, reject) => {
    const renderer = spawn(process.execPath, [canvasScript, planPath], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    const ffmpeg = spawn(
      "ffmpeg",
      [
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-s",
        "1080x1920",
        "-r",
        String(fps),
        "-i",
        "pipe:0",
        "-i",
        audioPath,
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-preset",
        "fast",
        "-crf",
        "19",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        "-shortest",
        outPath,
      ],
      { stdio: ["pipe", "ignore", "pipe"] }
    );

    let ffErr = "";
    ffmpeg.stderr.on("data", (d) => {
      ffErr += d.toString();
    });

    renderer.stdout.pipe(ffmpeg.stdin);

    renderer.on("error", reject);
    ffmpeg.on("error", reject);
    ffmpeg.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited ${code}: ${ffErr.slice(-400)}`));
    });
  });
}

async function main() {
  loadDotEnv();
  const args = parseArgs(process.argv);
  if (!args.episode) {
    console.error(
      "Usage: node render-short.mjs --episode ./episodes/sip-step-up-10pct-15y-hi.json [--tts gemini|edge] [--voice Puck]"
    );
    process.exit(1);
  }

  const episodePath = path.resolve(args.episode);
  const episode = JSON.parse(fs.readFileSync(episodePath, "utf8"));
  const outPath = path.resolve(
    args.out ?? path.join("out", `${episode.episode_id}.mp4`)
  );
  const lang = episode.language ?? "en";
  const ttsProvider = args.tts ?? "gemini";
  const fps = 30;

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "short-render-"));

  try {
    const scenes = episode.scenes ?? [];
    if (scenes.length === 0) throw new Error("Episode has no scenes.");

    const voicePath = path.join(tmpDir, "voice.wav");
    let sceneSpecs = [];
    let totalDuration = 0;

    if (ttsProvider === "gemini") {
      const geminiVoice = args.voice ?? "Puck";
      const rawGeminiWav = path.join(tmpDir, "gemini_raw.wav");
      const speechTexts = scenes.map((s) => toSpeechText(s.narration, lang));

      console.log(
        `Generating single-take human voiceover via Gemini 2.5 TTS (voice: ${geminiVoice})...`
      );
      const res = await synthesizeGeminiSingleTake({
        scenes,
        speechTexts,
        tokenExpander: (tok) => toSpeechText(tok, lang),
        lang,
        voiceName: geminiVoice,
        outWavPath: rawGeminiWav,
      });
      sceneSpecs = res.sceneSpecs;
      totalDuration = res.totalDuration;

      execFileSync(
        "ffmpeg",
        [
          "-y",
          "-i",
          rawGeminiWav,
          "-af",
          "loudnorm=I=-15:TP=-1.5:LRA=9",
          "-ar",
          "44100",
          "-ac",
          "2",
          voicePath,
        ],
        { stdio: "ignore" }
      );
    } else {
      const edgeVoice =
        args.voice ?? (lang === "hi" ? "hi-IN-MadhurNeural" : "en-IN-PrabhatNeural");
      const rate = args.rate ?? "+12%";
      const pythonBin = path.resolve(".venv/bin/python3");
      const ttsScript = path.resolve("scripts/tts_edge.py");
      const gapSec = 0.12;
      const sceneWavs = [];
      let cursor = 0;

      console.log(
        `Generating edge-tts voiceover (${edgeVoice}, ${rate}) with word timestamps...`
      );
      for (const scene of scenes) {
        const mp3Path = path.join(tmpDir, `scene_${scene.scene_index}.mp3`);
        const wordsPath = path.join(tmpDir, `scene_${scene.scene_index}.json`);
        const wavPath = path.join(tmpDir, `scene_${scene.scene_index}.wav`);
        const speech = toSpeechText(scene.narration, lang);

        execFileSync(pythonBin, [ttsScript, speech, edgeVoice, rate, mp3Path, wordsPath], {
          stdio: "inherit",
        });

        execFileSync(
          "ffmpeg",
          [
            "-y",
            "-i",
            mp3Path,
            "-af",
            `apad=pad_dur=${gapSec}`,
            "-ar",
            "44100",
            "-ac",
            "2",
            wavPath,
          ],
          { stdio: "ignore" }
        );

        const dur = getAudioDuration(wavPath);
        const words = JSON.parse(fs.readFileSync(wordsPath, "utf8"));

        sceneWavs.push(wavPath);
        sceneSpecs.push({
          scene_index: scene.scene_index,
          role: scene.role,
          headline: scene.on_screen_headline,
          component: scene.visual?.component ?? "big_stat",
          data: scene.visual?.data ?? {},
          start_sec: cursor,
          duration_sec: dur,
          words,
        });
        cursor += dur;
      }
      totalDuration = cursor;

      const audioListPath = path.join(tmpDir, "audio.txt");
      fs.writeFileSync(
        audioListPath,
        sceneWavs.map((p) => `file '${p}'`).join("\n") + "\n"
      );
      execFileSync(
        "ffmpeg",
        [
          "-y",
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          audioListPath,
          "-af",
          "loudnorm=I=-15:TP=-1.5:LRA=9",
          voicePath,
        ],
        { stdio: "ignore" }
      );
    }

    console.log(`Total voiceover duration: ${totalDuration.toFixed(2)}s`);

    // Mix subtle warm ambient background bed + soft scene-change pop SFX
    const finalAudioPath = path.join(tmpDir, "mix.wav");
    const popDelays = sceneSpecs
      .slice(1)
      .map((s) => Math.round(s.start_sec * 1000));

    let filterComplex = `[0:a]volume=1.0[v];`;
    filterComplex += `sine=frequency=110:sample_rate=44100:duration=${totalDuration.toFixed(2)},lowpass=f=220,volume=0.022[pad1];`;
    filterComplex += `sine=frequency=165:sample_rate=44100:duration=${totalDuration.toFixed(2)},lowpass=f=260,volume=0.015[pad2];`;
    filterComplex += `[pad1][pad2]amix=inputs=2:normalize=0,afade=t=in:d=0.4,afade=t=out:st=${Math.max(0, totalDuration - 0.6).toFixed(2)}:d=0.6[bed];`;

    const mixInputs = ["[v]", "[bed]"];
    popDelays.forEach((ms, i) => {
      filterComplex += `sine=frequency=520:sample_rate=44100:duration=0.07,afade=t=out:st=0.01:d=0.06,volume=0.12,adelay=${ms}|${ms}[pop${i}];`;
      mixInputs.push(`[pop${i}]`);
    });
    filterComplex += `${mixInputs.join("")}amix=inputs=${mixInputs.length}:duration=first:normalize=0,alimiter=limit=0.95[out]`;

    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-i",
        voicePath,
        "-filter_complex",
        filterComplex,
        "-map",
        "[out]",
        "-ar",
        "44100",
        "-ac",
        "2",
        finalAudioPath,
      ],
      { stdio: "ignore" }
    );

    const planPath = path.join(tmpDir, "plan.json");
    fs.writeFileSync(
      planPath,
      JSON.stringify(
        {
          fps,
          total_duration: totalDuration,
          title: episode.metadata.title_variants?.[0] ?? "",
          disclaimer: episode.compliance?.educational_disclaimer ?? "",
          scenes: sceneSpecs,
        },
        null,
        2
      )
    );

    console.log(
      `Rendering ${Math.ceil(totalDuration * fps)} animated 1080x1920 frames @ ${fps}fps (Skia Canvas)...`
    );
    await renderPipeToMp4(planPath, finalAudioPath, outPath, fps);

    const stats = fs.statSync(outPath);
    console.log(
      `Done! Rendered ${outPath} (${(stats.size / 1024 / 1024).toFixed(2)} MB, ${totalDuration.toFixed(1)}s)`
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("Render failed:", err.message);
  process.exit(1);
});
