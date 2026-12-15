# Companion

Makes Immich users and album sharing agree with [`people.yaml`](../people.yaml).
What it may change, and why: [architecture D14](../docs/architecture.md).
How to run it on the server: [runbook Phase 4](../docs/runbook.md).

```
companion validate   check people.yaml only (no network; CI)
companion plan       show what apply would change
companion apply      make Immich agree  [--allow-removals]
```

Environment: `IMMICH_URL`, `IMMICH_API_KEY`, `PEOPLE_FILE` (default `people.yaml`).
Exit codes: 0 ok, 1 error, 2 apply refused (more than 3 removals).

## Develop

```bash
npm ci
npm test               # config and planner unit tests, no Immich needed
npm run typecheck
npm run build          # dist/companion.mjs, the file that the server runs
npm run companion -- validate --file ../people.yaml
```

| File | What |
|---|---|
| `src/config.ts` | people.yaml schema, cross-checks, group expansion |
| `src/plan.ts` | pure diff: desired access vs. Immich state |
| `src/immich.ts` | the only code that calls Immich (`@immich/sdk`) |
| `src/cli.ts` | commands, removal guard, error output |

## Test against a real Immich

Start the stack locally (`infra/`, with `PASSWORD_LOGIN_ENABLED=true`), make an
admin and an API key with the permissions in runbook 4.1, then:

```bash
cd infra
COMPANION_API_KEY=<key> docker compose run --rm \
  -v /path/to/test-people.yaml:/config/people.yaml:ro companion plan
```

Check: the first `apply` makes the changes, a second `plan` prints
"No changes", and removing 4 people from a group makes `apply` exit 2.

`@immich/sdk` must be the same version as the Immich server. Renovate updates
both in one PR; also update `EXPECTED_SERVER` in `src/immich.ts`.
