import {connectDatabase} from '../server/production/database.js';
import {createApi} from '../server/production/api.js';
import {createPollingCalls} from '../server/production/polling-calls.js';

let services;

function initialize() {
  const origin = process.env.PUBLIC_ORIGIN;
  if (
    !origin ||
    !origin.startsWith('https://') ||
    new URL(origin).origin !== origin
  ) {
    throw new Error('Set PUBLIC_ORIGIN to your exact HTTPS deployment origin.');
  }
  const database = connectDatabase();
  const api = createApi(database, origin, {serverless: true});
  return {api, calls: createPollingCalls(database, api, origin)};
}

export default async function handler(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  try {
    services ||= initialize();
    if (
      (await services.api.handle(request, response)) ||
      (await services.calls(request, response))
    ) {
      return;
    }
    response.writeHead(404, {'Content-Type': 'application/json'});
    response.end(JSON.stringify({message: 'Unknown API endpoint.'}));
  } catch (error) {
    console.error('API initialization/request failed:', error.message);
    response.writeHead(503, {'Content-Type': 'application/json'});
    response.end(
      JSON.stringify({
        message:
          'Service unavailable. Check database setup and deployment configuration.',
      }),
    );
  }
}
