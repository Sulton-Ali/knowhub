import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Same paths and load order as `AppConfigModule` (`infra/.env` then `infra/.env.example`). */
export function getInfraEnvFilePaths(): string[] {
  const infraDir = join(__dirname, '..', '..', '..', 'infra');
  return [join(infraDir, '.env'), join(infraDir, '.env.example')];
}

function parseEnvLine(line: string): { key: string; value: string } | undefined {
  const trimmed = line.trim();
  if (trimmed.length === 0 || trimmed.startsWith('#')) {
    return undefined;
  }

  const separatorIndex = trimmed.indexOf('=');
  if (separatorIndex <= 0) {
    return undefined;
  }

  const key = trimmed.slice(0, separatorIndex).trim();
  let value = trimmed.slice(separatorIndex + 1).trim();

  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1);
  }

  return { key, value };
}

function applyEnvFile(path: string): void {
  const content = readFileSync(path, 'utf8');
  for (const line of content.split('\n')) {
    const parsed = parseEnvLine(line);
    if (!parsed) {
      continue;
    }
    if (process.env[parsed.key] === undefined) {
      process.env[parsed.key] = parsed.value;
    }
  }
}

/** Loads infra env files into `process.env` before Nest `ConfigModule` boots (worker entrypoint). */
export function loadInfraEnvFiles(): void {
  for (const path of getInfraEnvFilePaths()) {
    if (!existsSync(path)) {
      continue;
    }
    applyEnvFile(path);
  }
}
