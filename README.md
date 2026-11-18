# PlanTogether

A communication and planning app with a local demo and an open-signup hosted pilot.

For Vercel, follow [VERCEL.md](VERCEL.md). For Docker deployment, see [DEPLOYMENT.md](DEPLOYMENT.md). `npm start` runs the PostgreSQL-backed server; `npm run demo` keeps the original local prototype.

## Run the local demo

Requires Node.js 22. Install the pinned PDF renderer dependency with `npm install` before the first run.

```sh
npm install
npm run demo
```

Open http://127.0.0.1:3000. Run `npm test` for the data behavior tests.

## Local demo features

The sections below describe the original demo. Hosted accounts, shared storage, authentication, and launch requirements are documented in [DEPLOYMENT.md](DEPLOYMENT.md).

- Create group conversations and direct messages with demo contacts.
- Send and search messages as Alex Morgan.
- Separate personal calendars and calendars for each group.
- Create events with dates, times, notes, and responsible people.
- Share individual event cards into groups or direct messages; click an event title for details.
- Switch calendar months, view members, and keep data across reloads using localStorage.
- Responsive conversation menu for smaller screens.

This is a single-browser prototype, not a multi-user messaging service. Demo contacts do not receive messages or automatically reply. Browser data is not synchronized, authenticated, or backed up. Clearing site data resets the demo. Event times use local wall-clock time. Font loading is optional and falls back to system sans-serif when offline.

## Structure

- `src/store.js`: demo data, persistence, calendar filtering, event sharing.
- `src/app.js`: screens and interactions.
- `src/style.css`: responsive visual design.
- `demo.mjs`: loopback-only development server.
- `test/store.test.js`: isolation, sharing, and persistence tests.

## Deployment path

Keep the interface and replace the browser store with an authenticated API and database. Model users, conversations, conversation memberships, messages, calendars, events, and shared-event records. Enforce membership and calendar permissions on the server. Use event snapshots or explicit read grants when sharing a personal event so recipients cannot read the entire personal calendar. Add realtime delivery with WebSockets or server-sent events, server timestamps, time zones, invitation flows, validation, and integration tests covering two authenticated users. The local server is for development; choose production hosting after adding these services.

## Appearance

Use **Settings → Appearance → Theme** to choose **System**, **Sage** (soft green), **Forest** (deep green), or a custom palette. System is the default and follows the device/browser color preference, including changes while the app is open. Manual choices are saved in this browser and synchronized across open tabs. Switching themes preserves the current screen and message draft. `src/theme.js` applies the theme before styles load to avoid a flash of the wrong appearance.

## Event colors

New personal and group events offer 36 named colors (12 color families, each with soft, vivid, and deep shades). Select a swatch with the mouse or use arrow keys in the color radio group. Colors are saved with events and appear on calendar entries and event details. Shared and upcoming-event cards follow the viewer’s appearance theme. Existing events without a color use vivid teal. Colors are manually chosen organizational labels, not automatic author identifiers; responsible-person names remain visible.

## Connections

The Connections tab replaces the former Messages navigation item. Today is the default landing screen. It lists demo contacts, supports searching by name, shows shared groups, and opens or creates a direct conversation with the Message button. Existing direct messages are reused, and group chats remain in the sidebar (or the conversation menu on smaller screens).

## Adding shared events to calendars

The share dialog includes **Allow adding to another calendar**, unchecked by default and stored separately for each share. Allowed shares expose **Add to group calendar** only to a moderator of that conversation, or **Add to my calendar** to a DM recipient (not the sender). The copy preserves title, date, time, notes, responsible person, and color. It is independent of the source; future edits do not synchronize. Repeat imports of the same source into the same destination are prevented, including after reload and re-sharing.

New groups make their creator (Alex in this demo) a moderator. Existing saved groups without roles migrate their first member to moderator; old shares remain view-only. Roles appear in the conversation member dialog. The app still runs as Alex Morgan: it does not simulate other users sending new messages. DM receiver behavior is covered by tests with received shares. These are local prototype checks, not security boundaries; enforce consent, membership, and moderator authorization on the server when adding real accounts. This setting controls the app's calendar-copy action, not whether someone can manually reproduce visible event details.

## Organizations

Click the workspace name at the top of the sidebar (the workspace initial on narrow screens) to switch between **Student workspace** and **Work workspace**. Each organization has its own contacts, groups, direct conversations, messages, personal calendar, group calendars, and sharing destinations. The theme applies across organizations. The last organization persists after reload; switching during a session restores that organization's screen and keeps unsent conversation drafts in memory.

Existing `commonroom-v1` browser data is copied intact into Student workspace on first use. Both spaces are subsequently stored in `commonroom-organizations-v1`; the old key remains untouched as a migration backup. Work workspace includes distinct demo colleagues and conversations. These are local demo memberships; joining real organizations and server-enforced organization access require the future authentication/backend implementation.

## File sharing

Use **＋ File** in a conversation or **Share files** in its **Files** tab. Share up to 10 files at a time (50 MB each) with an optional message. Files appear inline and in a searchable conversation-specific library, with sender, date, size, and download controls. Images, PDF, audio, video, and text/code have native browser previews; Office documents, archives, and other formats have download cards. Browser codec/PDF support varies. HTML/SVG/code are displayed as inert text, never executed; text previews are limited to 100 KB.

File bytes live in IndexedDB under organization/conversation/file keys; attachment metadata lives with the message. File upload failures do not create a successful-looking message, and metadata save failures roll back the message and stored files. Switching conversations during a save retains the original destination. Clearing browser data removes local files. This prototype does not upload files to other users: production requires authenticated storage and server-side membership checks, quotas, and file validation.


PDF previews use locally installed PDF.js to draw pages onto a canvas, avoiding browser PDF plug-ins and embedded frames. Previous/next page buttons, zoom, and expandable page text are available in both chats and the Files tab. Password-protected, invalid, or unsupported PDFs retain a download fallback. Existing uploaded PDFs do not need to be uploaded again; refresh the app after updating. The renderer and its worker are served locally, without sending documents to a third party.

Use **Expand** on a file card in a chat or Files tab to open a large viewer. **Fullscreen** uses the browser's Fullscreen API when supported; if unavailable, the expanded view still works. Close with **×** or Escape (in browser fullscreen, Escape first exits fullscreen). PDFs retain the current page and zoom and redraw to fit the wider view. Media playback and the current preview are preserved when expanding/closing. Unsupported formats retain the download option.

## Deleting shared files

The sender and moderators of the file's group conversation see **Delete** on file cards and in the expanded viewer. DM recipients and ordinary group members cannot delete other people's attachments. A confirmation identifies the file before removal. Deletion removes only that attachment from the chat and Files tab, preserves captions and other attachments, and leaves a short deletion notice. Stored file bytes are deleted from IndexedDB; failures remain queued for cleanup on reload. Metadata-save failures roll back without removing bytes. Previously downloaded copies are unaffected. These role checks are local prototype behavior and must also be enforced server-side when deploying.

## Code style and maintenance

The first-party JavaScript follows the project adaptation of the Google JavaScript Style Guide. See [CODE_STYLE.md](CODE_STYLE.md) for conventions and documented project exceptions. Run `npm run format` to format code and `npm run style:check` to check it. Tests include pre-refactor markup regression checks so readability-only changes do not silently change the rendered screens.

## Virtual meetings

Group chats and direct messages have a **Meetings** tab. Choose **Schedule meeting** to create a calendar event with built-in calling. A group meeting lives in that group's calendar; a DM meeting lives in your personal calendar and is linked to the selected conversation. Calendar creation also has a **Virtual meeting** checkbox and, for personal events, a conversation selector. Personal meetings remain private until you select a conversation or share the event there. Ordinary events are not automatically interpreted as calls.

The tab reads the original event's date and time directly and displays the weekday and AM/PM time in the device's local timezone. There is no separate meeting schedule to drift out of sync. Calendar copies retain the call room, while the original meeting remains the scheduling source; repeated shares/copies do not duplicate the meeting entry. Past scheduled times are labeled without claiming the call has ended. Join is available early as well as after the scheduled time.

**Join call** opens the built-in WebRTC call screen in a new tab. Preview devices, enter a display name, and join with camera/microphone on or off. During the call you can mute, disable video, copy the call link, or leave. Devices disabled before joining require leaving and rejoining to enable them. Leaving or closing the page stops media tracks and closes peer connections. Browser permissions are required for camera/microphone; listen-only joining is available. Calls are limited to 8 participants.

For the local demo, open the same call link in two browser tabs on this computer and use headphones. The Node server provides in-memory signaling over same-origin server-sent events and HTTP; media uses peer-to-peer WebRTC host candidates. Restart `npm run dev` after updating server code. Signaling connections close when participants leave; meeting schedules, empty-room deadlines, and ended status persist locally in `.local/meetings.json`. Calendar events persist in browser storage.

This is not yet an authenticated multi-user deployment: anyone with a local room link can join, and display names are self-entered. Cross-device deployment requires accounts and server-side conversation membership checks, HTTPS, shared calendar persistence, and STUN/TURN connectivity. The server still binds only to loopback. Browser camera/microphone and two-peer media playback need manual verification; automated tests cover calendar linkage, rendering, and signaling transport/isolation.


### Ending meetings

Group moderators joining from the app see **End meeting for everyone** in the call controls. Confirmation ends the meeting, disconnects every participant, stops their media, and prevents rejoining that meeting room. **Leave call** only leaves for the current participant. Copied guest links do not carry moderator credentials. For a meeting shared with multiple groups, moderators from those groups can end the shared room.

The server ends both group and direct-message meetings after **10 continuous minutes with no connected participants**. Leaving the last participant starts the timer; returning before expiry resets it. For a registered scheduled meeting that nobody joins, the timer starts at its calendar time. An occupied meeting never expires from this timer. A scheduled meeting is registered when the app loads or its event is created; the server must be running for live termination. A restart preserves ended records and catches up overdue empty deadlines. A meeting occupied at server shutdown becomes empty on restart.

Ended meetings remain in the calendar and show their ended status in the Meetings tab (refreshed every 15 seconds). Schedule a new event to hold another meeting. No audio/video is stored. `.local/` is excluded from Git and blocked by the static server.

Moderator roles still come from this local prototype's browser-held organization data during registration. The server requires the issued room capability to end a group call, but this is not an authentication boundary against someone modifying local data or making their own registration requests. Production must replace this bootstrap with authenticated membership checks and server-owned calendars/roles. Tests exercise permission rejection, terminal state, broadcasts, media cleanup, and timer boundaries using a controlled clock; real browser media still needs manual verification.


## Deleting group calendar events

Group moderators can open an event and choose **Delete event**, then confirm. The permission follows the event's group calendar, so moderators cannot delete personal events merely shared into the group or events in another group. Deletion preserves independent calendar copies; existing chat shares show that the source event is unavailable. A failed save restores the event. Deleting a meeting event removes the calendar entry; ending an active call for everyone remains a separate moderator action inside the call. These local role checks require server-side enforcement when real accounts are added.

## Profile customization

Use **Profile** in the top bar (also available on small screens) to edit your display name, role/title, bio, avatar color, and optional profile photo. A live preview updates as you type. JPG, PNG, and WebP uploads up to 5 MB are cropped to a square and resized to a 192-pixel thumbnail; Remove photo returns to initials. Cancel discards changes. Save persists the profile under `commonroom-profile-v1` in this browser, across organizations.

Your display name and avatar appear on your existing and new messages; names also update in calendar ownership labels, member lists, file sender labels, and the default meeting display name. The saved demo identity stays unchanged, so editing your name or title does not change ownership, group membership, or moderator rights. Profiles and photos remain local and are not uploaded or synchronized with other users. Automated tests cover persistence, validation, escaping, and identity preservation; photo cropping and the editor layout still need live browser verification.

Public onboarding: `/` (also `/welcome`) introduces PlanTogether and its features.
`/signup` and `/login` are separate account pages; `/app` opens the workspace.
The local demo serves its workspace at `/app` without accounts. Run the hosted
server described in DEPLOYMENT.md for registration and sign-in without email verification.
Existing `/?invite=...` invitation links continue to work.


## Availability polls, shared tasks, and Today

**Today** is the default workspace landing page. It combines your personal and
joined group events for the next seven calendar days, open tasks assigned to you
(including overdue and undated tasks), and open polls you have not answered,
across all your workspaces. Each item opens its event or group planning tab.
Connection links still open their intended conversation.

Every group now has **Tasks** and **Polls** tabs:

- **Tasks:** create a title and notes, optionally assign a group member, set a due
  date, and link a group calendar event. The creator and group moderators can
  edit or delete a task; they and the assignee can complete or reopen it. Stale
  edits are rejected rather than silently replacing someone else's update.
- **Polls:** propose 2–8 distinct dates/times. Each member can save and update a
  Yes/Maybe/No response for every option. Counts and your own responses appear
  in the poll. The creator or a group moderator can choose a time to create a
  single group calendar event, or close voting without scheduling. Finalized
  polls cannot be reopened, and retrying finalization does not duplicate events.

Poll times follow the existing calendar's local wall-clock convention: they are
not automatically converted between timezones. Include the agreed timezone in
poll notes when coordinating across regions. Due dates use local calendar days.
Deleting a linked event leaves its task or poll intact with an unavailable-event
label. Poll-created events are ordinary calendar events, not virtual call rooms.

The demo saves planning data in existing browser workspace storage. Hosted
planning data lives in the existing PostgreSQL workspace JSON, with group
membership and action permissions checked on the server. A transaction locks
the workspace for each action; individual ballots preserve other voters'
responses. Planning uses `/api/live/planning?organization=...`, separate from
legacy workspace commits. Existing workspaces need no new schema migration.
Other users see changes through the existing five-second workspace refresh.

Deploy the browser and API changes together using the existing Vercel or Docker
workflow. No new environment variables, dependencies, or external services are
required. Existing open tabs should reload after deployment to load the new UI.
Tests cover planning rules, access isolation, database persistence across API
instances, task conflicts, finalization retries, dashboard filtering, and views.


Additional appearances are available in **Settings → Appearance → Theme**: **Ocean** (cool blue), **Lavender** (soft purple), **Sunset** (warm peach), and **Midnight** (black). They work alongside System, Sage, and Forest, persist in this browser, and synchronize between tabs. Calendar event colors and profile avatar colors retain their own selections.

Shared and upcoming-event cards, popup backdrops, shadows, and popup focus outlines follow the selected appearance. Midnight uses neutral black and gray; the other themes use their corresponding palette. Calendar entries retain their individually selected event colors.


## Phone layout

At widths up to 720px, the workspace uses full-width content with labeled bottom
navigation: **Today**, **Chats**, **Calendar**, **People**, and **More**. Tap the
workspace name at the top to switch organizations. Chats opens a searchable
conversation list with group and direct-message creation; More links to profile,
account, appearance, and workspace settings.

Personal and group calendars show a chronological agenda for the selected month
on phones, with the existing previous/next month, Today, event details, and event
creation controls. Desktop retains the month grid. Group tabs scroll horizontally
and keep the selected tab in view. Group membership controls remain available.

Phone forms use larger input text and touch targets. Dialogs scroll within the
visible screen and keep their close control available. Safe-area padding supports
notched screens, and the visual viewport adjusts the app for software keyboards
without interfering with pinch zoom. On touch devices, Enter adds a line break
in chat; use Send to send. Desktop keyboard shortcuts remain available.

Validation includes narrow browser viewports and automated viewport/agenda tests;
physical iOS and Android keyboard behavior should also be checked during release
acceptance testing.
