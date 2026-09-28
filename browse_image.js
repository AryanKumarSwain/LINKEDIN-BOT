const axios = require('axios');

/**
 * Curated High-Resolution Editorial Tech Photography Library.
 * Verified 100% professional, relevant, and free of any e-commerce or junk images.
 */
const CURATED_TECH_COLLECTION = {
  ai: [
    { title: 'Neural Network Data Flow', url: 'https://images.unsplash.com/photo-1677442136019-21780ecad995?w=1200&auto=format&fit=crop&q=80' },
    { title: 'Digital AI Brain Visualization', url: 'https://images.unsplash.com/photo-1620712943543-bcc4688e7485?w=1200&auto=format&fit=crop&q=80' },
    { title: 'Humanoid Intelligence', url: 'https://images.unsplash.com/photo-1531746790731-6c087fecd65a?w=1200&auto=format&fit=crop&q=80' },
    { title: 'AI Automation & Agents', url: 'https://images.unsplash.com/photo-1485827404703-89b55fcc595e?w=1200&auto=format&fit=crop&q=80' }
  ],
  security: [
    { title: 'Cyber Security & Encryption', url: 'https://images.unsplash.com/photo-1563986768609-322da13575f3?w=1200&auto=format&fit=crop&q=80' },
    { title: 'Code Terminal & Safety Audit', url: 'https://images.unsplash.com/photo-1526374965328-7f61d4dc18c5?w=1200&auto=format&fit=crop&q=80' },
    { title: 'Digital Identity & Privacy', url: 'https://images.unsplash.com/photo-1510511459019-5dda7724fd87?w=1200&auto=format&fit=crop&q=80' },
    { title: 'Security Operations Center', url: 'https://images.unsplash.com/photo-1550751827-4bd374c3f58b?w=1200&auto=format&fit=crop&q=80' }
  ],
  hardware: [
    { title: 'Microchip & Semiconductor Wafer', url: 'https://images.unsplash.com/photo-1518770660439-4636190af475?w=1200&auto=format&fit=crop&q=80' },
    { title: 'GPU Circuit & Processing Unit', url: 'https://images.unsplash.com/photo-1555680202-c86f0e12f086?w=1200&auto=format&fit=crop&q=80' },
    { title: 'High Performance AI Hardware', url: 'https://images.unsplash.com/photo-1591488320449-011701bb6704?w=1200&auto=format&fit=crop&q=80' },
    { title: 'Motherboard System Architecture', url: 'https://images.unsplash.com/photo-1587202372775-e229f172b9d7?w=1200&auto=format&fit=crop&q=80' }
  ],
  software: [
    { title: 'Clean Code in Dark IDE', url: 'https://images.unsplash.com/photo-1555066931-4365d14bab8c?w=1200&auto=format&fit=crop&q=80' },
    { title: 'Modern Developer Workstation', url: 'https://images.unsplash.com/photo-1498050108023-c5249f4df085?w=1200&auto=format&fit=crop&q=80' },
    { title: 'Software Engineering & Algorithms', url: 'https://images.unsplash.com/photo-1515879218367-8466d910aaa4?w=1200&auto=format&fit=crop&q=80' },
    { title: 'Engineer Building Application', url: 'https://images.unsplash.com/photo-1504639725590-34d0984388bd?w=1200&auto=format&fit=crop&q=80' }
  ],
  cloud: [
    { title: 'Enterprise Datacenter Server Racks', url: 'https://images.unsplash.com/photo-1558494949-ef010cbdcc31?w=1200&auto=format&fit=crop&q=80' },
    { title: 'Cloud Infrastructure Corridor', url: 'https://images.unsplash.com/photo-1544197150-b99a580bb7a8?w=1200&auto=format&fit=crop&q=80' },
    { title: 'Global Digital Cloud Network', url: 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=1200&auto=format&fit=crop&q=80' },
    { title: 'High-Speed Fiber Infrastructure', url: 'https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?w=1200&auto=format&fit=crop&q=80' }
  ],
  robotics: [
    { title: 'Precision Robotic Arm', url: 'https://images.unsplash.com/photo-1485827404703-89b55fcc595e?w=1200&auto=format&fit=crop&q=80' },
    { title: 'Autonomous Robotic System', url: 'https://images.unsplash.com/photo-1617788138017-80ad40651399?w=1200&auto=format&fit=crop&q=80' },
    { title: 'Robotics Engineering Lab', url: 'https://images.unsplash.com/photo-1535378917042-10a22c95931a?w=1200&auto=format&fit=crop&q=80' },
    { title: 'Human and Automation Collaboration', url: 'https://images.unsplash.com/photo-1563206767-5b18f218e8de?w=1200&auto=format&fit=crop&q=80' }
  ],
  finance: [
    { title: 'Stock Market Trading Data', url: 'https://images.unsplash.com/photo-1611974789855-9c2a0a7236a3?w=1200&auto=format&fit=crop&q=80' },
    { title: 'Tech Strategy & Leadership Session', url: 'https://images.unsplash.com/photo-1531482615713-2afd69097998?w=1200&auto=format&fit=crop&q=80' },
    { title: 'High-Rise Corporate Headquarters', url: 'https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?w=1200&auto=format&fit=crop&q=80' },
    { title: 'Fintech & Capital Investment Chart', url: 'https://images.unsplash.com/photo-1590283603385-17ffb3a7f29f?w=1200&auto=format&fit=crop&q=80' }
  ]
};

/**
 * Determine best category based on topic text.
 */
function detectCategory(text) {
  const low = (text || '').toLowerCase();

  if (low.includes('chip') || low.includes('nvidia') || low.includes('gpu') || low.includes('hardware') || low.includes('semiconductor') || low.includes('processor')) {
    return 'hardware';
  }
  if (low.includes('security') || low.includes('cyber') || low.includes('safety') || low.includes('hack') || low.includes('privacy') || low.includes('breach')) {
    return 'security';
  }
  if (low.includes('code') || low.includes('developer') || low.includes('software') || low.includes('python') || low.includes('javascript') || low.includes('programming') || low.includes('app')) {
    return 'software';
  }
  if (low.includes('robot') || low.includes('automation') || low.includes('drone') || low.includes('autonomous vehicle')) {
    return 'robotics';
  }
  if (low.includes('cloud') || low.includes('server') || low.includes('datacenter') || low.includes('database') || low.includes('infra')) {
    return 'cloud';
  }
  if (low.includes('stock') || low.includes('market') || low.includes('finance') || low.includes('ipo') || low.includes('invest') || low.includes('economy')) {
    return 'finance';
  }
  return 'ai';
}

/**
 * Fetch 3 to 4 high-resolution, topic-relevant image options.
 *
 * @param {string} topic 
 * @param {string} [keyword=''] 
 * @param {string} [directImageUrl=''] 
 * @returns {Promise<Array<{ id: number, url: string, label: string }>>}
 */
async function getMultipleImageOptions(topic, keyword = '', directImageUrl = '') {
  const options = [];
  const addedUrls = new Set();

  // 1. Direct News Article Hero Photo (from TechCrunch / Verge)
  if (directImageUrl && directImageUrl.startsWith('http')) {
    options.push({
      id: 1,
      url: directImageUrl,
      label: 'Original News Photo'
    });
    addedUrls.add(directImageUrl);
  }

  // 2. Curated thematic photos
  const category = detectCategory(`${topic} ${keyword}`);
  const list = CURATED_TECH_COLLECTION[category] || CURATED_TECH_COLLECTION.ai;

  for (const item of list) {
    if (!addedUrls.has(item.url) && options.length < 4) {
      options.push({
        id: options.length + 1,
        url: item.url,
        label: item.title
      });
      addedUrls.add(item.url);
    }
  }

  // If still less than 4, borrow from AI collection
  if (options.length < 4) {
    for (const item of CURATED_TECH_COLLECTION.ai) {
      if (!addedUrls.has(item.url) && options.length < 4) {
        options.push({
          id: options.length + 1,
          url: item.url,
          label: item.title
        });
        addedUrls.add(item.url);
      }
    }
  }

  return options.slice(0, 4);
}

/**
 * Download image buffer
 */
async function downloadImageBuffer(url) {
  if (!url) return null;
  try {
    const res = await axios.get(url, { responseType: 'arraybuffer', timeout: 8000 });
    if (res.status === 200 && res.data) {
      return Buffer.from(res.data);
    }
  } catch (e) {}
  return null;
}

module.exports = {
  getMultipleImageOptions,
  downloadImageBuffer
};
