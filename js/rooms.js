/* Private-room directory and access preflight. The existing chat engine is loaded unchanged. */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const privateId = id => /^private_[A-Za-z0-9_-]{20}$/.test(id);
  const invalidKey = /[.#$\[\]\/\x00-\x1f\x7f]/;
  const safeKey = key => typeof key === "string" && key.length > 0 && key.length <= 80 && !invalidKey.test(key);
  const requested = (new URLSearchParams(location.search).get("room") || "general").trim().slice(0, 80);
  const room = safeKey(requested) ? requested : "general";
  if (room !== requested) {
    location.replace("index.html?room=general");
    return;
  }

  let user = null, memberships = {}, currentMeta = null, chatLoaded = false;
  let directoryAvailable = false, busy = false;
  const isAdmin = () => user && user.uid === ADMIN_UID;
  const directory = () => db.ref("roomMemberships/" + user.uid);
  const go = id => { location.search = "?room=" + encodeURIComponent(id); };
  const status = message => { $("roomStatus").textContent = message || ""; };
  function closeRooms() {
    $("roomPanel").classList.remove("open");
    $("roomPanelOverlay").classList.remove("open");
  }
  $("closeRooms").addEventListener("click", closeRooms);
  $("roomPanelOverlay").addEventListener("click", closeRooms);
  $("workspaceLogout").addEventListener("click", () => window.chatLogout ? window.chatLogout() : auth.signOut().then(() => location.replace("login.html")));

  function roomLink(list, id, title, symbol) {
    const anchor = document.createElement("a");
    anchor.className = "workspace-room-link" + (id === room ? " active" : "");
    anchor.href = "?room=" + encodeURIComponent(id);
    if (id === room) anchor.setAttribute("aria-current", "page");
    const icon = document.createElement("span");
    icon.className = "room-symbol";
    icon.textContent = symbol;
    const name = document.createElement("span");
    name.className = "room-name";
    name.textContent = title;
    anchor.append(icon, name);
    anchor.addEventListener("click", e => {
      if (id === room) { e.preventDefault(); closeRooms(); }
    });
    list.appendChild(anchor);
  }
  function renderPublic() {
    let recent = [];
    try {
      const data = JSON.parse(localStorage.getItem("chat_rooms") || "[]");
      if (Array.isArray(data)) recent = data;
    } catch (_) {}
    const ids = [...new Set([...(privateId(room) ? [] : [room]), ...recent, "general"])]
      .filter(id => safeKey(id) && !privateId(id) && id.toLowerCase() !== 'global').slice(0, 17);
    $("publicRoomList").replaceChildren();
    ids.forEach(id => roomLink($("publicRoomList"), id, id, "#"));
  }

  function actionButton(text, fn, secondary) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "room-panel-btn" + (secondary ? " workspace-secondary" : "");
    button.textContent = text;
    button.addEventListener("click", fn);
    return button;
  }
  function renderDirectory() {
    const list = $("privateRoomList");
    list.replaceChildren();
    if (!directoryAvailable) {
      const hint = document.createElement("p");
      hint.className = "workspace-hint";
      hint.textContent = "Private rooms require the updated Firebase rules.";
      list.appendChild(hint);
      return;
    }
    const rows = Object.entries(memberships).filter(([id, item]) => privateId(id) &&
      item && typeof item.name === "string" && ["member", "invited"].includes(item.state));
    rows.sort((a, b) => a[1].name.localeCompare(b[1].name));
    for (const [id, item] of rows) {
      if (item.state === "member") {
        roomLink(list, id, item.name, "🔒");
      } else {
        const card = document.createElement("div");
        card.className = "workspace-invite";
        const name = document.createElement("strong");
        name.textContent = item.name;
        const label = document.createElement("p");
        label.className = "workspace-hint";
        label.textContent = "Room invitation";
        const actions = document.createElement("div");
        actions.className = "workspace-create-actions";
        actions.append(
          actionButton("Accept", () => respondInvite(id, true)),
          actionButton("Decline", () => respondInvite(id, false), true)
        );
        card.append(name, label, actions);
        list.appendChild(card);
      }
    }
    if (!rows.length) {
      const hint = document.createElement("p");
      hint.className = "workspace-hint";
      hint.textContent = "No private rooms or invitations yet.";
      list.appendChild(hint);
    }
    if (currentMeta && isAdmin() && !memberships[room]) {
      roomLink(list, room, currentMeta.name, "🔒");
    }
  }
  async function refreshDirectory() {
    if (!user) return false;
    try {
      const snap = await directory().once("value");
      memberships = snap.val() || {};
      directoryAvailable = true;
      renderDirectory();
      return true;
    } catch (err) {
      directoryAvailable = false;
      renderDirectory();
      return false;
    }
  }
  async function respondInvite(id, accept) {
    if (busy || !user || !memberships[id] || memberships[id].state !== "invited") return;
    busy = true;
    try {
      if (accept) {
        await directory().child(id).child("state").set("member");
        go(id);
      } else {
        await directory().child(id).remove();
        await refreshDirectory();
        if (id === room) go("general");
        else status("Invitation declined.");
      }
    } catch (err) { status("Could not update invitation: " + err.message); }
    finally { busy = false; }
  }

  $("roomCreateForm").addEventListener("submit", e => {
    e.preventDefault();
    const key = $("newRoomInput").value.trim().toLowerCase().replace(/\s+/g, "-");
    if (!safeKey(key) || privateId(key) || key === 'global') {
      status("Choose a valid public room name (Global is archived).");
      return;
    }
    go(key);
  });
  $("createPrivate").addEventListener("click", async () => {
    if (busy || !user) return;
    const name = $("newRoomInput").value.trim();
    if (!name || name.length > 64) { status("Enter a private room name first."); return; }
    if (!directoryAvailable) { status("Publish the updated Firebase rules first."); return; }
    busy = true;
    $("createPrivate").disabled = true;
    try {
      const id = "private_" + db.ref("roomMeta").push().key;
      const updates = {};
      updates["roomMeta/" + id] = {name, owner:user.uid, createdAt:firebase.database.ServerValue.TIMESTAMP};
      updates["roomMemberships/" + user.uid + "/" + id] = {name, state:"member"};
      await db.ref().update(updates);
      go(id);
    } catch (err) { status("Could not create private room: " + err.message); }
    finally { busy = false; $("createPrivate").disabled = false; }
  });
  async function manageMember(invite) {
    if (busy || !user || !currentMeta || (!isAdmin() && currentMeta.owner !== user.uid)) return;
    const name = $("inviteUsername").value.trim().toLowerCase();
    if (!safeKey(name) || name.length > 64) { status("Enter a valid username."); return; }
    busy = true;
    try {
      const snap = await db.ref("usernames/" + name).once("value");
      const uid = snap.child("uid").val();
      if (!safeKey(uid)) { status("Username not found."); return; }
      if (uid === currentMeta.owner) { status("The room owner's access cannot be removed."); return; }
      const ref = db.ref("roomMemberships/" + uid + "/" + room);
      const existing = await ref.once("value");
      if (invite) {
        if (existing.exists()) { status("This user has already been invited or is a member."); return; }
        await ref.set({name:currentMeta.name,state:"invited"});
        status("Invitation sent. The user can refresh their private rooms.");
      } else {
        if (!existing.exists()) { status("This user is not invited or a member."); return; }
        await ref.remove();
        status("Room access removed.");
      }
      $("inviteUsername").value = "";
    } catch (err) { status("Could not change membership: " + err.message); }
    finally { busy = false; }
  }
  $("inviteMember").addEventListener("click", () => manageMember(true));
  $("removeMember").addEventListener("click", () => manageMember(false));
  $("refreshPrivate").addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    $("refreshPrivate").disabled = true;
    try { status(await refreshDirectory() ? "Private rooms updated." : "Private rooms could not be loaded."); }
    finally { busy = false; $("refreshPrivate").disabled = false; }
  });

  function showAccess(title, body, invited) {
    const box = document.createElement("section");
    box.className = "workspace-access";
    const heading = document.createElement("h2"); heading.textContent = title;
    const text = document.createElement("p"); text.textContent = body;
    const back = document.createElement("a"); back.href="index.html?room=general"; back.textContent="Back to General";
    box.append(heading,text);
    if (invited) box.appendChild(actionButton("Accept invitation", () => respondInvite(room, true)));
    box.appendChild(back);
    $("messages").replaceChildren(box);
    const bar = $("chatHeader");
    bar.replaceChildren();
    const open = actionButton("Rooms", () => {
      $("roomPanel").classList.add("open");
      $("roomPanelOverlay").classList.add("open");
    }, true);
    open.className = "btn-room-drawer";
    bar.appendChild(open);
  }

  function loadChat() {
    if (chatLoaded) return;
    chatLoaded = true;
    if (currentMeta) {
      document.title = currentMeta.name + " · Mini Chat";
      const observer = new MutationObserver(() => {
        const badge = $("chatHeader").querySelector(".header-room-badge");
        if (!badge) return;
        const symbol = document.createElement("span"); symbol.textContent = "🔒";
        const name = document.createElement("span"); name.className = "workspace-current-name"; name.textContent=currentMeta.name;
        badge.replaceChildren(symbol,name);
        observer.disconnect();
      });
      observer.observe($("chatHeader"),{childList:true,subtree:true});
    }
    const script = document.createElement("script");
    script.src = "js/chat.js?v=20";
    script.onerror = () => showAccess("Chat unavailable", "The chat script could not be loaded. Refresh to try again.");
    document.body.appendChild(script);
  }

  renderPublic();
  auth.onAuthStateChanged(async signedIn => {
    if (!signedIn || signedIn.isAnonymous) { location.replace("login.html"); return; }
    if (user && user.uid === signedIn.uid) return;
    user = signedIn;
    $("workspaceAdmin").hidden = !isAdmin();
    if (!privateId(room)) {
      loadChat();
      if (room.toLowerCase() !== "global") {
        const key = "registered-room:" + user.uid + ":" + room;
        try {
          if (!sessionStorage.getItem(key)) db.ref("publicRooms/" + room).set(true).then(() => sessionStorage.setItem(key, "1")).catch(() => {});
        } catch (_) {}
      }
      await refreshDirectory();
      return;
    }

    // Do not attach any chat listeners until membership is established.
    const directoryOk = await refreshDirectory();
    try {
      const snapshot = await db.ref("roomMeta/" + room).once("value");
      currentMeta = snapshot.val();
      if (!currentMeta || typeof currentMeta.name !== "string") throw new Error("Room unavailable");
      const membership = memberships[room];
      if (!isAdmin() && currentMeta.owner !== user.uid && (!directoryOk || membership?.state !== "member")) {
        const invited = directoryOk && membership?.state === "invited";
        showAccess(invited ? "Room invitation" : "Private room", invited ? "Accept your invitation to read and send messages." : "You do not have access to this room.", invited);
        return;
      }
      $("managePrivateRoom").hidden = !(isAdmin() || currentMeta.owner === user.uid);
      $("roomPrivacyNote").hidden = false;
      renderDirectory();
      loadChat();
    } catch (_) {
      showAccess("Private room", "This room is unavailable or you do not have access.");
    }
  });
})();
