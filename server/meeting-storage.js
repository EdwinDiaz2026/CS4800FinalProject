import {mkdirSync, readFileSync, writeFileSync, renameSync} from 'node:fs';
import path from 'node:path';

/** Persist scheduling deadlines and terminal state, never media. */
export function meetingStorage(root) {
  const directory = path.join(root, '.local');
  const filename = path.join(directory, 'meetings.json');
  let records = [];
  try {
    records = JSON.parse(readFileSync(filename, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
  }
  return {
    records,
    save: data => {
      mkdirSync(directory, {recursive: true, mode: 0o700});
      writeFileSync(`${filename}.tmp`, JSON.stringify(data), {mode: 0o600});
      renameSync(`${filename}.tmp`, filename);
    },
  };
}
