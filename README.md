# FEDMOGA_LIVE

FEDMOGA is the registration and membership portal for the Federal Government Girls College Minjibir Old Girls Association. The authoritative repository is [Mustymustapha12/FEDMOGA_LIVE](https://github.com/Mustymustapha12/FEDMOGA_LIVE).

The app uses Next.js App Router, React, TypeScript, MySQL and Node.js 22.13 or later. It includes payment-first registration, Paystack and approved bank transfers, member accounts, calendar dues, admin reports and branded emails.

Start with the [project overview](docs/PROJECT_OVERVIEW.md), [development rules](AGENTS.md) and [technical handover](docs/AI_DEVELOPMENT_CONTEXT.md). The handover indexes the workflow, schema, permissions and operations documentation. The repository also contains historical deployment notes. Use the [current deployment guide](docs/DEPLOYMENT_GUIDE.md) for FEDMOGA_LIVE.

Install locked dependencies with `npm ci`. Run `npm test`, `npm run typecheck` and `npm run build` for the baseline. To start a local app with `npm run dev`, first follow the [environment guide](docs/ENVIRONMENT_CONFIGURATION.md) and use a disposable database with synthetic records. The [testing guide](docs/TESTING_GUIDE.md) explains the opt-in database and HTTP tests.

Use a dedicated development branch. Production deployment and merging to the default branch require explicit approval.

See the [Phase 9 QA report](docs/PHASE_9_RELEASE_READINESS.md) and [production release checklist](docs/PRODUCTION_RELEASE_CHECKLIST.md) before promoting the development branch.
