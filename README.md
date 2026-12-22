# 🤖 Telegram-to-LinkedIn Automation Bot

A smart Telegram bot (`@Linkdin_automationbot`) that lets you create and publish thoughtful, human-like LinkedIn posts either from custom topics or automatically fetched trending AI & Technology topics.

---

## ✨ Features

- 💬 **Interactive Telegram Interface**:
  - `/start`: Ask for a topic or pick trending tech/AI.
  - Inline buttons for **Skip Topic**, **Publish to LinkedIn**, **Regenerate**, and **Edit**.
- 🔥 **Real-Time Trending AI & Tech Topics**:
  - Automatically fetches fresh emerging tech/AI news and Google Trends when you skip topic selection.
- 🧠 **Humanic AI Content Engine**:
  - Avoids robotic clichés ("In today's fast-paced digital world...").
  - Expresses personal insights ("apne vichar prakat karna"), structured hooks, actionable bullet points, and high-engagement discussion questions.
- 🚀 **1-Click LinkedIn Publishing**:
  - Preview before posting.
  - Publishes directly to your personal LinkedIn feed via official OAuth 2.0 API.
  - Returns direct live post URL.
- 🔑 **Built-in 1-Click OAuth Helper**:
  - Local setup: run `npm run auth`, click **Allow** in your browser, and tokens auto-save to `.env`.
  - On Render: use `/reconnect` right inside Telegram whenever LinkedIn's 60-day token expires (no laptop or manual copy-paste needed!).

---

## 🚀 Quick Start

### 1. Setup Environment
Your `.env` file is already created with your Telegram Bot Token.

```env
TELEGRAM_BOT_TOKEN=your_telegram_bot_token_here
GEMINI_API_KEY=your_gemini_api_key_here
LINKEDIN_CLIENT_ID=your_linkedin_client_id
LINKEDIN_CLIENT_SECRET=your_linkedin_client_secret
```

### 2. Connect Your LinkedIn Account
1. Open [LinkedIn Developer Portal](https://www.linkedin.com/developers/apps) and click **Create App**.
2. Go to the **Products** tab and add:
   - **Share on LinkedIn**
   - **Sign In with LinkedIn using OpenID Connect**
3. In the **Auth** tab:
   - Copy `Client ID` and `Client Secret` into `.env`.
   - Add `http://localhost:3000/callback` to **Authorized redirect URLs**.
4. In your terminal, run:
   ```bash
   npm run auth
   ```
   Open the displayed link in your browser and click **Allow**. Your tokens and Person ID will automatically be saved into `.env`!

### 3. Add Gemini API Key (Optional for Custom AI Post generation)
- Get a free key at [Google AI Studio](https://aistudio.google.com/).
- Paste it into `.env` under `GEMINI_API_KEY`.
*(If omitted, a smart high-quality humanic template engine will be used automatically).*

### 4. Start the Bot
```bash
npm start
```

Now open Telegram, go to **[@Linkdin_automationbot](https://t.me/Linkdin_automationbot)**, and send `/start`!

---

## 🔄 Reconnecting LinkedIn on Render (60-Day Token Expiry)

LinkedIn standard OAuth access tokens expire every **60 days**. Instead of re-running `npm run auth` locally and manually pasting tokens, you can reconnect straight from Telegram:

### One-Time Setup
1. In the [LinkedIn Developer Portal](https://www.linkedin.com/developers/apps) → your app → **Auth** tab → **Authorized redirect URLs**, add:
   ```text
   https://<your-render-service>.onrender.com/callback
   ```
   *(The bot automatically detects `RENDER_EXTERNAL_URL` on Render, so you don't need to change `LINKEDIN_REDIRECT_URI`.)*
2. *(Recommended — persist across restarts)* In **Render Dashboard → Account Settings → API Keys**, create a scoped API key with:
   - **Services** → **ON**
   - *Web and private services, static sites, background workers, and cron jobs* → **Read**
   - *Environment variables and secret files* → **Read & write**
   - Keep *Environment groups* **OFF**.
3. Add that key to your Render service's **Environment** tab as `RENDER_API_KEY` (`RENDER_SERVICE_ID` is injected automatically by Render).

### Whenever the Token Expires
- Tap the **🔗 Reconnect LinkedIn** button under the expiry error (or send `/reconnect` anytime) in Telegram.
- Approve access in LinkedIn — the bot updates `LINKEDIN_ACCESS_TOKEN` and `LINKEDIN_PERSON_URN` immediately in memory and persists them to Render Environment (or local `.env` when running locally).

---

## 📱 Bot Commands

| Command | Action |
|---|---|
| `/start` | Welcome menu and prompt to enter topic or pick trending AI/Tech |
| `/skip` or `/trend` | Instant search for trending AI/Tech and post draft |
| `/achievement` | Start a personal achievement / certificate post |
| `/reconnect` | Generate a 1-click LinkedIn OAuth reconnect link (aliases: `/auth`, `/login`) |
| `/help` or `/setup` | Detailed setup instructions and troubleshooting |

---

## 🛠 Project Structure

```
├── bot.js               # Telegram bot controller, HTTP health check & OAuth callback server
├── oauth_reconnect.js   # In-bot LinkedIn OAuth reconnect & Render API env persistence
├── index.js             # Render entry point
├── trends.js            # Google Trends & Tech RSS extractor
├── ai.js                # Humanic post generation engine (Gemini API + smart fallback)
├── browse_image.js      # Curated image option fetcher & downloader
├── linkedin.js          # LinkedIn REST API publishing & user info
├── auth.js              # Local OAuth 2.0 login server to auto-configure .env
├── .env.example         # Placeholder environment variable template
├── package.json         # Dependencies and scripts
└── .env                 # Private configuration & tokens (gitignored)
```
