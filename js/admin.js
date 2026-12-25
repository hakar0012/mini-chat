// =======================================================
// ADMIN OVERLORD DASHBOARD LOGIC
// =======================================================
(function() {
  let allUsers = {};
  let bannedUsers = {};
  let allRooms = {};
  let privateMeta = {};
  let roomsLoaded = false;
  let roomsLoading = false;
  let actionRunning = false;
  let currentTab = 'users';
  let searchQuery = '';

  const searchInput = document.getElementById('adminSearchInput');

  // 1. Security Check
  auth.onAuthStateChanged(async (user) => {
    if (!user || user.uid !== ADMIN_UID) {
      alert("ACCESS DENIED. Overlord privileges required.");
      window.location.href = 'login.html';
      return;
    }
    loadData().catch(err => alert('Could not load admin data: ' + err.message));
  });

  window.switchTab = function(tab) {
    currentTab = tab;
    document.querySelectorAll('.admin-tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.admin-panel').forEach(p => p.classList.remove('active'));
    
    if (tab === 'users') {
      const userTab = document.querySelectorAll('.admin-tab')[0];
      if (userTab) userTab.classList.add('active');
      const userPanel = document.getElementById('usersPanel');
      if (userPanel) userPanel.classList.add('active');
      renderUsers();
    } else {
      const roomTab = document.querySelectorAll('.admin-tab')[1];
      if (roomTab) roomTab.classList.add('active');
      const roomPanel = document.getElementById('roomsPanel');
      if (roomPanel) roomPanel.classList.add('active');
      if (roomsLoaded) renderRooms();
      else loadRooms();
    }
  };

  async function loadData() {
    const usersSnap = await db.ref('users').once('value');
    allUsers = usersSnap.val() || {};
    
    const bannedSnap = await db.ref('bannedUsers').once('value');
    bannedUsers = bannedSnap.val() || {};
    
    updateStats();
    renderUsers();
  }

  function updateStats() {
    const totalUsers = Object.keys(allUsers).length;
    const totalBanned = Object.keys(bannedUsers).filter(uid => bannedUsers[uid] === true).length;
    const totalRooms = new Set([...Object.keys(allRooms), ...Object.keys(privateMeta)]).size;

    const uEl = document.getElementById('statUsers');
    const bEl = document.getElementById('statBanned');
    const rEl = document.getElementById('statRooms');

    if (uEl) uEl.textContent = totalUsers;
    if (bEl) bEl.textContent = totalBanned;
    if (rEl) rEl.textContent = roomsLoaded ? totalRooms : '—';
  }

  function renderUsers() {
    const list = document.getElementById('usersList');
    if (!list) return;
    list.innerHTML = '';
    
    let uids = Object.keys(allUsers);
    
    if (searchQuery) {
      uids = uids.filter(uid => {
        const name = (allUsers[uid]?.name || '').toLowerCase();
        return name.includes(searchQuery) || uid.toLowerCase().includes(searchQuery);
      });
    }

    if (uids.length === 0) {
      list.innerHTML = '<div class="empty-state">No users match your filter.</div>';
      return;
    }

    uids.forEach(uid => {
      const user = allUsers[uid] || {};
      const isBanned = bannedUsers[uid] === true;
      const isMe = uid === ADMIN_UID;
      
      const div = document.createElement('div');
      div.className = 'list-item';
      
      div.innerHTML = `
        <div class="item-info">
          <h3>${escapeHtml(user.name || 'Unknown')} ${isMe ? '<span class="badge-you">(You)</span>' : ''} ${isBanned ? '<span class="badge-banned">BANNED</span>' : ''}</h3>
          <p>${escapeHtml(uid)}</p>
        </div>
        <div class="item-actions"></div>
      `;
      if (!isMe) {
        const button = document.createElement('button');
        button.className = 'btn-action ' + (isBanned ? 'btn-success' : 'btn-danger');
        button.textContent = isBanned ? 'Unban' : 'Ban';
        button.addEventListener('click', () => {
          if (isBanned) window.unbanUser(uid);
          else window.banUser(uid);
        });
        div.querySelector('.item-actions').appendChild(button);
      }
      list.appendChild(div);
    });
  }

  async function reauthenticateAdmin() {
    const user = auth.currentUser;
    if (!user || user.uid !== ADMIN_UID || !user.email) throw new Error("Administrator session required.");
    const dialog = document.getElementById("adminReauth");
    const form = document.getElementById("adminReauthForm");
    const input = document.getElementById("adminPassword");
    const password = await new Promise(resolve => {
      let submitted = false;
      form.onsubmit = e => {
        e.preventDefault();
        submitted = true;
        const value = input.value;
        input.value = "";
        dialog.close();
        resolve(value);
      };
      dialog.onclose = () => { input.value = ""; if (!submitted) resolve(null); };
      document.getElementById("cancelAdminReauth").onclick = () => dialog.close();
      input.value = "";
      dialog.showModal();
      input.focus();
    });
    if (!password) return false;
    await user.reauthenticateWithCredential(firebase.auth.EmailAuthProvider.credential(user.email, password));
    await user.getIdToken(true);
    return true;
  }

  async function adminAction(action, path, value, target) {
    if (actionRunning) return false;
    actionRunning = true;
    try {
      if (!(await reauthenticateAdmin())) return false;
      const key = db.ref("adminAudit").push().key;
      const updates = {};
      updates[path] = value;
      updates["adminAudit/" + key] = {
        actor: auth.currentUser.uid, action, target, ts: firebase.database.ServerValue.TIMESTAMP
      };
      await db.ref().update(updates);
      return true;
    } finally { actionRunning = false; }
  }

  window.banUser = async function(uid) {
    if (uid === ADMIN_UID || !confirm("Ban this user?")) return;
    try {
      if (!await adminAction("ban", "bannedUsers/" + uid, true, uid)) return;
      bannedUsers[uid] = true;
      updateStats();
      renderUsers();
    } catch (err) { alert("Ban failed: " + err.message); }
  };

  window.unbanUser = async function(uid) {
    if (uid === ADMIN_UID || !confirm("Unban this user?")) return;
    try {
      if (!await adminAction("unban", "bannedUsers/" + uid, null, uid)) return;
      delete bannedUsers[uid];
      updateStats();
      renderUsers();
    } catch (err) { alert("Unban failed: " + err.message); }
  };

  async function loadRooms() {
    if (roomsLoading) return;
    roomsLoading = true;
    try {
      // Registry only: never download chat history for the directory.
      const roomsSnap = await db.ref("publicRooms").orderByKey().limitToFirst(100).once("value");
      allRooms = {...(roomsSnap.val() || {}), global:true, general:true};
      try {
        privateMeta = (await db.ref("roomMeta").orderByKey().limitToFirst(100).once("value")).val() || {};
      } catch (_) { privateMeta = {}; }
      roomsLoaded = true;
      updateStats();
      if (currentTab === "rooms") renderRooms();
    } catch (err) { alert("Could not load rooms: " + err.message); }
    finally { roomsLoading = false; }
  }

  function renderRooms() {
    const list = document.getElementById('roomsList');
    if (!list) return;
    list.innerHTML = '';
    
    let roomIds = [...new Set([...Object.keys(allRooms), ...Object.keys(privateMeta)])];
    if (searchQuery) {
      roomIds = roomIds.filter(id => (privateMeta[id]?.name || id).toLowerCase().includes(searchQuery) || id.toLowerCase().includes(searchQuery));
    }

    if (roomIds.length === 0) {
      list.innerHTML = '<div class="empty-state">No rooms found.</div>';
      return;
    }

    roomIds.forEach(id => {
      const kind = id.toLowerCase() === "global" ? "Archived · read-only" : privateMeta[id] ? "Private room" : "Public room";
      const div = document.createElement('div');
      div.className = 'list-item';
      div.innerHTML = `
        <div class="item-info">
          <h3>${privateMeta[id] ? "🔒" : "#"} ${escapeHtml(privateMeta[id]?.name || id)}</h3>
          <p>${kind}</p>
        </div>
      `;
      const button = document.createElement('button');
      button.className = 'btn-action btn-warning';
      button.textContent = 'Wipe Room';
      button.addEventListener('click', () => window.wipeRoom(id));
      const actions = document.createElement("div");
      const open = document.createElement("a");
      open.className = "btn-action btn-success";
      open.textContent = "Open";
      open.href = "index.html?room=" + encodeURIComponent(id);
      open.style.cssText = "display:inline-block;margin-right:8px;text-decoration:none;";
      actions.append(open);
      if (id.toLowerCase() !== "global") actions.append(button);
      div.appendChild(actions);
      list.appendChild(div);
    });
  }

  window.wipeRoom = async function(roomId) {
    if (roomId.toLowerCase() === "global") return;
    if (!confirm("Permanently delete messages and activity in this room? Private membership will remain.")) return;
    try {
      if (!await adminAction("wipeRoom", "rooms/" + roomId, null, roomId)) return;
      // Preserve room registry and private memberships.
      updateStats();
      renderRooms();
    } catch (err) { alert("Room wipe failed: " + err.message); }
  };

  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      searchQuery = e.target.value.trim().toLowerCase();
      if (currentTab === 'users') renderUsers();
      else renderRooms();
    });
  }

  window.logout = function() {
    auth.signOut().then(() => window.location.href = 'login.html');
  };
})();
