// Migrates the Console (CMS) user management to the centralized authorization
// server (rbac-management). See `node src/main.ts --help`.
//
//   node src/main.ts backup
//   node src/main.ts migration [--out-dir migrations]
//   node src/main.ts apply [--dry-run]
//   mongosh "$CONSOLE_MONGODB_URL" --file migrations/migration.mongosh.js
//
// Requires Node >= 22.18 (native type stripping).

import { apply } from './commands/apply.ts'
import { backup } from './commands/backup.ts'
import { migration } from './commands/migration.ts'
import { restore } from './commands/restore.ts'
import { config } from './config.ts'
import { info } from './log.ts'

const commands = { migration, apply, backup, restore }

commands[config.command]().catch((err) => {
  info(err)
  process.exit(1)
})
