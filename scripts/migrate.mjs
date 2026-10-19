import {connectDatabase, migrate} from '../server/production/database.js';

const database = connectDatabase();
try {
  await migrate(database);
  console.log('Database schema is ready.');
} finally {
  await database.end();
}
