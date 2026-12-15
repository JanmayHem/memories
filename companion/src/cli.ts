// companion validate | plan | apply
//
//   validate   check people.yaml only (no network; CI runs this on every PR)
//   plan       show what apply would change in Immich
//   apply      make Immich agree with people.yaml
//
// Environment: IMMICH_URL, IMMICH_API_KEY (plan and apply), PEOPLE_FILE.
import { parseArgs } from 'node:util';
import { ConfigError, loadPeopleFile } from './config.ts';
import { applyPlan, checkServerVersion, connect, readActual } from './immich.ts';
import { DEFAULT_MAX_REMOVALS, formatPlan, makePlan, removalCount } from './plan.ts';

const USAGE = `usage: companion <validate|plan|apply> [--file people.yaml] [--allow-removals]

Exit codes: 0 ok, 1 error, 2 apply refused (too many removals).`;

const log = (line: string) => console.log(line);

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      file: { type: 'string', default: process.env.PEOPLE_FILE ?? 'people.yaml' },
      'allow-removals': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const command = positionals[0];
  if (values.help || !command || !['validate', 'plan', 'apply'].includes(command)) {
    console.log(USAGE);
    return values.help ? 0 : 1;
  }

  const desired = loadPeopleFile(values.file);
  const memberships = desired.albums.reduce((n, a) => n + a.members.size, 0);
  log(`${values.file}: ${desired.users.size} people, ${desired.albums.length} albums, ${memberships} shares`);
  if (command === 'validate') {
    log('people.yaml is valid.');
    return 0;
  }

  const url = process.env.IMMICH_URL;
  const key = process.env.IMMICH_API_KEY;
  if (!url || !key) throw new Error('Set IMMICH_URL and IMMICH_API_KEY.');
  connect(url, key);
  log(`Immich ${await checkServerVersion()} at ${url}`);

  const plan = makePlan(desired, await readActual());
  log(formatPlan(plan));
  if (plan.errors.length) return 1;
  if (command === 'plan' || plan.actions.length === 0) return 0;

  const removals = removalCount(plan);
  if (removals > DEFAULT_MAX_REMOVALS && !values['allow-removals']) {
    console.error(
      `Refused: the plan removes ${removals} shares (limit ${DEFAULT_MAX_REMOVALS}). ` +
        'If this is intended, run apply again with --allow-removals.',
    );
    return 2;
  }
  await applyPlan(plan, (l) => log(`done: ${l}`));
  log('Immich now agrees with people.yaml.');
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    if (err instanceof ConfigError) console.error(err.message);
    else {
      // The SDK puts the HTTP status and Immich's message on the error.
      const e = err as { status?: number; data?: { message?: unknown }; message?: string };
      const detail = e.data?.message ? ` (${JSON.stringify(e.data.message)})` : '';
      console.error(`companion: ${e.message ?? String(err)}${e.status ? ` [HTTP ${e.status}]` : ''}${detail}`);
    }
    process.exit(1);
  },
);
