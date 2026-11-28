#!/usr/bin/env node
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const vm = require('vm');

const PORT = parseInt(process.env.PORT || '3000', 10);
const HOST = process.env.HOST || '0.0.0.0';
const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const LOGS_DIR = path.join(ROOT_DIR, 'logs');
const LOG_FILE = path.join(LOGS_DIR, 'server.log');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const QUESTION_FILE = path.join(ROOT_DIR, 'src', 'data.js');

if (!fs.existsSync(LOGS_DIR)) fs.mkdirSync(LOGS_DIR, { recursive: true });

function writeLog(level, message, meta = null) {
  const ts = new Date(Date.now() + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
  const extra = meta ? ' ' + JSON.stringify(meta) : '';
  const line = `[${ts}] [${level}] ${message}${extra}\n`;
  if (level === 'ERROR') process.stderr.write(line);
  else process.stdout.write(line);
  fs.appendFile(LOG_FILE, line, () => {});
}

// Load 195-question bank for server-side daily challenge & validation
let QUESTION_BANK = [];
try {
  const code = fs.readFileSync(QUESTION_FILE, 'utf8');
  const ctx = {};
  vm.runInNewContext(code + '\nthis.__QB = QUESTION_BANK;', ctx);
  QUESTION_BANK = Array.isArray(ctx.__QB) ? ctx.__QB : [];
} catch (err) {
  console.error('Failed to load question bank:', err.message);
}

const QUESTION_IDS = new Set(QUESTION_BANK.map(q => q.id));

// Ensure data directory exists
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// ============================================================================
// Persistent JSON Store (Atomic Writes)
// ============================================================================
function loadDB() {
  try {
    if (fs.existsSync(DB_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      return {
        users: parsed.users || {},
        sessions: parsed.sessions || {},
        dailyScores: parsed.dailyScores || {}, // { 'YYYY-MM-DD': { userId: { score, accuracy, timeSec, updatedAt } } }
      };
    }
  } catch (e) {
    console.error('DB load error, initializing fresh DB:', e.message);
  }
  return { users: {}, sessions: {}, dailyScores: {} };
}

let db = loadDB();
let savePending = false;

function saveDB() {
  if (savePending) return;
  savePending = true;
  setImmediate(() => {
    savePending = false;
    try {
      const tmp = DB_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
      fs.renameSync(tmp, DB_FILE);
    } catch (e) {
      console.error('DB save error:', e.message);
    }
  });
}

// ============================================================================
// Auth & Security Helpers
// ============================================================================
function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, keyHex] = stored.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function generateId(prefix = 'u') {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

function generateToken() {
  return crypto.randomBytes(32).toString('hex');
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  header.split(';').forEach(part => {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      out[k] = decodeURIComponent(v);
    }
  });
  return out;
}

function getSessionToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  const cookies = parseCookies(req);
  return cookies.session_token || null;
}

function getCurrentUser(req) {
  const token = getSessionToken(req);
  if (!token) return null;
  const sess = db.sessions[token];
  if (!sess) return null;
  if (sess.expiresAt && Date.now() > sess.expiresAt) {
    delete db.sessions[token];
    saveDB();
    return null;
  }
  const user = db.users[sess.userId];
  return user || null;
}

function createSession(userId, res) {
  const token = generateToken();
  const maxAgeSec = 60 * 60 * 24 * 30; // 30 days
  db.sessions[token] = {
    userId,
    createdAt: Date.now(),
    expiresAt: Date.now() + maxAgeSec * 1000,
  };
  saveDB();
  res.setHeader(
    'Set-Cookie',
    `session_token=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAgeSec}`
  );
  return token;
}

function clearSession(req, res) {
  const token = getSessionToken(req);
  if (token && db.sessions[token]) {
    delete db.sessions[token];
    saveDB();
  }
  res.setHeader('Set-Cookie', 'session_token=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
}

// ============================================================================
// Game Progression & Scholar System
// ============================================================================
const SCHOLAR_RANKS = [
  { level: 1, title: '童生', minXp: 0 },
  { level: 2, title: '秀才', minXp: 400 },
  { level: 3, title: '举人', minXp: 1200 },
  { level: 4, title: '贡士', minXp: 2600 },
  { level: 5, title: '进士', minXp: 4800 },
  { level: 6, title: '探花', minXp: 8000 },
  { level: 7, title: '榜眼', minXp: 12500 },
  { level: 8, title: '状元', minXp: 18500 },
  { level: 9, title: '翰林学士', minXp: 26000 },
  { level: 10, title: '文曲星宿', minXp: 36000 },
];

function getScholarRank(xp) {
  let current = SCHOLAR_RANKS[0];
  let next = SCHOLAR_RANKS[1] || null;
  for (let i = 0; i < SCHOLAR_RANKS.length; i++) {
    if (xp >= SCHOLAR_RANKS[i].minXp) {
      current = SCHOLAR_RANKS[i];
      next = SCHOLAR_RANKS[i + 1] || null;
    }
  }
  return {
    level: current.level,
    title: current.title,
    xp,
    currentMinXp: current.minXp,
    nextMinXp: next ? next.minXp : current.minXp,
    nextTitle: next ? next.title : null,
  };
}

const ACHIEVEMENT_DEFS = [
  { id: 'first_blood', name: '初露锋芒', desc: '完成首次研习闯关', icon: '🌱', reward: 30 },
  { id: 'streak_5', name: '连中五元', desc: '单局达成 5 连胜', icon: '🔥', reward: 40 },
  { id: 'streak_10', name: '十连破竹', desc: '单局达成 10 连胜', icon: '⚡', reward: 80 },
  { id: 'perfect_round', name: '金榜无瑕', desc: '单局 100% 正确率通关（不少于 10 题）', icon: '🏆', reward: 100 },
  { id: 'inferno_clear', name: '地狱夺魁', desc: '完成一次地狱极限模式', icon: '🌋', reward: 120 },
  { id: 'daily_first', name: '日积月累', desc: '完成一次每日一战', icon: '📅', reward: 50 },
  { id: 'daily_streak_3', name: '三日不辍', desc: '连续 3 天完成每日一战', icon: '🗓️', reward: 120 },
  { id: 'endless_10', name: '飞花十步', desc: '无尽飞花令单局答对 10 题', icon: '🌸', reward: 60 },
  { id: 'endless_25', name: '词海泛舟', desc: '无尽飞花令单局答对 25 题', icon: '🌊', reward: 150 },
  { id: 'codex_30', name: '博览群书', desc: '典籍图鉴解锁 30 条词句', icon: '📖', reward: 60 },
  { id: 'codex_100', name: '典籍百藏', desc: '典籍图鉴解锁 100 条词句', icon: '🏛️', reward: 200 },
  { id: 'member_join', name: '名列青史', desc: '注册或绑定正式账号', icon: '🪪', reward: 50 },
];

const SHOP_ITEMS = {
  hint: { id: 'hint', name: '锦囊提示', desc: '自动填入一个正确汉字', price: 20, icon: '💡' },
  freeze: { id: 'freeze', name: '凝时沙漏', desc: '当前题目增加 10 秒倒计时', price: 25, icon: '⏳' },
  eliminate: { id: 'eliminate', name: '排谬去伪', desc: '移除一半错误干扰备选字', price: 30, icon: '✂️' },
};

const AVATARS = ['墨', '兰', '竹', '菊', '梅', '松', '琴', '棋', '书', '画', '鹤', '云'];

function createDefaultUser({ id, username = null, passwordHash = null, nickname, isGuest = true }) {
  return {
    id,
    username,
    passwordHash,
    nickname,
    avatar: AVATARS[Math.floor(Math.random() * AVATARS.length)],
    isGuest,
    theme: 'auto',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    xp: 0,
    coins: 80,
    totalScore: 0,
    gamesPlayed: 0,
    totalCorrect: 0,
    totalAnswered: 0,
    bestStreak: 0,
    endlessBestCount: 0,
    endlessBestScore: 0,
    tierScores: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 },
    props: { hint: 3, freeze: 2, eliminate: 2 },
    codex: {}, // { questionId: masteryCount }
    wrongBook: [], // [ questionId ]
    achievements: isGuest ? [] : ['member_join'],
    dailyHistory: {}, // { 'YYYY-MM-DD': { score, accuracy, timeSec } }
    dailyStreak: 0,
    lastDailyDate: null,
  };
}

function sanitizeUser(u) {
  if (!u) return null;
  const rank = getScholarRank(u.xp || 0);
  return {
    id: u.id,
    username: u.username,
    nickname: u.nickname,
    avatar: u.avatar || '墨',
    isGuest: !!u.isGuest,
    theme: u.theme || 'auto',
    xp: u.xp || 0,
    rank,
    coins: u.coins || 0,
    totalScore: u.totalScore || 0,
    gamesPlayed: u.gamesPlayed || 0,
    totalCorrect: u.totalCorrect || 0,
    totalAnswered: u.totalAnswered || 0,
    bestStreak: u.bestStreak || 0,
    endlessBestCount: u.endlessBestCount || 0,
    endlessBestScore: u.endlessBestScore || 0,
    tierScores: u.tierScores || { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 },
    props: u.props || { hint: 3, freeze: 2, eliminate: 2 },
    codex: u.codex || {},
    wrongBook: u.wrongBook || [],
    achievements: u.achievements || [],
    dailyHistory: u.dailyHistory || {},
    dailyStreak: u.dailyStreak || 0,
    lastDailyDate: u.lastDailyDate || null,
    createdAt: u.createdAt,
  };
}

function getTodayStr() {
  // Use Asia/Shanghai date so Chinese players get midnight reset at Beijing time
  const now = new Date(Date.now() + 8 * 3600 * 1000);
  return now.toISOString().slice(0, 10);
}

function getYesterdayStr(todayStr) {
  const d = new Date(todayStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

// Deterministic seeded shuffle for Daily Challenge
function getDailyQuestionIds(dateStr) {
  if (QUESTION_BANK.length === 0) return [];
  const hash = crypto.createHash('sha256').update('idiom-poetry-daily-' + dateStr).digest();
  let seed = hash.readUInt32BE(0);
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  // Pick 2 questions from each level 1..5 for balanced 10-question daily challenge
  const picked = [];
  for (let lvl = 1; lvl <= 5; lvl++) {
    const pool = QUESTION_BANK.filter(q => q.level === lvl);
    const copy = [...pool];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    picked.push(...copy.slice(0, 2).map(q => q.id));
  }
  return picked;
}

function checkAndUnlockAchievements(user, context = {}) {
  const newlyUnlocked = [];
  const has = id => user.achievements.includes(id);
  const unlock = id => {
    if (!has(id)) {
      const def = ACHIEVEMENT_DEFS.find(a => a.id === id);
      if (def) {
        user.achievements.push(id);
        user.coins += def.reward;
        newlyUnlocked.push(def);
      }
    }
  };

  if (user.gamesPlayed >= 1) unlock('first_blood');
  if ((context.maxStreak || 0) >= 5 || user.bestStreak >= 5) unlock('streak_5');
  if ((context.maxStreak || 0) >= 10 || user.bestStreak >= 10) unlock('streak_10');
  if (context.accuracy === 100 && (context.totalCount || 0) >= 10) unlock('perfect_round');
  if (context.gameType === 'classic' && Number(context.mode) === 5 && (context.correctCount || 0) >= 1) {
    unlock('inferno_clear');
  }
  if (context.gameType === 'daily') unlock('daily_first');
  if ((user.dailyStreak || 0) >= 3) unlock('daily_streak_3');
  if (user.endlessBestCount >= 10) unlock('endless_10');
  if (user.endlessBestCount >= 25) unlock('endless_25');
  const codexCount = Object.keys(user.codex || {}).length;
  if (codexCount >= 30) unlock('codex_30');
  if (codexCount >= 100) unlock('codex_100');
  if (!user.isGuest) unlock('member_join');

  return newlyUnlocked;
}

// ============================================================================
// HTTP Helpers
// ============================================================================
function sendJSON(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', chunk => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  // Prevent directory traversal
  const safePath = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(PUBLIC_DIR, safePath);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    // SPA fallback for unknown non-api paths
    filePath = path.join(PUBLIC_DIR, 'index.html');
  }

  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheControl = ext === '.html' ? 'no-cache' : 'public, max-age=3600';

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(500);
      res.end('Internal Server Error');
      return;
    }
    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': cacheControl,
    });
    res.end(content);
  });
}

// ============================================================================
// API Route Handler
// ============================================================================
async function handleAPI(req, res, pathname, urlObj) {
  const method = req.method.toUpperCase();

  try {
    // Health
    if (method === 'GET' && pathname === '/api/health') {
      return sendJSON(res, 200, {
        ok: true,
        questions: QUESTION_BANK.length,
        users: Object.keys(db.users).length,
        today: getTodayStr(),
      });
    }

    // Current user + metadata
    if (method === 'GET' && pathname === '/api/me') {
      const user = getCurrentUser(req);
      return sendJSON(res, 200, {
        user: sanitizeUser(user),
        today: getTodayStr(),
        achievementsDef: ACHIEVEMENT_DEFS,
        shopItems: SHOP_ITEMS,
        avatars: AVATARS,
        totalPlayers: Object.keys(db.users).length,
      });
    }

    // Guest login
    if (method === 'POST' && pathname === '/api/auth/guest') {
      const body = await readBody(req);
      // Reuse existing guest if already signed in
      const existing = getCurrentUser(req);
      if (existing && existing.isGuest) {
        return sendJSON(res, 200, { user: sanitizeUser(existing) });
      }
      const id = generateId('g');
      const suffix = Math.floor(1000 + Math.random() * 9000);
      const nickname = (body.nickname || '').trim().slice(0, 16) || `游客_${suffix}`;
      const user = createDefaultUser({ id, nickname, isGuest: true });
      db.users[id] = user;
      const token = createSession(id, res);
      saveDB();
      return sendJSON(res, 201, { user: sanitizeUser(user), token });
    }

    // Register (or upgrade current guest account)
    if (method === 'POST' && pathname === '/api/auth/register') {
      const body = await readBody(req);
      const username = String(body.username || '').trim().toLowerCase();
      const password = String(body.password || '');
      const nickname = String(body.nickname || '').trim().slice(0, 16);

      if (!/^[a-z0-9_]{3,20}$/.test(username)) {
        return sendJSON(res, 400, { error: '用户名需为 3–20 位字母、数字或下划线' });
      }
      if (password.length < 6 || password.length > 64) {
        return sendJSON(res, 400, { error: '密码长度需在 6–64 位之间' });
      }

      const duplicate = Object.values(db.users).find(u => u.username === username);
      if (duplicate) {
        return sendJSON(res, 409, { error: '该用户名已被注册，请换一个' });
      }

      const currentUser = getCurrentUser(req);
      const shouldUpgrade = !!body.upgradeGuest && currentUser && currentUser.isGuest;

      if (shouldUpgrade) {
        currentUser.username = username;
        currentUser.passwordHash = hashPassword(password);
        currentUser.isGuest = false;
        if (nickname) currentUser.nickname = nickname;
        currentUser.updatedAt = Date.now();
        const newlyUnlocked = checkAndUnlockAchievements(currentUser);
        saveDB();
        return sendJSON(res, 200, {
          user: sanitizeUser(currentUser),
          upgraded: true,
          newlyUnlocked,
        });
      }

      const id = generateId('u');
      const user = createDefaultUser({
        id,
        username,
        passwordHash: hashPassword(password),
        nickname: nickname || username,
        isGuest: false,
      });
      // Give member_join bonus coins
      user.coins += 50;
      db.users[id] = user;
      const token = createSession(id, res);
      saveDB();
      return sendJSON(res, 201, { user: sanitizeUser(user), token });
    }

    // Login
    if (method === 'POST' && pathname === '/api/auth/login') {
      const body = await readBody(req);
      const username = String(body.username || '').trim().toLowerCase();
      const password = String(body.password || '');

      const user = Object.values(db.users).find(u => u.username === username);
      if (!user || !verifyPassword(password, user.passwordHash)) {
        return sendJSON(res, 401, { error: '用户名或密码错误' });
      }
      const token = createSession(user.id, res);
      return sendJSON(res, 200, { user: sanitizeUser(user), token });
    }

    // Logout
    if (method === 'POST' && pathname === '/api/auth/logout') {
      clearSession(req, res);
      return sendJSON(res, 200, { ok: true });
    }

    // Update profile
    if (method === 'POST' && pathname === '/api/profile/update') {
      const user = getCurrentUser(req);
      if (!user) return sendJSON(res, 401, { error: '请先登录或游客进入' });
      const body = await readBody(req);
      if (typeof body.nickname === 'string') {
        const clean = body.nickname.trim().slice(0, 16);
        if (clean.length >= 1) user.nickname = clean;
      }
      if (typeof body.avatar === 'string' && AVATARS.includes(body.avatar)) {
        user.avatar = body.avatar;
      }
      if (['auto', 'light', 'dark'].includes(body.theme)) {
        user.theme = body.theme;
      }
      user.updatedAt = Date.now();
      saveDB();
      return sendJSON(res, 200, { user: sanitizeUser(user) });
    }

    // Shop: buy tactical prop
    if (method === 'POST' && pathname === '/api/shop/buy') {
      const user = getCurrentUser(req);
      if (!user) return sendJSON(res, 401, { error: '请先登录或游客进入' });
      const body = await readBody(req);
      const item = SHOP_ITEMS[body.itemId];
      if (!item) return sendJSON(res, 400, { error: '道具不存在' });
      const qty = Math.max(1, Math.min(10, parseInt(body.qty || '1', 10) || 1));
      const cost = item.price * qty;
      if ((user.coins || 0) < cost) {
        return sendJSON(res, 400, { error: `文墨币不足，需要 ${cost} 币` });
      }
      user.coins -= cost;
      user.props = user.props || { hint: 0, freeze: 0, eliminate: 0 };
      user.props[item.id] = (user.props[item.id] || 0) + qty;
      user.updatedAt = Date.now();
      saveDB();
      return sendJSON(res, 200, { user: sanitizeUser(user) });
    }

    // Remove item from wrong book
    if (method === 'POST' && pathname === '/api/game/wrongbook/remove') {
      const user = getCurrentUser(req);
      if (!user) return sendJSON(res, 401, { error: '请先登录' });
      const body = await readBody(req);
      const qid = String(body.questionId || '');
      user.wrongBook = (user.wrongBook || []).filter(id => id !== qid);
      user.updatedAt = Date.now();
      saveDB();
      return sendJSON(res, 200, { user: sanitizeUser(user) });
    }

    // Finish a game session & persist progress
    if (method === 'POST' && pathname === '/api/game/finish') {
      const user = getCurrentUser(req);
      if (!user) return sendJSON(res, 401, { error: '请先登录或游客进入' });
      const body = await readBody(req);

      const gameType = ['classic', 'daily', 'endless', 'wrongbook'].includes(body.gameType)
        ? body.gameType
        : 'classic';
      const mode = Math.max(1, Math.min(5, parseInt(body.mode || '1', 10) || 1));
      const score = Math.max(0, Math.min(200000, Math.round(Number(body.score) || 0)));
      const correctCount = Math.max(0, Math.min(500, Math.round(Number(body.correctCount) || 0)));
      const totalCount = Math.max(1, Math.min(500, Math.round(Number(body.totalCount) || 1)));
      const maxStreak = Math.max(0, Math.min(500, Math.round(Number(body.maxStreak) || 0)));
      const elapsedSec = Math.max(1, Math.min(7200, Math.round(Number(body.elapsedSec) || 1)));
      const accuracy = Math.round((correctCount / totalCount) * 100);

      const correctIds = Array.isArray(body.correctIds)
        ? body.correctIds.filter(id => QUESTION_IDS.has(id))
        : [];
      const wrongIds = Array.isArray(body.wrongIds)
        ? body.wrongIds.filter(id => QUESTION_IDS.has(id))
        : [];
      const propsUsed = body.propsUsed && typeof body.propsUsed === 'object' ? body.propsUsed : {};

      // Deduct used props (clamped at 0)
      user.props = user.props || { hint: 0, freeze: 0, eliminate: 0 };
      for (const k of ['hint', 'freeze', 'eliminate']) {
        const used = Math.max(0, parseInt(propsUsed[k] || '0', 10) || 0);
        user.props[k] = Math.max(0, (user.props[k] || 0) - used);
      }

      // Rewards
      const xpEarned = Math.round(correctCount * 18 + Math.min(score, 8000) * 0.05 + (accuracy >= 90 ? 40 : 0));
      const coinsEarned = Math.round(correctCount * 4 + (accuracy >= 80 ? 15 : 5) + (gameType === 'daily' ? 25 : 0));

      user.xp = (user.xp || 0) + xpEarned;
      user.coins = (user.coins || 0) + coinsEarned;
      user.totalScore = (user.totalScore || 0) + score;
      user.gamesPlayed = (user.gamesPlayed || 0) + 1;
      user.totalCorrect = (user.totalCorrect || 0) + correctCount;
      user.totalAnswered = (user.totalAnswered || 0) + totalCount;
      if (maxStreak > (user.bestStreak || 0)) user.bestStreak = maxStreak;

      // Update tier high score
      user.tierScores = user.tierScores || { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 };
      if (gameType === 'classic') {
        const key = String(mode);
        if (score > (user.tierScores[key] || 0)) {
          user.tierScores[key] = score;
        }
      }

      // Update endless records
      if (gameType === 'endless') {
        if (correctCount > (user.endlessBestCount || 0)) user.endlessBestCount = correctCount;
        if (score > (user.endlessBestScore || 0)) user.endlessBestScore = score;
      }

      // Update Daily Challenge record & streak
      if (gameType === 'daily') {
        const today = getTodayStr();
        user.dailyHistory = user.dailyHistory || {};
        const prev = user.dailyHistory[today];
        if (!prev || score > prev.score) {
          user.dailyHistory[today] = { score, accuracy, timeSec: elapsedSec, correctCount };
        }
        if (user.lastDailyDate !== today) {
          const yesterday = getYesterdayStr(today);
          user.dailyStreak = user.lastDailyDate === yesterday ? (user.dailyStreak || 0) + 1 : 1;
          user.lastDailyDate = today;
        }
        db.dailyScores[today] = db.dailyScores[today] || {};
        const prevBoard = db.dailyScores[today][user.id];
        if (!prevBoard || score > prevBoard.score) {
          db.dailyScores[today][user.id] = {
            score,
            accuracy,
            timeSec: elapsedSec,
            updatedAt: Date.now(),
          };
        }
      }

      // Update Codex & Wrong Book
      user.codex = user.codex || {};
      const wrongSet = new Set(user.wrongBook || []);
      for (const qid of correctIds) {
        user.codex[qid] = (user.codex[qid] || 0) + 1;
        // If solved in wrongbook mode, remove from wrongBook
        if (gameType === 'wrongbook') wrongSet.delete(qid);
      }
      for (const qid of wrongIds) {
        wrongSet.add(qid);
      }
      user.wrongBook = Array.from(wrongSet).slice(-120);

      const newlyUnlocked = checkAndUnlockAchievements(user, {
        gameType,
        mode,
        score,
        correctCount,
        totalCount,
        maxStreak,
        accuracy,
      });

      user.updatedAt = Date.now();
      saveDB();

      return sendJSON(res, 200, {
        user: sanitizeUser(user),
        xpEarned,
        coinsEarned,
        newlyUnlocked,
      });
    }

    // Daily Challenge metadata & question IDs
    if (method === 'GET' && pathname === '/api/daily') {
      const today = getTodayStr();
      const questionIds = getDailyQuestionIds(today);
      const user = getCurrentUser(req);
      const completed = !!(user && user.dailyHistory && user.dailyHistory[today]);
      const myRecord = completed ? user.dailyHistory[today] : null;
      const dayBoard = db.dailyScores[today] || {};
      const participantCount = Object.keys(dayBoard).length;
      return sendJSON(res, 200, {
        date: today,
        questionIds,
        completed,
        myRecord,
        participantCount,
      });
    }

    // Global & Daily & Endless Leaderboard
    if (method === 'GET' && pathname === '/api/leaderboard') {
      const type = urlObj.searchParams.get('type') || 'total';
      const today = getTodayStr();
      const users = Object.values(db.users);
      let rows = [];

      if (type === 'daily') {
        const dayBoard = db.dailyScores[today] || {};
        rows = Object.entries(dayBoard)
          .map(([uid, rec]) => {
            const u = db.users[uid];
            if (!u) return null;
            return {
              userId: u.id,
              nickname: u.nickname,
              avatar: u.avatar || '墨',
              isGuest: !!u.isGuest,
              rankTitle: getScholarRank(u.xp || 0).title,
              primaryValue: rec.score,
              primaryLabel: `${rec.score} 分`,
              subLabel: `正确率 ${rec.accuracy}% · ${rec.timeSec}s`,
            };
          })
          .filter(Boolean)
          .sort((a, b) => b.primaryValue - a.primaryValue);
      } else if (type === 'endless') {
        rows = users
          .filter(u => (u.endlessBestScore || 0) > 0)
          .map(u => ({
            userId: u.id,
            nickname: u.nickname,
            avatar: u.avatar || '墨',
            isGuest: !!u.isGuest,
            rankTitle: getScholarRank(u.xp || 0).title,
            primaryValue: u.endlessBestScore || 0,
            primaryLabel: `${u.endlessBestScore || 0} 分`,
            subLabel: `最高连续答对 ${u.endlessBestCount || 0} 题`,
          }))
          .sort((a, b) => b.primaryValue - a.primaryValue);
      } else {
        rows = users
          .filter(u => (u.totalScore || 0) > 0 || (u.xp || 0) > 0)
          .map(u => ({
            userId: u.id,
            nickname: u.nickname,
            avatar: u.avatar || '墨',
            isGuest: !!u.isGuest,
            rankTitle: getScholarRank(u.xp || 0).title,
            primaryValue: u.totalScore || 0,
            primaryLabel: `${u.totalScore || 0} 分`,
            subLabel: `${getScholarRank(u.xp || 0).title} · 图鉴 ${Object.keys(u.codex || {}).length}/${QUESTION_BANK.length}`,
          }))
          .sort((a, b) => b.primaryValue - a.primaryValue);
      }

      return sendJSON(res, 200, {
        type,
        date: today,
        entries: rows.slice(0, 30),
      });
    }

    // AI Learning Assistant Chat
    if (method === 'POST' && pathname === '/api/ai/chat') {
      const body = await readBody(req);
      const message = String(body.message || '').trim().slice(0, 600);
      const history = Array.isArray(body.history) ? body.history.slice(-8) : [];
      if (!message) {
        return sendJSON(res, 400, { error: '请输入想咨询的内容' });
      }
      const user = getCurrentUser(req);
      const result = await generateAiTutorReply(message, user, history);
      return sendJSON(res, 200, result);
    }

    return sendJSON(res, 404, { error: 'API endpoint not found' });
  } catch (err) {
    console.error('API Error:', err);
    return sendJSON(res, 500, { error: err.message || 'Server error' });
  }
}

// ============================================================================
// AI Learning Assistant Engine (Custom LLM -> Free Pollinations LLM -> Local KB)
// ============================================================================
function buildAiMessages(message, user, history) {
  let userContext = '当前用户尚未登录。';
  if (user) {
    const rank = getScholarRank(user.xp || 0);
    const acc = user.totalAnswered > 0 ? Math.round((user.totalCorrect / user.totalAnswered) * 100) : 0;
    const wbItems = (user.wrongBook || [])
      .slice(0, 6)
      .map(id => QUESTION_BANK.find(x => x.id === id))
      .filter(Boolean)
      .map(x => (x.type === 'poetry' ? `${x.prompt}，${x.text}（${x.source}）` : `${x.text}（${x.source}）`));
    userContext = `当前用户：${user.nickname}，段位 Lv.${rank.level} ${rank.title}，累计答题 ${user.totalCorrect || 0}/${user.totalAnswered || 0}（正确率 ${acc}%），最高连胜 ${user.bestStreak || 0}，已收录典籍 ${Object.keys(user.codex || {}).length}/${QUESTION_BANK.length} 条。` +
      (wbItems.length > 0 ? ` 错题本包含：${wbItems.join('；')}。` : ' 错题本目前为空。');
  }

  return [
    {
      role: 'system',
      content: `你是「翰林文苑」成语诗词研习应用的 AI 学习助手。请用简洁、典雅、准确、易懂的中文回答，控制在 250 字以内，不要使用多余的 Markdown 标题或装饰符号。擅长：成语典故与出处精讲、古诗词赏析与对句、结合用户错题本做针对性辅导、出题测验、飞花令与成语接龙。${userContext}`,
    },
    ...history
      .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .map(m => ({ role: m.role, content: m.content.slice(0, 400) })),
    { role: 'user', content: message },
  ];
}

async function generateAiTutorReply(message, user, history) {
  const msgs = buildAiMessages(message, user, history);

  // 1. Optional user-configured external OpenAI-compatible LLM
  const apiKey = process.env.OPENAI_API_KEY || process.env.DEEPSEEK_API_KEY;
  if (apiKey) {
    try {
      const baseUrl = (process.env.OPENAI_BASE_URL || (process.env.DEEPSEEK_API_KEY ? 'https://api.deepseek.com/v1' : 'https://api.openai.com/v1')).replace(/\/$/, '');
      const model = process.env.OPENAI_MODEL || (process.env.DEEPSEEK_API_KEY ? 'deepseek-chat' : 'gpt-4o-mini');
      const resp = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model, messages: msgs, temperature: 0.7, max_tokens: 500 }),
        signal: AbortSignal.timeout(15000),
      });
      if (resp.ok) {
        const data = await resp.json();
        const text = data?.choices?.[0]?.message?.content?.trim();
        if (text) return { reply: text, provider: 'custom-llm', model };
      }
    } catch (err) {
      console.error('Custom LLM fallback:', err.message);
    }
  }

  // 2. Free keyless public LLM (Pollinations AI OpenAI-compatible endpoint)
  if (process.env.DISABLE_FREE_LLM !== '1') {
    try {
      const freeModel = process.env.FREE_LLM_MODEL || 'openai';
      const resp = await fetch('https://text.pollinations.ai/openai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: freeModel,
          messages: msgs,
          temperature: 0.7,
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (resp.ok) {
        const data = await resp.json();
        const text = data?.choices?.[0]?.message?.content?.trim();
        if (text) return { reply: text, provider: 'pollinations-free', model: data.model || freeModel };
      }
    } catch (err) {
      console.error('Free LLM fallback to local KB:', err.message);
    }
  }

  // 3. Built-in Local Knowledge Base Fallback (always available even offline)
  const localReply = generateLocalTutorReply(message, user);
  return { reply: localReply, provider: 'local-kb' };
}

function generateLocalTutorReply(message, user) {
  const q = message.trim();
  const qLower = q.toLowerCase();

  // Helper: format a single bank entry
  const formatEntry = item => {
    const title = item.type === 'poetry' ? `「${item.prompt}，${item.text}」` : `「${item.text}」`;
    const tag = item.type === 'poetry' ? '诗词对句' : '成语典故';
    const blankChars = (item.blanks || []).map(i => item.text[i]).join('、');
    return `${title}（${tag} · L${item.level}）\n• 拼音：${item.pinyin}\n• 出处：${item.source}\n• 释义：${item.clue}\n• 考点字眼：「${blankChars}」`;
  };

  // A. Wrong-book analysis
  if (/错题|薄弱|复习|总错|容易错/.test(q)) {
    if (!user) return '你当前还未登录或进入游客模式，先点右上角进入后再来问我，我就能结合你的错题本做针对性辅导啦。';
    const wb = (user.wrongBook || []).map(id => QUESTION_BANK.find(x => x.id === id)).filter(Boolean);
    if (wb.length === 0) {
      return `太棒了，${user.nickname}！你的错题本目前是空的。\n建议去挑战「每日一战」或「地狱极限」模式，遇到拿不准的词句我会帮你记下来逐条精讲。`;
    }
    const sample = wb.slice(0, 4).map((item, i) => `${i + 1}. ${formatEntry(item)}`).join('\n\n');
    return `为你整理了错题本中的 ${wb.length} 道待巩固词句（先看前 ${Math.min(4, wb.length)} 条）：\n\n${sample}\n\n建议点击底部「错题」发起专项重练，答对后会自动移出错题本。`;
  }

  // B. Study progress & personalized advice
  if (/进度|建议|怎么学|提分|段位|水平|成绩/.test(q)) {
    if (!user) return '先进入游客模式或登录账号完成一两局研习，我就能根据你的正确率、连胜和各阶成绩为你定制学习建议。';
    const rank = getScholarRank(user.xp || 0);
    const acc = user.totalAnswered > 0 ? Math.round((user.totalCorrect / user.totalAnswered) * 100) : 0;
    const codexCount = Object.keys(user.codex || {}).length;
    const wbCount = (user.wrongBook || []).length;
    let tip = '建议从简单与正常模式热身，积累基础成语与常见唐诗。';
    if (acc >= 85 && user.gamesPlayed >= 2) tip = '你的基础非常扎实，可以直接冲击「超级困难」双空题或「无尽飞花令」刷高连胜！';
    else if (wbCount >= 3) tip = `目前错题本有 ${wbCount} 题，优先把错题重练清零，提分最快。`;
    return `${user.nickname} 的研习档案：\n• 当前段位：Lv.${rank.level} ${rank.title}（${user.xp} 经验）\n• 累计战绩：${user.gamesPlayed} 局 · 总正确率 ${acc}% · 最高连胜 ${user.bestStreak}\n• 典籍掌握：${codexCount} / ${QUESTION_BANK.length} 条\n• 学习建议：${tip}`;
  }

  // C. Quick quiz / 出题考考我
  if (/出题|考考我|来一题|测验|猜一猜/.test(q)) {
    const item = QUESTION_BANK[Math.floor(Math.random() * QUESTION_BANK.length)];
    const masked = item.text
      .split('')
      .map((ch, idx) => (item.blanks.includes(idx) ? '【？】' : ch))
      .join('');
    if (item.type === 'poetry') {
      return `来接这句诗词吧：\n\n出句：${item.prompt}\n对句：${masked}\n出处：${item.source}\n提示：${item.clue}\n\n想看答案可以直接回复「${item.prompt}」或问我这首诗的解析！`;
    }
    return `来猜这个成语吧：\n\n题目：${masked}\n出处：${item.source}\n释义：${item.clue}\n\n想看解析可以直接回复这个成语的任意两个字！`;
  }

  // D. 飞花令 (e.g. "飞花令：月" or "飞花令 春")
  const fhlMatch = q.match(/飞花令[\s：:]*([\u4e00-\u9fa5])?/);
  if (fhlMatch) {
    const kw = fhlMatch[1] || ['月', '春', '风', '花', '山', '水', '云', '雪'][Math.floor(Math.random() * 8)];
    const hits = QUESTION_BANK.filter(
      item => item.type === 'poetry' && ((item.prompt || '').includes(kw) || item.text.includes(kw))
    ).slice(0, 5);
    if (hits.length > 0) {
      const lines = hits.map((item, i) => `${i + 1}. ${item.prompt}，${item.text} —— ${item.source}`).join('\n');
      return `飞花令 ·「${kw}」字令！词库中为你找到以下佳句：\n\n${lines}\n\n你也可以发「飞花令：风」或「飞花令：花」换一个字继续对答！`;
    }
    return `「${kw}」字在当前题库诗句中暂无收录，试试「飞花令：月」「飞花令：春」「飞花令：山」或「飞花令：风」吧！`;
  }

  // E. 成语接龙
  if (/接龙/.test(q)) {
    const idioms = QUESTION_BANK.filter(item => item.type === 'idiom');
    const cleanWord = q.replace(/成语接龙|接龙|来玩|玩|[:：\s]/g, '');
    if (cleanWord.length >= 2) {
      const lastChar = cleanWord[cleanWord.length - 1];
      const next = idioms.find(item => item.text.startsWith(lastChar));
      if (next) {
        return `接上了！「${next.text}」（${next.pinyin}）\n出处：${next.source}\n释义：${next.clue}\n\n轮到你接「${next.text[next.text.length - 1]}」字开头的成语啦！`;
      }
      const rand = idioms[Math.floor(Math.random() * idioms.length)];
      return `题库里暂时没有「${lastChar}」字开头的成语，我换一个起头：\n「${rand.text}」（${rand.clue}）\n你可以回复「接龙 ${rand.text[rand.text.length - 1]}...」继续！`;
    }
    const start = idioms[Math.floor(Math.random() * idioms.length)];
    return `好呀，我先起头：「${start.text}」（${start.pinyin}）\n释义：${start.clue}\n\n请接一个以「${start.text[start.text.length - 1]}」字开头的成语（回复「接龙 xxx」即可）！`;
  }

  // F. Direct search in 195-entry knowledge base (by idiom, poem, author, dynasty, source, clue)
  const stripped = q
    .replace(/请问|帮我|解释|一下|什么意思|的意思|出处|作者|是谁|的诗|有哪些|查一下|查询|介绍|赏析|怎么读|拼音|[？?！!。，,\s]/g, '');

  const scored = [];
  for (const item of QUESTION_BANK) {
    const hay = `${item.text} ${item.prompt || ''} ${item.source} ${item.clue}`;
    let score = 0;
    if (stripped.length >= 2) {
      if (item.text.includes(stripped) || (item.prompt && item.prompt.includes(stripped))) score += 10;
      else if (item.source.includes(stripped)) score += 7;
      else if (item.clue.includes(stripped)) score += 4;
      else if (q.includes(item.text)) score += 12;
      else if (item.prompt && q.includes(item.prompt)) score += 12;
    } else if (stripped.length === 1 && /[\u4e00-\u9fa5]/.test(stripped)) {
      if (hay.includes(stripped)) score += 2;
    }
    if (score > 0) scored.push({ item, score });
  }

  if (scored.length > 0) {
    scored.sort((a, b) => b.score - a.score);
    const top = scored.slice(0, 3).map(s => s.item);
    if (top.length === 1) {
      return `为你查到这条典籍精讲：\n\n${formatEntry(top[0])}`;
    }
    return `为你找到 ${scored.length} 条相关典籍（展示最相关的 ${top.length} 条）：\n\n${top.map((it, i) => `${i + 1}. ${formatEntry(it)}`).join('\n\n')}`;
  }

  // G. Greeting / Help fallback
  if (/你好|嗨|hi|hello|在吗|你是谁|能做什么/.test(qLower)) {
    return '你好！我是翰林文苑 AI 学习助手。你可以直接问我：\n• 查成语/诗词：如「画蛇添足是什么意思」「李白的诗有哪些」\n• 错题辅导：回复「分析我的错题」\n• 互动练习：回复「出题考考我」「飞花令：月」「成语接龙」\n• 进度诊断：回复「我的学习建议」';
  }

  return `收到你的提问「${q}」。我目前内置了全部 ${QUESTION_BANK.length} 道成语与诗词典籍知识库，你可以试试这样问我：\n• 直接输入成语、诗句或诗人名字（如「苏轼」「东施效颦」「静夜思」）\n• 回复「分析我的错题」获取针对性复习\n• 回复「飞花令：春」或「出题考考我」进行对话练习`;
}

// ============================================================================
// HTTP Server
// ============================================================================
const server = http.createServer((req, res) => {
  const startMs = Date.now();
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname;
  const ip = (req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().split(',')[0].trim();

  res.on('finish', () => {
    const ms = Date.now() - startMs;
    if (pathname.startsWith('/api/') || pathname === '/' || res.statusCode >= 400) {
      const user = getCurrentUser(req);
      writeLog('REQ', `${req.method} ${pathname} ${res.statusCode} ${ms}ms`, {
        ip,
        user: user ? (user.username || user.nickname) : 'anon',
      });
    }
  });

  if (pathname.startsWith('/api/')) {
    handleAPI(req, res, pathname, urlObj);
    return;
  }

  serveStatic(req, res, pathname);
});

server.listen(PORT, HOST, () => {
  writeLog('INFO', `Server listening on http://${HOST}:${PORT} (${QUESTION_BANK.length} questions loaded)`, {
    logFile: LOG_FILE,
  });
});
