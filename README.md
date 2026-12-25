# Mini Chat

Lightweight friends-group chat using vanilla JavaScript, Firebase Authentication and Realtime Database.

## Lean chat release

- General is the default public room. Global is hidden from normal navigation and its existing history is accessible read-only via `index.html?room=global`. No history is erased.
- Public named rooms, private rooms and invitation/membership controls remain. Administrators retain access to private rooms; private messages are not end-to-end encrypted.
- The live feed is limited to the last 25 messages. Scroll up for older pages of up to 25, using an inclusive timestamp/key cursor (26 records including the cursor). Only the recent window receives remote edits/deletes live; older history is a snapshot until refreshed.
- Presence and typing use per-connection records with onDisconnect cleanup. No heartbeat or background polling. Old boolean records are ignored; users must reload after deployment.
- Reactions are subscribed per message near the viewport with a bounded live listener pool. Profiles are loaded on demand, including online-list and mention suggestions. The admin room directory reads small registry/metadata records instead of message histories. Existing named public rooms register when visited; the directory shows up to 100 public and 100 private rooms and is not an authoritative total.
- Poll creation/voting and GIF search are retired. Old poll questions/options stay readable. Pasted image/GIF/video URLs work. The image upload button uses the user's personal ImgBB API key for direct external upload; only the hosted URL is stored in the message. The key is session-local and not included in the repo or written to Firebase. Rotate the old shared keys; removal from the latest code does not erase Git history. Externally hosted images are not private.
- Replies, editing/deleting recent messages, mentions, emoji, date separators, notifications and responsive workspace remain. No paid services or background scheduled jobs added.

## Deploy together

1. Back up the existing Realtime Database rules. Review and merge the pull request.
2. Publish the **entire** updated [database.rules.json](database.rules.json) in Firebase Console → Realtime Database → Rules (mini-chaty). The new client and rules are intended to deploy together; old clients using unlimited queries or old presence records may fail until reloaded. Do not erase database contents or leave old rules active.
3. Reload all clients. Test General and a private room with two ordinary users and an administrator. If needed, roll back both code and rules.

### Smoke test

- Login, new registration, profile edit and unique usernames; General default, Global archive direct access and denied writes.
- Send/reply/edit/delete recent messages, load two older pages including equal timestamps, date separators, typing and reactions, image URL and personal-key upload.
- Sign in on two tabs, close one, reconnect the other, log out, and verify online counts.
- Private invitations, membership removal, access denial, bans and administrator room list/wipe (Global excluded).
- Check Firebase Realtime Database Usage before/after room switching; query limits reduce history downloads, but total traffic depends on usage.
