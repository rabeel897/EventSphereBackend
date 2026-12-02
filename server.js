import 'dotenv/config';
import http from 'http';
import app from './src/app.js';
import connectDB from './src/config/db.js';
import { initSockets } from './src/sockets/index.js';
import { startJobs } from './src/jobs/index.js';

const PORT = process.env.PORT || 5000;

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 16) {
  console.error('JWT_SECRET missing or too short. Check your .env file.');
  process.exit(1);
}

await connectDB();
const server = http.createServer(app);
initSockets(server);
startJobs();
server.listen(PORT, () => console.log(`EventSphere API running on port ${PORT}`));

process.on('unhandledRejection', (err) => { console.error('Unhandled rejection:', err); });
