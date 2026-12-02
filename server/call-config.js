import {createHmac} from 'node:crypto';

/** Direct connections work without TURN; a relay can be added later. */
export function callConfig(actor, env = process.env, now = Date.now()) {
  const split = value =>
    value
      .split(',')
      .map(url => url.trim())
      .filter(Boolean);
  const stun = split(env.STUN_URLS ?? 'stun:stun.l.google.com:19302');
  const iceServers = stun.length ? [{urls: stun}] : [];
  if (env.TURN_URLS && env.TURN_SECRET) {
    const username = `${Math.floor(now / 1000) + 3600}:${actor}`;
    const credential = createHmac('sha1', env.TURN_SECRET)
      .update(username)
      .digest('base64');
    iceServers.push({urls: split(env.TURN_URLS), username, credential});
  }
  return {iceServers};
}
