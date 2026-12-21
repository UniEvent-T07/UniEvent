import { Logger, type INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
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

const demoIpnLogger = new Logger('DemoIpn');

export function configureApp(app: INestApplication) {
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'POST' || !/^\/api\/payments\/sepay\/demo\/ipn\/?$/i.test(req.path)) {
      next();
      return;
    }
    const requestId = randomUUID();
    const start = performance.now();
    let lastStage = 'received';
    const log = (event: string, fields: Record<string, string | number> = {}) => {
      demoIpnLogger.log(JSON.stringify({
        requestId,
        event,
        elapsedMs: Math.round(performance.now() - start),
        ...fields,
      }));
    };
    res.locals.demoIpnProgress = (stage: string, outcome?: string) => {
      lastStage = stage;
      log(stage, outcome ? { outcome } : {});
    };
    log(lastStage);
    res.once('finish', () => log('response_finished', { status: res.statusCode, lastStage }));
    res.once('close', () => {
      if (!res.writableFinished) log('connection_closed', { lastStage });
    });
    next();
  });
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
