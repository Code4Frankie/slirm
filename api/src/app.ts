import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { env } from './config/env';
import { errorHandler, notFound } from './middleware/errorHandler';
import api from './routes';
import docs from './routes/docs.routes';

export const app = express();
app.set('trust proxy', 1); // Render sits behind a proxy
app.use(helmet());
app.use(cors({ origin: env.CLIENT_URL.split(',').map((s) => s.trim()) }));
// keep the raw body for webhook signature verification
app.use(express.json({ limit: '1mb', verify: (req: any, _res, buf) => { req.rawBody = buf; } }));
app.use('/api', rateLimit({ windowMs: 60_000, limit: Number(process.env.RATE_LIMIT_PER_MIN) || 120 }));

app.get('/health', (_req, res) => res.json({ ok: true }));
app.use('/api/v1', api);
if (process.env.DOCS_ENABLED !== 'false') app.use('/docs', docs); // Swagger UI; the OpenAPI file is at /docs/openapi.json
app.use(notFound);
app.use(errorHandler);
