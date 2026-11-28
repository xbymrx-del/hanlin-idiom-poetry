/**
 * Local Static Backend Adapter for GitHub Pages / Serverless Static Hosting
 * Mirrors server.js /api/* endpoints in localStorage + direct free Pollinations AI LLM.
 */
'use strict';

(function () {
  const STORAGE_KEY = 'hanlin_static_db_v1';
  const SESSION_KEY = 'hanlin_static_session_uid';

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

  const ACHIEVEMENT_DEFS = [
    { id: 'first_blood', name: '初露锋芒', desc: '完成首次研习闯关', icon: '🌱', reward: 30 },
    { id: 'streak_5', name: '连中五元', desc: '单局达成 5 连胜', icon: '🔥', reward: 40 },
    { id: 'streak_10', name: '十连破竹', desc: '单局达成 10 连胜', icon: '⚡', reward: 80 },
    { id: 'perfect_round', name: '金榜无瑕', desc: '单局 100% 正确率通关（不少于 10 题）', icon: '🏆', reward: 100 },
    { id: 'inferno_clear', name: '极限夺魁', desc: '完成一次极限模式', icon: '🌋', reward: 120 },
    { id: 'daily_first', name: '日积月累', desc: '完成一次每日一战', icon: '📅', reward: 50 },
    { id: 'daily_streak_3', name: '三日不辍', desc: '连续 3 天完成每日一战', icon: '🗓️', reward: 120 },
    { id: 'endless_10', name: '飞花十步', desc: '无尽飞花令单局答对 10 题', icon: '🌸', reward: 60 },
    { id: 'endless_25', name: '词海泛舟', desc: '无尽飞花令单局答对 25 题', icon: '🌊', reward: 150 },
    { id: 'codex_30', name: '博览群书', desc: '累计答对 30 条不同词句', icon: '📖', reward: 60 },
    { id: 'codex_100', name: '典籍百藏', desc: '累计答对 100 条不同词句', icon: '🏛️', reward: 200 },
    { id: 'member_join', name: '名列青史', desc: '注册或绑定正式账号', icon: '🪪', reward: 50 },
  ];

  const SHOP_ITEMS = {
    hint: { id: 'hint', name: '锦囊提示', desc: '自动填入一个正确汉字', price: 20, icon: '💡' },
    freeze: { id: 'freeze', name: '凝时沙漏', desc: '当前题目增加 10 秒倒计时', price: 25, icon: '⏳' },
    eliminate: { id: 'eliminate', name: '排谬去伪', desc: '移除一半错误干扰备选字', price: 30, icon: '✂️' },
  };

  const AVATARS = ['墨', '兰', '竹', '菊', '梅', '松', '琴', '棋', '书', '画', '鹤', '云'];

  const NPC_SCHOLARS = [
    { userId: 'npc_1', nickname: '青莲居士', avatar: '云', isGuest: false, rankTitle: '翰林学士', totalScore: 16800, endlessBestScore: 5400, endlessBestCount: 28, dailyScore: 1480 },
    { userId: 'npc_2', nickname: '东坡先生', avatar: '竹', isGuest: false, rankTitle: '状元', totalScore: 12400, endlessBestScore: 4100, endlessBestCount: 22, dailyScore: 1320 },
    { userId: 'npc_3', nickname: '易安居士', avatar: '梅', isGuest: false, rankTitle: '榜眼', totalScore: 9200, endlessBestScore: 3200, endlessBestCount: 17, dailyScore: 1180 },
    { userId: 'npc_4', nickname: '少陵野老', avatar: '松', isGuest: false, rankTitle: '探花', totalScore: 6800, endlessBestScore: 2400, endlessBestCount: 13, dailyScore: 980 },
  ];

  function getBank() {
    return typeof QUESTION_BANK !== 'undefined' && Array.isArray(QUESTION_BANK) ? QUESTION_BANK : [];
  }

  function loadDB() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return { users: parsed.users || {}, dailyScores: parsed.dailyScores || {} };
      }
    } catch {}
    return { users: {}, dailyScores: {} };
  }

  function saveDB(db) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    } catch {}
  }

  function simpleHash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  async function hashPassword(password, salt) {
    const s = salt || Math.random().toString(36).slice(2) + Date.now().toString(36);
    if (window.crypto && crypto.subtle && window.TextEncoder) {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s + ':' + password));
      const hex = Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
      return `${s}:${hex}`;
    }
    return `${s}:${simpleHash(s + ':' + password)}`;
  }

  async function verifyPassword(password, stored) {
    if (!stored || !stored.includes(':')) return false;
    const [salt] = stored.split(':');
    const candidate = await hashPassword(password, salt);
    return candidate === stored;
  }

  function getScholarRank(xp) {
    let cur = SCHOLAR_RANKS[0];
    let next = SCHOLAR_RANKS[1] || null;
    for (let i = 0; i < SCHOLAR_RANKS.length; i++) {
      if (xp >= SCHOLAR_RANKS[i].minXp) {
        cur = SCHOLAR_RANKS[i];
        next = SCHOLAR_RANKS[i + 1] || null;
      }
    }
    return {
      level: cur.level,
      title: cur.title,
      xp,
      currentMinXp: cur.minXp,
      nextMinXp: next ? next.minXp : cur.minXp,
      nextTitle: next ? next.title : null,
    };
  }

  function getTodayStr() {
    const now = new Date(Date.now() + 8 * 3600 * 1000);
    return now.toISOString().slice(0, 10);
  }

  function getYesterdayStr(todayStr) {
    const d = new Date(todayStr + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  }

  function getDailyQuestionIds(dateStr) {
    const bank = getBank();
    if (bank.length === 0) return [];
    let seed = parseInt(simpleHash('idiom-poetry-daily-' + dateStr), 16) || 123456;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const picked = [];
    for (let lvl = 1; lvl <= 5; lvl++) {
      const copy = bank.filter(q => q.level === lvl);
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      picked.push(...copy.slice(0, 2).map(q => q.id));
    }
    return picked;
  }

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
      codex: {},
      wrongBook: [],
      achievements: isGuest ? [] : ['member_join'],
      dailyHistory: {},
      dailyStreak: 0,
      lastDailyDate: null,
    };
  }

  function sanitizeUser(u) {
    if (!u) return null;
    return {
      id: u.id,
      username: u.username,
      nickname: u.nickname,
      avatar: u.avatar || '墨',
      isGuest: !!u.isGuest,
      theme: u.theme || 'auto',
      xp: u.xp || 0,
      rank: getScholarRank(u.xp || 0),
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

  function checkAchievements(user, ctx = {}) {
    const newlyUnlocked = [];
    const unlock = id => {
      if (!user.achievements.includes(id)) {
        const def = ACHIEVEMENT_DEFS.find(a => a.id === id);
        if (def) {
          user.achievements.push(id);
          user.coins += def.reward;
          newlyUnlocked.push(def);
        }
      }
    };
    if (user.gamesPlayed >= 1) unlock('first_blood');
    if ((ctx.maxStreak || 0) >= 5 || user.bestStreak >= 5) unlock('streak_5');
    if ((ctx.maxStreak || 0) >= 10 || user.bestStreak >= 10) unlock('streak_10');
    if (ctx.accuracy === 100 && (ctx.totalCount || 0) >= 10) unlock('perfect_round');
    if (ctx.gameType === 'classic' && Number(ctx.mode) === 5 && (ctx.correctCount || 0) >= 1) unlock('inferno_clear');
    if (ctx.gameType === 'daily') unlock('daily_first');
    if ((user.dailyStreak || 0) >= 3) unlock('daily_streak_3');
    if (user.endlessBestCount >= 10) unlock('endless_10');
    if (user.endlessBestCount >= 25) unlock('endless_25');
    const codexCount = Object.keys(user.codex || {}).length;
    if (codexCount >= 30) unlock('codex_30');
    if (codexCount >= 100) unlock('codex_100');
    if (!user.isGuest) unlock('member_join');
    return newlyUnlocked;
  }

  function getCurrentUser(db) {
    const uid = localStorage.getItem(SESSION_KEY);
    return uid && db.users[uid] ? db.users[uid] : null;
  }

  async function handleAiChat(message, user, history) {
    const bank = getBank();
    let userCtx = '当前用户尚未登录。';
    if (user) {
      const rank = getScholarRank(user.xp || 0);
      const acc = user.totalAnswered > 0 ? Math.round((user.totalCorrect / user.totalAnswered) * 100) : 0;
      const wb = (user.wrongBook || [])
        .slice(0, 6)
        .map(id => bank.find(x => x.id === id))
        .filter(Boolean)
        .map(x => (x.type === 'poetry' ? `${x.prompt}，${x.text}（${x.source}）` : `${x.text}（${x.source}）`));
      userCtx = `当前用户：${user.nickname}，段位 Lv.${rank.level} ${rank.title}，累计答题 ${user.totalCorrect || 0}/${user.totalAnswered || 0}（正确率 ${acc}%），最高连胜 ${user.bestStreak || 0}。` +
        (wb.length > 0 ? ` 错题本包含：${wb.join('；')}。` : ' 错题本目前为空。');
    }

    const msgs = [
      {
        role: 'system',
        content: `你是「翰林文苑」成语诗词研习应用的 AI 学习助手。请用简洁、典雅、准确、易懂的中文回答，控制在 250 字以内，不要使用多余的 Markdown 标题。擅长：成语典故与出处精讲、古诗词赏析与对句、结合用户错题本做针对性辅导、出题测验、飞花令与成语接龙。${userCtx}`,
      },
      ...(Array.isArray(history) ? history.slice(-8) : [])
        .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
        .map(m => ({ role: m.role, content: m.content.slice(0, 400) })),
      { role: 'user', content: message },
    ];

    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 15000);
      const resp = await fetch('https://text.pollinations.ai/openai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'openai', messages: msgs, temperature: 0.7 }),
        signal: ctrl.signal,
      });
      clearTimeout(t);
      if (resp.ok) {
        const data = await resp.json();
        const text = data?.choices?.[0]?.message?.content?.trim();
        if (text) return { reply: text, provider: 'pollinations-free' };
      }
    } catch {}

    // Local knowledge base fallback
    const stripped = message.replace(/请问|帮我|解释|一下|什么意思|的意思|出处|作者|是谁|的诗|有哪些|查一下|查询|介绍|赏析|怎么读|拼音|[？?！!。，,\s]/g, '');
    const hit = bank.find(item =>
      (stripped.length >= 2 && (item.text.includes(stripped) || (item.prompt && item.prompt.includes(stripped)) || item.source.includes(stripped))) ||
      message.includes(item.text)
    );
    if (hit) {
      const title = hit.type === 'poetry' ? `「${hit.prompt}，${hit.text}」` : `「${hit.text}」`;
      return { reply: `${title}\n• 拼音：${hit.pinyin}\n• 出处：${hit.source}\n• 释义：${hit.clue}`, provider: 'local-kb' };
    }
    return { reply: `当前免费大模型暂时繁忙，你可以直接输入成语、诗句或诗人名字（如「画蛇添足」「李白」「苏轼」）查询内置 195 条典籍精讲，或稍后再试！`, provider: 'local-kb' };
  }

  window.LocalBackend = {
    async handle(method, fullPath, body = {}) {
      const [pathname, queryStr] = fullPath.split('?');
      const params = new URLSearchParams(queryStr || '');
      const db = loadDB();
      const today = getTodayStr();
      const bank = getBank();

      if (method === 'GET' && pathname === '/api/health') {
        return { ok: true, mode: 'static', questions: bank.length, today };
      }

      if (method === 'GET' && pathname === '/api/me') {
        const user = getCurrentUser(db);
        return {
          user: sanitizeUser(user),
          today,
          achievementsDef: ACHIEVEMENT_DEFS,
          shopItems: SHOP_ITEMS,
          avatars: AVATARS,
          totalPlayers: Object.keys(db.users).length + NPC_SCHOLARS.length,
        };
      }

      if (method === 'POST' && pathname === '/api/auth/guest') {
        const existing = getCurrentUser(db);
        if (existing && existing.isGuest) return { user: sanitizeUser(existing) };
        const id = 'g_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        const suffix = Math.floor(1000 + Math.random() * 9000);
        const user = createDefaultUser({ id, nickname: (body.nickname || '').trim().slice(0, 16) || `游客_${suffix}`, isGuest: true });
        db.users[id] = user;
        saveDB(db);
        localStorage.setItem(SESSION_KEY, id);
        return { user: sanitizeUser(user) };
      }

      if (method === 'POST' && pathname === '/api/auth/register') {
        const username = String(body.username || '').trim().toLowerCase();
        const password = String(body.password || '');
        const nickname = String(body.nickname || '').trim().slice(0, 16);
        if (!/^[a-z0-9_]{3,20}$/.test(username)) throw new Error('用户名需为 3–20 位字母、数字或下划线');
        if (password.length < 6 || password.length > 64) throw new Error('密码长度需在 6–64 位之间');
        if (Object.values(db.users).some(u => u.username === username)) throw new Error('该用户名已被注册，请换一个');

        const cur = getCurrentUser(db);
        if (body.upgradeGuest && cur && cur.isGuest) {
          cur.username = username;
          cur.passwordHash = await hashPassword(password);
          cur.isGuest = false;
          if (nickname) cur.nickname = nickname;
          cur.updatedAt = Date.now();
          const newlyUnlocked = checkAchievements(cur);
          saveDB(db);
          return { user: sanitizeUser(cur), upgraded: true, newlyUnlocked };
        }

        const id = 'u_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        const user = createDefaultUser({
          id,
          username,
          passwordHash: await hashPassword(password),
          nickname: nickname || username,
          isGuest: false,
        });
        user.coins += 50;
        db.users[id] = user;
        saveDB(db);
        localStorage.setItem(SESSION_KEY, id);
        return { user: sanitizeUser(user) };
      }

      if (method === 'POST' && pathname === '/api/auth/login') {
        const username = String(body.username || '').trim().toLowerCase();
        const password = String(body.password || '');
        const user = Object.values(db.users).find(u => u.username === username);
        if (!user || !(await verifyPassword(password, user.passwordHash))) {
          throw new Error('用户名或密码错误');
        }
        localStorage.setItem(SESSION_KEY, user.id);
        return { user: sanitizeUser(user) };
      }

      if (method === 'POST' && pathname === '/api/auth/logout') {
        localStorage.removeItem(SESSION_KEY);
        return { ok: true };
      }

      if (method === 'POST' && pathname === '/api/profile/update') {
        const user = getCurrentUser(db);
        if (!user) throw new Error('请先登录或游客进入');
        if (typeof body.nickname === 'string' && body.nickname.trim()) user.nickname = body.nickname.trim().slice(0, 16);
        if (typeof body.avatar === 'string' && AVATARS.includes(body.avatar)) user.avatar = body.avatar;
        user.updatedAt = Date.now();
        saveDB(db);
        return { user: sanitizeUser(user) };
      }

      if (method === 'POST' && pathname === '/api/shop/buy') {
        const user = getCurrentUser(db);
        if (!user) throw new Error('请先登录或游客进入');
        const item = SHOP_ITEMS[body.itemId];
        if (!item) throw new Error('道具不存在');
        const qty = Math.max(1, Math.min(10, parseInt(body.qty || '1', 10) || 1));
        const cost = item.price * qty;
        if ((user.coins || 0) < cost) throw new Error(`文墨币不足，需要 ${cost} 币`);
        user.coins -= cost;
        user.props = user.props || { hint: 0, freeze: 0, eliminate: 0 };
        user.props[item.id] = (user.props[item.id] || 0) + qty;
        saveDB(db);
        return { user: sanitizeUser(user) };
      }

      if (method === 'POST' && pathname === '/api/game/wrongbook/remove') {
        const user = getCurrentUser(db);
        if (!user) throw new Error('请先登录');
        user.wrongBook = (user.wrongBook || []).filter(id => id !== body.questionId);
        saveDB(db);
        return { user: sanitizeUser(user) };
      }

      if (method === 'POST' && pathname === '/api/game/finish') {
        const user = getCurrentUser(db);
        if (!user) throw new Error('请先登录或游客进入');
        const gameType = body.gameType || 'classic';
        const mode = Math.max(1, Math.min(5, parseInt(body.mode || '1', 10) || 1));
        const score = Math.max(0, Math.round(Number(body.score) || 0));
        const correctCount = Math.max(0, Math.round(Number(body.correctCount) || 0));
        const totalCount = Math.max(1, Math.round(Number(body.totalCount) || 1));
        const maxStreak = Math.max(0, Math.round(Number(body.maxStreak) || 0));
        const elapsedSec = Math.max(1, Math.round(Number(body.elapsedSec) || 1));
        const accuracy = Math.round((correctCount / totalCount) * 100);

        user.props = user.props || { hint: 0, freeze: 0, eliminate: 0 };
        const propsUsed = body.propsUsed || {};
        for (const k of ['hint', 'freeze', 'eliminate']) {
          user.props[k] = Math.max(0, (user.props[k] || 0) - (parseInt(propsUsed[k] || '0', 10) || 0));
        }

        const xpEarned = Math.round(correctCount * 18 + Math.min(score, 8000) * 0.05 + (accuracy >= 90 ? 40 : 0));
        const coinsEarned = Math.round(correctCount * 4 + (accuracy >= 80 ? 15 : 5) + (gameType === 'daily' ? 25 : 0));

        user.xp += xpEarned;
        user.coins += coinsEarned;
        user.totalScore += score;
        user.gamesPlayed += 1;
        user.totalCorrect += correctCount;
        user.totalAnswered += totalCount;
        if (maxStreak > user.bestStreak) user.bestStreak = maxStreak;

        if (gameType === 'classic' && score > (user.tierScores[String(mode)] || 0)) {
          user.tierScores[String(mode)] = score;
        }
        if (gameType === 'endless') {
          if (correctCount > user.endlessBestCount) user.endlessBestCount = correctCount;
          if (score > user.endlessBestScore) user.endlessBestScore = score;
        }
        if (gameType === 'daily') {
          const prev = user.dailyHistory[today];
          if (!prev || score > prev.score) {
            user.dailyHistory[today] = { score, accuracy, timeSec: elapsedSec, correctCount };
          }
          if (user.lastDailyDate !== today) {
            user.dailyStreak = user.lastDailyDate === getYesterdayStr(today) ? (user.dailyStreak || 0) + 1 : 1;
            user.lastDailyDate = today;
          }
          db.dailyScores[today] = db.dailyScores[today] || {};
          if (!db.dailyScores[today][user.id] || score > db.dailyScores[today][user.id].score) {
            db.dailyScores[today][user.id] = { score, accuracy, timeSec: elapsedSec };
          }
        }

        const wrongSet = new Set(user.wrongBook || []);
        for (const qid of body.correctIds || []) {
          user.codex[qid] = (user.codex[qid] || 0) + 1;
          if (gameType === 'wrongbook') wrongSet.delete(qid);
        }
        for (const qid of body.wrongIds || []) wrongSet.add(qid);
        user.wrongBook = Array.from(wrongSet).slice(-120);

        const newlyUnlocked = checkAchievements(user, { gameType, mode, score, correctCount, totalCount, maxStreak, accuracy });
        saveDB(db);
        return { user: sanitizeUser(user), xpEarned, coinsEarned, newlyUnlocked };
      }

      if (method === 'GET' && pathname === '/api/daily') {
        const user = getCurrentUser(db);
        const completed = !!(user && user.dailyHistory && user.dailyHistory[today]);
        return {
          date: today,
          questionIds: getDailyQuestionIds(today),
          completed,
          myRecord: completed ? user.dailyHistory[today] : null,
          participantCount: Object.keys(db.dailyScores[today] || {}).length + NPC_SCHOLARS.length,
        };
      }

      if (method === 'GET' && pathname === '/api/leaderboard') {
        const type = params.get('type') || 'total';
        const users = Object.values(db.users);
        let rows = [];
        if (type === 'daily') {
          const dayBoard = db.dailyScores[today] || {};
          rows = [
            ...NPC_SCHOLARS.map(n => ({
              userId: n.userId, nickname: n.nickname, avatar: n.avatar, isGuest: false,
              rankTitle: n.rankTitle, primaryValue: n.dailyScore, primaryLabel: `${n.dailyScore} 分`, subLabel: '书院名士榜',
            })),
            ...Object.entries(dayBoard).map(([uid, rec]) => {
              const u = db.users[uid];
              if (!u) return null;
              return {
                userId: u.id, nickname: u.nickname, avatar: u.avatar, isGuest: !!u.isGuest,
                rankTitle: getScholarRank(u.xp || 0).title, primaryValue: rec.score,
                primaryLabel: `${rec.score} 分`, subLabel: `正确率 ${rec.accuracy}% · ${rec.timeSec}s`,
              };
            }).filter(Boolean),
          ];
        } else if (type === 'endless') {
          rows = [
            ...NPC_SCHOLARS.map(n => ({
              userId: n.userId, nickname: n.nickname, avatar: n.avatar, isGuest: false,
              rankTitle: n.rankTitle, primaryValue: n.endlessBestScore, primaryLabel: `${n.endlessBestScore} 分`, subLabel: `最高连续答对 ${n.endlessBestCount} 题`,
            })),
            ...users.filter(u => (u.endlessBestScore || 0) > 0).map(u => ({
              userId: u.id, nickname: u.nickname, avatar: u.avatar, isGuest: !!u.isGuest,
              rankTitle: getScholarRank(u.xp || 0).title, primaryValue: u.endlessBestScore,
              primaryLabel: `${u.endlessBestScore} 分`, subLabel: `最高连续答对 ${u.endlessBestCount} 题`,
            })),
          ];
        } else {
          rows = [
            ...NPC_SCHOLARS.map(n => ({
              userId: n.userId, nickname: n.nickname, avatar: n.avatar, isGuest: false,
              rankTitle: n.rankTitle, primaryValue: n.totalScore, primaryLabel: `${n.totalScore} 分`, subLabel: `${n.rankTitle} · 书院名士`,
            })),
            ...users.filter(u => (u.totalScore || 0) > 0 || (u.xp || 0) > 0).map(u => ({
              userId: u.id, nickname: u.nickname, avatar: u.avatar, isGuest: !!u.isGuest,
              rankTitle: getScholarRank(u.xp || 0).title, primaryValue: u.totalScore,
              primaryLabel: `${u.totalScore} 分`, subLabel: `${getScholarRank(u.xp || 0).title} · 已掌握 ${Object.keys(u.codex || {}).length}/${bank.length}`,
            })),
          ];
        }
        rows.sort((a, b) => b.primaryValue - a.primaryValue);
        return { type, date: today, entries: rows.slice(0, 30) };
      }

      if (method === 'POST' && pathname === '/api/ai/chat') {
        const user = getCurrentUser(db);
        return handleAiChat(String(body.message || '').trim(), user, body.history || []);
      }

      throw new Error('Unsupported endpoint');
    },
  };
})();
