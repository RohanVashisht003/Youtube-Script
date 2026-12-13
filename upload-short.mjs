import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { google } from "googleapis";

const CLIENT_SECRET_PATH = path.resolve("client_secret.json");
const TOKEN_PATH = path.resolve("youtube_token.json");
const SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.force-ssl",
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

function assertGroundedShort(episode) {
  if (episode.format !== "short") {
    throw new Error(`Expected format "short", got "${episode.format}"`);
  }
  if (episode.compliance?.no_guaranteed_return_claims !== true) {
    throw new Error("compliance.no_guaranteed_return_claims must be true");
  }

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
  if (stray.length > 0) {
    throw new Error(
      `Ungrounded numbers detected outside verified_facts: ${stray.join(", ")}`
    );
  }
}

function buildDescription(episode) {
  const sourceLines = (episode.sources ?? []).map(
    (s) => `- ${s.title} (${s.publisher}, as of ${s.as_of_date}): ${s.url}`
  );
  const assumptionLines = (episode.assumptions ?? []).map((a) => `- ${a}`);

  const blocks = [
    episode.metadata.description.trim(),
    "",
    "Assumptions:",
    ...assumptionLines,
    "",
    "Sources:",
    ...sourceLines,
    "",
    episode.compliance.educational_disclaimer.trim(),
    "",
    "#Shorts #PersonalFinance #Investing",
  ];
  return blocks.join("\n").slice(0, 5000);
}

async function authorize() {
  const secretRaw = process.env.YOUTUBE_CLIENT_SECRET_JSON?.trim()
    ? process.env.YOUTUBE_CLIENT_SECRET_JSON
    : fs.readFileSync(CLIENT_SECRET_PATH, "utf8");
  const raw = JSON.parse(secretRaw);
  const creds = raw.installed ?? raw.web;
  if (!creds) {
    throw new Error("client_secret must contain an 'installed' or 'web' object.");
  }

  const redirectUri = creds.redirect_uris?.[0] ?? "http://localhost";
  const oauth2 = new google.auth.OAuth2(
    creds.client_id,
    creds.client_secret,
    redirectUri
  );

  if (process.env.YOUTUBE_TOKEN_JSON?.trim()) {
    const saved = JSON.parse(process.env.YOUTUBE_TOKEN_JSON);
    oauth2.setCredentials(saved);
    return oauth2;
  }

  if (fs.existsSync(TOKEN_PATH)) {
    const saved = JSON.parse(fs.readFileSync(TOKEN_PATH, "utf8"));
    oauth2.setCredentials(saved);
    return oauth2;
  }

  const authUrl = oauth2.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: SCOPES,
  });

  console.log("Open this URL in your browser and authorize the channel:\n");
  console.log(authUrl);
  console.log(
    "\nAfter redirecting to localhost, copy the 'code' query parameter from the address bar."
  );

  const rl = readline.createInterface({ input, output });
  const code = (await rl.question("Paste authorization code: ")).trim();
  rl.close();

  const { tokens } = await oauth2.getToken(code);
  oauth2.setCredentials(tokens);
  fs.writeFileSync(TOKEN_PATH, JSON.stringify(tokens, null, 2), { mode: 0o600 });
  return oauth2;
}

async function main() {
  const args = parseArgs(process.argv);
  if (!args.episode || !args.video) {
    console.error(
      "Usage: node upload-short.mjs --episode ./ep.json --video ./short.mp4 [--publish-at 2026-12-14T12:30:00Z] [--dry-run]"
    );
    process.exit(1);
  }

  const episodePath = path.resolve(args.episode);
  const videoPath = path.resolve(args.video);
  const episode = JSON.parse(fs.readFileSync(episodePath, "utf8"));

  assertGroundedShort(episode);

  const title = episode.metadata.title_variants[0].slice(0, 100);
  const description = buildDescription(episode);
  const tags = [...new Set([...episode.metadata.tags, "Shorts"])].slice(0, 15);
  const containsSyntheticMedia = Boolean(
    episode.compliance.contains_realistic_synthetic_media
  );

  const requestedPrivacy = args.privacy ?? "private";
  const status = {
    privacyStatus: args["publish-at"] ? "private" : requestedPrivacy,
    selfDeclaredMadeForKids: false,
    containsSyntheticMedia,
  };
  if (args["publish-at"]) {
    status.publishAt = new Date(args["publish-at"]).toISOString();
  }

  if (args["dry-run"]) {
    console.log(
      JSON.stringify(
        {
          episode_id: episode.episode_id,
          videoPath,
          snippet: { title, description, tags, categoryId: "27" },
          status,
          firstComment: episode.metadata.pinned_comment,
        },
        null,
        2
      )
    );
    return;
  }

  if (!fs.existsSync(videoPath)) {
    throw new Error(`Video file not found: ${videoPath}`);
  }

  const auth = await authorize();
  const youtube = google.youtube({ version: "v3", auth });

  const uploadRes = await youtube.videos.insert({
    part: ["snippet", "status"],
    requestBody: {
      snippet: {
        title,
        description,
        tags,
        categoryId: "27", // Education
        defaultLanguage: episode.language === "hi" ? "hi" : "en",
      },
      status,
    },
    media: {
      body: fs.createReadStream(videoPath),
    },
  });

  const videoId = uploadRes.data.id;
  if (status.publishAt) {
    console.log(
      `Scheduled public Short (${status.publishAt}): https://youtube.com/shorts/${videoId}`
    );
  } else {
    console.log(
      `Uploaded ${status.privacyStatus} Short: https://youtube.com/shorts/${videoId}`
    );
  }

  if (episode.metadata.pinned_comment && status.privacyStatus === "public" && !status.publishAt) {
    try {
      await youtube.commentThreads.insert({
        part: ["snippet"],
        requestBody: {
          snippet: {
            videoId,
            topLevelComment: {
              snippet: {
                textOriginal: episode.metadata.pinned_comment,
              },
            },
          },
        },
      });
      console.log("Posted source comment (pin manually in YouTube Studio).");
    } catch (err) {
      console.warn(
        "Comment skipped (comments may be unavailable until public):",
        err.message
      );
    }
  }
}

main().catch((err) => {
  console.error("Upload failed:", err.message);
  process.exit(1);
});
