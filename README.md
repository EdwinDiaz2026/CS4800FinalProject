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

Choose **PlanTogether audio/video call** (the default) or **External meeting link** when creating a virtual meeting. Group moderators can schedule meetings on group calendars; personal calendar owners can schedule and share their own. **Join meeting** opens the built-in lobby for device preview, camera/microphone choices, and listen-only joining. Participants can mute, disable video, leave, or copy a link. Hosted links require sign-in and access to the meeting; sharing a URL alone does not grant access. Group moderators can end the built-in call for everyone. Meeting notes are available through **Meeting notes**.

Built-in calls use WebRTC mesh connections, with an eight-participant limit. Start with 2–4 participants for video, especially on phones; the limit is not a performance guarantee. Signaling uses PostgreSQL-backed polling on Vercel and server-sent events on the persistent Node server. Both paths authenticate access, including server-created event shares across workspaces. Shared copies join the original call room without exposing the source workspace. Removing access prevents subsequent call requests; clients detect this and leave.

**No TURN server is required.** `STUN_URLS` defaults to `stun:stun.l.google.com:19302`; supply comma-separated STUN URLs to override it, or an empty value for local-network-only discovery. The default is the public STUN endpoint used in the [WebRTC getting-started documentation](https://webrtc.org/getting-started/peer-connections). STUN discovers network addresses and does not relay media. Some networks cannot connect directly; users may need to switch networks or use an external meeting link. Optional `TURN_URLS` and `TURN_SECRET` enable a relay with temporary credentials. Keep that secret in backend environment settings. Browser camera/microphone access requires HTTPS (or localhost).

Built-in meetings close after ten minutes with no participants, measured from the scheduled start until first joined, or from the last participant leaving afterward. Ended rooms cannot be rejoined. The Meetings tab checks room status, and the call screen stops devices when a meeting ends or the user leaves. External meetings remain in progress after their scheduled start until manually marked ended in **Manage meeting**; this does not close the external call.

Calendar copies keep independent schedules and notes. A shared built-in meeting retains the original room and its lifecycle even if a copy's calendar time changes. Cross-workspace external meeting shares retain their link. Test on separate devices and networks before relying on direct calls for a live meeting, particularly iPhone Safari on cellular versus desktop Wi-Fi.

## Deleting group calendar events

Group moderators can open an event and choose **Delete event**, then confirm. The permission follows the event's group calendar, so moderators cannot delete personal events merely shared into the group or events in another group. Deletion preserves independent calendar copies; existing chat shares show that the source event is unavailable. A failed save restores the event. Deleting a meeting event removes the calendar entry; marking a meeting ended is a separate action under Manage meeting. These local role checks require server-side enforcement when real accounts are added.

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

## Normal polls

In a group's **Polls** tab, choose **Create poll**, then select **Availability
poll** or **Normal poll**. Availability polls keep their date/time options,
Yes/Maybe/No responses, and optional calendar scheduling. Normal polls accept a
question and 2–8 distinct text choices (up to 200 characters each). Each group
member can select one choice and change their vote while voting is open.
Results show totals and your own selection; votes are stored per account and
are not anonymous. The creator or a group moderator can close voting, keeping
results visible without creating a calendar event.

Both kinds appear in Today when you have not responded. Existing polls without
a type remain availability polls. Normal polls use the existing demo storage
and authenticated hosted planning API; no database migration or new service is
needed. Deploy the browser and API changes together.

## Removing connections

Hosted users can open **Personal → Connections**, click a person’s name or avatar,
then choose **Remove connection** in their profile and confirm.
Removal is mutual: both people lose the connection listing and can no longer
invite each other to new personal groups through that connection. Existing
conversations, messages, and shared groups remain available; this is not a
messaging block. Either person can reconnect with a current connection link or
code, reusing the existing direct conversation.

Run `npm run db:migrate` before deploying this change to an existing hosted
database. The idempotent migration adds `connections.active`, preserving all
existing connections. Docker startup also runs migrations. Deploy the API and
browser changes together. The local demo's organization colleagues are not
personal account connections and do not expose this action.

## All-day events

Create or edit a calendar event and select **All Day Event** below the time
field. This disables time entry; calendars, event details, Today, and shared
cards show **All day**. Sharing and calendar copies preserve the setting.
Turn it off to choose a specific time again. Virtual meetings require a specific
start time, so their all-day option is disabled. Checkboxes throughout the
workspace and meeting window are now 20 pixels for easier selection.
No database migration is required; deploy the browser and API changes together.


## Deleting personal calendar events

Open an event in **My calendar**, choose **Delete event**, and confirm. This
also works for all-day events and copies added to your personal calendar.
Independent copies on other calendars remain intact. Other users cannot delete
your personal events; group calendar deletion remains limited to moderators.
The dialog waits for the save before confirming deletion and restores the entry
if saving fails. Deleting an event does not end an active call or remove linked
tasks. No database migration is required.

## Adding group events to My calendar

Group members can open a group calendar event and select **Add to my calendar**.
This creates an independent personal copy, preserving the date, time, all-day
setting, notes, color, and meeting link. Repeated clicks reuse the existing copy.
Organization group events copy into that workspace's **My calendar**; personal
group events copy into **Personal → My calendar**.

Open the personal copy and choose **Remove from my calendar**, then confirm.
The group event stays unchanged, and the event can be added again afterward.
Edits to either entry do not automatically update the other. Group membership
and destination ownership are enforced on the hosted server. No database
migration is needed; deploy the browser and API together.
