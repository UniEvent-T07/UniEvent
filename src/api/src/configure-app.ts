import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import { databaseContext } from './demo/database-context.js';

const posterJsonParser = express.json({ limit: '8mb' });
const defaultJsonParser = express.json({ limit: '100kb' });

function isPosterMutationRoute(req: Request): boolean {
  if (req.method === 'POST' && /^\/api\/proposals\/?$/.test(req.path)) {
    return true;
  }
  if (
    req.method === 'PATCH' &&
    /^\/api\/proposals\/[^/]+\/?$/.test(req.path)
  ) {
    return true;
  }
  return false;
}

// Named `jsonParser` so NestJS ExpressAdapter.isMiddlewareApplied('jsonParser')
// detects it and does not mount an additional global 100kb JSON parser.
function jsonParser(req: Request, res: Response, next: NextFunction) {
  const parser = isPosterMutationRoute(req)
    ? posterJsonParser
    : defaultJsonParser;
  parser(req, res, next);
}

export function configureApp(app: INestApplication) {
  app.use((_req: Request, res: Response, next: NextFunction) => {
    databaseContext.run({}, () => {
      const store = databaseContext.getStore()!;
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        void store.release?.().catch(() => undefined);
      };
      res.once('finish', release);
      res.once('close', release);
      next();
    });
  });
  app.setGlobalPrefix('api');
  app.use(cookieParser());
  app.use(jsonParser);
}
