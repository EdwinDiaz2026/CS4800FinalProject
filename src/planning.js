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

/** Returns a new state; failures never partially mutate the original. */
export function applyPlanningCommand(state, command, actor) {
  if (!command || typeof command !== 'object') {
    fail(400, 'Invalid planning action.');
  }
  const next = structuredClone(state);
  next.tasks ||= [];
  next.polls ||= [];
  const chat = next.conversations.find(
    item => item.id === command.conversation,
  );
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
            item => item.id === eventId && item.scope === chat.id,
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
    if (
      !Array.isArray(command.options) ||
      command.options.length < 2 ||
      command.options.length > 8
    ) {
      fail(400, 'Propose between two and eight times.');
    }
    const options = command.options.map(option => {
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
      new Set(options.map(option => option.date + option.time)).size !==
      options.length
    ) {
      fail(400, 'Each proposed time must be different.');
    }
    next.polls.push({
      id,
      conversation: chat.id,
      createdBy: actor,
      title,
      notes,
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
      if (
        !Array.isArray(command.responses) ||
        command.responses.length !== poll.options.length ||
        command.responses.some(value => !['yes', 'maybe', 'no'].includes(value))
      ) {
        fail(400, 'Respond to each proposed time.');
      }
      // Only this actor’s ballot changes; concurrent voters are preserved.
      poll.votes[actor] = [...command.responses];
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

/** Dashboard covers all visible workspaces and uses local calendar days. */
export function todaySummary(workspaces, actor, now = new Date()) {
  const today = planningDate(now);
  const end = new Date(now);
  end.setDate(end.getDate() + 7);
  const until = planningDate(end);
  const result = {today, events: [], tasks: [], polls: []};
  const events = new Map();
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
    for (const event of state.events
      .filter(
        event =>
          (event.scope === 'personal' ||
            event.scope === `personal:${actor}` ||
            ids.has(event.scope)) &&
          event.date >= today &&
          event.date < until,
      )
      .map(wrap)) {
      // Cross-workspace shares are snapshots with new IDs. Match their
      // details too, so existing shares can be grouped without a migration.
      // Keep changed schedules/details and different organizers separate.
      const key = JSON.stringify([
        event.title?.trim(),
        event.date,
        event.time,
        event.owner || `${workspace.id}:${event.sourceEventId || event.id}`,
        event.notes || '',
        event.timeZone || '',
        event.meetingLink || '',
      ]);
      let entry = events.get(key);
      if (!entry) {
        entry = {...event, locations: []};
        events.set(key, entry);
      }
      const location = entry.locations.find(
        item => item.workspace === workspace.id,
      );
      if (!location) {
        entry.locations.push(event);
      } else if (ids.has(event.scope) && !ids.has(location.scope)) {
        // Prefer the group's calendar over its private sharing snapshot.
        Object.assign(location, event);
      }
    }
    result.tasks.push(
      ...(state.tasks || [])
        .filter(
          task =>
            ids.has(task.conversation) &&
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
  result.events = [...events.values()];
  result.events.sort((a, b) =>
    (a.date + a.time).localeCompare(b.date + b.time),
  );
  result.tasks.sort((a, b) =>
    (a.dueDate || '9999').localeCompare(b.dueDate || '9999'),
  );
  return result;
}
