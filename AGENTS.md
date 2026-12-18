# lens-gitlab — a Lens Desktop extension

> **You are developing a Lens Desktop extension.** This project is *not* a standalone Node app, a website, or a generic library — it is a plugin that runs inside the Lens Desktop application. Lens is a Kubernetes IDE built on Electron + React; the extension hooks into its dependency-injection container to add UI — sidebar items, status-bar items, preferences pages, commands, routes, and so on.

The scaffold ships with a pre-built `dist/index.js` placeholder, so the extension loads as soon as Lens registers it. `src/index.ts` is the TypeScript source that mirrors that placeholder — edit it to replace the placeholder with your own code.

## Extension development instructions — read this first

> `~/.k8slens/extensions/extension-development-instructions/README.md` is **the** definitive source on how to author a Lens extension. Lens regenerates it on every app load against the host build you're developing against. It documents the build loop, the conventions every extension follows (features, injectables, MobX, React), and enumerates every supported surface (top-bar items, status-bar items, notifications, commands, routes, preferences pages, …) with the exact tokens, factories, and code samples to use.
>
> **If a capability isn't in that file, it isn't part of the extension surface.** Don't infer from `@k8slens/*` or `@lensapp/*` package names or internal Lens code — the instructions file is the only source of truth, and it tracks the host build precisely.
>
> **When the user asks for something that isn't in it, say so and report it**, rather than working around the sandbox: run the `lens-extension-development-missing-capability` skill, which is in this directory for every AI tool Lens knows; the README's section *When the surface lacks what the user asks for* has the command it runs. The Lens team reads those reports to decide what the surface gains next.
>
> Read it before integrating, and re-read it after every Lens upgrade.

## Dependency versions follow the Lens build

Lens serves `react`, `mobx`, `@k8slens/*` and `@lensapp/*` to this extension from its own bundle, and refuses to load the extension when a range declared in `package.json` for one of them does not match the bundled version. The README above lists those versions under "Dependency versions in this Lens build". Declare `^<version>` for each host-provided package you use, and re-check after every Lens upgrade. The `lens-extension-development-sync-dependencies` skill, in this directory for every AI tool Lens knows, rewrites the ranges, reinstalls and rebuilds for you.

## How this extension is built

- **Entry point:** `src/index.ts` exports one `Feature` (`id: "lens-gitlab"`, keep it stable: Lens scopes persisted state to it). Every `*.injectable.ts(x)` under `src/` is auto-registered by the glob import there; adding a file is enough.
- **Surfaces used** (all documented in the instructions README): navigator items, main-view tab kinds, status-bar item, modals, notifications, persistables (watched projects, DORA deploys, pipelines-tab inputs), subscribables, tables, Ask AI functions and terminal, `kubeResourcesInjectionToken` (read only), `connectClusterInjectionToken`, `openLinkInBrowserInjectionToken`, `runCliCommandInjectionToken`. Use nothing outside that README.
- **GitLab access is only through the user's `glab` CLI**, run by `runCliCommandInjectionToken` in `src/pipelines/glab.injectable.ts`. There is no networking surface for extensions; do not add `fetch`, Node built-ins or a token store. The extension never handles tokens: authentication, TLS and custom CAs are glab's.
  - `runCliCommand` runs the string **through the system shell** and rejects on a non-zero exit **or any stderr output**. Lens does not say which shell: `shell-family.injectable.ts` finds out once with a fixed probe (POSIX, cmd.exe, or unsupported, in which case nothing runs). Build commands only with `glabCommand` in `glab-http.ts`: every value quoted with `quoteFor(shell)` (`shellQuote` or `cmdQuote`), host checked against `glabHostPattern`, path starting `projects/` or `graphql?`. Keep glab's notices off stderr with `glabEnv`.
  - There is no way to stop a CLI command, or to pass arguments without a shell (both reported to Lens as missing capabilities). Reads are wrapped in `withTimeout`; writes are not, because they may have reached GitLab.
  - Validate every GitLab response with zod. Classify CLI failures with `glabProblemOf` (after `withoutCommand` has removed the command line from the error) and show only its `title`/`fix`/redacted `detail`.
  - GitLab writes are only Play (manual job) and Re-run failed jobs: confirm in a modal, guard against a second request while one is under way, never retry. Do not add writes, or offer them to Ask AI, without the user's approval.
  - Ask AI may save watches only on gitlab.com or a host the cluster already watches (`askAiHostProblemOf`).
  - Links go through `openVersionInjectable` → `browserUrlOf` / `urlOnHost`.
- **State:** logic lives in injectables (MobX `observable.box`, `computed`, actions); components are `observer` renderers. DORA deploys are recorded by `record-deploys.injectable.ts`, started by `followWatch`, not by the DORA panel; the figures are worked out in `dora-report.ts` (pure) and `dora-view.injectable.ts`. Commits older than a watch's versions that Argo CD's history or a ReplicaSet names are read once each by `deployed-commits.injectable.ts` (bounded, one at a time). Other clusters are read only when Lens is already connected to them (`otherClustersToReadOf`): do not call `connectCluster` for a cluster the user did not open. Polling lives in `track-activity.injectable.ts` (one timer per watch, ref-counted by watchers) and `run-jobs.injectable.ts`. A run or job is settled when `isSettledStatus` (completed or manual). Caches must be bounded.

## Checks

- `npx tsc --noEmit -p .`, `npm test` (vitest, no network: glab and Lens are faked), `npm run build` (writes `dist/index.js`, which the running Lens hot-reloads; then read the log as the instructions README says). `.github/workflows/ci.yml` runs the same plus a dist and secret check; it cannot check compatibility with the running Lens build.
- `npm audit`: `zod` must stay at the version Lens bundles (`^4.6.7` as of this Lens build; follow the README, not a fixed major). Never `npm audit fix --force`.
- There is no Prettier or ESLint config; do not reformat files wholesale.
- After a Lens upgrade: re-read the instructions README, run `/lens-extension-development-sync-dependencies`, search for `@deprecated` exports in use, rebuild and check the log.
- Audit findings and their status: `docs/audit.md`.
