require('dotenv').config();
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { Telegraf, Markup } = require('telegraf');
const { getTopTrendingTechTopics } = require('./trends');
const { generateLinkedInPostText, generateAchievementPostText } = require('./ai');
const { getMultipleImageOptions, downloadImageBuffer } = require('./browse_image');
const { publishLinkedInPost } = require('./linkedin');
const {
  createAuthUrl,
  getRedirectUri,
  handleOAuthCallback,
  isTokenError,
  escapeHtml
} = require('./oauth_reconnect');

const rawToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
const BOT_TOKEN = rawToken.replace(/^["']|["']$/g, '').trim();
const BOT_PASSCODE = (process.env.BOT_PASSCODE || '123456').trim().replace(/^["']|["']$/g, '');

if (!BOT_TOKEN || BOT_TOKEN === 'your_telegram_bot_token_here' || BOT_TOKEN.includes('your_telegram')) {
  console.error('❌ TELEGRAM_BOT_TOKEN is missing or set to placeholder in environment variables!');
  console.error('👉 Please configure TELEGRAM_BOT_TOKEN in Render Dashboard -> Environment.');
  process.exit(1);
}

const bot = new Telegraf(BOT_TOKEN);

// Persist verified users to avoid re-asking on restart
const VERIFIED_FILE = path.join(__dirname, '.verified_users.json');
let verifiedUsers = new Set();

try {
  if (fs.existsSync(VERIFIED_FILE)) {
    const raw = fs.readFileSync(VERIFIED_FILE, 'utf-8');
    const list = JSON.parse(raw);
    verifiedUsers = new Set(list);
  }
} catch (e) {
  verifiedUsers = new Set();
}

function persistVerifiedUser(chatId) {
  verifiedUsers.add(chatId);
  try {
    fs.writeFileSync(VERIFIED_FILE, JSON.stringify(Array.from(verifiedUsers)), 'utf-8');
  } catch (err) {
    console.warn('Could not persist verified user:', err.message);
  }
}

// In-memory state store per chat
// Stores: { mode, step, achievementCategory, achievementDetails, topic, context, draft, directImageUrl, imageOptions, selectedImageIndex, imageBuffer, customPhotoAttached, trendingList }
const userSessions = new Map();

function getSession(chatId) {
  if (!userSessions.has(chatId)) {
    userSessions.set(chatId, {
      mode: null,
      step: 'idle',
      achievementCategory: '',
      achievementDetails: '',
      topic: '',
      context: '',
      draft: '',
      directImageUrl: '',
      imageOptions: [],
      selectedImageIndex: 0,
      imageBuffer: null,
      customPhotoAttached: false,
      trendingList: [],
      awaitingTopic: false,
      awaitingPasscode: false
    });
  }
  return userSessions.get(chatId);
}

function isVerified(chatId) {
  return verifiedUsers.has(chatId);
}

async function showStartMenu(ctx) {
  const session = getSession(ctx.chat.id);
  session.step = 'idle';
  session.mode = null;
  session.awaitingTopic = false;
  session.awaitingPasscode = false;

  const welcomeText = 
`👋 *Welcome to your LinkedIn AI Assistant!*

Select the type of post you want to create:

1️⃣ *💡 Informative / Industry Insight Post*
• Deep tech analysis, AI trends & software engineering reflections
• Custom topics OR 5 trending stories with 4 curated web photos

2️⃣ *🏆 Personal Achievement Post*
• Celebrate your Certifications, Course completions, Degrees, New Jobs, or Projects!
• Upload your certificate or photo & get an authentic, inspiring milestone story`;

  const keyboard = Markup.inlineKeyboard([
    [Markup.button.callback('💡 1. Informative Post', 'action_mode_informative')],
    [Markup.button.callback('🏆 2. Personal Achievement Post', 'action_mode_achievement')],
    [Markup.button.callback('⚡ Quick 5 Trending Topics', 'action_trending_list')],
    [Markup.button.callback('🔗 Reconnect LinkedIn', 'action_reconnect')],
    [Markup.button.callback('⚙️ Setup LinkedIn / Help', 'action_help')]
  ]);

  if (ctx.callbackQuery) {
    try {
      return await ctx.editMessageText(welcomeText, {
        parse_mode: 'Markdown',
        reply_markup: keyboard.reply_markup
      });
    } catch (e) {}
  }

  await ctx.replyWithMarkdown(welcomeText, keyboard);
}

// Start Command
bot.command('start', async (ctx) => {
  const chatId = ctx.chat.id;
  const session = getSession(chatId);

  if (!isVerified(chatId)) {
    session.awaitingPasscode = true;
    return ctx.replyWithMarkdown(
      '🔒 *Security Verification Required*\n\nPlease enter the bot access code to continue:'
    );
  }

  await showStartMenu(ctx);
});

// Shortcut command for Informative Post
bot.command(['informative', 'topic', 'insights'], async (ctx) => {
  if (!isVerified(ctx.chat.id)) {
    getSession(ctx.chat.id).awaitingPasscode = true;
    return ctx.reply('🔒 Access restricted. Please enter the verification passcode first:');
  }
  await triggerInformativeMode(ctx);
});

// Shortcut command for Achievement Post
bot.command(['achievement', 'achieve', 'certificate', 'milestone'], async (ctx) => {
  if (!isVerified(ctx.chat.id)) {
    getSession(ctx.chat.id).awaitingPasscode = true;
    return ctx.reply('🔒 Access restricted. Please enter the verification passcode first:');
  }
  await triggerAchievementMode(ctx);
});

// Skip or Trend Command (Shows 5 Topics)
bot.command(['skip', 'trend', 'trends'], async (ctx) => {
  if (!isVerified(ctx.chat.id)) {
    getSession(ctx.chat.id).awaitingPasscode = true;
    return ctx.reply('🔒 Access restricted. Please enter the verification passcode first:');
  }
  await handleShowTrendingList(ctx);
});

// Help & Setup Command
bot.command(['help', 'setup'], async (ctx) => {
  if (!isVerified(ctx.chat.id)) {
    getSession(ctx.chat.id).awaitingPasscode = true;
    return ctx.reply('🔒 Access restricted. Please enter the verification passcode first:');
  }
  await sendHelpMessage(ctx);
});

// In-bot LinkedIn OAuth Reconnect Command
async function sendReconnectPrompt(ctx, customNote = '') {
  try {
    const { authUrl, redirectUri, expiresInMinutes } = createAuthUrl(ctx.chat.id, PORT);
    const hasRenderPersist = Boolean(
      (process.env.RENDER_API_KEY || '').trim() && (process.env.RENDER_SERVICE_ID || '').trim()
    );

    const lines = [
      customNote || '🔗 <b>Reconnect LinkedIn Account</b>',
      '',
      'Tap the button below and click <b>Allow</b> on LinkedIn:',
      '',
      `⏳ Link expires in <b>${expiresInMinutes} minutes</b> (one-time use).`,
      `↩️ Redirect URL: <code>${escapeHtml(redirectUri)}</code>`
    ];

    if (process.env.RENDER_EXTERNAL_URL && !hasRenderPersist) {
      lines.push(
        '',
        '💡 <i>Tip:</i> Add <code>RENDER_API_KEY</code> in Render Environment so new tokens survive restarts automatically.'
      );
    }

    await ctx.reply(lines.join('\n'), {
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      reply_markup: Markup.inlineKeyboard([
        [Markup.button.url('🔗 Reconnect LinkedIn', authUrl)]
      ]).reply_markup
    });
  } catch (err) {
    await ctx.reply(
      `❌ <b>Cannot start LinkedIn reconnect:</b>\n<code>${escapeHtml(err.message)}</code>`,
      { parse_mode: 'HTML' }
    );
  }
}

bot.command(['reconnect', 'auth', 'login'], async (ctx) => {
  if (!isVerified(ctx.chat.id)) {
    getSession(ctx.chat.id).awaitingPasscode = true;
    return ctx.reply('🔒 Access restricted. Please enter the verification passcode first:');
  }
  await sendReconnectPrompt(ctx);
});

bot.action('action_reconnect', async (ctx) => {
  if (!isVerified(ctx.chat.id)) {
    await ctx.answerCbQuery('Verification required!');
    return ctx.reply('🔒 Access restricted. Please enter the verification passcode first:');
  }
  await ctx.answerCbQuery('Generating reconnect link...');
  await sendReconnectPrompt(ctx);
});

// Navigation / Menu Actions
bot.action('action_start_menu', async (ctx) => {
  if (!isVerified(ctx.chat.id)) return;
  await ctx.answerCbQuery();
  await showStartMenu(ctx);
});

// Mode Selection: Informative
async function triggerInformativeMode(ctx) {
  const session = getSession(ctx.chat.id);
  session.mode = 'informative';
  session.step = 'awaiting_topic';
  session.awaitingTopic = true;

  const text = 
`💡 *Informative & Thought-Leadership Post*

Choose how you want to provide your topic:
• Type & send any *custom topic* you want to write about as a message.
• OR tap *⚡ Show 5 Trending Topics* to pick from the latest tech news!`;

  const keyboard = Markup.inlineKeyboard([
    [Markup.button.callback('⚡ Show 5 Trending Topics', 'action_trending_list')],
    [Markup.button.callback('🔙 Back to Main Menu', 'action_start_menu')]
  ]);

  if (ctx.callbackQuery) {
    try {
      return await ctx.editMessageText(text, {
        parse_mode: 'Markdown',
        reply_markup: keyboard.reply_markup
      });
    } catch (e) {}
  }
  await ctx.replyWithMarkdown(text, keyboard);
}

bot.action('action_mode_informative', async (ctx) => {
  if (!isVerified(ctx.chat.id)) {
    await ctx.answerCbQuery('Verification required!');
    return ctx.reply('🔒 Access restricted. Please enter the verification passcode first:');
  }
  await ctx.answerCbQuery('Informative Post selected');
  await triggerInformativeMode(ctx);
});

// Mode Selection: Achievement
async function triggerAchievementMode(ctx) {
  const session = getSession(ctx.chat.id);
  session.mode = 'achievement';
  session.step = 'awaiting_achievement_category';
  session.imageBuffer = null;
  session.customPhotoAttached = false;
  session.achievementDetails = '';
  session.achievementCategory = '';

  const text = 
`🏆 *Personal Achievement Post*

Select the category that best matches your milestone:`;

  const keyboard = Markup.inlineKeyboard([
    [
      Markup.button.callback('📜 Certification / Course', 'achieve_cat_cert'),
      Markup.button.callback('🎓 Degree / Graduation', 'achieve_cat_degree')
    ],
    [
      Markup.button.callback('💼 New Job / Promotion', 'achieve_cat_job'),
      Markup.button.callback('🚀 Project / Hackathon', 'achieve_cat_project')
    ],
    [
      Markup.button.callback('🌟 Other Milestone', 'achieve_cat_other')
    ],
    [
      Markup.button.callback('🔙 Back to Main Menu', 'action_start_menu')
    ]
  ]);

  if (ctx.callbackQuery) {
    try {
      return await ctx.editMessageText(text, {
        parse_mode: 'Markdown',
        reply_markup: keyboard.reply_markup
      });
    } catch (e) {}
  }
  await ctx.replyWithMarkdown(text, keyboard);
}

bot.action('action_mode_achievement', async (ctx) => {
  if (!isVerified(ctx.chat.id)) {
    await ctx.answerCbQuery('Verification required!');
    return ctx.reply('🔒 Access restricted. Please enter the verification passcode first:');
  }
  await ctx.answerCbQuery('Achievement Post selected');
  await triggerAchievementMode(ctx);
});

// Achievement Categories Callbacks
bot.action(/achieve_cat_(cert|degree|job|project|other)/, async (ctx) => {
  if (!isVerified(ctx.chat.id)) return;
  const categoryKey = ctx.match[1];
  const catNames = {
    cert: '📜 Certification / Course Completion',
    degree: '🎓 Degree / Graduation',
    job: '💼 New Job / Offer / Promotion',
    project: '🚀 Project Launch / Hackathon / Milestone',
    other: '🌟 Personal Milestone / Achievement'
  };

  const categoryName = catNames[categoryKey] || 'Personal Achievement';
  const session = getSession(ctx.chat.id);
  session.achievementCategory = categoryName;
  session.step = 'awaiting_achievement_details';

  await ctx.answerCbQuery(categoryName);

  let examplePrompt = '';
  if (categoryKey === 'cert') {
    examplePrompt = '• Name of certification/course & platform/provider (e.g. AWS, Coursera, Meta)\n• Key skills acquired & hands-on topics covered\n• Any notable challenge or exam score you want to mention';
  } else if (categoryKey === 'degree') {
    examplePrompt = '• Degree title & University/College\n• Major/specialization and key learnings\n• Thank you to professors, family, or friends';
  } else if (categoryKey === 'job') {
    examplePrompt = '• Role title & Company name\n• What you will be building / why you are excited\n• Gratitude to mentors, interviewers, or family';
  } else if (categoryKey === 'project') {
    examplePrompt = '• What did you build / launch?\n• Tech stack used and problem solved\n• Key learning or metric (e.g. GitHub stars, users, hackathon rank)';
  } else {
    examplePrompt = '• What did you accomplish?\n• Why was this milestone meaningful to you?\n• Key lessons or takeaways';
  }

  const text = 
`*${categoryName}*

📝 *Please type and send the details of your achievement:*

${examplePrompt}

👉 _Send your details as a text message now (or /start to cancel):_`;

  const keyboard = Markup.inlineKeyboard([
    [Markup.button.callback('🔙 Back to Categories', 'action_mode_achievement')]
  ]);

  try {
    await ctx.editMessageText(text, {
      parse_mode: 'Markdown',
      reply_markup: keyboard.reply_markup
    });
  } catch (err) {
    await ctx.replyWithMarkdown(text, keyboard);
  }
});

// Callback Queries: Show 5 Trending Topics
bot.action('action_trending_list', async (ctx) => {
  if (!isVerified(ctx.chat.id)) {
    await ctx.answerCbQuery('Verification required!');
    return ctx.reply('🔒 Access restricted. Please enter the verification passcode first:');
  }
  await ctx.answerCbQuery('Fetching top 5 trending topics...');
  await handleShowTrendingList(ctx);
});

bot.action('action_help', async (ctx) => {
  if (!isVerified(ctx.chat.id)) {
    await ctx.answerCbQuery('Verification required!');
    return ctx.reply('🔒 Access restricted. Please enter the verification passcode first:');
  }
  await ctx.answerCbQuery();
  await sendHelpMessage(ctx);
});

// Callback Queries: Select One of the 5 Trending Topics
bot.action(/pick_trend_(\d+)/, async (ctx) => {
  if (!isVerified(ctx.chat.id)) {
    await ctx.answerCbQuery('Verification required!');
    return ctx.reply('🔒 Access restricted. Please enter the verification passcode first:');
  }

  const index = parseInt(ctx.match[1], 10);
  const session = getSession(ctx.chat.id);
  const picked = session.trendingList[index];

  if (!picked) {
    await ctx.answerCbQuery('Topic expired. Refreshing list...');
    return handleShowTrendingList(ctx);
  }

  await ctx.answerCbQuery(`Selected: ${picked.title.slice(0, 30)}...`);
  session.topic = picked.title;
  session.context = picked.snippet;
  session.directImageUrl = picked.imageUrl || '';

  await generateAndPreview(ctx, picked.title, picked.snippet, picked.imageUrl);
});

// Callback Queries: Select Image Option (1, 2, 3, 4, or No Image)
bot.action(/pick_img_(\d+)/, async (ctx) => {
  if (!isVerified(ctx.chat.id)) return;

  const imgIndex = parseInt(ctx.match[1], 10);
  const session = getSession(ctx.chat.id);

  if (!session.imageOptions || !session.imageOptions[imgIndex]) {
    return ctx.answerCbQuery('Option not found.');
  }

  session.selectedImageIndex = imgIndex;
  const chosen = session.imageOptions[imgIndex];
  session.imageBuffer = await downloadImageBuffer(chosen.url);

  await ctx.answerCbQuery(`Option ${imgIndex + 1} Selected!`);

  const buttonsRow = session.imageOptions.map((opt, idx) => {
    const isSelected = idx === session.selectedImageIndex;
    return Markup.button.callback(
      isSelected ? `Option ${idx + 1} ✅` : `Option ${idx + 1}`,
      `pick_img_${idx}`
    );
  });

  const keyboard = [
    buttonsRow,
    [
      Markup.button.callback(`🚀 Publish to LinkedIn (Option ${imgIndex + 1})`, 'action_publish'),
      Markup.button.callback('🚫 No Image', 'pick_img_none')
    ],
    [
      Markup.button.callback('🔄 Regenerate Post', 'action_regenerate'),
      Markup.button.callback('✏️ Change Topic', 'action_new_topic')
    ]
  ];

  try {
    await ctx.editMessageText(
      `✅ *Photo Option ${imgIndex + 1} Selected:* _${chosen.label}_\n\n👇 Click *[🚀 Publish to LinkedIn]* to post!`,
      {
        parse_mode: 'Markdown',
        reply_markup: Markup.inlineKeyboard(keyboard).reply_markup
      }
    );
  } catch (err) {
    await ctx.replyWithMarkdown(
      `✅ *Photo Option ${imgIndex + 1} Selected:* _${chosen.label}_\n\n👇 Click *[🚀 Publish to LinkedIn]* to post!`,
      Markup.inlineKeyboard(keyboard)
    );
  }
});

bot.action('pick_img_none', async (ctx) => {
  if (!isVerified(ctx.chat.id)) return;
  const session = getSession(ctx.chat.id);
  session.imageBuffer = null;
  session.selectedImageIndex = -1;
  await ctx.answerCbQuery('Image removed (Text-Only mode).');

  const buttonsRow = session.imageOptions.map((opt, idx) => {
    return Markup.button.callback(`Option ${idx + 1}`, `pick_img_${idx}`);
  });

  const keyboard = [
    buttonsRow,
    [
      Markup.button.callback('🚀 Publish to LinkedIn (Text Only)', 'action_publish')
    ],
    [
      Markup.button.callback('🔄 Regenerate Post', 'action_regenerate'),
      Markup.button.callback('✏️ Change Topic', 'action_new_topic')
    ]
  ];

  try {
    await ctx.editMessageText(
      '📝 *Text-Only Mode Enabled:* No image will be attached.\n\n👇 Click *[🚀 Publish to LinkedIn]* to post!',
      {
        parse_mode: 'Markdown',
        reply_markup: Markup.inlineKeyboard(keyboard).reply_markup
      }
    );
  } catch (err) {
    await ctx.replyWithMarkdown(
      '📝 *Text-Only Mode Enabled:* No image will be attached.\n\n👇 Click *[🚀 Publish to LinkedIn]* to post!',
      Markup.inlineKeyboard(keyboard)
    );
  }
});

// Callback Query: Publish to LinkedIn
bot.action('action_publish', async (ctx) => {
  if (!isVerified(ctx.chat.id)) {
    await ctx.answerCbQuery('Verification required!');
    return ctx.reply('🔒 Access restricted. Please enter the verification passcode first:');
  }

  const session = getSession(ctx.chat.id);
  if (!session.draft) {
    return ctx.reply('⚠️ No post draft found. Please use /start to generate a post first.');
  }

  await ctx.answerCbQuery('Publishing to LinkedIn...');
  const statusMsg = await ctx.reply('⏳ Uploading image and publishing post to your LinkedIn feed...');

  try {
    const result = await publishLinkedInPost(session.draft, session.imageBuffer);
    
    await ctx.telegram.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      null,
      `🎉 *Post Published Successfully on LinkedIn!* 🚀\n\n🔗 [View Your Live Post](${result.postUrl})\n\nWant to create another post? Just send a new topic or type /start!`,
      { parse_mode: 'Markdown', disable_web_page_preview: false }
    );
  } catch (err) {
    console.error('Publish error:', err);
    const tokenProblem = isTokenError(err.message);
    const extra = { parse_mode: 'HTML' };
    let msg = `❌ <b>Publishing Failed:</b>\n<i>${escapeHtml(err.message)}</i>\n\n`;

    if (tokenProblem) {
      msg += '🔑 LinkedIn token expire/invalid ho gaya hai. Neeche button tap karke seedha reconnect karo:';
      try {
        const { authUrl } = createAuthUrl(ctx.chat.id, PORT);
        extra.reply_markup = Markup.inlineKeyboard([
          [Markup.button.url('🔗 Reconnect LinkedIn', authUrl)]
        ]).reply_markup;
      } catch (oauthErr) {
        extra.reply_markup = Markup.inlineKeyboard([
          [Markup.button.callback('🔗 Reconnect LinkedIn', 'action_reconnect')]
        ]).reply_markup;
      }
    } else {
      msg += '👉 Click /setup for troubleshooting.';
    }

    await ctx.telegram.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      null,
      msg,
      extra
    );
  }
});

bot.action('action_regenerate', async (ctx) => {
  if (!isVerified(ctx.chat.id)) return;

  const session = getSession(ctx.chat.id);
  if (session.mode === 'achievement') {
    if (!session.achievementDetails) {
      return ctx.reply('⚠️ No achievement details found. Please use /start to begin.');
    }
    await ctx.answerCbQuery('Regenerating achievement post...');
    return generateAndPreviewAchievement(ctx, true);
  }

  if (!session.topic) {
    return ctx.reply('⚠️ No active topic. Please use /start to begin.');
  }

  await ctx.answerCbQuery('Regenerating post...');
  await generateAndPreview(ctx, session.topic, session.context, session.directImageUrl, true);
});

bot.action('action_new_topic', async (ctx) => {
  if (!isVerified(ctx.chat.id)) return;

  const session = getSession(ctx.chat.id);
  session.mode = 'informative';
  session.step = 'awaiting_topic';
  session.awaitingTopic = true;
  await ctx.answerCbQuery();
  await ctx.reply('✍️ Please type and send your custom topic:');
});

// Achievement Callback: Skip Photo / Text-only mode
bot.action('achieve_skip_photo', async (ctx) => {
  if (!isVerified(ctx.chat.id)) return;
  const session = getSession(ctx.chat.id);
  session.imageBuffer = null;
  session.customPhotoAttached = false;
  await ctx.answerCbQuery('Text-only mode selected');
  await generateAndPreviewAchievement(ctx);
});

// Achievement Callback: Regenerate Post
bot.action('action_regenerate_achieve', async (ctx) => {
  if (!isVerified(ctx.chat.id)) return;
  const session = getSession(ctx.chat.id);
  if (!session.achievementDetails) {
    return ctx.reply('⚠️ No achievement details found. Please use /start to begin.');
  }
  await ctx.answerCbQuery('Regenerating...');
  await generateAndPreviewAchievement(ctx, true);
});

// Achievement Callback: Change or Upload New Photo
bot.action('achieve_change_photo', async (ctx) => {
  if (!isVerified(ctx.chat.id)) return;
  const session = getSession(ctx.chat.id);
  session.step = 'awaiting_achievement_photo';
  await ctx.answerCbQuery();
  await ctx.reply(
    '📸 *Upload your new photo or certificate image now:*\n\nSend it directly as an image in this chat.',
    Markup.inlineKeyboard([
      [Markup.button.callback('🚫 Remove Photo (Publish Text Only)', 'achieve_remove_photo')],
      [Markup.button.callback('🔙 Keep Current Photo', 'achieve_keep_photo')]
    ])
  );
});

// Achievement Callback: Remove Photo
bot.action('achieve_remove_photo', async (ctx) => {
  if (!isVerified(ctx.chat.id)) return;
  const session = getSession(ctx.chat.id);
  session.imageBuffer = null;
  session.customPhotoAttached = false;
  session.step = 'idle';
  await ctx.answerCbQuery('Photo removed');

  const keyboard = Markup.inlineKeyboard([
    [Markup.button.callback('🚀 Publish to LinkedIn (Text Only)', 'action_publish')],
    [
      Markup.button.callback('🔄 Regenerate Post', 'action_regenerate_achieve'),
      Markup.button.callback('📸 Add Photo', 'achieve_change_photo')
    ],
    [
      Markup.button.callback('✏️ Edit Details', 'achieve_edit_details'),
      Markup.button.callback('🏠 Main Menu', 'action_start_menu')
    ]
  ]);

  await ctx.reply('📝 Photo removed! Your post will be published in text-only mode.\n\n👇 Click Publish when ready:', keyboard);
});

// Achievement Callback: Keep Photo
bot.action('achieve_keep_photo', async (ctx) => {
  if (!isVerified(ctx.chat.id)) return;
  const session = getSession(ctx.chat.id);
  session.step = 'idle';
  await ctx.answerCbQuery('Photo kept');
  await ctx.reply('✅ Current photo retained. Tap *Publish to LinkedIn* when ready!');
});

// Achievement Callback: Edit Details
bot.action('achieve_edit_details', async (ctx) => {
  if (!isVerified(ctx.chat.id)) return;
  const session = getSession(ctx.chat.id);
  session.step = 'awaiting_achievement_details';
  await ctx.answerCbQuery();
  await ctx.reply(
    '✍️ *Edit Details:*\nPlease send your updated achievement details as a text message now:'
  );
});

// Handle Text Messages
bot.on('text', async (ctx) => {
  const text = ctx.message.text.trim();
  const chatId = ctx.chat.id;
  const session = getSession(chatId);

  // Check verification passcode
  if (!isVerified(chatId)) {
    if (text === BOT_PASSCODE) {
      persistVerifiedUser(chatId);
      session.awaitingPasscode = false;
      await ctx.replyWithMarkdown('✅ *Verification Successful! Welcome.* 🎉');
      return showStartMenu(ctx);
    } else {
      return ctx.replyWithMarkdown('❌ *Incorrect code.*\nPlease enter the correct verification passcode:');
    }
  }

  if (text.startsWith('/')) {
    return;
  }

  // Handle Achievement Mode - receiving details
  if (session.mode === 'achievement' && session.step === 'awaiting_achievement_details') {
    session.achievementDetails = text;
    session.step = 'awaiting_achievement_photo';

    const promptText = 
`✅ *Details saved!*

📸 *Now send your Certificate / Photo:*
Please upload your **certificate, badge, graduation photo, or project screenshot** as an image in this chat.

_(Or tap the button below if you want to publish a text-only post without a photo)_`;

    const keyboard = Markup.inlineKeyboard([
      [Markup.button.callback('⏩ Skip Photo (Text-Only Post)', 'achieve_skip_photo')],
      [Markup.button.callback('✏️ Edit Details', 'achieve_edit_details')],
      [Markup.button.callback('🔙 Cancel & Main Menu', 'action_start_menu')]
    ]);

    return ctx.replyWithMarkdown(promptText, keyboard);
  }

  // Handle Achievement Mode - receiving extra text while waiting for photo
  if (session.mode === 'achievement' && session.step === 'awaiting_achievement_photo') {
    session.achievementDetails += `\n\n${text}`;
    return ctx.reply(
      '📝 Additional details noted!\n\n📸 Please send your **certificate / photo** image now, or tap below to proceed in text-only mode:',
      Markup.inlineKeyboard([
        [Markup.button.callback('⏩ Skip Photo (Text-Only Post)', 'achieve_skip_photo')],
        [Markup.button.callback('🔙 Cancel & Main Menu', 'action_start_menu')]
      ])
    );
  }

  // Default: Informative Mode (Custom Topic)
  session.mode = 'informative';
  session.step = 'idle';
  session.topic = text;
  session.context = '';
  session.directImageUrl = '';
  session.awaitingTopic = false;

  await generateAndPreview(ctx, text, '', '');
});

// Handle Photo Messages (Certificates, Badges, Personal Photos)
bot.on('photo', async (ctx) => {
  const chatId = ctx.chat.id;
  if (!isVerified(chatId)) {
    return ctx.reply('🔒 Access restricted. Please enter the verification passcode first:');
  }

  const session = getSession(chatId);
  const photos = ctx.message.photo;
  if (!photos || photos.length === 0) return;

  const highestResPhoto = photos[photos.length - 1];
  const statusMsg = await ctx.reply('⏳ *Downloading your photo / certificate...*', { parse_mode: 'Markdown' });

  try {
    const fileLink = await ctx.telegram.getFileLink(highestResPhoto.file_id);
    const downloadUrl = fileLink.href || fileLink.toString();
    const res = await axios.get(downloadUrl, { responseType: 'arraybuffer' });
    session.imageBuffer = Buffer.from(res.data);
    session.customPhotoAttached = true;

    // Check if caption was sent with the photo
    if (ctx.message.caption) {
      if (!session.achievementDetails) {
        session.achievementDetails = ctx.message.caption;
      } else {
        session.achievementDetails += `\n\n${ctx.message.caption}`;
      }
    }

    if (session.mode === 'achievement') {
      if (session.achievementDetails) {
        await ctx.telegram.editMessageText(
          chatId,
          statusMsg.message_id,
          null,
          '✅ *Photo / Certificate received!* Crafting your achievement post now...',
          { parse_mode: 'Markdown' }
        );
        await generateAndPreviewAchievement(ctx);
      } else {
        session.step = 'awaiting_achievement_details';
        await ctx.telegram.editMessageText(
          chatId,
          statusMsg.message_id,
          null,
          '✅ *Photo / Certificate received!*\n\n📝 Now please send the **details** of your achievement (e.g. certificate name, skills learned, who you want to thank):',
          { parse_mode: 'Markdown' }
        );
      }
    } else {
      // Photo sent in Informative mode or idle
      await ctx.telegram.editMessageText(
        chatId,
        statusMsg.message_id,
        null,
        '✅ *Photo attached!*',
        { parse_mode: 'Markdown' }
      );

      if (session.draft) {
        // Draft already generated, preview with this photo
        await ctx.replyWithPhoto(
          { source: session.imageBuffer },
          { caption: '📸 *Your custom photo is attached and ready to publish!*' }
        );
        const keyboard = Markup.inlineKeyboard([
          [Markup.button.callback('🚀 Publish to LinkedIn (With Your Photo)', 'action_publish')],
          [
            Markup.button.callback('🔄 Regenerate Post', 'action_regenerate'),
            Markup.button.callback('✏️ Change Topic', 'action_new_topic')
          ]
        ]);
        await ctx.reply('👇 Ready to post to LinkedIn:', keyboard);
      } else {
        session.step = 'awaiting_topic';
        await ctx.reply('✍️ Now send the topic or details for your post:');
      }
    }
  } catch (err) {
    console.error('Failed to download photo:', err);
    await ctx.reply('⚠️ Could not process photo. Please try uploading again.');
  }
});

// Handle Document Messages (Uncompressed Images / PDFs)
bot.on('document', async (ctx) => {
  const chatId = ctx.chat.id;
  if (!isVerified(chatId)) {
    return ctx.reply('🔒 Access restricted. Please enter the verification passcode first:');
  }

  const doc = ctx.message.document;
  if (!doc) return;

  if (doc.mime_type && doc.mime_type.startsWith('image/')) {
    const session = getSession(chatId);
    const statusMsg = await ctx.reply('⏳ *Downloading image document...*', { parse_mode: 'Markdown' });

    try {
      const fileLink = await ctx.telegram.getFileLink(doc.file_id);
      const res = await axios.get(fileLink.href || fileLink.toString(), { responseType: 'arraybuffer' });
      session.imageBuffer = Buffer.from(res.data);
      session.customPhotoAttached = true;

      if (ctx.message.caption) {
        if (!session.achievementDetails) {
          session.achievementDetails = ctx.message.caption;
        } else {
          session.achievementDetails += `\n\n${ctx.message.caption}`;
        }
      }

      if (session.mode === 'achievement') {
        if (session.achievementDetails) {
          await ctx.telegram.editMessageText(
            chatId,
            statusMsg.message_id,
            null,
            '✅ *Image received!* Crafting your achievement post now...',
            { parse_mode: 'Markdown' }
          );
          await generateAndPreviewAchievement(ctx);
        } else {
          session.step = 'awaiting_achievement_details';
          await ctx.telegram.editMessageText(
            chatId,
            statusMsg.message_id,
            null,
            '✅ *Image received!*\n\n📝 Now please send the **details** of your achievement:',
            { parse_mode: 'Markdown' }
          );
        }
      } else {
        await ctx.telegram.editMessageText(
          chatId,
          statusMsg.message_id,
          null,
          '✅ *Image attached!*',
          { parse_mode: 'Markdown' }
        );
      }
    } catch (err) {
      console.error('Document download failed:', err);
      await ctx.reply('⚠️ Failed to process image document.');
    }
  } else if (doc.mime_type === 'application/pdf') {
    await ctx.reply(
      '📄 *PDF Document detected:*\nLinkedIn feed posts require an image format (JPG or PNG) to display directly in feeds.\n\n👉 Please take a quick screenshot/photo of your certificate and send it as a Photo, or proceed in Text-Only mode.',
      Markup.inlineKeyboard([
        [Markup.button.callback('⏩ Continue Text-Only', 'achieve_skip_photo')]
      ])
    );
  }
});

/**
 * Generate personal achievement post and display preview with uploaded certificate/photo
 */
async function generateAndPreviewAchievement(ctx, isRegen = false) {
  const session = getSession(ctx.chat.id);
  session.step = 'idle';

  const statusMsg = await ctx.reply(
    isRegen ? '🔄 *Regenerating achievement post with fresh perspective...*' : '🤖 *Crafting your personal achievement post with Gemini AI...*',
    { parse_mode: 'Markdown' }
  );

  try {
    const post = await generateAchievementPostText(
      session.achievementCategory || 'Personal Achievement',
      session.achievementDetails
    );

    session.draft = post;

    const previewMessage = 
`🏆 *ACHIEVEMENT POST PREVIEW:*

━━━━━━━━━━━━━━━━━━━━
${post}
━━━━━━━━━━━━━━━━━━━━`;

    await ctx.telegram.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      null,
      previewMessage,
      { parse_mode: 'Markdown' }
    );

    // Show attached photo/certificate preview if present
    if (session.imageBuffer) {
      try {
        await ctx.replyWithPhoto(
          { source: session.imageBuffer },
          { caption: '📸 *Your Attached Certificate / Photo*' }
        );
      } catch (imgErr) {
        console.warn('Could not display photo preview:', imgErr.message);
      }
    }

    const photoButtonText = session.imageBuffer ? '🔄 Change Photo' : '📸 Add Photo / Certificate';
    const keyboard = Markup.inlineKeyboard([
      [Markup.button.callback('🚀 Publish to LinkedIn', 'action_publish')],
      [
        Markup.button.callback('🔄 Regenerate Post', 'action_regenerate_achieve'),
        Markup.button.callback(photoButtonText, 'achieve_change_photo')
      ],
      [
        Markup.button.callback('✏️ Edit Details', 'achieve_edit_details'),
        Markup.button.callback('🏠 Main Menu', 'action_start_menu')
      ]
    ]);

    const photoStatus = session.imageBuffer ? '✅ Image/Certificate Attached' : '📝 Text-Only Post';
    await ctx.reply(
      `🎉 *Your post is ready!* (${photoStatus})\nClick below to publish directly to LinkedIn:`,
      keyboard
    );

  } catch (err) {
    console.error('Achievement generation error:', err);
    await ctx.reply('❌ Failed to generate achievement post: ' + err.message);
  }
}


/**
 * Fetch and display 5 trending topics for user to select 1
 */
async function handleShowTrendingList(ctx) {
  const loadingMsg = await ctx.reply('🔍 *Scanning TechCrunch & Tech Feeds for Top 5 Trending Stories...*', { parse_mode: 'Markdown' });

  try {
    const list = await getTopTrendingTechTopics(5);
    const session = getSession(ctx.chat.id);
    session.trendingList = list;

    let messageText = `🔥 *Top 5 Trending AI & Tech Topics:*\n\n`;
    const buttons = [];

    list.forEach((item, idx) => {
      const num = idx + 1;
      messageText += `*${num}️⃣ ${item.title}*\n_${item.snippet.slice(0, 100)}..._\n\n`;
      buttons.push([
        Markup.button.callback(`${num}️⃣ ${item.title.slice(0, 38)}...`, `pick_trend_${idx}`)
      ]);
    });

    messageText += `👉 *Select 1 topic from the buttons below to generate your post:*`;

    buttons.push([
      Markup.button.callback('🔄 Refresh Topics', 'action_trending_list'),
      Markup.button.callback('✏️ Custom Topic', 'action_new_topic')
    ]);

    await ctx.telegram.editMessageText(
      ctx.chat.id,
      loadingMsg.message_id,
      null,
      messageText,
      {
        parse_mode: 'Markdown',
        reply_markup: Markup.inlineKeyboard(buttons).reply_markup
      }
    );
  } catch (err) {
    console.error('Error fetching trends list:', err);
    await ctx.reply('⚠️ Could not fetch trends list. Please type a custom topic or try /skip again.');
  }
}

/**
 * Generate post and present 3-4 image choices
 */
async function generateAndPreview(ctx, topic, context = '', directImageUrl = '', isRegen = false) {
  const statusMsg = await ctx.reply(
    isRegen ? '🔄 *Regenerating with fresh perspective & finding photos...*' : '🤖 *Researching, writing humanic post & finding photos...*',
    { parse_mode: 'Markdown' }
  );

  try {
    // 1. Generate post text & keywords
    const { post, imageKeyword } = await generateLinkedInPostText(topic, context);
    const session = getSession(ctx.chat.id);
    session.draft = post;

    // 2. Fetch 3-4 real image options
    const imageOptions = await getMultipleImageOptions(topic, imageKeyword, directImageUrl);
    session.imageOptions = imageOptions;
    session.selectedImageIndex = 0; // Default to option 1

    // Download default option 1 buffer
    if (imageOptions.length > 0) {
      session.imageBuffer = await downloadImageBuffer(imageOptions[0].url);
    } else {
      session.imageBuffer = null;
    }

    // 3. Display the Post Preview
    const previewMessage = 
`📌 *POST PREVIEW:*

━━━━━━━━━━━━━━━━━━━━
${post}
━━━━━━━━━━━━━━━━━━━━`;

    await ctx.telegram.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      null,
      previewMessage,
      { parse_mode: 'Markdown' }
    );

    // 4. Send Image Selection Options (3-4 choices)
    await showImageOptions(ctx);

  } catch (err) {
    console.error('Post generation error:', err);
    await ctx.reply('❌ Failed to generate post: ' + err.message);
  }
}

/**
 * Display the 3-4 image options for the user to choose
 */
async function showImageOptions(ctx) {
  const session = getSession(ctx.chat.id);
  const options = session.imageOptions;

  if (!options || options.length === 0) {
    return showPublishKeyboard(ctx);
  }

  // 1. Send all photo options directly as an in-chat visual album (No external links!)
  try {
    const mediaGroup = options.map((opt, idx) => ({
      type: 'photo',
      media: opt.url,
      caption: `📸 Option ${idx + 1}: ${opt.label}`
    }));
    await ctx.replyWithMediaGroup(mediaGroup);
  } catch (albumErr) {
    console.warn('MediaGroup album warning, showing single preview:', albumErr.message);
  }

  // 2. Control buttons for selecting which image to publish
  const buttonsRow = options.map((opt, idx) => {
    const isSelected = idx === session.selectedImageIndex;
    return Markup.button.callback(
      isSelected ? `Option ${idx + 1} ✅` : `Option ${idx + 1}`,
      `pick_img_${idx}`
    );
  });

  const keyboard = [
    buttonsRow,
    [
      Markup.button.callback('🚀 Publish to LinkedIn (Option 1)', 'action_publish'),
      Markup.button.callback('🚫 No Image', 'pick_img_none')
    ],
    [
      Markup.button.callback('🔄 Regenerate Post', 'action_regenerate'),
      Markup.button.callback('✏️ Change Topic', 'action_new_topic')
    ]
  ];

  await ctx.replyWithMarkdown(
    `👆 *Above are your ${options.length} photo options!* (Option 1 selected by default)\n\n_Tap a button below to switch to another photo, or click Publish:_`,
    Markup.inlineKeyboard(keyboard)
  );
}

/**
 * Show Publish keyboard
 */
async function showPublishKeyboard(ctx) {
  const session = getSession(ctx.chat.id);
  const hasImg = session.imageBuffer ? '✅ Image Attached' : '📝 Text Only';

  const keyboard = Markup.inlineKeyboard([
    [Markup.button.callback('🚀 Publish to LinkedIn', 'action_publish')],
    [
      Markup.button.callback('🔄 Regenerate Post', 'action_regenerate'),
      Markup.button.callback('✏️ Change Topic', 'action_new_topic')
    ]
  ]);

  await ctx.reply(`💡 *Post Ready!* (${hasImg})\nClick below to publish directly to your LinkedIn feed:`, {
    parse_mode: 'Markdown',
    reply_markup: keyboard.reply_markup
  });
}

/**
 * Send setup and instructions
 */
async function sendHelpMessage(ctx) {
  const helpText = 
`📖 *LinkedIn AI Bot Guide*

Choose from two powerful post modes:

1️⃣ *💡 Informative / Industry Insight Post*
• Tap *⚡ 5 Trending Topics* or type any custom topic.
• Researches and generates humanic thought-leadership analysis.
• Pick from *4 curated web photo options*.
• Publishes directly to your LinkedIn feed.

2️⃣ *🏆 Personal Achievement Post*
• Celebrate Certifications, Course completions, Degree/Graduation, New Job Offers, or Project Launches!
• Share key learnings, skills, and who you want to thank.
• Upload your **Certificate or Photo** directly into the chat.
• AI crafts an authentic, inspiring milestone story with your image.

3️⃣ *Signature & Formatting:*
• Automatically formats \`peace\\n~SW>IN\` right before the hashtags.

4️⃣ *Reconnect LinkedIn (No Laptop Needed):*
• Run /reconnect whenever your 60-day token expires.
• One-time setup: add \`${getRedirectUri(PORT)}\` under *Authorized redirect URLs* in your LinkedIn Developer App.
• Optional (permanent across restarts): add \`RENDER_API_KEY\` in Render Environment.`;

  await ctx.replyWithMarkdown(helpText, { disable_web_page_preview: true });
}

// Global Error Handler
bot.catch((err, ctx) => {
  console.error(`Error for ${ctx.updateType}:`, err);
});

// Launch Lightweight HTTP health check server for Render immediately
const http = require('http');
const PORT = process.env.PORT || 3000;
const server = http.createServer(async (req, res) => {
  try {
    const handled = await handleOAuthCallback(req, res, { bot });
    if (handled) return;
  } catch (err) {
    console.error('HTTP server error:', err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Internal server error\n');
    }
    return;
  }

  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('LinkedIn Telegram Bot is running 24/7 on Render!\n');
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`🌐 Health check server listening on 0.0.0.0:${PORT}`);

  // Keep-alive Self-Ping for Render Free Tier (pings every 12 minutes so it never sleeps!)
  const axios = require('axios');
  const RENDER_URL = process.env.RENDER_EXTERNAL_URL;
  if (RENDER_URL) {
    console.log(`⏰ Render Auto Keep-Alive enabled for: ${RENDER_URL}`);
    setInterval(async () => {
      try {
        await axios.get(RENDER_URL);
        console.log('💓 Keep-alive ping sent to keep Render active!');
      } catch (err) {}
    }, 12 * 60 * 1000);
  }
});

// Launch Bot
(async () => {
  try {
    const masked = BOT_TOKEN.length > 8 ? `${BOT_TOKEN.slice(0, 4)}...${BOT_TOKEN.slice(-4)}` : '****';
    console.log(`🔑 Initializing bot with token: ${masked} (length: ${BOT_TOKEN.length})`);
    const me = await bot.telegram.getMe();
    console.log(`🤖 Logged in as @${me.username} (${me.first_name})`);
    console.log(`🔐 Access Passcode protection enabled: [${BOT_PASSCODE}]`);
    bot.launch();
    console.log('✅ Bot is running with 5-topic selector & 4-image picker!');
  } catch (err) {
    console.error('❌ Failed to start bot:', err);
    if (err.response && err.response.error_code === 401) {
      console.error('👉 Cause: Telegram returned 401 Unauthorized.');
      console.error('👉 Please check your Render Dashboard -> Environment variables:');
      console.error('   Make sure TELEGRAM_BOT_TOKEN is set to your actual token from @BotFather without extra quotes or spaces.');
    }
  }
})();

// Enable graceful stop
process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
