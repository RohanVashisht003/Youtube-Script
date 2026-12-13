import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { loadDotEnv } from "./scripts/tts_gemini.mjs";

const HISTORY_PATH = path.resolve("published-history.json");

const WARIKOO_SEARCH_PILLARS = [
  "FD inflation real return",
  "home loan prepayment EMI",
  "delay SIP 5 years compounding",
  "buy car 20 4 10 rule EMI",
  "50 30 20 salary budget rule",
  "rent vs buy house India",
  "term insurance vs endowment ULIP",
  "emergency fund 6 months salary",
  "lumpsum vs SIP market timing",
  "lifestyle inflation salary hike",
  "gold investment vs FD return",
  "rule of 72 money double",
  "health insurance medical inflation India",
  "NPS vs PPF retirement tax saving",
  "no cost EMI hidden processing fee",
  "index fund vs active mutual fund",
  "SWP systematic withdrawal plan monthly income",
  "credit score CIBIL loan interest difference",
  "iPhone EMI vs SIP opportunity cost",
  "education loan tax deduction compounding",
  "old vs new income tax regime India",
  "child education inflation 15 years",
  "personal loan trap vs emergency fund",
  "sovereign gold ETF vs physical gold making charges",
  "FIRE retirement 25x annual expense rule",
];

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

function readHistory() {
  if (!fs.existsSync(HISTORY_PATH)) return [];
  return JSON.parse(fs.readFileSync(HISTORY_PATH, "utf8"));
}

function formatIndianRupees(num) {
  const rounded = Math.round(num);
  const sign = rounded < 0 ? "-" : "";
  const s = String(Math.abs(rounded));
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

function evaluateCalcSteps(calcSteps) {
  const env = {};
  const verifiedFacts = [];
  const rawValues = {};

  for (const step of calcSteps) {
    const expr = String(step.expr).trim();
    // Allow only safe arithmetic, Math.pow/round/floor/abs/min/max, and F01..F99 refs
    const stripped = expr
      .replace(/\bMath\.(pow|round|floor|ceil|abs|min|max)\b/g, "")
      .replace(/\bF\d{2}\b/g, "");
    if (!/^[\d\s+\-*/().,]+$/.test(stripped)) {
      throw new Error(`Unsafe expression in ${step.fact_id}: "${expr}"`);
    }

    const fn = new Function(
      ...Object.keys(env),
      `"use strict"; return (${expr});`
    );
    const val = Number(fn(...Object.values(env)));
    if (!Number.isFinite(val)) {
      throw new Error(`Non-finite value for ${step.fact_id}: "${expr}" -> ${val}`);
    }

    let formatted;
    let numericStored = val;
    switch (step.format) {
      case "inr":
        numericStored = Math.round(val);
        formatted = formatIndianRupees(numericStored);
        break;
      case "pct":
        numericStored = Math.round(val * 100) / 100;
        formatted = `${numericStored}%`;
        break;
      case "pct1":
        numericStored = Number(val.toFixed(1));
        formatted = `${numericStored.toFixed(1)}%`;
        break;
      case "years":
        numericStored = Math.round(val);
        formatted = `${numericStored} years`;
        break;
      case "months":
        numericStored = Math.round(val);
        formatted = `${numericStored} months`;
        break;
      default:
        numericStored = Math.round(val);
        formatted = String(numericStored);
    }

    env[step.fact_id] = numericStored;
    rawValues[step.fact_id] = numericStored;
    verifiedFacts.push({
      fact_id: step.fact_id,
      label: step.label,
      formatted_value: formatted,
      source_id: "S01",
    });
  }

  return { verifiedFacts, rawValues };
}

function validateGroundedShort(episode) {
  const allowedNumbers = new Set();
  for (const fact of episode.verified_facts ?? []) {
    const matches = String(fact.formatted_value).match(/\d+(?:[.,]\d+)*/g) ?? [];
    for (const m of matches) allowedNumbers.add(m.replace(/,/g, ""));
  }

  const numberPattern = /(?:[₹$€]\s*\d+(?:[.,]\d+)*|\d+(?:[.,]\d+)*\s*%)/g;
  const stray = [];
  for (const scene of episode.scenes ?? []) {
    const text = `${scene.narration ?? ""} ${scene.on_screen_headline ?? ""}`;
    for (const token of text.match(numberPattern) ?? []) {
      const normalized = token.replace(/[^\d.]/g, "");
      if (!allowedNumbers.has(normalized)) {
        stray.push(`scene ${scene.scene_index}: "${token}"`);
      }
    }
  }
  return stray;
}

async function scrapeWarikooTitles(pillarQuery) {
  const urls = [
    "https://www.youtube.com/@warikoo/shorts",
    `https://www.youtube.com/@warikoo/search?query=${encodeURIComponent(pillarQuery)}`,
  ];
  const found = new Set();

  for (const url of urls) {
    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          "Accept-Language": "en-US,en;q=0.9",
        },
      });
      if (!res.ok) continue;
      const html = await res.text();
      const patterns = [
        /"headline":\{"simpleText":"([^"]+)"\}/g,
        /"title":\{"runs":\[\{"text":"([^"]+)"\}\]/g,
        /"accessibilityText":"([^"]+) - play Short"/g,
      ];
      for (const pat of patterns) {
        for (const m of html.matchAll(pat)) {
          const clean = m[1]
            .replace(/#shorts?/gi, "")
            .replace(/,\s*[\d.]+\s*(thousand|million|lakh|crore)?\s*views.*$/i, "")
            .trim();
          if (clean.length >= 12 && clean.length <= 120) {
            found.add(clean);
          }
        }
      }
    } catch {
      // Ignore network hiccup on individual scrape URL
    }
  }
  return [...found].slice(0, 35);
}

async function scrapeTrendingIndiaFinanceRss() {
  const rssUrls = [
    "https://news.google.com/rss/search?q=RBI+OR+SIP+OR+%22Mutual+Fund%22+OR+%22Income+Tax%22+OR+Gold+OR+EMI+OR+FD+India+when:2d&hl=en-IN&gl=IN&ceid=IN:en",
    "https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=en-IN&gl=IN&ceid=IN:en",
  ];
  const headlines = new Set();

  for (const url of rssUrls) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0" },
      });
      if (!res.ok) continue;
      const xml = await res.text();
      for (const m of xml.matchAll(/<item>[\s\S]*?<title>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/title>/g)) {
        const clean = m[1]
          .replace(/&amp;/g, "&")
          .replace(/&quot;/g, '"')
          .replace(/&#39;/g, "'")
          .replace(/\s+-\s+[^-]+$/, "")
          .trim();
        if (clean.length >= 18 && clean.length <= 130) {
          headlines.add(clean);
        }
      }
    } catch {
      // Ignore individual RSS hiccup
    }
  }
  return [...headlines].slice(0, 20);
}

async function callGeminiJson(prompt, apiKey) {
  const models = ["gemini-3-flash-preview", "gemini-flash-latest", "gemini-2.5-flash"];
  let lastErr = "";

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.75,
            responseMimeType: "application/json",
          },
        }),
      });

      if (res.ok) {
        const json = await res.json();
        const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!text) throw new Error(`Empty response from ${model}`);
        return JSON.parse(text);
      }
      const body = (await res.text()).slice(0, 300);
      lastErr = `${model} HTTP ${res.status}: ${body}`;
      if (res.status === 429 || res.status === 500 || res.status === 503) {
        const waitMs = (attempt + 1) * 15000;
        console.warn(`${model} returned ${res.status}; retrying in ${waitMs / 1000}s...`);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      break;
    }
  }
  throw new Error(`All Gemini JSON models failed: ${lastErr}`);
}

async function main() {
  loadDotEnv();
  const args = parseArgs(process.argv);
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is missing in .env");
  }

  const history = readHistory();
  const pillar =
    args.topic ||
    WARIKOO_SEARCH_PILLARS[history.length % WARIKOO_SEARCH_PILLARS.length];

  console.log(`History has ${history.length} past episodes. Discovering fresh @warikoo + trending topics (focus: "${pillar}")...`);
  const [scrapedTitles, trendingHeadlines] = await Promise.all([
    scrapeWarikooTitles(pillar),
    scrapeTrendingIndiaFinanceRss(),
  ]);
  console.log(
    `Found ${scrapedTitles.length} live @warikoo titles and ${trendingHeadlines.length} trending India finance headlines.`
  );

  const excludedSummary = history
    .map(
      (h, i) =>
        `${i + 1}. [${h.episode_id}] (${h.topic_key}): ${h.topic_summary} (Ref: "${h.inspired_by_warikoo_title}")`
    )
    .join("\n");

  // PASS 1: Choose unseen topic + deterministic math steps
  const pass1Prompt = `You are the producer of an Indian personal-finance YouTube Shorts channel inspired by Ankur Warikoo (@warikoo).

ALREADY PUBLISHED TOPICS (STRICTLY FORBIDDEN — DO NOT REPEAT ANY OF THESE CONCEPTS OR ANGLES):
${excludedSummary || "(none yet)"}

LIVE TITLES SCRAPED FROM @warikoo FOR INSPIRATION:
${scrapedTitles.map((t) => `- [warikoo] ${t}`).join("\n")}

LIVE TRENDING INDIAN FINANCE & BUSINESS HEADLINES TODAY:
${trendingHeadlines.map((t) => `- [trending] ${t}`).join("\n")}
${args.topic ? `\nUSER REQUESTED TOPIC FOCUS: "${args.topic}"` : `\nCURRENT ROTATING PILLAR SUGGESTION: "${pillar}"`}

Pick ONE fresh, high-retention Indian personal-finance math topic inspired by @warikoo's content above that is COMPLETELY DIFFERENT from all ALREADY PUBLISHED TOPICS.
Design a crystal-clear, relatable Indian rupee calculation (e.g. FD vs inflation real purchasing power, delaying SIP by 5 years, home loan prepayment saving lakhs of interest, 20/4/10 car buying rule vs huge car EMI, 50/30/20 salary rule, term insurance + SIP vs endowment policy, rent vs buy math, lifestyle inflation trap, etc.).

Return a JSON object with this exact structure:
{
  "episode_id": "unique-kebab-slug-hi",
  "topic_key": "unique_snake_case_concept_key",
  "topic_summary": "One sentence English summary of the exact topic and math",
  "inspired_by_warikoo_title": "The @warikoo title that inspired this episode",
  "series": "fee_traps | monthly_math | policy_explainer | comparison",
  "theme": "danger | growth",
  "assumptions": [
    "Hindi bullet 1 explaining the illustrative parameters clearly",
    "Hindi bullet 2 explaining pre-tax/illustrative return or rate assumptions"
  ],
  "source": {
    "title": "Illustrative financial calculation model",
    "publisher": "Channel Math Model",
    "url": "https://www.investor.gov/financial-tools-calculators/calculators/compound-interest-calculator"
  },
  "calc_steps": [
    { "fact_id": "F01", "label": "English label", "expr": "1000000", "format": "inr" },
    { "fact_id": "F02", "label": "Time horizon", "expr": "20", "format": "years" },
    { "fact_id": "F03", "label": "FD rate", "expr": "7", "format": "pct" }
  ]
}

RULES FOR calc_steps:
- Include 6 to 10 facts (F01, F02, ...) covering EVERY rupee amount, percentage, and time duration you will mention in the script.
- "expr" MUST be pure JavaScript arithmetic using numbers, + - * / ( ), Math.pow(a, b), Math.round(x), and earlier fact IDs (like F01, F02). Note: when an earlier fact has format "pct" with value 7, its numeric variable F03 equals 7 (so use F03 / 100 for 0.07).
- Allowed "format" values: "inr" (formats as ₹10,00,000), "pct" (formats as 7% or 8.5%), "pct1" (formats as 12.0%), "years" (formats as 20 years), "months" (formats as 240 months).
- Ensure episode_id ends with "-hi" and is not in ALREADY PUBLISHED TOPICS.`;

  const spec = await callGeminiJson(pass1Prompt, apiKey);
  if (history.some((h) => h.episode_id === spec.episode_id || h.topic_key === spec.topic_key)) {
    spec.episode_id = `${spec.episode_id.replace(/-hi$/, "")}-${history.length + 1}-hi`;
  }

  const { verifiedFacts, rawValues } = evaluateCalcSteps(spec.calc_steps);
  console.log(`Selected new topic: ${spec.episode_id}`);
  console.log(`Inspired by @warikoo: "${spec.inspired_by_warikoo_title}"`);
  console.log(
    "Verified facts:",
    verifiedFacts.map((f) => `${f.fact_id}=${f.formatted_value}`).join(", ")
  );

  // PASS 2: Write conversational Warikoo-style Hinglish script strictly grounded in verifiedFacts
  const factsTable = verifiedFacts
    .map(
      (f) =>
        `- ${f.fact_id} (${f.label}): EXACT STRING = "${f.formatted_value}" | RAW NUMBER = ${rawValues[f.fact_id]}`
    )
    .join("\n");

  const pass2Prompt = `Write a 5-scene high-retention YouTube Short script in conversational Indian Hinglish (Devanagari script + natural English finance words like FD, SIP, EMI, Tax, Inflation, Salary, Return) in the punchy, friendly style of Ankur Warikoo (@warikoo).

TOPIC: ${spec.topic_summary}
THEME: "${spec.theme}" ("danger" = red warning visuals for traps/losses; "growth" = emerald green visuals for wealth gain)

VERIFIED FACTS (YOU MUST ONLY USE THESE EXACT FORMATTED STRINGS FOR ANY ₹ OR % NUMBER IN narration AND on_screen_headline):
${factsTable}

CRITICAL COMPLIANCE RULES:
1. Every single ₹ amount or % percentage appearing in "narration" or "on_screen_headline" MUST match one of the EXACT STRING values above character-for-character!
   - NEVER write abbreviations like "₹10L", "₹38.7L", "₹50K", or unverified percentages like "100%" or "50%" inside "narration" or "on_screen_headline" unless that exact number is in VERIFIED FACTS!
   - Short labels like "₹38.7L" ARE allowed ONLY inside visual.data.leftShort, visual.data.rightShort, and visual.data.gapBadge.
2. Conversational Hinglish voiceover ("narration"):
   - Sound like a warm, smart friend talking directly to you ("सोचो...", "मान लो...", "लेकिन असली खेल यहाँ है —", "तो अगली बार..."), NEVER formal textbook Hindi ("मान लीजिए", "अतः").
   - Keep each scene's narration crisp (14 to 20 words) so total video duration stays comfortably around 40–48 seconds.
   - No guaranteed return promises.

Return JSON with this exact schema:
{
  "metadata": {
    "title_variants": ["Catchy Hindi/Hinglish Short Title 1 (<= 90 chars)", "Title 2", "Title 3"],
    "description": "1-2 sentence Hindi/Hinglish summary of the illustrative math.",
    "tags": ["tag1", "tag2", "tag3", "personal finance india", "hindi shorts"],
    "pinned_comment": "उदाहरण गणना: 1-sentence assumption note in Hindi."
  },
  "scenes": [
    {
      "scene_index": 0,
      "role": "hook",
      "start_sec": 0,
      "duration_sec": 8,
      "narration": "...",
      "on_screen_headline": "Short punchy headline (<= 26 chars)",
      "fact_refs": ["F01"],
      "visual": {
        "component": "big_stat",
        "data": {
          "theme": "${spec.theme}",
          "badge": "UPPERCASE ENGLISH/HINGLISH BADGE (<= 30 chars)",
          "value": 123456,
          "subtitle": "Short Hindi/Hinglish context line"
        }
      }
    },
    {
      "scene_index": 1,
      "role": "context",
      "start_sec": 8,
      "duration_sec": 10,
      "narration": "...",
      "on_screen_headline": "...",
      "fact_refs": ["F01", "F02"],
      "visual": {
        "component": "callout_card",
        "data": {
          "rows": [
            { "label": "Short Label 1", "value": "Exact value 1" },
            { "label": "Short Label 2", "value": "Exact value 2" },
            { "label": "Short Label 3", "value": "Exact value 3" }
          ]
        }
      }
    },
    {
      "scene_index": 2,
      "role": "math_step",
      "start_sec": 18,
      "duration_sec": 10,
      "narration": "...",
      "on_screen_headline": "...",
      "fact_refs": ["F03"],
      "visual": {
        "component": "line_growth",
        "data": {
          "theme": "${spec.theme}",
          "header": "UPPERCASE CHART HEADER",
          "startLabel": "Year 1",
          "target": 123456,
          "rate": 1.10
        }
      }
    },
    {
      "scene_index": 3,
      "role": "comparison",
      "start_sec": 28,
      "duration_sec": 10,
      "narration": "...",
      "on_screen_headline": "...",
      "fact_refs": ["F04", "F05"],
      "visual": {
        "component": "bar_compare",
        "data": {
          "theme": "${spec.theme}",
          "header": "Hindi/Hinglish comparison header",
          "leftLabel": "Option A (<= 12 chars)",
          "leftValue": 100000,
          "leftShort": "₹1.00L",
          "rightLabel": "Option B (<= 12 chars)",
          "rightValue": 250000,
          "rightShort": "₹2.50L",
          "gapBadge": "+₹1.50L GAP"
        }
      }
    },
    {
      "scene_index": 4,
      "role": "takeaway",
      "start_sec": 38,
      "duration_sec": 10,
      "narration": "...",
      "on_screen_headline": "...",
      "fact_refs": ["F05"],
      "visual": {
        "component": "fee_drain",
        "data": {
          "theme": "${spec.theme}",
          "header": "UPPERCASE TAKEAWAY RULE",
          "pill": "₹1,50,000 का फर्क",
          "body": "Two punchy lines of Hindi/Hinglish takeaway separated by \\n"
        }
      }
    }
  ]
}`;

  let drafted = await callGeminiJson(pass2Prompt, apiKey);

  let episode = {
    episode_id: spec.episode_id,
    format: "short",
    series: spec.series || "monthly_math",
    language: "hi",
    target_duration_sec: 45,
    metadata: drafted.metadata,
    assumptions: spec.assumptions,
    verified_facts: verifiedFacts,
    scenes: drafted.scenes,
    sources: [
      {
        source_id: "S01",
        title: spec.source?.title || "Illustrative financial calculation",
        publisher: spec.source?.publisher || "Channel Math Model",
        as_of_date: new Date().toISOString().slice(0, 10),
        url:
          spec.source?.url ||
          "https://www.investor.gov/financial-tools-calculators/calculators/compound-interest-calculator",
      },
    ],
    compliance: {
      educational_disclaimer:
        "केवल शैक्षिक उदाहरण के लिए, यह व्यक्तिगत निवेश या टैक्स सलाह नहीं है।",
      contains_realistic_synthetic_media: false,
      no_guaranteed_return_claims: true,
    },
  };

  // Self-heal if any stray ₹ or % token slipped into narration/headline
  let stray = validateGroundedShort(episode);
  if (stray.length > 0) {
    console.log(`Auto-fixing stray number tokens (${stray.join(", ")})...`);
    const fixPrompt = `Fix ONLY the offending scenes in this JSON array so that none of these ungrounded tokens appear in "narration" or "on_screen_headline": ${stray.join(", ")}.
Allowed ₹ and % values MUST come ONLY from: ${verifiedFacts.map((f) => f.formatted_value).join(", ")} (or write the number in Hindi words without ₹ or % if it's a generic phrase like "पूरा बिल" instead of "100%").
Return the corrected "scenes" JSON array ONLY:\n${JSON.stringify(episode.scenes, null, 2)}`;
    episode.scenes = await callGeminiJson(fixPrompt, apiKey);
    stray = validateGroundedShort(episode);
    if (stray.length > 0) {
      throw new Error(`Still found ungrounded numbers after auto-fix: ${stray.join(", ")}`);
    }
  }

  const episodeRelPath = path.join("episodes", `${episode.episode_id}.json`);
  const videoRelPath = path.join("out", `${episode.episode_id}.mp4`);
  fs.mkdirSync(path.resolve("episodes"), { recursive: true });
  fs.writeFileSync(path.resolve(episodeRelPath), JSON.stringify(episode, null, 2));
  console.log(`Saved grounded episode JSON: ${episodeRelPath}`);

  // Render Short with Gemini 2.5 TTS + 30fps Swift motion graphics
  const voiceArgs = args.voice ? ["--voice", args.voice] : [];
  execFileSync(
    "node",
    ["render-short.mjs", "--episode", episodeRelPath, "--out", videoRelPath, ...voiceArgs],
    { stdio: "inherit" }
  );

  let youtubeUrl = null;
  if (!args["no-upload"]) {
    console.log("Uploading Short to YouTube...");
    const uploadArgs = [
      "upload-short.mjs",
      "--episode",
      episodeRelPath,
      "--video",
      videoRelPath,
    ];
    if (args["publish-at"]) {
      uploadArgs.push("--publish-at", args["publish-at"]);
    } else if (args.privacy) {
      uploadArgs.push("--privacy", args.privacy);
    }
    const uploadOut = execFileSync("node", uploadArgs, { encoding: "utf8" });
    process.stdout.write(uploadOut);
    const urlMatch = uploadOut.match(/https:\/\/youtube\.com\/shorts\/[\w-]+/);
    youtubeUrl = urlMatch ? urlMatch[0] : null;
  }

  // Record in published-history.json so this topic is NEVER repeated
  history.push({
    episode_id: episode.episode_id,
    topic_key: spec.topic_key,
    topic_summary: spec.topic_summary,
    inspired_by_warikoo_title: spec.inspired_by_warikoo_title,
    episode_path: episodeRelPath,
    video_path: videoRelPath,
    youtube_url: youtubeUrl,
    publish_at: args["publish-at"] || null,
    created_at: new Date().toISOString(),
  });
  fs.writeFileSync(HISTORY_PATH, JSON.stringify(history, null, 2));
  console.log(`Recorded "${episode.episode_id}" in published-history.json (total: ${history.length}).`);
}

main().catch((err) => {
  console.error("next-warikoo-short failed:", err.message);
  process.exit(1);
});
