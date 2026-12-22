import { INestApplication, ValidationPipe } from "@nestjs/common";
import helmet from "helmet";
import { HttpExceptionFilter } from "./common/http-exception.filter";

/** Shared by main.ts and the e2e tests, so tests run against the real HTTP pipeline. */
export function configureApp(app: INestApplication) {
  app.use(helmet({ crossOriginEmbedderPolicy: true }));
  app.use((_req: unknown, res: { setHeader(k: string, v: string): void }, next: () => void) => {
    res.setHeader("Permissions-Policy", "geolocation=(), camera=(), microphone=()");
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new HttpExceptionFilter());
  app.enableShutdownHooks();
  const http = app.getHttpAdapter().getInstance();
  if (process.env.TRUST_PROXY) http.set("trust proxy", process.env.TRUST_PROXY);
  http.disable("x-powered-by");
}
