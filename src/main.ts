import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { configureApp } from "./setup";
import { loadConfig } from "./config";

async function bootstrap() {
  const cfg = loadConfig();
  const app = await NestFactory.create(AppModule, { bufferLogs: false });
  configureApp(app);
  await app.listen(cfg.port, "0.0.0.0");
  new Logger("Bootstrap").log(`passwordless-auth listening on :${cfg.port} (${cfg.nodeEnv})`);
}

bootstrap();
