# Free Daily 8:00 AM Cloud Deployment Guide (GitHub Actions)

This project runs **100% free** on GitHub Actions (`ubuntu-latest` cron runner—no credit card, no server maintenance).

Every morning around **8:00 AM IST** (`02:30 UTC`), [daily-shorts.yml](.github/workflows/daily-shorts.yml):
1. Scrapes fresh topic inspiration from `@warikoo/shorts`, 25 rotating finance pillars, and **live Trending Indian Finance/Business RSS headlines**.
2. Filters out every previously covered topic in [published-history.json](published-history.json) so topics **never repeat**.
3. Computes deterministic verified Indian rupee math, writes conversational Hinglish scripts, generates single-take **Gemini 2.5 TTS** voiceovers, and renders 30fps `1080×1920` Shorts on Linux via Skia (`@napi-rs/canvas`) + `ffmpeg`.
4. Uploads **5 Shorts** to your YouTube channel, auto-scheduled to go **Public** across peak Indian viewing slots (**8:30 AM, 11:30 AM, 2:30 PM, 5:30 PM, and 8:30 PM IST**).
5. Commits the updated `published-history.json` and `episodes/*.json` back to your repo so tomorrow's run knows everything uploaded today.

---

## Step 1: Make Your Google OAuth Token Permanent (1-Time Check)
In [Google Cloud Console → Google Auth Platform / OAuth Consent Screen → Audience](https://console.cloud.google.com/apis/credentials/consent):
- Ensure **Publishing status** is set to **"In production"** (not *"Testing"*).
- *Why:* Google expires refresh tokens after 7 days while an OAuth app is in *"Testing"* mode. Clicking **Publish App** (no review needed for your own account) keeps `youtube_token.json` working indefinitely.

---

## Step 2: Push This Repo to GitHub (Private Repo Recommended)
Create a new **Private** (or Public) repository on GitHub (e.g. `finance-shorts-pipeline`), then run locally:

```bash
git add .
git commit -m "feat: automated daily 8am warikoo + trending shorts pipeline"
git branch -M main
git remote add origin https://github.com/<YOUR_USERNAME>/finance-shorts-pipeline.git
git push -u origin main
```

*(Note: `.env`, `client_secret.json`, and `youtube_token.json` are protected in `.gitignore` and will NOT be pushed to git.)*

---

## Step 3: Add 3 GitHub Actions Secrets
In your GitHub repository, go to **Settings → Secrets and variables → Actions → New repository secret** and add these 3 secrets:

1. **`GEMINI_API_KEY`**
   Paste the `GEMINI_API_KEY` value from your local `.env`.

2. **`YOUTUBE_CLIENT_SECRET_JSON`**
   Paste the entire JSON contents of your local `client_secret.json` (run `pbcopy < client_secret.json` on Mac to copy it cleanly).

3. **`YOUTUBE_TOKEN_JSON`**
   Paste the entire JSON contents of your local `youtube_token.json` (run `pbcopy < youtube_token.json` on Mac to copy it cleanly).

---

## Step 4: Test Immediately in 1 Click
1. Open your GitHub repo → **Actions** tab → **Daily 8AM Finance Shorts (5 Videos)**.
2. Click **Run workflow** (set `count` to `1` for a quick 90-second test, or `5` for a full day's batch).
3. After that, the cron schedule (`30 2 * * *`) will automatically run every morning around **8:00 AM IST**.
