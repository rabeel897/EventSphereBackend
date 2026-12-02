import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import mongoSanitize from 'express-mongo-sanitize';
import path from 'path';
import routes from './routes/index.js';
import { notFound, errorHandler } from './middleware/error.js';
import { allowedOrigins } from './utils/origins.js';

const app = express();
app.set('trust proxy', 1);

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));   // lets the React app show /uploads images
app.use(cors({ origin: allowedOrigins(), credentials: true }));
app.use(compression());
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(mongoSanitize());                                    // blocks NoSQL injection like {"$gt": ""}
if (process.env.NODE_ENV !== 'test') app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));

app.use('/api', rateLimit({ windowMs: 15 * 60 * 1000, max: 600, standardHeaders: true, legacyHeaders: false, skip: () => process.env.NODE_ENV === 'test',
  message: { success: false, message: 'Too many requests. Please slow down.' } }));
app.use('/uploads', express.static(path.resolve('uploads'), { maxAge: '7d' }));
app.use('/api/v1', routes);

app.use(notFound);
app.use(errorHandler);
export default app;
