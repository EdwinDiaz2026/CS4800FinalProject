import {canManagePlan, todaySummary, planningDate} from './planning.js';

const escape = value =>
  String(value ?? '').replace(
    /[&<>"']/g,
    char =>
      ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[
        char
      ],
  );
const empty = message => `<p class="planning-empty">${message}</p>`;
const due = (task, today) =>
  task.dueDate
    ? `${task.dueDate < today && task.status !== 'done' ? 'Overdue · ' : task.dueDate === today ? 'Due today · ' : 'Due · '}${escape(task.dueDate)}`
    : 'No due date';

export function renderTasks(state, chat, actor, name) {
  const tasks = (state.tasks || [])
    .filter(task => task.conversation === chat.id)
    .sort(
      (a, b) =>
        Number(a.status === 'done') - Number(b.status === 'done') ||
        (a.dueDate || '9999').localeCompare(b.dueDate || '9999'),
    );
  return `<section class="planning-page"><div class="calendar-toolbar"><div><h2>Shared tasks</h2><p>Small steps toward your next milestone.</p></div><button class="primary" id="new-task">+ Add task</button></div>
    <div class="planning-list">${
      tasks
        .map(task => {
          const manage = canManagePlan(task, chat, actor);
          const event = state.events.find(item => item.id === task.eventId);
          return `<article class="planning-card ${task.status === 'done' ? 'task-done' : ''}">
      <div class="planning-card-heading"><h3>${escape(task.title)}</h3><span class="planning-badge">${task.status === 'done' ? 'Complete' : 'Open'}</span></div>
      <p class="planning-meta">${escape(task.assignee ? name(task.assignee) : 'Unassigned')} · ${due(task, planningDate(new Date()))}</p>
      ${task.notes ? `<p class="planning-notes">${escape(task.notes)}</p>` : ''}
      ${task.eventId ? `<p>${event ? `<button class="text-button" data-detail="${escape(event.id)}">Event: ${escape(event.title)}</button>` : 'Linked event was removed'}</p>` : ''}
      <div class="planning-actions">${manage || task.assignee === actor ? `<button class="secondary" data-task-status="${task.id}">${task.status === 'done' ? 'Reopen task' : 'Mark complete'}</button>` : ''}
      ${manage ? `<button class="text-button" data-edit-task="${task.id}">Edit</button><button class="text-button" data-delete-task="${task.id}">Delete</button>` : ''}</div></article>`;
        })
        .join('') ||
      empty('No tasks yet. Add a task, choose an owner, and set a due date.')
    }</div></section>`;
}

export function renderPolls(state, chat, actor, name) {
  const polls = (state.polls || [])
    .filter(poll => poll.conversation === chat.id)
    .slice()
    .reverse();
  return `<section class="planning-page"><div class="calendar-toolbar"><div><h2>Polls</h2><p>Find a time or decide together.</p></div><button class="primary" id="new-poll">+ Create poll</button></div>
    <p class="planning-meta">Times use the same local wall-clock convention as the group calendar. Agree on a timezone with your group.</p>
    <div class="planning-list">${
      polls
        .map(poll => {
          const manage = canManagePlan(poll, chat, actor);
          const votes = Object.entries(poll.votes).filter(([id]) =>
            chat.members.includes(id),
          );
          const ballot = poll.votes[actor];
          const answered = Object.hasOwn(poll.votes, actor);
          const general = poll.type === 'general';
          return `<article class="planning-card"><div class="planning-card-heading"><h3>${escape(poll.title)}</h3><span class="planning-badge">${escape(poll.status)}</span></div>
      <p class="planning-meta">${general ? 'Normal poll' : 'Availability poll'} · By ${escape(name(poll.createdBy))} · ${votes.length} of ${chat.members.length} responded${answered ? ' · Your response is saved' : ''}</p>
      ${poll.notes ? `<p class="planning-notes">${escape(poll.notes)}</p>` : ''}
      <ul class="poll-options">${poll.options
        .map((option, index) => {
          if (general) {
            const count = votes.filter(([, choice]) => choice === index).length;
            return `<li><strong>${escape(option.text)}</strong><span>${count} ${count === 1 ? 'vote' : 'votes'}${answered && ballot === index ? ' · Your vote' : ''}</span></li>`;
          }
          const count = value =>
            votes.filter(([, responses]) => responses[index] === value).length;
          return `<li><strong>${escape(option.date)} · ${escape(option.time)}</strong><span>${count('yes')} yes · ${count('maybe')} maybe · ${count('no')} no${ballot ? ` · You: ${escape(ballot[index])}` : ''}${poll.selectedOption === index ? ' · Selected' : ''}</span></li>`;
        })
        .join('')}</ul>
      <div class="planning-actions">${poll.status === 'open' ? `<button class="secondary" data-vote="${poll.id}">${general ? (answered ? 'Change vote' : 'Vote') : answered ? 'Update availability' : 'Respond'}</button>${manage ? `${general ? '' : `<button class="primary" data-finalize-poll="${poll.id}">Choose time</button>`}<button class="text-button" data-close-poll="${poll.id}">Close poll</button>` : ''}` : ''}
      ${poll.status === 'scheduled' ? (state.events.some(event => event.id === poll.eventId) ? `<button class="text-button" data-detail="${poll.eventId}">View scheduled event</button>` : '<span>Scheduled event was removed.</span>') : ''}</div></article>`;
        })
        .join('') ||
      empty(
        'No polls yet. Create an availability poll or a normal poll for your group.',
      )
    }</div></section>`;
}

export function renderToday(workspaces, actor) {
  const summary = todaySummary(workspaces, actor);
  const open = (item, tab, label, conversation = item.conversation) =>
    `<button class="text-button" data-plan-workspace="${escape(item.workspace)}" data-plan-conversation="${escape(conversation || '')}" data-plan-tab="${tab}" ${tab === 'event' ? `data-plan-event="${escape(item.id)}"` : ''}>${label}</button>`;
  return `<section class="planning-page today-page"><div class="page-heading"><div><span class="eyebrow">YOUR DAY, TOGETHER</span><h1>Today</h1><p>${summary.today} · Across your workspaces</p></div></div>
    <div class="today-stats"><div><strong>${summary.events.filter(event => event.date === summary.today).length}</strong><span>events today</span></div><div><strong>${summary.tasks.filter(task => task.dueDate && task.dueDate <= summary.today).length}</strong><span>tasks due or overdue</span></div><div><strong>${summary.polls.length}</strong><span>polls awaiting you</span></div></div>
    <div class="today-grid"><section class="planning-card"><h2>Next 7 days</h2><ul class="today-list">${summary.events.map(event => `<li><strong>${escape(event.title)}</strong><p class="planning-meta">${escape(event.date)} · ${event.allDay ? 'All day' : escape(event.time)} · ${escape(event.locations.map(location => location.workspaceName).join(', '))}</p><div class="today-event-locations">${event.locations.map(location => open(location, 'event', `View in ${escape(location.workspaceName)}`, location.scope === 'personal' || location.scope === `personal:${actor}` ? '' : location.scope)).join('')}</div></li>`).join('') || empty('Your next seven days are clear. Create an event from My calendar or a group calendar.')}</ul></section>
    <section class="planning-card"><h2>My open tasks</h2><ul class="today-list">${summary.tasks.map(task => `<li><strong>${escape(task.title)}</strong><p class="planning-meta">${due(task, summary.today)} · ${escape(task.workspaceName)}</p><div class="planning-actions">${task.conversation === `personal:${actor}` ? (workspaces.find(workspace => workspace.id === task.workspace)?.state.events.some(event => event.id === task.eventId) ? open({...task, id: task.eventId}, 'event', 'View event', '') : '') : open(task, 'tasks', 'Open tasks')}<button class="secondary" data-task-status="${escape(task.id)}" data-task-workspace="${escape(task.workspace)}">Mark complete</button></div></li>`).join('') || empty('No open tasks assigned to you.')}</ul></section>
    <section class="planning-card"><h2>Waiting for your response</h2><ul class="today-list">${summary.polls.map(poll => `<li><strong>${escape(poll.title)}</strong><p class="planning-meta">${escape(poll.workspaceName)} · ${poll.options.length} ${poll.type === 'general' ? 'choices' : 'proposed times'}</p>${open(poll, 'polls', 'Respond to poll')}</li>`).join('') || empty('You’re all caught up on polls.')}</ul></section></div></section>`;
}
