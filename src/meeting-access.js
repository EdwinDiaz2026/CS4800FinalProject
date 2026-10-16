/** Keep event dialogs and meeting cards consistent about joining. */
export function updateMeetingAccess(label, meeting) {
  const join = label
    .closest('[data-meeting-surface]')
    .querySelector('[data-meeting-join]');
  const open = meeting.state === 'open';
  join.hidden = !open;
  if (open) {
    join.setAttribute('href', join.dataset.joinUrl);
  } else {
    join.removeAttribute('href');
  }
  label.textContent = open
    ? 'Meeting available to join'
    : meeting.state === 'ended'
      ? meeting.reason === 'moderator'
        ? 'Meeting ended by a moderator'
        : 'Meeting ended after 10 minutes with no participants'
      : 'Meeting status unavailable. Please try again shortly.';
}
