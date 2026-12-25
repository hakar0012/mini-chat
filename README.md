# Mini Chat

A lightweight friends-group chat using vanilla JavaScript and Firebase Authentication / Realtime Database.

## Release: private rooms and responsive workspace

- Open registration and existing named public rooms remain available.
- New private rooms use an opaque private ID. Creating one writes room metadata and the owner's membership atomically.
- Owners invite or revoke access using usernames. Recipients accept or decline in the private-room list. Refresh the list to fetch new invitations; it does not subscribe continuously.
- The existing chat engine and its message, attachment, GIF, reply, poll, reaction, notification and date-separator features are unchanged.
- Desktop shows a persistent room sidebar; smaller screens use the drawer.
- The configured administrator UID can inspect all rooms. Global bans, unbans and room wipes require recent authentication at the database-rule level; the dashboard prompts for the existing email/password account and writes an append-only administrative event in the same update.
- Profile/username reservations are updated atomically. The first login completes setup in the profile editor.

## Deploy together

1. Back up the current Realtime Database rules.
2. Review the PR and merge the code. Private rooms and the new admin operations require the matching rules; they can report permission denied until step 3. Do not leave the old permissive rules in use.
3. In Firebase Console → Realtime Database → Rules (project mini-chaty, instance mini-chaty-default-rtdb), replace the rules with the complete contents of [database.rules.json](database.rules.json) and publish.
4. Reload browsers to use the new asset versions. Test with two ordinary accounts and the current administrator. Roll back both the code and rules together if required.

### Test checklist
- Existing account login and history; new registration, profile creation, profile rename, duplicate name rejection.
- Public text, replies, edits, deletes, GIFs, images, reactions, polls, typing, notification preferences and history pagination.
- Private creation; invite, decline, accept, revoke. Uninvited and merely invited users must be denied message reads/writes. A revoked member should lose server access. Already downloaded content cannot be recalled.
- Admin can open public and private rooms, must reauthenticate for ban/unban/wipe; non-admin must be denied; adminAudit receives an event after a successful dashboard action.
- Desktop and narrow mobile viewport; room drawer, scroll position, keyboard/composer.

Rules were reviewed and simulated locally but not compiled or executed in Firebase's emulator or deployed. Existing legacy profiles and messages may have invalid or duplicate fields; if an older user cannot update their profile, reserve a unique name in the profile editor. Existing message data is not rewritten. Existing duplicate profile names aren't retroactively migrated. The private-room manager uses usernames to invite/revoke rather than downloading all members. Room privacy is access control, not end-to-end encryption. The current admin UID is retained to avoid locking out the owner. Separate admin identity, MFA, recovery, backup policy, stronger admin-session protections and server-enforced rate limiting require separate configuration. Dashboard audit events are append-only under these client rules, but a project owner can bypass them, and direct authenticated admin writes are not guaranteed to be logged.

## Quota
No Cloud Functions, Cloud Storage, paid extensions, external services, new polling, or new continuous database subscriptions are introduced. Room membership is fetched once per page load or manual refresh. The admin room list, which still reads room history to count messages, is now loaded only when its tab is opened. Admin audit entries are small but accumulate as administrative actions occur. Monitor the Realtime Database usage dashboard: the existing chat engine still loads room-wide reactions/votes, presence and user lists; neither this branch nor Firebase can guarantee that usage will always remain below the Spark quota.

The existing third-party GIF and image integration is untouched. API credentials must not be placed in any new frontend files.
