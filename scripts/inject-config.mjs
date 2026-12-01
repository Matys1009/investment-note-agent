#!/usr/bin/env node

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from 'node:process';

function main() {
  const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const resolveFromProject = (path) => resolve(projectRoot, path);

  const envFile = resolveFromProject(process.env.CONFIG_ENV_FILE ?? '.env.local');
  if (existsSync(envFile)) {
    loadEnvFile(envFile);
  }

  const templatePath = resolveFromProject(
    process.env.CONFIG_TEMPLATE_PATH ?? 'etc/config.json.tpl',
  );
  const outputPath = resolveFromProject(process.env.CONFIG_PATH ?? 'etc/config.json');

  if (!existsSync(templatePath)) {
    throw new Error(`Config template not found: ${templatePath}`);
  }

  const template = readFileSync(templatePath, 'utf8');
  const variablePattern = /\$\{([A-Z][A-Z0-9_]*)\}/g;
  const variableNames = [
    ...new Set([...template.matchAll(variablePattern)].map((match) => match[1])),
  ];
  const missingVariables = variableNames.filter((name) => !process.env[name]);

  if (missingVariables.length > 0) {
    throw new Error(
      `Missing required config environment variables:\n${missingVariables
        .map((name) => `  - ${name}`)
        .join('\n')}\nSet them in the shell or ${envFile}`,
    );
  }

  const rendered = template.replace(variablePattern, (_, name) =>
    JSON.stringify(process.env[name]).slice(1, -1),
  );

  try {
    JSON.parse(rendered);
  } catch (error) {
    throw new Error(
      `Rendered config is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  mkdirSync(dirname(outputPath), { recursive: true });
  const temporaryPath = `${outputPath}.${process.pid}.tmp`;

  try {
    writeFileSync(temporaryPath, `${rendered.trimEnd()}\n`, { mode: 0o600 });
    renameSync(temporaryPath, outputPath);
  } finally {
    rmSync(temporaryPath, { force: true });
  }

  console.log(
    `[config] Generated ${outputPath} from ${templatePath} using ${variableNames.length} environment variables.`,
  );
}

try {
  main();
} catch (error) {
  console.error(`[config] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
