const MAX_FILE_SIZE = 50 * 1024 * 1024;
export {MAX_FILE_SIZE as maxFileSize};
export function fileKind(file) {
  const extension = file.name.split('.').pop().toLowerCase();
  if (
    ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp'].includes(extension)
  ) {
    return 'image';
  }
  if (extension === 'pdf') {
    return 'pdf';
  }
  if (['mp3', 'wav', 'ogg', 'm4a', 'flac'].includes(extension)) {
    return 'audio';
  }
  if (['mp4', 'webm', 'mov'].includes(extension)) {
    return 'video';
  }
  if (
    [
      'txt',
      'md',
      'csv',
      'tsv',
      'json',
      'js',
      'ts',
      'css',
      'html',
      'xml',
      'svg',
      'py',
      'java',
      'log',
      'yaml',
      'yml',
    ].includes(extension) ||
    file.type === 'text/plain'
  ) {
    return 'text';
  }
  return 'file';
}
export function filesFor(state, conversation, query = '') {
  const term = query.trim().toLowerCase();
  return state.messages
    .filter(message => message.conversation === conversation)
    .flatMap(message =>
      (message.attachments || []).map(file => ({
        ...file,
        author: message.author,
        createdAt: message.createdAt,
        messageId: message.id,
      })),
    )
    .filter(file =>
      (file.name + ' ' + file.author).toLowerCase().includes(term),
    )
    .reverse();
}
export function validateFiles(files) {
  if (!files.length) {
    throw new Error('Choose at least one file.');
  }
  if (files.length > 10) {
    throw new Error('Share up to 10 files at a time.');
  }
  if (files.some(file => file.size > MAX_FILE_SIZE)) {
    throw new Error('Each file must be 50 MB or smaller.');
  }
}
let databasePromise;

function database() {
  if (!databasePromise) {
    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open('commonroom-files', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('files');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        databasePromise = null;
        reject(request.error);
      };
    });
  }
  return databasePromise;
}

const key = (organizationId, conversation, id) =>
  JSON.stringify([organizationId, conversation, id]);
export async function storeFiles(organizationId, conversation, files) {
  const server = globalThis.window?.commonroomServer;
  if (server) {
    validateFiles(files);
    const uploaded = [];
    try {
      for (const file of files) {
        const maximum = server.data.maxFileSize || 10 * 1024 * 1024;
        if (file.size > maximum) {
          throw new Error(
            `Each file must be ${maximum / 1024 / 1024} MB or smaller for this deployment.`,
          );
        }
        const params = new URLSearchParams({
          organization: organizationId,
          conversation,
          name: file.name,
        });
        uploaded.push(
          await server.request(`file?${params}`, {
            method: 'POST',
            body: file,
            headers: {'Content-Type': file.type || 'application/octet-stream'},
          }),
        );
      }
      return uploaded;
    } catch (error) {
      await discardFiles(organizationId, conversation, uploaded).catch(
        () => {},
      );
      throw error;
    }
  }
  validateFiles(files);
  const databaseConnection = await database();
  const attachments = files.map(file => ({
    id: crypto.randomUUID(),
    name: file.name,
    size: file.size,
    type: file.type,
    kind: fileKind(file),
  }));
  await new Promise((resolve, reject) => {
    const transaction = databaseConnection.transaction('files', 'readwrite');
    attachments.forEach((file, index) =>
      transaction
        .objectStore('files')
        .put(files[index], key(organizationId, conversation, file.id)),
    );
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () =>
      reject(transaction.error || new Error('File storage interrupted'));
  });
  return attachments;
}
export async function readFile(organizationId, conversation, id) {
  if (globalThis.window?.commonroomServer) {
    const params = new URLSearchParams({
      organization: organizationId,
      conversation,
      id,
    });
    const response = await fetch(`/api/live/file?${params}`);
    if (!response.ok) {
      throw new Error('File access denied or file no longer available.');
    }
    return response.blob();
  }
  const databaseConnection = await database();
  return new Promise((resolve, reject) => {
    const request = databaseConnection
      .transaction('files')
      .objectStore('files')
      .get(key(organizationId, conversation, id));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export async function discardFiles(organizationId, conversation, attachments) {
  const server = globalThis.window?.commonroomServer;
  if (server) {
    await server.flush();
    for (const file of attachments) {
      const params = new URLSearchParams({
        organization: organizationId,
        conversation,
        id: file.id,
      });
      try {
        await server.request(`file?${params}`, {method: 'DELETE'});
      } catch (error) {
        if (error.status !== 404) {
          throw error;
        }
      }
    }
    return;
  }
  const databaseConnection = await database();
  return new Promise((resolve, reject) => {
    const transaction = databaseConnection.transaction('files', 'readwrite');
    attachments.forEach(file =>
      transaction
        .objectStore('files')
        .delete(key(organizationId, conversation, file.id)),
    );
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
  });
}
export function canDeleteFile(state, conversation, id, actor) {
  const chat = state.conversations.find(
    candidateConversation => candidateConversation.id === conversation,
  );
  const message = state.messages.find(
    candidateMessage =>
      candidateMessage.conversation === conversation &&
      candidateMessage.attachments?.some(file => file.id === id),
  );
  return Boolean(
    chat?.members.includes(actor) &&
    message &&
    (message.author === actor ||
      (chat.type === 'group' && chat.moderators?.includes(actor))),
  );
}
// Commit metadata first. If byte cleanup fails, persist a retry rather than
// resurrecting the file or claiming its bytes have been removed.
export function removeFileReference(state, conversation, id, actor, save) {
  if (!canDeleteFile(state, conversation, id, actor)) {
    throw new Error(
      'Only the sender or a moderator of this group can delete this file.',
    );
  }
  const message = state.messages.find(
    candidateMessage =>
      candidateMessage.conversation === conversation &&
      candidateMessage.attachments?.some(file => file.id === id),
  );
  const attachments = message.attachments;
  const deleted = message.deletedFileCount;
  const pending = state.pendingFileDeletes;
  message.attachments = attachments.filter(file => file.id !== id);
  message.deletedFileCount = (deleted || 0) + 1;
  state.pendingFileDeletes = [
    ...(pending || []),
    {
      conversation,
      id,
    },
  ];
  try {
    save();
  } catch (error) {
    message.attachments = attachments;
    if (deleted === undefined) {
      delete message.deletedFileCount;
    } else {
      message.deletedFileCount = deleted;
    }
    if (pending === undefined) {
      delete state.pendingFileDeletes;
    } else {
      state.pendingFileDeletes = pending;
    }
    throw error;
  }
}
export async function cleanupDeletedFiles(
  organizationId,
  state,
  save,
  discard = discardFiles,
) {
  for (const entry of [...(state.pendingFileDeletes || [])]) {
    await discard(organizationId, entry.conversation, [
      {
        id: entry.id,
      },
    ]);
    const pending = state.pendingFileDeletes;
    state.pendingFileDeletes = pending.filter(item => item !== entry);
    try {
      save();
    } catch (error) {
      state.pendingFileDeletes = pending;
      throw error;
    }
  }
}
