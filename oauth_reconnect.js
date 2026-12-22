const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { getUserProfile } = require('./linkedin');

const ENV_PATH = path.join(__dirname, '.env');
const STATE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const OAUTH_SCOPES = 'openid profile email w_member_social';

// One-time CSRF state store: state -> { chatId, redirectUri, expiresAt }
const pendingStates = new Map();

function cleanEnv(value) {
  return (value || '').trim().replace(/^["']|["']$/g, '').trim();
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isLocalUrl(urlString) {
  try {
    const parsed = new URL(urlString);
    return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

function getRedirectUri(port = process.env.PORT || 3000) {
  const explicit = cleanEnv(process.env.LINKEDIN_REDIRECT_URI);
  const renderUrl = cleanEnv(process.env.RENDER_EXTERNAL_URL).replace(/\/+$/, '');

  if (renderUrl) {
    if (explicit && !isLocalUrl(explicit)) {
      return explicit;
    }
    return `${renderUrl}/callback`;
  }

  return explicit || `http://localhost:${port}/callback`;
}

function pruneExpiredStates() {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) {
      pendingStates.delete(key);
    }
  }
}

function createAuthUrl(chatId, port = process.env.PORT || 3000) {
  const clientId = cleanEnv(process.env.LINKEDIN_CLIENT_ID);
  const clientSecret = cleanEnv(process.env.LINKEDIN_CLIENT_SECRET);

  if (!clientId || !clientSecret) {
    throw new Error('LINKEDIN_CLIENT_ID or LINKEDIN_CLIENT_SECRET is missing in environment variables.');
  }

  pruneExpiredStates();

  const redirectUri = getRedirectUri(port);
  const state = crypto.randomBytes(24).toString('hex');
  pendingStates.set(state, {
    chatId,
    redirectUri,
    expiresAt: Date.now() + STATE_TTL_MS
  });

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    state,
    scope: OAUTH_SCOPES
  });

  return {
    authUrl: `https://www.linkedin.com/oauth/v2/authorization?${params.toString()}`,
    redirectUri,
    state,
    expiresInMinutes: Math.round(STATE_TTL_MS / 60000)
  };
}

function consumeState(state) {
  if (!state) return null;
  pruneExpiredStates();
  const entry = pendingStates.get(state);
  if (!entry) return null;
  pendingStates.delete(state);
  if (entry.expiresAt <= Date.now()) return null;
  return entry;
}

function isTokenError(errMessage) {
  return /expired|invalid.*token|unauthorized|\b401\b|revoked|access token missing|LINKEDIN_ACCESS_TOKEN/i.test(
    String(errMessage || '')
  );
}

function updateLocalEnv(updates) {
  let content = '';
  if (fs.existsSync(ENV_PATH)) {
    content = fs.readFileSync(ENV_PATH, 'utf-8');
  }

  for (const [key, value] of Object.entries(updates)) {
    const regex = new RegExp(`^${key}=.*$`, 'm');
    if (regex.test(content)) {
      content = content.replace(regex, `${key}=${value}`);
    } else {
      content += `\n${key}=${value}`;
    }
  }

  fs.writeFileSync(ENV_PATH, content.trim() + '\n', 'utf-8');
}

async function persistToRenderEnv(updates) {
  const apiKey = cleanEnv(process.env.RENDER_API_KEY);
  const serviceId = cleanEnv(process.env.RENDER_SERVICE_ID);

  if (!apiKey || !serviceId) {
    return { saved: false, reason: 'missing_config' };
  }

  try {
    for (const [key, value] of Object.entries(updates)) {
      await axios.put(
        `https://api.render.com/v1/services/${encodeURIComponent(serviceId)}/env-vars/${encodeURIComponent(key)}`,
        { value: String(value) },
        {
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`
          },
          timeout: 15000
        }
      );
    }
    return { saved: true };
  } catch (err) {
    const detail = err.response?.data?.message || err.response?.data || err.message;
    console.error('Failed to persist LinkedIn token to Render env:', detail);
    return { saved: false, reason: 'api_error', error: String(detail) };
  }
}

function renderHtmlPage(title, heading, bodyHtml, badgeText = '', badgeColor = '#0284c7') {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; display: flex; justify-content: center; align-items: center; min-height: 100vh; margin: 0; background: #0f172a; color: #f8fafc; padding: 20px; box-sizing: border-box; }
    .card { background: #1e293b; padding: 36px; border-radius: 16px; box-shadow: 0 10px 25px rgba(0,0,0,0.5); text-align: center; max-width: 480px; width: 100%; }
    h1 { color: #38bdf8; margin: 0 0 12px; font-size: 26px; }
    p { color: #cbd5e1; line-height: 1.6; margin: 10px 0; }
    code { background: #0f172a; padding: 2px 6px; border-radius: 4px; color: #e2e8f0; }
    .badge { display: inline-block; background: ${badgeColor}; color: white; padding: 6px 14px; border-radius: 20px; font-weight: 600; margin-top: 14px; font-size: 14px; }
    .note { margin-top: 20px; font-size: 13px; color: #94a3b8; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${heading}</h1>
    ${bodyHtml}
    ${badgeText ? `<div class="badge">${escapeHtml(badgeText)}</div>` : ''}
  </div>
</body>
</html>`;
}

function sendHtml(res, statusCode, html) {
  res.writeHead(statusCode, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

/**
 * Handles GET /callback for in-bot LinkedIn OAuth reconnection.
 * Returns true if the request path was /callback and handled, false otherwise.
 */
async function handleOAuthCallback(req, res, { bot } = {}) {
  let parsedUrl;
  try {
    parsedUrl = new URL(req.url || '/', 'http://localhost');
  } catch {
    return false;
  }

  if (parsedUrl.pathname !== '/callback') {
    return false;
  }

  const error = parsedUrl.searchParams.get('error');
  const errorDesc = parsedUrl.searchParams.get('error_description');
  const code = parsedUrl.searchParams.get('code');
  const state = parsedUrl.searchParams.get('state');

  const stateEntry = consumeState(state);
  if (!stateEntry) {
    sendHtml(
      res,
      403,
      renderHtmlPage(
        'Invalid or Expired Link',
        '⚠️ Link Expired or Invalid',
        '<p>This LinkedIn reconnect link is invalid, expired, or already used.</p><p class="note">Open your Telegram bot and send <code>/reconnect</code> to get a fresh link.</p>',
        'Action Required',
        '#dc2626'
      )
    );
    return true;
  }

  if (error) {
    const errText = `${error}${errorDesc ? `: ${errorDesc}` : ''}`;
    if (bot && stateEntry.chatId) {
      await bot.telegram
        .sendMessage(
          stateEntry.chatId,
          `❌ <b>LinkedIn Reconnect Failed</b>\n<code>${escapeHtml(errText)}</code>\n\nSend /reconnect to try again.`,
          { parse_mode: 'HTML' }
        )
        .catch(() => {});
    }
    sendHtml(
      res,
      400,
      renderHtmlPage(
        'Authorization Failed',
        '❌ Authorization Failed',
        `<p>${escapeHtml(errText)}</p><p class="note">Return to Telegram and try <code>/reconnect</code> again.</p>`,
        'Failed',
        '#dc2626'
      )
    );
    return true;
  }

  if (!code) {
    sendHtml(
      res,
      400,
      renderHtmlPage(
        'Missing Code',
        '❌ Missing Authorization Code',
        '<p>LinkedIn did not return an authorization code.</p><p class="note">Return to Telegram and try <code>/reconnect</code> again.</p>',
        'Failed',
        '#dc2626'
      )
    );
    return true;
  }

  try {
    const clientId = cleanEnv(process.env.LINKEDIN_CLIENT_ID);
    const clientSecret = cleanEnv(process.env.LINKEDIN_CLIENT_SECRET);

    const tokenRes = await axios.post(
      'https://www.linkedin.com/oauth/v2/accessToken',
      new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: stateEntry.redirectUri,
        client_id: clientId,
        client_secret: clientSecret
      }).toString(),
      {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: 15000
      }
    );

    const accessToken = tokenRes.data?.access_token;
    const expiresInSec = Number(tokenRes.data?.expires_in) || 5184000;
    if (!accessToken) {
      throw new Error('LinkedIn did not return an access token.');
    }

    const profile = await getUserProfile(accessToken);
    const personUrn = profile.personUrn;
    const userName = profile.name || 'LinkedIn User';
    const expiresInDays = Math.round(expiresInSec / 86400);
    const expiryDate = new Date(Date.now() + expiresInSec * 1000).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });

    // Update live process immediately so publishing works right away
    process.env.LINKEDIN_ACCESS_TOKEN = accessToken;
    process.env.LINKEDIN_PERSON_URN = personUrn;

    const updates = {
      LINKEDIN_ACCESS_TOKEN: accessToken,
      LINKEDIN_PERSON_URN: personUrn
    };

    let persistenceNoteHtml = '';
    let persistenceTelegramText = '';
    let badgeText = 'Ready to Post';

    const renderResult = await persistToRenderEnv(updates);
    if (renderResult.saved) {
      persistenceNoteHtml = '<p>Saved permanently to <strong>Render Environment</strong> (survives restarts &amp; redeploys).</p>';
      persistenceTelegramText = '💾 Saved permanently to Render Environment (restart-safe).';
      badgeText = 'Saved to Render';
    } else if (!cleanEnv(process.env.RENDER_EXTERNAL_URL)) {
      try {
        updateLocalEnv(updates);
        persistenceNoteHtml = '<p>Saved to your local <code>.env</code> file.</p>';
        persistenceTelegramText = '💾 Saved to local .env file.';
        badgeText = 'Saved to .env';
      } catch (fsErr) {
        console.warn('Could not update local .env:', fsErr.message);
        persistenceNoteHtml = '<p>Active in live bot memory (local <code>.env</code> update failed).</p>';
        persistenceTelegramText = '⚠️ Active in live memory only (could not write local .env).';
      }
    } else if (renderResult.reason === 'api_error') {
      persistenceNoteHtml = `<p>Active in live bot memory right now, but failed to update Render env: <code>${escapeHtml(renderResult.error)}</code></p>`;
      persistenceTelegramText = `⚠️ Active in live memory, but Render env update failed (${escapeHtml(renderResult.error)}). Token will reset on restart.`;
      badgeText = 'Live Memory Only';
    } else {
      persistenceNoteHtml = '<p>Active in live bot memory right now. Add <code>RENDER_API_KEY</code> in Render Environment to make future reconnects survive restarts automatically.</p>';
      persistenceTelegramText = '⚠️ Active in live memory only (resets on Render restart).\n💡 Tip: Add <code>RENDER_API_KEY</code> to Render Environment for permanent auto-save.';
      badgeText = 'Live Memory Only';
    }

    console.log(`✅ LinkedIn reconnected via Telegram OAuth: ${userName} (${personUrn}), expires in ${expiresInDays} days`);

    if (bot && stateEntry.chatId) {
      await bot.telegram
        .sendMessage(
          stateEntry.chatId,
          [
            `🎉 <b>LinkedIn Reconnected!</b>`,
            `Account: <b>${escapeHtml(userName)}</b>`,
            `Expires in: <b>${expiresInDays} days</b> (~${escapeHtml(expiryDate)})`,
            ``,
            persistenceTelegramText,
            ``,
            `✅ Ab seedha <b>Publish to LinkedIn</b> try karo!`
          ].join('\n'),
          { parse_mode: 'HTML' }
        )
        .catch((tgErr) => {
          console.warn('Failed to send reconnect confirmation to Telegram:', tgErr.message);
        });
    }

    sendHtml(
      res,
      200,
      renderHtmlPage(
        'LinkedIn Reconnected!',
        '🎉 LinkedIn Reconnected!',
        `<p>Welcome back, <strong>${escapeHtml(userName)}</strong>!</p><p>Token valid for <strong>${expiresInDays} days</strong> (until ~${escapeHtml(expiryDate)}).</p>${persistenceNoteHtml}<p class="note">You can close this tab and return to your Telegram bot.</p>`,
        badgeText
      )
    );
  } catch (err) {
    const errMsg = err.response?.data?.error_description || err.response?.data?.message || err.message;
    console.error('OAuth callback error:', err.response?.data || err.message);

    if (bot && stateEntry.chatId) {
      await bot.telegram
        .sendMessage(
          stateEntry.chatId,
          `❌ <b>LinkedIn Reconnect Failed</b>\n<code>${escapeHtml(errMsg)}</code>\n\nSend /reconnect to try again.`,
          { parse_mode: 'HTML' }
        )
        .catch(() => {});
    }

    sendHtml(
      res,
      500,
      renderHtmlPage(
        'Authentication Error',
        '❌ Authentication Error',
        `<p>${escapeHtml(errMsg)}</p><p class="note">Return to Telegram and send <code>/reconnect</code> to try again.</p>`,
        'Failed',
        '#dc2626'
      )
    );
  }

  return true;
}

module.exports = {
  createAuthUrl,
  consumeState,
  getRedirectUri,
  handleOAuthCallback,
  isLocalUrl,
  isTokenError,
  persistToRenderEnv,
  escapeHtml
};
