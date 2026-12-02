// Shared rules run in the demo and under a database lock in the hosted API.
const fail = (status, message) => {
  throw Object.assign(new Error(message), {status});
};
const text = (value, max, required = false) => {
  if (
    typeof value !== 'string' ||
    value.length > max ||
    (required && !value.trim())
  ) {
    fail(400, 'Check the required fields and text lengths.');
  }
  return value.trim();
};
const validId = value =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );

export function validPlanningDate(value) {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    value >= '1900-01-01' &&
    value <= '9999-12-31' &&
    Number.isFinite(new Date(`${value}T12:00:00Z`).getTime()) &&
    new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value
  );
}

export function canManagePlan(item, chat, actor) {
  return Boolean(
    chat?.members.includes(actor) &&
    (item.createdBy === actor || chat.moderators?.includes(actor)),
  );
}

// Event creation and its optional task are saved together in both runtimes.
export function addEventTask(state, event, actor) {
  if (event.isTask !== true || event.sourceEventId) {
    return state;
  }
  return applyPlanningCommand(
    state,
    {
      action: 'create-task',
      id: event.id,
      conversation:
        event.scope === 'personal' ? `personal:${actor}` : event.scope,
      title: event.title,
      notes: event.notes,
      dueDate: event.date,
      assignee: event.owner,
      eventId: event.id,
    },
    actor,
  );
}

/** Returns a new state; failures never partially mutate the original. */
export function applyPlanningCommand(state, command, actor) {
  if (!command || typeof command !== 'object') {
    fail(400, 'Invalid planning action.');
  }
  const next = structuredClone(state);
  next.tasks ||= [];
  next.polls ||= [];
  const personal =
    command.conversation === `personal:${actor}` &&
    ['create-task', 'edit-task', 'set-task-status', 'delete-task'].includes(
      command.action,
    );
  const chat = personal
    ? {
      id: `personal:${actor}`,
      type: 'group',
      members: [actor],
      moderators: [],
    }
    : next.conversations.find(item => item.id === command.conversation);
  if (chat?.type !== 'group' || !chat.members.includes(actor)) {
    fail(403, 'Only group members can access these plans.');
  }
  const {action, id} = command;
  if (!validId(id)) {
    fail(400, 'Invalid planning ID.');
  }
  const task = next.tasks.find(
    item => item.id === id && item.conversation === chat.id,
  );
  const poll = next.polls.find(
    item => item.id === id && item.conversation === chat.id,
  );
  if (action === 'create-task' || action === 'create-poll') {
    if (
      next.tasks.some(item => item.id === id) ||
      next.polls.some(item => item.id === id)
    ) {
      fail(409, 'This plan already exists. Refresh before trying again.');
    }
    if (next.tasks.length + next.polls.length >= 10000) {
      fail(400, 'Workspace planning limit reached.');
    }
  }
  if (
    ['create-task', 'edit-task', 'set-task-status', 'delete-task'].includes(
      action,
    )
  ) {
    if (action !== 'create-task') {
      if (!task) {
        fail(404, 'Task no longer exists.');
      }
      if (
        !canManagePlan(task, chat, actor) &&
        !(action === 'set-task-status' && task.assignee === actor)
      ) {
        fail(
          403,
          'Only the creator or a moderator can edit this task; assignees can update its status.',
        );
      }
      if (command.revision !== task.revision) {
        fail(
          409,
          'This task changed. Close this form and refresh before trying again.',
        );
      }
    }
    if (action === 'delete-task') {
      next.tasks = next.tasks.filter(item => item.id !== id);
    } else if (action === 'set-task-status') {
      if (!['open', 'done'].includes(command.status)) {
        fail(400, 'Invalid task status.');
      }
      task.status = command.status;
      task.revision++;
    } else {
      const title = text(command.title, 100, true);
      const notes = text(command.notes ?? '', 2000);
      const dueDate = command.dueDate || '';
      const assignee = command.assignee || '';
      const eventId = command.eventId || '';
      if (
        (dueDate && !validPlanningDate(dueDate)) ||
        (assignee && !chat.members.includes(assignee)) ||
        (eventId &&
          !next.events.some(
            item =>
              item.id === eventId &&
              (item.scope === chat.id ||
                (personal && item.scope === 'personal')),
          ))
      ) {
        fail(400, 'Choose a valid due date, group member, and group event.');
      }
      const fields = {title, notes, dueDate, assignee, eventId};
      if (task) {
        Object.assign(task, fields, {revision: task.revision + 1});
      } else {
        next.tasks.push({
          id,
          conversation: chat.id,
          createdBy: actor,
          ...fields,
          status: 'open',
          revision: 1,
        });
      }
    }
  } else if (action === 'create-poll') {
    const title = text(command.title, 100, true);
    const notes = text(command.notes ?? '', 2000);
    const type = command.type ?? 'availability';
    if (!['availability', 'general'].includes(type)) {
      fail(400, 'Choose an availability or normal poll.');
    }
    if (
      !Array.isArray(command.options) ||
      command.options.length < 2 ||
      command.options.length > 8
    ) {
      fail(400, 'Provide between two and eight options.');
    }
    const options = command.options.map(option => {
      if (type === 'general') {
        return {text: text(option?.text, 200, true)};
      }
      if (
        !option ||
        !validPlanningDate(option.date) ||
        typeof option.time !== 'string' ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(option.time)
      ) {
        fail(400, 'Choose valid dates and times.');
      }
      return {date: option.date, time: option.time};
    });
    if (
      new Set(
        options.map(option =>
          type === 'general'
            ? option.text.toLowerCase()
            : option.date + option.time,
        ),
      ).size !== options.length
    ) {
      fail(400, 'Each option must be different.');
    }
    next.polls.push({
      id,
      conversation: chat.id,
      createdBy: actor,
      title,
      notes,
      type,
      options,
      votes: {},
      status: 'open',
    });
  } else if (['vote', 'finalize-poll', 'close-poll'].includes(action)) {
    if (!poll) {
      fail(404, 'Poll no longer exists.');
    }
    if (action !== 'vote' && !canManagePlan(poll, chat, actor)) {
      fail(403, 'Only the poll creator or a moderator can close this poll.');
    }
    if (action === 'finalize-poll' && poll.type === 'general') {
      fail(
        400,
        'Normal polls cannot create calendar events. Close the poll to finish voting.',
      );
    }
    // Retrying a successful finalization cannot create another event.
    if (
      action === 'finalize-poll' &&
      poll.status === 'scheduled' &&
      command.option === poll.selectedOption
    ) {
      return next;
    }
    if (poll.status !== 'open') {
      fail(409, 'This poll is closed.');
    }
    if (action === 'vote') {
      if (poll.type === 'general') {
        if (
          !Number.isInteger(command.option) ||
          command.option < 0 ||
          command.option >= poll.options.length
        ) {
          fail(400, 'Choose one poll option.');
        }
        poll.votes[actor] = command.option;
      } else {
        if (
          !Array.isArray(command.responses) ||
          command.responses.length !== poll.options.length ||
          command.responses.some(
            value => !['yes', 'maybe', 'no'].includes(value),
          )
        ) {
          fail(400, 'Respond to each proposed time.');
        }
        // Only this actor’s ballot changes; concurrent voters are preserved.
        poll.votes[actor] = [...command.responses];
      }
    } else if (action === 'close-poll') {
      poll.status = 'closed';
    } else {
      if (
        !Number.isInteger(command.option) ||
        !poll.options[command.option] ||
        !validId(command.eventId)
      ) {
        fail(400, 'Choose a proposed time.');
      }
      if (next.events.some(item => item.id === command.eventId)) {
        fail(409, 'Event ID already exists.');
      }
      next.events.push({
        id: command.eventId,
        scope: chat.id,
        title: poll.title,
        notes: poll.notes,
        owner: poll.createdBy,
        ...poll.options[command.option],
        color: 'teal',
      });
      poll.status = 'scheduled';
      poll.selectedOption = command.option;
      poll.eventId = command.eventId;
    }
  } else {
    fail(400, 'Unknown planning action.');
  }
  return next;
}

export function planningDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

// A shared copy may have edited notes or meeting metadata. Resolve its
// source identity first; older cross-workspace snapshots have only details.
function groupTodayEvents(candidates) {
  const parents = new Map();
  const root = key => {
    let current = key;
    while (parents.has(current) && parents.get(current) !== current) {
      current = parents.get(current);
    }
    while (parents.has(key) && parents.get(key) !== current) {
      const parent = parents.get(key);
      parents.set(key, current);
      key = parent;
    }
    return current;
  };
  const identity = (event, workspace, id) =>
    JSON.stringify([
      'event',
      workspace,
      id,
      event.date,
      event.time,
      Boolean(event.allDay),
    ]);
  const legacy = new Map();
  for (const event of candidates) {
    const key = identity(event, event.workspace, event.id);
    const aliases = [key];
    if (event.sourceEventId) {
      aliases.push(identity(event, event.workspace, event.sourceEventId));
    }
    if (event.originWorkspaceId && event.originEventId) {
      aliases.push(
        identity(event, event.originWorkspaceId, event.originEventId),
      );
    } else {
      const details = JSON.stringify([
        event.title?.trim(),
        event.date,
        event.time,
        Boolean(event.allDay),
        event.owner || key,
        event.notes || '',
        event.timeZone || '',
        event.meetingLink || '',
      ]);
      // Only use this fallback across workspaces: independent events in
      // one calendar must not merge just because their titles match.
      const previous = legacy.get(details);
      if (previous && previous.workspace !== event.workspace) {
        aliases.push(previous.key);
      } else if (!previous) {
        legacy.set(details, {workspace: event.workspace, key});
      }
    }
    for (const alias of aliases) {
      parents.set(root(alias), root(key));
    }
  }
  const events = new Map();
  for (const event of candidates) {
    const key = root(identity(event, event.workspace, event.id));
    let entry = events.get(key);
    if (!entry) {
      entry = {...event, locations: []};
      events.set(key, entry);
    }
    const location = entry.locations.find(
      item => item.workspace === event.workspace,
    );
    if (!location) {
      entry.locations.push(event);
    } else if (
      event.scope !== 'personal' &&
      !event.scope.startsWith('personal:') &&
      (location.scope === 'personal' || location.scope.startsWith('personal:'))
    ) {
      // Open the group calendar rather than its private sharing snapshot.
      Object.assign(location, event);
    }
  }
  return [...events.values()];
}

/** Dashboard covers all visible workspaces and uses local calendar days. */
export function todaySummary(workspaces, actor, now = new Date()) {
  const today = planningDate(now);
  const end = new Date(now);
  end.setDate(end.getDate() + 7);
  const until = planningDate(end);
  const result = {today, events: [], tasks: [], polls: []};
  const candidates = [];
  for (const workspace of workspaces) {
    const state = workspace.state;
    const groups = state.conversations.filter(chat =>
      chat.members.includes(actor),
    );
    const ids = new Set(groups.map(chat => chat.id));
    const wrap = item => ({
      ...item,
      workspace: workspace.id,
      workspaceName: workspace.name,
    });
    candidates.push(
      ...state.events
        .filter(
          event =>
            (event.scope === 'personal' ||
              event.scope === `personal:${actor}` ||
              ids.has(event.scope)) &&
            event.date >= today &&
            event.date < until,
        )
        .map(wrap),
    );
    result.tasks.push(
      ...(state.tasks || [])
        .filter(
          task =>
            (ids.has(task.conversation) ||
              task.conversation === `personal:${actor}`) &&
            task.assignee === actor &&
            task.status !== 'done',
        )
        .map(wrap),
    );
    result.polls.push(
      ...(state.polls || [])
        .filter(
          poll =>
            ids.has(poll.conversation) &&
            poll.status === 'open' &&
            !Object.hasOwn(poll.votes, actor),
        )
        .map(wrap),
    );
  }
  result.events = groupTodayEvents(candidates);
  result.events.sort((a, b) =>
    (a.date + a.time).localeCompare(b.date + b.time),
  );
  result.tasks.sort((a, b) =>
    (a.dueDate || '9999').localeCompare(b.dueDate || '9999'),
  );
  return result;
}
