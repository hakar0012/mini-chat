// =======================================================
// MINI GROUP CHAT - COMPLETE LOGIC WITH MENTIONS & AUDIO
// =======================================================
(function() {
  const EMOJIS = ['👍', '❤️', '😂', '🔥', '😮', '😢'];

  // --- Room Setup ---
  const params = new URLSearchParams(location.search);
  const room = (params.get("room") || "general").trim().slice(0, 80);
  const messagesRef = db.ref("rooms/" + room + "/messages");

  // --- DOM Elements ---
  const messagesEl = document.getElementById("messages");
  const chatForm = document.getElementById("chatForm");
  const textInput = document.getElementById("textInput");
  const sendBtn = document.getElementById("sendBtn");
  const header = document.getElementById("chatHeader");
  const replyBar = document.getElementById("replyBar");
  const replyName = document.getElementById("replyName");
  const typingIndicator = document.getElementById("typingIndicator");
  const mentionPopup = document.getElementById("mentionPopup");
  const jumpBottomBtn = document.getElementById("jumpBottomBtn");
  const jumpBottomText = document.getElementById("jumpBottomText");
  const emojiBtn = document.getElementById("emojiBtn");
  const emojiPickerPopup = document.getElementById("emojiPickerPopup");

  // --- State Variables ---
  let myName = "", myUid = "", myAvatarType = "", myAvatarValue = "";
  let messagesCache = Object.create(null);
  let replyingTo = null;
  let editingId = null;
  let onlineUsers = {};
  let userProfilesCache = Object.create(null);
  const pendingProfiles = new Map();
  const PROFILE_TTL = 5 * 60 * 1000;
  let profileSessionCache = Object.create(null);
  try {
    const saved = JSON.parse(sessionStorage.getItem("mini-profile-cache-v1") || "{}");
    if (saved && typeof saved === "object") profileSessionCache = saved;
  } catch (_) {}
  const PAGE_SIZE = 25;
  const ARCHIVED_ROOM = room.toLowerCase() === "global";
  let oldestTs = Infinity;
  let oldestKey = null;
  let connected = false;
  let connectionRef = null;
  let typingConnectionRef = null;
  let connectionEpoch = 0;
  let typingEpoch = 0;
  let presenceCallback = null;
  let connectedCallback = null;
  let typingCallback = null;
  let liveQuery = null;
  let feedDenied = false;
  let isLoadingOlder = false;
  let allOlderLoaded = false;
  let typingTimer = null;
  let isInitialLoadDone = false;
  let mentionSelectedIndex = 0;
  let currentMentionMatches = [];
  let unreadCount = 0;

  // =======================================================
  // AUDIO CHIMES & BROWSER NOTIFICATIONS PREFERENCES
  // =======================================================
  const DEFAULT_NOTIF_PREFS = {
    masterMute: false,
    normalSound: true,
    normalDesktop: true,
    mentionSound: true,
    mentionDesktop: true
  };

  function getNotifPrefs() {
    try {
      const raw = localStorage.getItem('chat_notif_prefs');
      return raw ? { ...DEFAULT_NOTIF_PREFS, ...JSON.parse(raw) } : { ...DEFAULT_NOTIF_PREFS };
    } catch (e) {
      return { ...DEFAULT_NOTIF_PREFS };
    }
  }

  window.saveNotifPrefs = function() {
    const prefs = {
      masterMute: document.getElementById('notifMasterMute')?.checked || false,
      normalSound: document.getElementById('notifNormalSound')?.checked || false,
      normalDesktop: document.getElementById('notifNormalDesktop')?.checked || false,
      mentionSound: document.getElementById('notifMentionSound')?.checked || false,
      mentionDesktop: document.getElementById('notifMentionDesktop')?.checked || false
    };
    localStorage.setItem('chat_notif_prefs', JSON.stringify(prefs));
    updateSoundBtn();

    if ((prefs.normalDesktop || prefs.mentionDesktop) && !prefs.masterMute) {
      if ("Notification" in window && Notification.permission === "default") {
        Notification.requestPermission();
      }
    }
  };

  window.toggleNotifModal = function() {
    const modal = document.getElementById('notifModal');
    if (!modal) return;
    const isHidden = modal.classList.toggle('hidden');
    if (!isHidden) loadNotifPrefsIntoUI();
  };

  function loadNotifPrefsIntoUI() {
    const prefs = getNotifPrefs();
    if (document.getElementById('notifMasterMute')) document.getElementById('notifMasterMute').checked = prefs.masterMute;
    if (document.getElementById('notifNormalSound')) document.getElementById('notifNormalSound').checked = prefs.normalSound;
    if (document.getElementById('notifNormalDesktop')) document.getElementById('notifNormalDesktop').checked = prefs.normalDesktop;
    if (document.getElementById('notifMentionSound')) document.getElementById('notifMentionSound').checked = prefs.mentionSound;
    if (document.getElementById('notifMentionDesktop')) document.getElementById('notifMentionDesktop').checked = prefs.mentionDesktop;
  }

  window.testSound = function(isMention) {
    playChime(isMention, true);
  };

  let audioCtx = null;
  function getAudioContext() {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume();
    }
    return audioCtx;
  }

  function updateSoundBtn() {
    const btn = document.getElementById('soundToggleBtn');
    if (btn) {
      const prefs = getNotifPrefs();
      btn.innerHTML = prefs.masterMute ? '🔕' : '🔔';
      btn.title = prefs.masterMute ? 'Notifications are muted (Click for settings)' : 'Notification settings';
    }
  }

  function playChime(isMention = false, force = false) {
    const prefs = getNotifPrefs();
    if (!force) {
      if (prefs.masterMute) return;
      if (isMention && !prefs.mentionSound) return;
      if (!isMention && !prefs.normalSound) return;
    }

    try {
      const ctx = getAudioContext();
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);

      if (isMention) {
        // Cheerful 3-note arpeggio (G5, B5, E6)
        osc.type = 'sine';
        osc.frequency.setValueAtTime(784, now);
        osc.frequency.setValueAtTime(987, now + 0.08);
        osc.frequency.setValueAtTime(1318, now + 0.16);
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
        osc.start(now);
        osc.stop(now + 0.45);
      } else {
        // Soft marimba pop (D5 -> A5)
        osc.type = 'sine';
        osc.frequency.setValueAtTime(587.33, now);
        osc.frequency.exponentialRampToValueAtTime(880, now + 0.07);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
        osc.start(now);
        osc.stop(now + 0.22);
      }
    } catch (e) {
      console.warn("Audio chime error:", e);
    }
  }

  function sendNotification(title, body) {
    const prefs = getNotifPrefs();
    if (prefs.masterMute) return;
    if (!("Notification" in window)) return;
    if (Notification.permission === "granted") {
      try {
        const notif = new Notification(title, {
          body: (body || "").substring(0, 100)
        });
        notif.onclick = () => {
          window.focus();
          notif.close();
        };
      } catch (e) {
        console.warn("Notification error:", e);
      }
    }
  }

  // =======================================================
  // @MENTION AUTOCOMPLETE SYSTEM
  // =======================================================
  function initMentionSystem() {
    if (!mentionPopup) return;

    textInput.addEventListener("input", handleMentionInput);
    textInput.addEventListener("keydown", handleMentionKeydown);
    document.addEventListener("click", (e) => {
      if (!mentionPopup.contains(e.target) && e.target !== textInput) {
        closeMentionPopup();
      }
    });
  }

  function handleMentionInput(event, cachedOnly = false) {
    const val = textInput.value;
    const cursorPos = textInput.selectionStart;
    const textBeforeCursor = val.slice(0, cursorPos);
    const match = textBeforeCursor.match(/@([a-zA-Z0-9_]*)$/);

    if (!match) {
      closeMentionPopup();
      return;
    }

    const query = match[1].toLowerCase();

    // Load only online profiles when the user actually invokes mentions.
    const unresolved = cachedOnly ? [] : Object.keys(onlineUsers).filter(uid => !userProfilesCache[uid] && !pendingProfiles.has(uid)).slice(0,24);
    if (unresolved.length) {
      const inputAtStart = val;
      Promise.all(unresolved.map(ensureProfile)).then(() => {
        if (textInput.value === inputAtStart && textInput.selectionStart === cursorPos && unresolved.some(uid => userProfilesCache[uid])) handleMentionInput(null, true);
      });
    }

    // Collect unique users from cache & online users
    const candidatesMap = Object.create(null);
    Object.keys(onlineUsers).forEach(uid => {
      const p = userProfilesCache[uid];
      if (p && p.name) candidatesMap[p.name.toLowerCase()] = { ...p, uid: uid };
    });
    Object.values(userProfilesCache).forEach(p => {
      if (p && p.name && !candidatesMap[p.name.toLowerCase()]) {
        candidatesMap[p.name.toLowerCase()] = p;
      }
    });

    const candidates = Object.values(candidatesMap).filter(p => {
      return p.name && p.name.toLowerCase().startsWith(query);
    });

    if (candidates.length === 0) {
      closeMentionPopup();
      return;
    }

    currentMentionMatches = candidates.slice(0,12);
    mentionSelectedIndex = 0;
    renderMentionPopup(match.index, match[0].length);
  }

  function renderMentionPopup(matchIndex, matchLength) {
    mentionPopup.innerHTML = "";
    mentionPopup.classList.remove("hidden");

    currentMentionMatches.forEach((user, idx) => {
      const isOnline = onlineUsers[user.uid] === true;
      const div = document.createElement("div");
      div.className = "mention-item" + (idx === mentionSelectedIndex ? " selected" : "");
      div.appendChild(createAvatarEl(user.avatarType, user.avatarValue, user.name, user.uid));

      const nameSpan = document.createElement("span");
      nameSpan.className = "mention-item-name";
      nameSpan.textContent = "@" + user.name;
      div.appendChild(nameSpan);

      if (isOnline) {
        const statusSpan = document.createElement("span");
        statusSpan.className = "mention-item-status";
        statusSpan.textContent = "● online";
        div.appendChild(statusSpan);
      }

      div.onmousedown = (e) => {
        e.preventDefault();
        insertMention(user.name, matchIndex, matchLength);
      };

      mentionPopup.appendChild(div);
    });
  }

  function handleMentionKeydown(e) {
    if (mentionPopup.classList.contains("hidden")) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      mentionSelectedIndex = (mentionSelectedIndex + 1) % currentMentionMatches.length;
      updateMentionSelection();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      mentionSelectedIndex = (mentionSelectedIndex - 1 + currentMentionMatches.length) % currentMentionMatches.length;
      updateMentionSelection();
    } else if (e.key === "Enter" || e.key === "Tab") {
      if (currentMentionMatches[mentionSelectedIndex]) {
        e.preventDefault();
        const val = textInput.value;
        const cursorPos = textInput.selectionStart;
        const textBeforeCursor = val.slice(0, cursorPos);
        const match = textBeforeCursor.match(/@([a-zA-Z0-9_]*)$/);
        if (match) {
          insertMention(currentMentionMatches[mentionSelectedIndex].name, match.index, match[0].length);
        }
      }
    } else if (e.key === "Escape") {
      closeMentionPopup();
    }
  }

  function updateMentionSelection() {
    const items = mentionPopup.querySelectorAll(".mention-item");
    items.forEach((it, idx) => {
      it.classList.toggle("selected", idx === mentionSelectedIndex);
    });
  }

  function insertMention(username, matchIndex, matchLength) {
    const val = textInput.value;
    const before = val.slice(0, matchIndex);
    const after = val.slice(matchIndex + matchLength);
    textInput.value = before + "@" + username + " " + after;
    const newCursor = matchIndex + username.length + 2;
    textInput.selectionStart = newCursor;
    textInput.selectionEnd = newCursor;
    closeMentionPopup();
    textInput.focus();
  }

  function closeMentionPopup() {
    mentionPopup.classList.add("hidden");
    currentMentionMatches = [];
    mentionSelectedIndex = 0;
  }

  // =======================================================
  // ROOM SWITCHER DRAWER
  // =======================================================
  function getRooms() {
    try {
      const rooms = JSON.parse(localStorage.getItem('chat_rooms') || '["general"]');
      return Array.isArray(rooms) ? rooms.filter(r => typeof r === "string" && r.toLowerCase() !== "global") : ["general"];
    } catch (_) { return ["general"]; }
  }

  function saveRoom(name) {
    if (name.toLowerCase() === "global" || /^private_[A-Za-z0-9_-]{20}$/.test(name)) return;
    let rooms = getRooms();
    if (!rooms.includes(name)) {
      rooms.unshift(name);
      localStorage.setItem('chat_rooms', JSON.stringify(rooms.slice(0, 15)));
    }
  }
  saveRoom(room);

  window.toggleRoomPanel = function() {
    const panel = document.getElementById('roomPanel');
    const overlay = document.getElementById('roomPanelOverlay');
    const isOpen = panel.classList.toggle('open');
    overlay.classList.toggle('open', isOpen);
    if (isOpen) renderRoomPanel();
  };

  window.closeRoomPanel = function() {
    const panel = document.getElementById('roomPanel');
    const overlay = document.getElementById('roomPanelOverlay');
    if (panel) panel.classList.remove('open');
    if (overlay) overlay.classList.remove('open');
  };

  window.joinNewRoom = function() {
    const input = document.getElementById('newRoomInput');
    const name = input.value.trim().toLowerCase().replace(/\s+/g, '-');
    if (name) {
      saveRoom(name);
      input.value = '';
      window.location.search = '?room=' + encodeURIComponent(name);
    }
  };

  function renderRoomPanel() {
    const list = document.getElementById('roomPanelList');
    if (!list) return;
    list.innerHTML = '';
    getRooms().forEach(r => {
      const div = document.createElement('div');
      div.className = 'room-panel-item' + (r === room ? ' active' : '');
      div.innerHTML = `<span style="font-weight:500;"># ${escapeHtml(r)}</span>`;
      if (r === room) div.innerHTML += '<span class="room-panel-item-indicator"></span>';
      div.onclick = () => {
        if (r !== room) {
          window.location.search = '?room=' + encodeURIComponent(r);
        } else {
          closeRoomPanel();
        }
      };
      list.appendChild(div);
    });
  }

  // =======================================================
  // ONLINE PRESENCE & AVATARS
  // =======================================================
  function updateOnlineUI() {
    const count = Object.keys(onlineUsers).length;
    const countEl = document.getElementById("onlineCountText");
    if (countEl) countEl.textContent = connected ? count + " online" : "Reconnecting…";
    const pill = countEl?.parentElement;
    if (pill) pill.classList.toggle("disconnected", !connected);
    if (!$("onlineModal")?.classList.contains("hidden")) refreshOnlineList();
  }

  function $(id) { return document.getElementById(id); }

  function connectionMap(value) {
    const result = Object.create(null);
    if (!value || typeof value !== "object") return result;
    for (const [uid, sessions] of Object.entries(value)) {
      if (sessions && typeof sessions === "object" && Object.values(sessions).some(v => v === true)) result[uid] = true;
    }
    return result;
  }

  async function ensureProfile(uid) {
    if (!uid || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) return null;
    if (userProfilesCache[uid]) return userProfilesCache[uid];
    const cached = profileSessionCache[uid];
    if (cached && Date.now() - cached.at < PROFILE_TTL && cached.value?.name) {
      userProfilesCache[uid] = cached.value;
      return cached.value;
    }
    if (pendingProfiles.has(uid)) return pendingProfiles.get(uid);
    const promise = db.ref("users/" + uid).once("value").then(s => {
      if (!s.exists()) return null;
      const value = {...s.val(), uid};
      userProfilesCache[uid] = value;
      profileSessionCache[uid] = {at:Date.now(),value};
      // Bound the non-sensitive profile cache across full-page room switches.
      const entries = Object.entries(profileSessionCache).sort((a,b) => b[1].at - a[1].at).slice(0,64);
      profileSessionCache = Object.fromEntries(entries);
      try { sessionStorage.setItem("mini-profile-cache-v1", JSON.stringify(profileSessionCache)); } catch (_) {}
      return value;
    }).catch(() => null).finally(() => pendingProfiles.delete(uid));
    pendingProfiles.set(uid, promise);
    return promise;
  }

  async function refreshOnlineList() {
    renderOnlineList();
    await Promise.all(Object.keys(onlineUsers).slice(0,64).map(ensureProfile));
    if (!$("onlineModal")?.classList.contains("hidden")) renderOnlineList();
  }

  window.toggleOnlineModal = function() {
    const modal = document.getElementById('onlineModal');
    if (!modal) return;
    modal.classList.toggle('hidden');
    if (!modal.classList.contains('hidden')) refreshOnlineList();
  };

  function renderOnlineList() {
    const listEl = document.getElementById('onlineList');
    if (!listEl) return;
    listEl.innerHTML = "";
    const uids = Object.keys(onlineUsers);
    if (uids.length === 0) {
      listEl.innerHTML = "<p style='opacity:0.6; text-align:center; padding:10px;'>No one is online.</p>";
      return;
    }
    uids.forEach(uid => {
      const profile = userProfilesCache[uid] || { name: "Unknown", avatarType: 'initials', avatarValue: '#334155' };
      const item = document.createElement("div");
      item.className = "online-item";
      item.style.cssText = "display:flex; align-items:center; gap:10px; padding:8px 0; border-bottom:1px solid var(--border-subtle);";
      item.appendChild(createAvatarEl(profile.avatarType, profile.avatarValue, profile.name, uid));
      const nameSpan = document.createElement("span");
      nameSpan.textContent = profile.name;
      nameSpan.style.cssText = "font-size:14px; font-weight:500;";
      item.appendChild(nameSpan);
      listEl.appendChild(item);
    });
  }

  function cacheProfile(data) {
    if (data && data.uid && !userProfilesCache[data.uid]) {
      userProfilesCache[data.uid] = {
        name: data.name,
        avatarType: data.avatarType,
        avatarValue: data.avatarValue,
        uid: data.uid
      };
    }
  }

  function createAvatarEl(type, value, name, uid) {
    const el = document.createElement("div");
    el.style.cssText = "width:30px;height:30px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:600;font-size:13px;flex-shrink:0;user-select:none;box-shadow:0 1px 4px rgba(0,0,0,0.2);";
    if (type === 'preset') {
      el.textContent = value || '👤';
      el.style.background = 'var(--bg-card)';
    } else {
      el.textContent = (name || '?').charAt(0).toUpperCase();
      el.style.backgroundColor = typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : "var(--primary)";
      el.style.color = '#ffffff';
    }
    return el;
  }

  function messageDate(ts) {
    if (typeof ts !== "number" || !Number.isFinite(ts)) return null;
    const date = new Date(ts);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function timeLabel(ts) {
    const date = messageDate(ts);
    return date ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "Unknown time";
  }

  // =======================================================
  // MARKDOWN & MESSAGE PARSING
  // =======================================================
  function parseMarkdownAndMentions(text) {
    let safeText = escapeHtml(text);

    // Mentions: @Name
    safeText = safeText.replace(/@([a-zA-Z0-9_]+)/g, (match, name) => {
      const matchUser = Object.values(userProfilesCache).find(p => p.name && p.name.toLowerCase() === name.toLowerCase());
      if (matchUser) {
        const isMe = matchUser.name.toLowerCase() === myName.toLowerCase();
        return `<span class="mention ${isMe ? 'mention-me' : ''}">${match}</span>`;
      }
      return match;
    });

    // Markdown: `code`, *bold*, _italic_, ~~strike~~, ||spoiler||
    safeText = safeText.replace(/`([^`]+)`/g, '<code>$1</code>');
    safeText = safeText.replace(/\*([^*]+)\*/g, '<strong>$1</strong>');
    safeText = safeText.replace(/_([^_]+)_/g, '<em>$1</em>');
    safeText = safeText.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    safeText = safeText.replace(/\|\|([^|]+)\|\|/g, '<span class="spoiler" onclick="this.classList.toggle(\'revealed\')">$1</span>');

    return safeText;
  }

  // Lightbox Modal
  function openLightbox(src) {
    const existing = document.querySelector('.lightbox-modal');
    if (existing) existing.remove();

    const box = document.createElement("div");
    box.className = "lightbox-modal";
    box.innerHTML = `<img src="${escapeHtml(src)}" class="lightbox-img" alt="Enlarged media" />`;
    box.onclick = () => box.remove();
    document.body.appendChild(box);
  }

  function parseMessageText(text) {
    if (!text) return document.createTextNode("");
    const urlRegex = /(https?:\/\/[^\s]+)/g;
    const parts = text.split(urlRegex);
    const fragment = document.createDocumentFragment();

    parts.forEach(part => {
      if (/^https?:\/\/[^\s]+$/i.test(part)) {
        const lowerPart = part.toLowerCase();

        // 1. YouTube & YouTube Shorts
        const ytMatch = part.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i);
        if (ytMatch) {
          const videoId = ytMatch[1];
          const embedBox = document.createElement("div");
          embedBox.className = "embed-container";
          embedBox.innerHTML = `
            <div class="embed-link-header">
              <div class="embed-link-title"><span>▶️</span> YouTube</div>
              <a href="${escapeHtml(part)}" class="embed-link-url" target="_blank" rel="noopener noreferrer">${escapeHtml(part)}</a>
            </div>
            <div class="embed-youtube-wrapper">
              <iframe src="https://www.youtube-nocookie.com/embed/${videoId}" 
                      title="YouTube video" 
                      frameborder="0" 
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" 
                      allowfullscreen 
                      loading="lazy"></iframe>
            </div>
          `;
          fragment.appendChild(embedBox);
          return;
        }

        // 2. TikTok Videos (Discord Fix / Embed Player)
        const ttMatch = part.match(/tiktok\.com\/(?:@[^/]+\/video\/|v\/|embed\/v2\/)?(\d{10,30})/i);
        if (ttMatch) {
          const videoId = ttMatch[1];
          const embedBox = document.createElement("div");
          embedBox.className = "embed-container";
          embedBox.innerHTML = `
            <div class="embed-link-header">
              <div class="embed-link-title"><span>🎵</span> TikTok</div>
              <a href="${escapeHtml(part)}" class="embed-link-url" target="_blank" rel="noopener noreferrer">${escapeHtml(part)}</a>
            </div>
            <iframe class="embed-tiktok-wrapper" 
                    src="https://www.tiktok.com/embed/v2/${videoId}" 
                    allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture" 
                    allowfullscreen 
                    loading="lazy"></iframe>
          `;
          fragment.appendChild(embedBox);
          return;
        }

        // 3. Facebook Videos & Reels
        const fbMatch = part.match(/facebook\.com\/(?:watch\/\?v=|reel\/|[^/]+\/videos\/)(\d+)|fb\.watch\/([a-zA-Z0-9_-]+)/i);
        if (fbMatch) {
          const embedBox = document.createElement("div");
          embedBox.className = "embed-container";
          const encodedHref = encodeURIComponent(part);
          embedBox.innerHTML = `
            <div class="embed-link-header">
              <div class="embed-link-title"><span>📹</span> Facebook</div>
              <a href="${escapeHtml(part)}" class="embed-link-url" target="_blank" rel="noopener noreferrer">${escapeHtml(part)}</a>
            </div>
            <iframe class="embed-facebook-wrapper" 
                    src="https://www.facebook.com/plugins/video.php?href=${encodedHref}&show_text=0&width=340" 
                    scrolling="no" 
                    frameborder="0" 
                    allowfullscreen="true" 
                    allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share" 
                    loading="lazy"></iframe>
          `;
          fragment.appendChild(embedBox);
          return;
        }

        // 4. Instagram Posts & Reels
        const igMatch = part.match(/instagram\.com\/(?:p|reel|tv|reels)\/([a-zA-Z0-9_-]+)/i);
        if (igMatch) {
          const postId = igMatch[1];
          const embedBox = document.createElement("div");
          embedBox.className = "embed-container";
          embedBox.innerHTML = `
            <div class="embed-link-header">
              <div class="embed-link-title"><span>📷</span> Instagram</div>
              <a href="${escapeHtml(part)}" class="embed-link-url" target="_blank" rel="noopener noreferrer">${escapeHtml(part)}</a>
            </div>
            <iframe class="embed-instagram-wrapper" 
                    src="https://www.instagram.com/p/${postId}/embed/" 
                    frameborder="0" 
                    scrolling="no" 
                    allowtransparency="true" 
                    allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share" 
                    loading="lazy"></iframe>
          `;
          fragment.appendChild(embedBox);
          return;
        }

        // 5. Spotify (Tracks, Albums, Playlists)
        const spMatch = part.match(/open\.spotify\.com\/(track|album|playlist|episode)\/([a-zA-Z0-9]+)/i);
        if (spMatch) {
          const type = spMatch[1];
          const id = spMatch[2];
          const embedBox = document.createElement("div");
          embedBox.className = "embed-container";
          embedBox.innerHTML = `
            <div class="embed-link-header">
              <div class="embed-link-title"><span>🎧</span> Spotify</div>
              <a href="${escapeHtml(part)}" class="embed-link-url" target="_blank" rel="noopener noreferrer">${escapeHtml(part)}</a>
            </div>
            <iframe class="embed-spotify-wrapper" 
                    src="https://open.spotify.com/embed/${type}/${id}?theme=0" 
                    frameborder="0" 
                    allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" 
                    loading="lazy"></iframe>
          `;
          fragment.appendChild(embedBox);
          return;
        }

        // 6. Direct Audio Files (.mp3, .wav, .ogg, .m4a)
        const isAudio = /\.(mp3|wav|ogg|m4a|aac)(\?.*)?$/.test(lowerPart);
        if (isAudio) {
          const container = document.createElement("div");
          container.style.marginTop = "4px";
          const audio = document.createElement("audio");
          audio.src = part;
          audio.controls = true;
          audio.className = "embed-audio-player";
          audio.onerror = () => {
            container.innerHTML = "";
            const a = document.createElement("a");
            a.href = part; a.target = "_blank"; a.rel = "noopener noreferrer";
            a.textContent = part; a.style.cssText = "color:#818cf8;word-break:break-all;text-decoration:underline;";
            container.appendChild(a);
          };
          container.appendChild(audio);
          fragment.appendChild(container);
          return;
        }

        // 7. Direct Images (.jpg, .png, .gif, .webp, .svg)
        const isImage = /\.(jpe?g|png|gif|webp|bmp|svg)(\?.*)?$/.test(lowerPart);
        if (isImage) {
          const container = document.createElement("div");
          container.style.marginTop = "4px";
          const img = document.createElement("img");
          img.src = part;
          img.style.cssText = "max-width:min(300px, 100%);max-height:260px;border-radius:8px;display:block;cursor:zoom-in;";
          img.loading = "lazy";
          img.onclick = () => openLightbox(img.src);
          img.onerror = () => {
            container.innerHTML = "";
            const a = document.createElement("a");
            a.href = part; a.target = "_blank"; a.rel = "noopener noreferrer";
            a.textContent = part; a.style.cssText = "color:#818cf8;word-break:break-all;text-decoration:underline;";
            container.appendChild(a);
          };
          container.appendChild(img);
          fragment.appendChild(container);
          return;
        }

        // 8. Direct Videos (.mp4, .webm, .mov)
        const isVideo = /\.(mp4|webm|ogg|mov)(\?.*)?$/.test(lowerPart);
        if (isVideo) {
          const container = document.createElement("div");
          container.style.marginTop = "4px";
          const video = document.createElement("video");
          video.src = part;
          video.controls = true;
          video.style.cssText = "max-width:min(300px, 100%);max-height:260px;border-radius:8px;";
          video.onerror = () => {
            container.innerHTML = "";
            const a = document.createElement("a");
            a.href = part; a.target = "_blank"; a.rel = "noopener noreferrer";
            a.textContent = part; a.style.cssText = "color:#818cf8;word-break:break-all;text-decoration:underline;";
            container.appendChild(a);
          };
          container.appendChild(video);
          fragment.appendChild(container);
          return;
        }

        // 9. Standard Hyperlink fallback
        const a = document.createElement("a");
        a.href = part;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = part;
        a.style.cssText = "color:#a5b4fc;text-decoration:underline;word-break:break-all;";
        fragment.appendChild(a);

      } else if (part.length > 0) {
        const span = document.createElement('span');
        span.innerHTML = parseMarkdownAndMentions(part);
        fragment.appendChild(span);
      }
    });

    return fragment;
  }

  // =======================================================
  // REACTIONS
  // =======================================================
  function showReactionPicker(msgId, anchorEl) {
    const existing = document.querySelector('.reaction-picker');
    if (existing) existing.remove();

    const picker = document.createElement('div');
    picker.className = 'reaction-picker';

    EMOJIS.forEach(em => {
      const span = document.createElement('span');
      span.textContent = em;
      span.onclick = (e) => {
        e.stopPropagation();
        if (!ARCHIVED_ROOM && !feedDenied) db.ref("rooms/" + room + "/reactions/" + msgId + "/" + em + "/" + myUid).set(true).catch(err => alert("Reaction failed: " + err.message));
        picker.remove();
      };
      picker.appendChild(span);
    });

    anchorEl.appendChild(picker);

    setTimeout(() => {
      document.body.onclick = () => {
        picker.remove();
        document.body.onclick = null;
      };
    }, 10);
  }

  // Subscribe to reactions for at most 16 near-viewport messages.
  const reactionCache = new Map();
  const reactionListeners = new Map();
  function renderReactions(msgId) {
    const container = document.getElementById("msg-" + msgId)?.querySelector(".reactions-container");
    if (!container) return;
    container.replaceChildren();
    const reactions = reactionCache.get(msgId) || {};
    for (const emoji of EMOJIS) {
      const users = reactions[emoji];
      if (!users || typeof users !== "object") continue;
      const count = Object.values(users).filter(x => x === true).length;
      if (!count) continue;
      const mine = users[myUid] === true;
      const pill = document.createElement("button");
      pill.type = "button";
      pill.className = "reaction-pill" + (mine ? " mine" : "");
      pill.textContent = emoji + " ";
      const countLabel = document.createElement("span");
      countLabel.textContent = String(count);
      pill.appendChild(countLabel);
      pill.disabled = ARCHIVED_ROOM || feedDenied;
      pill.addEventListener("click", e => {
        e.stopPropagation();
        if (ARCHIVED_ROOM || feedDenied) return;
        const ref = db.ref("rooms/" + room + "/reactions/" + msgId + "/" + emoji + "/" + myUid);
        (mine ? ref.remove() : ref.set(true)).catch(err => alert("Reaction failed: " + err.message));
      });
      container.appendChild(pill);
    }
  }
  function watchReaction(id) {
    if (ARCHIVED_ROOM || feedDenied || reactionListeners.has(id)) return;
    const ref = db.ref("rooms/" + room + "/reactions/" + id);
    const callback = snap => { reactionCache.set(id,snap.val() || {}); renderReactions(id); };
    reactionListeners.set(id,{ref,callback});
    ref.on("value",callback,() => unwatchReaction(id));
  }
  function unwatchReaction(id) {
    const entry = reactionListeners.get(id);
    if (entry) { entry.ref.off("value",entry.callback); reactionListeners.delete(id); }
  }
  const visibleReactions = new Set();
  const reactionObserver = typeof IntersectionObserver === "function" ? new IntersectionObserver(entries => {
    for (const entry of entries) {
      const id = entry.target.id.slice(4);
      if (entry.isIntersecting && entry.target.isConnected) visibleReactions.add(id);
      else if (document.getElementById("msg-" + id) === entry.target || !document.getElementById("msg-" + id)) visibleReactions.delete(id);
    }
    const active = new Set([...visibleReactions].slice(0,16));
    for (const id of reactionListeners.keys()) if (!active.has(id)) unwatchReaction(id);
    for (const id of active) watchReaction(id);
    while (reactionCache.size > 80) {
      const oldest = [...reactionCache.keys()].find(id => !active.has(id));
      if (oldest == null) break;
      reactionCache.delete(oldest);
    }
  },{root:messagesEl,rootMargin:"100px 0px"}) : null;
  function observeReaction(row,id) {
    renderReactions(id);
    if (ARCHIVED_ROOM) return;
    if (reactionObserver) reactionObserver.observe(row);
    else db.ref("rooms/" + room + "/reactions/" + id).once("value").then(s => {
      reactionCache.set(id,s.val() || {}); renderReactions(id);
    }).catch(() => {});
  }
  function forgetReaction(id,row) {
    if (row) reactionObserver?.unobserve(row);
    visibleReactions.delete(id);
    unwatchReaction(id);
    reactionCache.delete(id);
  }

  // =======================================================
  // MESSAGE RENDERING & FEED
  // =======================================================
  // Keep one calendar-date separator before each group of messages from the same local day.
  function followingMessageRow(row) {
    let next = row.nextElementSibling;
    if (next?.classList.contains("date-separator")) next = next.nextElementSibling;
    return next?.classList.contains("msg-row") ? next : null;
  }

  function syncDateSeparator(row) {
    if (!row) return;
    const before = row.previousElementSibling;
    const separator = before?.classList.contains("date-separator") ? before : null;
    const previousRow = separator ? separator.previousElementSibling : before;
    const sameDay = previousRow?.classList.contains("msg-row") &&
      previousRow.dataset.messageDay === row.dataset.messageDay;

    if (sameDay) {
      separator?.remove();
      return;
    }

    if (separator) {
      separator.textContent = row.dataset.messageDate;
    } else {
      const label = document.createElement("div");
      label.className = "date-separator";
      label.textContent = row.dataset.messageDate;
      messagesEl.insertBefore(label, row);
    }
  }

  function renderMessage(data, msgId) {
    const row = document.createElement("div");
    const isMine = data.uid === myUid;
    row.className = "msg-row" + (isMine ? " mine" : "");
    row.id = "msg-" + msgId;
    const date = messageDate(data.ts);
    row.dataset.messageDay = date ? date.toDateString() : "unknown";
    row.dataset.messageDate = date ? date.toLocaleDateString([], {
      weekday: "long", year: "numeric", month: "short", day: "numeric"
    }) : "Date unavailable";

    const avatar = createAvatarEl(data.avatarType, data.avatarValue, data.name, data.uid);

    const msgBox = document.createElement("div");
    msgBox.className = "msg";

    // Reply Quote inside Message
    if (data.replyToId) {
      const rep = document.createElement("div");
      rep.className = "reply-preview";
      rep.innerHTML = `
        <div class="reply-preview-name">↩ ${escapeHtml(data.replyToName || "anon")}</div>
        <div class="reply-preview-text">${parseMarkdownAndMentions(data.replyToText || "")}</div>
      `;
      rep.onclick = (e) => {
        e.stopPropagation();
        const targetEl = document.getElementById('msg-' + data.replyToId);
        if (targetEl) {
          targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          const bubble = targetEl.querySelector('.msg') || targetEl;
          bubble.classList.remove('highlight');
          void bubble.offsetWidth; // trigger reflow
          bubble.classList.add('highlight');
          setTimeout(() => bubble.classList.remove('highlight'), 1800);
        }
      };
      msgBox.appendChild(rep);
    }

    const meta = document.createElement("div");
    meta.className = "meta";
    meta.innerHTML = `${escapeHtml(data.name || "anon")} · ${timeLabel(data.ts)} ${data.edited ? '<span class="edited">(edited)</span>' : ''}`;

    const body = document.createElement("div");
    if (data.text) {
      body.appendChild(parseMessageText(data.text));
    }

    // Old polls remain readable as archived questions; no voting or vote reads.
    if (data.isPoll && data.poll) {
      const archived = document.createElement("div");
      archived.className = "archived-poll";
      const question = document.createElement("strong");
      question.textContent = "Archived poll: " + (data.poll.question || "Poll");
      archived.appendChild(question);
      if (Array.isArray(data.poll.options)) {
        const list = document.createElement("ul");
        data.poll.options.slice(0, 10).forEach(option => {
          const item = document.createElement("li"); item.textContent = String(option); list.appendChild(item);
        });
        archived.appendChild(list);
      }
      body.appendChild(archived);
    }

    msgBox.appendChild(meta);
    msgBox.appendChild(body);

    const reactionsContainer = document.createElement("div");
    reactionsContainer.className = "reactions-container";
    msgBox.appendChild(reactionsContainer);

    // Floating Action Toolbar attached directly to bubble
    const toolbar = document.createElement("div");
    toolbar.className = "msg-toolbar";

    // Reply Button
    const replyBtn = document.createElement("button");
    replyBtn.className = "msg-toolbar-btn";
    replyBtn.title = "Reply";
    replyBtn.innerHTML = "↩";
    replyBtn.onclick = (e) => { e.stopPropagation(); startReply(msgId); };
    toolbar.appendChild(replyBtn);

    // React Button
    const reactBtn = document.createElement("button");
    reactBtn.className = "msg-toolbar-btn";
    reactBtn.title = "Add Reaction";
    reactBtn.innerHTML = "😊";
    reactBtn.onclick = (e) => { e.stopPropagation(); showReactionPicker(msgId, msgBox); };
    toolbar.appendChild(reactBtn);

    if (isMine && !data.isPoll && !ARCHIVED_ROOM) {
      const editBtn = document.createElement("button");
      editBtn.className = "msg-toolbar-btn";
      editBtn.title = "Edit Message";
      editBtn.innerHTML = "✏️";
      editBtn.onclick = (e) => { e.stopPropagation(); startEdit(msgId); };
      toolbar.appendChild(editBtn);

      const deleteBtn = document.createElement("button");
      deleteBtn.className = "msg-toolbar-btn";
      deleteBtn.title = "Delete Message";
      deleteBtn.innerHTML = "🗑️";
      deleteBtn.onclick = (e) => { e.stopPropagation(); deleteMsg(msgId); };
      toolbar.appendChild(deleteBtn);
    }

    if (!ARCHIVED_ROOM) msgBox.appendChild(toolbar);
    row.appendChild(avatar);
    row.appendChild(msgBox);

    // Mobile tap support
    row.addEventListener('click', (e) => {
      document.querySelectorAll('.msg-row.touch-active').forEach(r => {
        if (r !== row) r.classList.remove('touch-active');
      });
      row.classList.toggle('touch-active');
    });

    return row;
  }

  function checkEmptyState() {
    const existingHero = document.querySelector('.empty-hero');
    const msgCount = Object.keys(messagesCache).length;
    if (msgCount === 0) {
      if (!existingHero) {
        const hero = document.createElement("div");
        hero.className = "empty-hero";
        hero.innerHTML = `
          <div class="empty-hero-icon">💬</div>
          <h3>Welcome to #${escapeHtml(room)}!</h3>
          <p>No messages yet. Say hello and start the conversation 👋</p>
        `;
        messagesEl.appendChild(hero);
      }
    } else {
      if (existingHero) existingHero.remove();
    }
  }

  window.jumpToBottom = function() {
    messagesEl.scrollTo({ top: messagesEl.scrollHeight, behavior: 'smooth' });
    hideJumpBtn();
  };

  function showJumpBtn(count) {
    if (!jumpBottomBtn) return;
    jumpBottomBtn.classList.remove('hidden');
    if (jumpBottomText) {
      jumpBottomText.textContent = count > 1 ? `${count} new messages` : 'New messages';
    }
  }

  function hideJumpBtn() {
    if (!jumpBottomBtn) return;
    unreadCount = 0;
    jumpBottomBtn.classList.add('hidden');
  }

  function addMessage(data, msgId, prepend = false) {
    const existingHero = document.querySelector('.empty-hero');
    if (existingHero) existingHero.remove();

    cacheProfile(data);
    messagesCache[msgId] = data;
    const row = renderMessage(data, msgId);
    updateOldest(data, msgId);
    const next = Array.from(messagesEl.querySelectorAll(".msg-row")).find(el => {
      const key = el.id.slice(4);
      return compareMessages(data,msgId,messagesCache[key],key) < 0;
    });
    const nearBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 120;
    const nextMarker = next?.previousElementSibling?.classList.contains("date-separator") ? next.previousElementSibling : next;
    const oldHeight = messagesEl.scrollHeight;
    messagesEl.insertBefore(row,nextMarker || null);
    syncDateSeparator(row);
    syncDateSeparator(followingMessageRow(row));
    observeReaction(row,msgId);

    if (prepend) {
      // Pagination restores scroll position once after the batch.
    } else if (next) {
      messagesEl.scrollTop += messagesEl.scrollHeight - oldHeight;
    } else {
      const isMine = data.uid === myUid;
      
      if (nearBottom || isMine) {
        messagesEl.scrollTop = messagesEl.scrollHeight;
        hideJumpBtn();
      } else if (isInitialLoadDone) {
        unreadCount++;
        showJumpBtn(unreadCount);
      }

      // Audio and Notification handling for incoming live messages
      if (isInitialLoadDone && !isMine) {
        const prefs = getNotifPrefs();
        const isMention = myName && data.text && data.text.toLowerCase().includes('@' + myName.toLowerCase());
        
        playChime(isMention);

        if (document.hidden && !prefs.masterMute) {
          if (isMention && prefs.mentionDesktop) {
            sendNotification(`@${data.name || 'Someone'} mentioned you in #${room}`, data.text || 'Sent an attachment');
          } else if (!isMention && prefs.normalDesktop) {
            sendNotification(`${data.name || 'Someone'} in #${room}`, data.text || 'Sent an attachment');
          }
        }
      }
    }
  }

  // =======================================================
  // PAGINATION & INFINITE SCROLL
  // =======================================================
  function compareMessages(a,ak,b,bk) {
    const at = Number.isFinite(a?.ts) ? a.ts : -Infinity;
    const bt = Number.isFinite(b?.ts) ? b.ts : -Infinity;
    return at === bt ? (ak < bk ? -1 : ak > bk ? 1 : 0) : at < bt ? -1 : 1;
  }
  function updateOldest(data,key) {
    const ts = Number.isFinite(data?.ts) ? data.ts : null;
    if (!oldestKey || compareMessages(data,key,{ts:oldestTs},oldestKey) < 0) {
      oldestTs = ts;
      oldestKey = key;
    }
  }
  function recomputeOldest() {
    oldestTs = Infinity; oldestKey = null;
    Object.keys(messagesCache).forEach(key => updateOldest(messagesCache[key],key));
  }
  async function loadOlderMessages() {
    if (isLoadingOlder || allOlderLoaded || !oldestKey || feedDenied) return;
    isLoadingOlder = true;
    const prevScrollHeight = messagesEl.scrollHeight;
    const prevTop = messagesEl.scrollTop;
    const cursorKey = oldestKey;
    try {
      // The cursor includes the key: messages with identical timestamps aren't skipped.
      const snap = await messagesRef.orderByChild("ts").endAt(oldestTs, cursorKey).limitToLast(PAGE_SIZE+1).once("value");
      const older = [];
      snap.forEach(child => {
        if (child.key !== cursorKey && child.val() && !messagesCache[child.key]) older.push({data:child.val(),key:child.key});
      });
      if (!older.length || snap.numChildren() < PAGE_SIZE+1) allOlderLoaded = true;
      older.reverse().forEach(m => addMessage(m.data,m.key,true));
      messagesEl.scrollTop = prevTop + messagesEl.scrollHeight - prevScrollHeight;
    } catch (err) { console.warn("History page failed:",err.message); }
    finally { isLoadingOlder = false; }
  }

  function removeMessageRow(key) {
    const el = document.getElementById("msg-" + key);
    forgetReaction(key,el);
    if (el) {
      const nextRow = followingMessageRow(el);
      const before = el.previousElementSibling;
      if (before?.classList.contains("date-separator")) before.remove();
      el.remove();
      syncDateSeparator(nextRow);
    }
    delete messagesCache[key];
    if (key === oldestKey) recomputeOldest();
    checkEmptyState();
  }

  function updateMessageRow(key,value) {
    if (!value) { removeMessageRow(key); return; }
    const old = document.getElementById("msg-" + key);
    if (!old) return;
    cacheProfile(value);
    messagesCache[key] = value;
    const replacement = renderMessage(value,key);
    reactionObserver?.unobserve(old);
    old.replaceWith(replacement);
    syncDateSeparator(replacement);
    syncDateSeparator(followingMessageRow(replacement));
    observeReaction(replacement,key);
  }

  function denyFeed(err) {
    if (feedDenied) return;
    feedDenied = true;
    liveQuery?.off();
    reactionObserver?.disconnect();
    for (const key of reactionListeners.keys()) unwatchReaction(key);
    stopTyping();
    messagesCache = Object.create(null);
    messagesEl.replaceChildren();
    chatForm.classList.add("hidden");
    const card = document.createElement("section");
    card.className = "workspace-access";
    card.textContent = "This room is unavailable or the updated database rules are not yet published. Open another room or refresh.";
    messagesEl.appendChild(card);
    console.warn("Feed access:",err?.message);
  }

  function startMessageFeed() {
    liveQuery = messagesRef.orderByChild("ts").limitToLast(PAGE_SIZE);
    liveQuery.on("child_added",snap => {
      const val = snap.val();
      if (val && !messagesCache[snap.key]) addMessage(val,snap.key,false);
    },denyFeed);
    liveQuery.on("child_changed",snap => updateMessageRow(snap.key,snap.val()),denyFeed);
    liveQuery.on("child_removed",async snap => {
      // Leaving a bounded window is not necessarily deletion. Check just that one record.
      try {
        const stillThere = await messagesRef.child(snap.key).once("value");
        if (!stillThere.exists()) removeMessageRow(snap.key);
      } catch (err) { denyFeed(err); }
    },denyFeed);
    // This uses the same bounded query, never an unbounded value listener.
    liveQuery.once("value").then(() => { isInitialLoadDone = true; }).catch(denyFeed);
  }

  messagesEl.addEventListener('scroll', () => {
    if (messagesEl.scrollTop <= 12 && isInitialLoadDone) {
      loadOlderMessages();
    }
    const isNearBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 80;
    if (isNearBottom) {
      hideJumpBtn();
    }
  });

  // =======================================================
  // MESSAGE ACTIONS (REPLY, EDIT, DELETE)
  // =======================================================
  window.startReply = function(id) {
    const msg = messagesCache[id];
    if (!msg) return;
    replyingTo = { id: id, name: msg.name, text: (msg.text || "").substring(0, 50) };
    replyBar.classList.add("active");
    replyName.innerHTML = `<span>↩ Replying to <strong>@${escapeHtml(msg.name || "anon")}</strong>: ${parseMarkdownAndMentions(replyingTo.text)}</span>`;
    textInput.focus();
  };

  window.cancelReply = function() {
    replyingTo = null;
    replyBar.classList.remove("active");
  };

  window.startEdit = function(id) {
    const msg = messagesCache[id];
    if (!msg) return;
    editingId = id;
    textInput.value = msg.text;
    sendBtn.textContent = "Save";
    cancelReply();
    textInput.focus();
  };

  window.deleteMsg = async function(id) {
    if (ARCHIVED_ROOM || feedDenied || !confirm("Delete this message?")) return;
    try {
      await messagesRef.child(id).remove();
      removeMessageRow(id);
    } catch (err) {
      alert("Delete failed: " + err.message);
    }
  };

  // Keyboard shortcut: Escape
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      cancelReply();
      closeMentionPopup();
      const lightbox = document.querySelector('.lightbox-modal');
      if (lightbox) lightbox.remove();
    }
  });

  // =======================================================
  // CONNECTION-SCOPED PRESENCE & TYPING
  // =======================================================
  let typingRegistration = null;
  let typingSnapshotVersion = 0;

  function stopTyping() {
    clearTimeout(typingTimer);
    typingTimer = null;
    typingEpoch++;
    if (typingConnectionRef && typingRegistration) typingConnectionRef.remove().catch(() => {});
  }

  async function markTyping(epoch, ref) {
    try {
      if (!typingRegistration) {
        typingRegistration = ref.onDisconnect().remove();
      }
      await typingRegistration;
      if (connected && typingTimer && typingEpoch === epoch && typingConnectionRef === ref) await ref.set(true);
    } catch (_) {
      if (typingConnectionRef === ref) typingRegistration = null;
    }
  }

  function startTyping() {
    if (!connected || !myUid || !typingConnectionRef || ARCHIVED_ROOM) return;
    const first = !typingTimer;
    if (first) typingEpoch++;
    const epoch = typingEpoch;
    clearTimeout(typingTimer);
    typingTimer = setTimeout(stopTyping, 2500);
    if (first) markTyping(epoch, typingConnectionRef);
  }

  textInput.addEventListener("input", startTyping);
  textInput.addEventListener("blur", stopTyping);

  function renderTyping(uids, version) {
    if (!typingIndicator || version !== typingSnapshotVersion) return;
    typingIndicator.replaceChildren();
    if (!uids.length) return;
    const names = uids.map(uid => userProfilesCache[uid]?.name || "Someone");
    const text = document.createElement("span");
    text.textContent = names.length === 1 ? names[0] + " is typing…" :
      names.length === 2 ? names[0] + " and " + names[1] + " are typing…" :
      names[0] + " and " + (names.length-1) + " others are typing…";
    typingIndicator.appendChild(text);
  }

  function setupConnection() {
    presenceCallback = snap => {
      onlineUsers = connectionMap(snap.val());
      updateOnlineUI();
    };
    db.ref("presence").on("value", presenceCallback);

    if (!ARCHIVED_ROOM) {
      typingCallback = snap => {
        const map = connectionMap(snap.val());
        delete map[myUid];
        const ids = Object.keys(map);
        const version = ++typingSnapshotVersion;
        renderTyping(ids, version);
        Promise.all(ids.slice(0,8).map(ensureProfile)).then(() => renderTyping(ids,version));
      };
      db.ref("rooms/" + room + "/typing").on("value",typingCallback,denyFeed);
    }

    connectedCallback = async snap => {
      connected = snap.val() === true;
      sendBtn.disabled = !connected || ARCHIVED_ROOM;
      const epoch = ++connectionEpoch;
      clearTimeout(typingTimer);
      typingTimer = null;
      typingEpoch++;
      connectionRef = null;
      typingConnectionRef = null;
      typingRegistration = null;
      if (!connected) {
        onlineUsers = Object.create(null);
        typingSnapshotVersion++;
        typingIndicator.replaceChildren();
        updateOnlineUI();
        return;
      }
      updateOnlineUI();
      // Every tab/device gets its own record. Register cleanup before marking online.
      const ref = db.ref("presence/" + myUid).push();
      try {
        await ref.onDisconnect().remove();
        if (!connected || epoch !== connectionEpoch || auth.currentUser?.uid !== myUid) return;
        connectionRef = ref;
        if (!ARCHIVED_ROOM) typingConnectionRef = db.ref("rooms/" + room + "/typing/" + myUid + "/" + ref.key);
        await ref.set(true);
      } catch (err) { console.warn("Presence setup failed:",err.message); }
    };
    db.ref(".info/connected").on("value",connectedCallback);
  }

  async function clearConnection() {
    ++connectionEpoch;
    connected = false;
    if (connectedCallback) db.ref(".info/connected").off("value",connectedCallback);
    if (presenceCallback) db.ref("presence").off("value",presenceCallback);
    if (typingCallback) db.ref("rooms/" + room + "/typing").off("value",typingCallback);
    stopTyping();
    const ref = connectionRef;
    connectionRef = null;
    const typingRef = typingConnectionRef;
    typingConnectionRef = null;
    // Don't let a dead connection prevent signing out.
    if (ref || typingRef) {
      await Promise.race([
        Promise.allSettled([ref?.remove(),typingRef?.remove()]),
        new Promise(resolve => setTimeout(resolve,1500))
      ]);
    }
  }

  window.chatLogout = async function() {
    await clearConnection();
    await auth.signOut();
    location.replace("login.html");
  };

  // =======================================================
  // BUILT-IN EMOJI PICKER WITH KEYWORD SEARCH
  // =======================================================
  const EMOJI_DATABASE = [
    // Smileys
    { e: '😀', k: 'grinning face happy smile laugh' },
    { e: '😃', k: 'smiley happy joy laugh' },
    { e: '😄', k: 'smile happy laugh eyes' },
    { e: '😁', k: 'beam grin teeth happy' },
    { e: '😆', k: 'laugh haha lol closed eyes' },
    { e: '😅', k: 'sweat smile relief cold' },
    { e: '😂', k: 'joy laugh tears haha lol funny' },
    { e: '🤣', k: 'rofl rolling on floor laughing lol funny' },
    { e: '😊', k: 'blush happy smile proud warm' },
    { e: '😇', k: 'innocent angel halo holy' },
    { e: '🙂', k: 'slight smile nice' },
    { e: '🙃', k: 'upside down silly sarcasm' },
    { e: '😉', k: 'wink flirting joke' },
    { e: '😍', k: 'heart eyes love admire crush' },
    { e: '🥰', k: 'in love hearts smiling affectionate' },
    { e: '😘', k: 'kiss blowing love romance' },
    { e: '😋', k: 'yum delicious tongue tasty food' },
    { e: '😛', k: 'tongue silly cheeky' },
    { e: '😜', k: 'wink tongue crazy goofy' },
    { e: '🤪', k: 'zany goofy crazy wild' },
    { e: '😎', k: 'sunglasses cool stylish boss' },
    { e: '🥳', k: 'party celebrate hat horn birthday' },
    { e: '😏', k: 'smirk sneaky suggestive' },
    { e: '😒', k: 'unamused annoyed bored' },
    { e: '😞', k: 'disappointed sad down' },
    { e: '🥺', k: 'pleading puppy eyes please cute beg' },
    { e: '😢', k: 'cry tear sad upset' },
    { e: '😭', k: 'sob crying tears loud heartbreak' },
    { e: '😤', k: 'triumph steam proud angry' },
    { e: '😠', k: 'angry mad grumpy frustrated' },
    { e: '😡', k: 'rage red mad furious anger' },
    { e: '🤯', k: 'exploding head mind blown shocked' },
    { e: '😳', k: 'flushed shocked embarrassed stunned' },
    { e: '🥵', k: 'hot sweating summer fever spicy' },
    { e: '🥶', k: 'cold freezing winter frost chill' },
    { e: '😱', k: 'scream fear shocked horrified omg' },
    { e: '😨', k: 'fear scared worried' },
    { e: '🤔', k: 'thinking ponder hmm wonder' },
    { e: '🤗', k: 'hug embrace warm love' },
    { e: '🤫', k: 'shh quiet secret silence' },
    { e: '🤐', k: 'zipper mouth silent secret mute' },
    { e: '😴', k: 'sleeping tired zzz bedtime' },
    { e: '🤮', k: 'vomit sick puke gross disgusting' },
    { e: '🤡', k: 'clown foolish circus silly' },
    { e: '💩', k: 'poop shit crap funny' },
    { e: '👻', k: 'ghost spooky halloween boocool' },
    { e: '💀', k: 'skull dead skeleton laugh died rip' },
    { e: '👽', k: 'alien ufo extra extraterrestrial' },
    { e: '🤖', k: 'robot bot tech AI' },

    // Gestures & People
    { e: '👍', k: 'thumbs up like approve good yes +1' },
    { e: '👎', k: 'thumbs down dislike bad no -1' },
    { e: '👏', k: 'clap applause bravo cheering' },
    { e: '🙌', k: 'raised hands praise celebrate yay' },
    { e: '👐', k: 'open hands embrace' },
    { e: '🤝', k: 'handshake deal agree partner business' },
    { e: '✌️', k: 'peace victory two v' },
    { e: '🤞', k: 'crossed fingers luck hope wish' },
    { e: '🤟', k: 'love you gesture ily' },
    { e: '🤘', k: 'rock on heavy metal horns party' },
    { e: '🤙', k: 'call me hang loose shaka chill' },
    { e: '👈', k: 'point left finger' },
    { e: '👉', k: 'point right finger' },
    { e: '👆', k: 'point up finger' },
    { e: '👇', k: 'point down finger' },
    { e: '☝️', k: 'point up one index' },
    { e: '✋', k: 'hand raised stop five high' },
    { e: '🤚', k: 'raised back hand stop' },
    { e: '🖐️', k: 'five splayed fingers wave' },
    { e: '🖖', k: 'vulcan spock salute star trek' },
    { e: '👋', k: 'wave hello goodbye hi bye' },
    { e: '💪', k: 'muscle flex strong power gym fitness' },
    { e: '🖕', k: 'middle finger rude angry fu' },
    { e: '✍️', k: 'writing pen hand write note' },
    { e: '🙏', k: 'pray please thanks thank you namaste bless' },
    { e: '💅', k: 'nail polish sassy care fabulous' },
    { e: '🫂', k: 'people hugging hug friends comfort' },
    { e: '👀', k: 'eyes look see glance watching peek' },
    { e: '🧠', k: 'brain smart think mind genius' },
    { e: '🫀', k: 'heart anatomical organ cardio' },
    { e: '👑', k: 'crown king queen royal win champion leader' },

    // Hearts & Vibes
    { e: '❤️', k: 'red heart love passion romantic' },
    { e: '🧡', k: 'orange heart love' },
    { e: '💛', k: 'yellow heart friendship' },
    { e: '💚', k: 'green heart nature' },
    { e: '💙', k: 'blue heart peace' },
    { e: '💜', k: 'purple heart purple love' },
    { e: '🖤', k: 'black heart dark emo' },
    { e: '🤍', k: 'white heart pure peace' },
    { e: '🤎', k: 'brown heart' },
    { e: '💔', k: 'broken heart sad breakup pain' },
    { e: '❤️‍🔥', k: 'heart on fire passion burning love' },
    { e: '💕', k: 'two hearts love floating' },
    { e: '💖', k: 'sparkling heart love shine sparkle' },
    { e: '💗', k: 'growing heart pulse expand' },
    { e: '💘', k: 'cupid arrow love struck' },
    { e: '💝', k: 'gift ribbon heart present' },
    { e: '✨', k: 'sparkles stars magic shiny sparkle clean aesthetic' },
    { e: '🌟', k: 'glowing star shine bright gold' },
    { e: '⭐', k: 'star favorite rate yellow' },
    { e: '🔥', k: 'fire lit flame hot burn hype' },
    { e: '💥', k: 'collision boom bang explode blast' },
    { e: '💯', k: 'hundred percent perfect score 100 real' },
    { e: '💢', k: 'anger mad symbol comic' },
    { e: '🎉', k: 'party popper confetti celebrate congratulations' },
    { e: '🎊', k: 'confetti ball celebration party' },
    { e: '🎈', k: 'balloon birthday party celebration' },
    { e: '🚀', k: 'rocket launch moon fast speed boost crypto' },
    { e: '💎', k: 'gem stone diamond rich shiny luxury' },
    { e: '🌈', k: 'rainbow pride colors nature sky' },
    { e: '⚡', k: 'lightning electric thunder fast power shock energy' },
    { e: '🍀', k: 'clover four leaf lucky luck irish' },

    // Food & Fun & Misc
    { e: '🍕', k: 'pizza slice cheese food lunch dinner fast food' },
    { e: '🍔', k: 'burger hamburger fast food beef lunch' },
    { e: '🍟', k: 'fries french fries snack potato fast food' },
    { e: '🌭', k: 'hotdog sausage fast food snack' },
    { e: '🍿', k: 'popcorn movie snack cinema film' },
    { e: '🥞', k: 'pancakes breakfast sweet syrup' },
    { e: '🧇', k: 'waffle breakfast sweet' },
    { e: '🥓', k: 'bacon meat breakfast crispy pork' },
    { e: '🥩', k: 'steak meat beef dinner steakhouse' },
    { e: '🍗', k: 'chicken leg drumstick meat poultry' },
    { e: '🍩', k: 'doughnut donut sweet pastry glaze' },
    { e: '🍪', k: 'cookie chocolate snack sweet biscuit' },
    { e: '🎂', k: 'birthday cake sweet celebrate party anniversary' },
    { e: '🍫', k: 'chocolate bar sweet dessert cocoa' },
    { e: '🍬', k: 'candy sweet treat sugar' },
    { e: '🍭', k: 'lollipop candy sweet treat' },
    { e: '🍺', k: 'beer drink alcohol pub bar mug cold' },
    { e: '🍻', k: 'cheers beers clinking party toast celebrate' },
    { e: '🥂', k: 'champagne glasses toast cheers celebrate wedding' },
    { e: '🍷', k: 'wine glass red alcohol drink dinner' },
    { e: '🥃', k: 'whiskey bourbon tumbler liquor drink' },
    { e: '🍸', k: 'cocktail martini drink olive bar' },
    { e: '🍹', k: 'tropical drink cocktail summer beach' },
    { e: '☕', k: 'coffee tea warm cup cafe morning espresso' },
    { e: '🍵', k: 'matcha green tea cup hot' },
    { e: '🥤', k: 'soda cup with straw drink beverage cola' },
    { e: '🎮', k: 'game controller gaming play ps xbox video game' },
    { e: '🎲', k: 'dice game roll luck board game chance' },
    { e: '🎯', k: 'target dart bullseye goal accurate hit' },
    { e: '🏆', k: 'trophy champion win first award tournament' },
    { e: '🥇', k: 'first medal gold winner champion' },
    { e: '⚽', k: 'soccer football ball sport world cup' },
    { e: '🏀', k: 'basketball ball sport nba hoop' },
    { e: '🎸', k: 'guitar rock music instrument acoustic electric' },
    { e: '🎵', k: 'music note song melody audio tune' },
    { e: '🎶', k: 'musical notes audio sound songs playlist' }
  ];

  const EMOJI_CATEGORIES = {
    smileys: { icon: '😀', name: 'Smileys', start: 0, end: 49 },
    hands: { icon: '👍', name: 'Gestures', start: 49, end: 79 },
    hearts: { icon: '❤️', name: 'Hearts', start: 79, end: 110 },
    fun: { icon: '🍕', name: 'Food & Fun', start: 110, end: EMOJI_DATABASE.length }
  };

  let activeEmojiTab = 'smileys';

  function initEmojiPicker() {
    if (!emojiBtn || !emojiPickerPopup) return;

    emojiBtn.onclick = (e) => {
      e.stopPropagation();
      toggleEmojiPicker();
    };

    document.addEventListener("click", (e) => {
      if (emojiPickerPopup && !emojiPickerPopup.contains(e.target) && e.target !== emojiBtn) {
        closeEmojiPicker();
      }
    });
  }

  function toggleEmojiPicker() {
    const isHidden = emojiPickerPopup.classList.toggle("hidden");
    if (!isHidden) {
      buildEmojiPickerDOM();
    }
  }

  function closeEmojiPicker() {
    if (emojiPickerPopup) emojiPickerPopup.classList.add("hidden");
  }

  function buildEmojiPickerDOM() {
    emojiPickerPopup.innerHTML = `
      <div class="emoji-picker-header">
        <input type="text" id="emojiSearchInput" class="emoji-search-input" placeholder="Search emojis (e.g. smile, fire, pizza)..." autocomplete="off" />
      </div>
      <div class="emoji-picker-tabs" id="emojiPickerTabs"></div>
      <div class="emoji-picker-grid" id="emojiGrid"></div>
    `;

    const tabsEl = document.getElementById("emojiPickerTabs");
    Object.keys(EMOJI_CATEGORIES).forEach(catKey => {
      const tab = document.createElement("div");
      tab.className = "emoji-tab" + (catKey === activeEmojiTab ? " active" : "");
      tab.textContent = EMOJI_CATEGORIES[catKey].icon;
      tab.title = EMOJI_CATEGORIES[catKey].name;
      tab.onclick = (e) => {
        e.stopPropagation();
        activeEmojiTab = catKey;
        const searchInp = document.getElementById("emojiSearchInput");
        if (searchInp) searchInp.value = "";
        updateEmojiTabsUI();
        renderEmojiGrid("");
      };
      tabsEl.appendChild(tab);
    });

    const searchInput = document.getElementById("emojiSearchInput");
    searchInput.oninput = (e) => {
      const query = e.target.value.trim().toLowerCase();
      renderEmojiGrid(query);
    };

    renderEmojiGrid("");
    setTimeout(() => searchInput.focus(), 30);
  }

  function updateEmojiTabsUI() {
    const tabs = document.querySelectorAll(".emoji-tab");
    const catKeys = Object.keys(EMOJI_CATEGORIES);
    tabs.forEach((t, i) => {
      t.classList.toggle("active", catKeys[i] === activeEmojiTab);
    });
  }

  function renderEmojiGrid(query = "") {
    const gridEl = document.getElementById("emojiGrid");
    if (!gridEl) return;
    gridEl.innerHTML = "";

    let items = [];
    if (query) {
      items = EMOJI_DATABASE.filter(item => {
        return item.k.includes(query) || item.e.includes(query);
      });
    } else {
      const cat = EMOJI_CATEGORIES[activeEmojiTab];
      items = EMOJI_DATABASE.slice(cat.start, cat.end);
    }

    if (items.length === 0) {
      gridEl.innerHTML = '<div style="grid-column: 1 / -1; text-align: center; color: var(--text-dim); padding: 24px 0; font-size: 13px;">No matching emojis</div>';
      return;
    }

    items.forEach(item => {
      const div = document.createElement("div");
      div.className = "emoji-item";
      div.textContent = item.e;
      div.title = item.k.split(' ')[0];
      div.onclick = (e) => {
        e.stopPropagation();
        insertEmoji(item.e);
      };
      gridEl.appendChild(div);
    });
  }

  function insertEmoji(emoji) {
    const val = textInput.value;
    const start = textInput.selectionStart || 0;
    const end = textInput.selectionEnd || 0;
    textInput.value = val.slice(0, start) + emoji + val.slice(end);
    const newPos = start + emoji.length;
    textInput.selectionStart = newPos;
    textInput.selectionEnd = newPos;
    textInput.focus();
  }

  // =======================================================
  // CHAT FORM SUBMIT
  // =======================================================
  // Upload to ImgBB, never Firebase. No shared provider key is shipped.
  const imageButton = document.getElementById("attachImageBtn");
  const imageInput = document.getElementById("imageInput");
  let uploadBusy = false;
  imageButton.addEventListener("click", () => {
    if (!ARCHIVED_ROOM && !feedDenied && !uploadBusy) imageInput.click();
  });
  imageInput.addEventListener("change", async () => {
    const file = imageInput.files?.[0];
    imageInput.value = "";
    if (!file || uploadBusy || ARCHIVED_ROOM || feedDenied) return;
    if (!file.type.startsWith("image/") || file.size > 10 * 1024 * 1024) {
      alert("Choose an image up to 10 MB.");
      return;
    }
    let key = "";
    try { key = sessionStorage.getItem("mini-imgbb-personal-key") || ""; } catch (_) {}
    if (!key) {
      key = (prompt("Enter your own ImgBB API key (api.imgbb.com). It stays in this browser tab's session. Or cancel and paste an externally hosted image URL.") || "").trim();
    }
    if (!key) return;
    uploadBusy = true;
    imageButton.disabled = true;
    try {
      const body = new FormData();
      body.append("key", key);
      body.append("image", file);
      const response = await fetch("https://api.imgbb.com/1/upload", {method:"POST",body});
      const result = await response.json();
      const url = result?.data?.url;
      if (!response.ok || !result.success || typeof url !== "string" || !/^https:\/\//i.test(url)) throw new Error("Image host rejected the upload.");
      try { sessionStorage.setItem("mini-imgbb-personal-key", key); } catch (_) {}
      if (textInput.value.trim()) {
        const combined = textInput.value.trim() + " " + url;
        if (combined.length > textInput.maxLength) { alert("Message too long. The image URL is: " + url); return; }
        textInput.value = combined;
      } else textInput.value = url;
      textInput.focus();
    } catch (_) {
      try { sessionStorage.removeItem("mini-imgbb-personal-key"); } catch (_) {}
      alert("Image upload failed. Check the key or paste an image URL.");
    } finally { uploadBusy = false; imageButton.disabled = false; }
  });

  chatForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (ARCHIVED_ROOM || feedDenied || !connected) return;
    let text = textInput.value.trim();
    stopTyping();
    closeMentionPopup();
    closeEmojiPicker();
    if (!text) return;

    sendBtn.disabled = true;

    try {
      if (editingId) {
        const id = editingId;
        await messagesRef.child(id).update({ text: text, edited: true });
        if (messagesCache[id]) updateMessageRow(id,{...messagesCache[id],text,edited:true});
        editingId = null;
        sendBtn.textContent = "Send";
      } else {
        const newMsg = {
          uid: myUid,
          name: myName,
          avatarType: myAvatarType,
          avatarValue: myAvatarValue,
          text: text,
          ts: firebase.database.ServerValue.TIMESTAMP
        };
        if (replyingTo) {
          newMsg.replyToId = replyingTo.id;
          newMsg.replyToName = replyingTo.name;
          newMsg.replyToText = replyingTo.text;
        }
        await messagesRef.push(newMsg);
        cancelReply();
      }
      textInput.value = "";
      textInput.focus();
    } catch (err) {
      alert("Failed to send: " + err.message);
    } finally {
      sendBtn.disabled = !connected || feedDenied || ARCHIVED_ROOM;
    }
  });

  // =======================================================
  // MAIN INITIALIZATION & AUTH LISTENER
  // =======================================================
  auth.onAuthStateChanged(async (user) => {
    if (!user || user.isAnonymous) {
      window.location.href = 'login.html';
      return;
    }
    myUid = user.uid;

    // Real-time listener: Kick immediately if banned
    db.ref("bannedUsers/" + myUid).on("value", (snap) => {
      if (snap.exists() && snap.val() === true) {
        alert("Your account has been banned by an administrator.");
        window.chatLogout();
      }
    });

    // Profile Load & Header Setup
    let snap;
    try { snap = await db.ref('users/' + myUid).once('value'); }
    catch (err) { denyFeed(err); return; }
    if (!snap.exists()) {
      window.location.href = 'profile.html';
      return;
    }

    const profile = snap.val();
    myName = profile.name;
    myAvatarType = profile.avatarType;
    myAvatarValue = profile.avatarValue;
    userProfilesCache[myUid] = {...profile,uid:myUid};

    // Build Header
    header.innerHTML = "";

    // User Profile Chip
    const userChip = document.createElement("div");
    userChip.className = "header-user-chip";
    userChip.title = "Edit your profile";
    userChip.onclick = () => window.location.href = 'profile.html';
    userChip.appendChild(createAvatarEl(myAvatarType, myAvatarValue, myName, myUid));
    const nameStrong = document.createElement("strong");
    nameStrong.textContent = myName;
    userChip.appendChild(nameStrong);

    // Room Label Pill
    const roomBadge = document.createElement("div");
    roomBadge.className = "header-room-badge";
    roomBadge.innerHTML = `<span class="hash">#</span> ${escapeHtml(room)}`;

    // Room Switcher Button
    const roomDrawerBtn = document.createElement("button");
    roomDrawerBtn.className = "btn-room-drawer";
    roomDrawerBtn.textContent = "Rooms";
    roomDrawerBtn.onclick = toggleRoomPanel;

    // Online Users Badge
    const onlinePill = document.createElement("button");
    onlinePill.type = "button";
    onlinePill.setAttribute("aria-label","Show online users");
    onlinePill.className = "online-pill";
    onlinePill.onclick = toggleOnlineModal;
    onlinePill.innerHTML = `<span class="pulse-dot"></span> <span id="onlineCountText">0 online</span>`;

    // Sound / Notification Toggle Button
    const soundBtn = document.createElement("button");
    soundBtn.id = "soundToggleBtn";
    soundBtn.className = "btn-header-sound";
    soundBtn.onclick = toggleNotifModal;

    header.appendChild(userChip);
    header.appendChild(roomBadge);
    header.appendChild(roomDrawerBtn);
    header.appendChild(onlinePill);
    header.appendChild(soundBtn);
    // Logout is available in the room sidebar, keeping the header quieter.
    
    updateOnlineUI();
    updateSoundBtn();

    if (!ARCHIVED_ROOM) {
      chatForm.classList.remove("hidden");
      sendBtn.disabled = true;
      textInput.focus();
    } else {
      const note = document.createElement("div");
      note.className = "archive-banner";
      note.textContent = "Global is archived. Its message history is read-only.";
      document.querySelector(".composer-wrapper").prepend(note);
    }

    // Initialize @mention Autocomplete, Emoji Picker & Slash Commands
    initMentionSystem();
    initEmojiPicker();

    // Check empty state initially
    checkEmptyState();

    setupConnection();
    startMessageFeed();
  });
})();
