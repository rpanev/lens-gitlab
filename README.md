# GitLabOps for Lens

**See your GitLab pipelines next to what each cluster actually runs, without leaving Lens.**

GitLabOps tells you at a glance whether a cluster is up to date with GitLab, what is rolling out, what failed, and how fast your changes reach production. It runs on macOS, Linux and Windows, with the [GitLab CLI](https://gitlab.com/gitlab-org/cli) (`glab`) you already use.

![The GitLabOps dashboard: one card per project, and the chosen project's services and commits](assets/dashboard.png)

## What's new in 0.4.0

- **A calmer dashboard.** One card per watched project tells you how it stands: up to date or behind, what runs, whether CI and the last merge passed. Click a card to see that project in full; until you do, the one that needs a look is shown. Services come first, and tables are only as tall as their rows.
- **DORA, reworked.** Pick 7, 30 or 90 days and one project or all of them. Each metric shows its DORA level (Elite, High, Medium, Low) and how it moved since the period before, with a chart of the deploys.
- **Where the lead time goes.** Every deploy is a bar split into CI, Argo CD or Flux, and rollout, beside the median of each stage.
- **Deploys you missed.** Deploys made while Lens was closed are filled in from Argo CD's history and the cluster's ReplicaSets.
- **Fewer false alarms.** A bot's commit that only sets the image tag (`[skip ci]`, "roll app pods a0f24da2") no longer makes a cluster look behind, and is counted in DORA for the build it rolls out.

![DORA: the five metrics with their levels, and the deploys per week](assets/dora.png)

![DORA: lead time of each deploy, split into CI, Argo CD and rollout](assets/dora-lead-time.png)

All changes are in [CHANGELOG.md](./CHANGELOG.md).

## Features

- **Dashboard per cluster**: a **GitLabOps** item under every cluster in the navigator opens it. The latest commits or releases of each watched project, their pipelines, and whether the cluster already runs them.
- **Status bar**: how the cluster you are looking at stands (**Up to date**, **Behind**, **Deploying**, **Failing** or **Unreachable**), with the reason on hover. Click it to open the dashboard.
- **Notifications** when services go live on a newer version, CI fails on the latest commit or release, something fails to apply, or the cluster or GitLab cannot be read. Each watch can notify of everything, of failures only, or not at all.
- **Flux and Argo CD aware**: images, Helm releases, Flux image automation, Kustomizations and Argo CD Applications are all followed through to the rollout.
- **Environments**: the same project watched on several clusters, from dev to prod, with GitLab's last deployment beside what each cluster runs, and **Drift** between them.
- **Pipelines in Lens**: job timelines, failed job logs, **Play** on a manual job and **Re-run failed jobs**, each after confirming. These are the only changes GitLabOps makes in GitLab.
- **DORA metrics**: lead time, deployment frequency, recovery time, change fail rate and rework rate, as this Lens saw them.
- **Ask AI**: say "watch group/app on main" instead of filling in a form, and ask any Ask AI conversation how a cluster stands.

![GitLabOps in the cluster navigator](assets/navigator.png)

## Install

[Open lens-gitlab in Lens](https://app.k8slens.dev/lens-launcher?c=lens%3A%2F%2Fapp%2Fopen%2Fextension%3Fname%3Dlens-gitlab) and click Install there. The link offers Lens for download when it is not installed yet.

## Requirements

Lens 2026.11 or newer (GitLabOps 0.3.2 and later). On an older Lens, install GitLabOps 0.3.1.

The pipelines are read with the [GitLab CLI](https://gitlab.com/gitlab-org/cli) (`glab`). Install it, then sign in with `glab auth login` before using the dashboard. For a GitLab you host yourself, sign in to that host (`glab auth login --hostname gitlab.example.com`) and set the same host on the watch.

| Platform | Install glab |
|---|---|
| macOS | `brew install glab` |
| Linux | `brew install glab`, or a package from the [installation options](https://gitlab.com/gitlab-org/cli/-/blob/main/docs/installation_options.md) |
| Windows | `winget install glab.glab`, `choco install glab`, `scoop install glab`, or the EXE installer from the [releases page](https://gitlab.com/gitlab-org/cli/-/releases) |

Restart Lens after installing glab, so it picks up the new `PATH`.

**Windows.** GitLabOps first finds out which shell Lens runs commands in. In cmd.exe it quotes every value for it, so a branch or path with `&`, `|`, `%` or `!` in it reaches glab as it is. If Lens runs commands in another shell, such as PowerShell, GitLabOps says it cannot run glab safely there and sends nothing to GitLab. glab must be `glab.exe` on the Windows `PATH`: a glab installed only inside WSL is not found, and a `.cmd` or `.bat` wrapper around it is not supported.

**Token scopes.** GitLabOps uses whatever account `glab` is signed in with for that host. Reading pipelines, commits, releases, merge requests and deployments needs `read_api`. **Play** and **Re-run failed jobs** need `api`, and the account must be allowed to run jobs in the project. Sign glab in with a `read_api` token if you want GitLabOps to be read-only.

**Your GitLab host.** A watch names a host, such as `gitlab.example.com` or `gitlab.example.com:8443`, and glab must be signed in to that same host. A GitLab served under a path (`https://example.com/gitlab`) is not supported. Connections, TLS certificates and any custom CA are glab's: if `glab api --hostname <host> user` works in your terminal, GitLabOps can read that host.

When reading GitLab fails, the dashboard says why and what to do: glab not installed or not found by Lens (restart Lens after installing it, so it picks up your shell's PATH), not signed in or its sign-in expired, a group requiring single sign-on, a project or branch not found, GitLab's rate limit, or GitLab not reachable. For what needs you to act, checking pauses until you check again with the refresh button.

A call to GitLab that does not answer within 60 seconds counts as GitLab not being reachable. Lens cannot stop the glab process itself, so it finishes on its own.

## Usage

Expand a cluster in the navigator and click **GitLabOps** to open its dashboard. If nothing is set up for the cluster yet, click **Configure GitLabOps** there, or right-click the cluster and choose **GitLabOps settings**.

![The dashboard before a project is watched](assets/not-configured.png)

In the settings, set the **host** (`gitlab.com`, or the host of a GitLab you run yourself) and the project as `group/project`, subgroups included (`group/team/app`). Pasting a project URL fills both.

![GitLab settings, ready to watch a project](assets/settings.png)

Choose what to follow: **the commits of a branch** (`main` by default), for clusters that deploy every commit, or **releases**, with or without pre-releases such as release candidates, for clusters that deploy tagged releases. A pre-release is a tag GitLab users usually treat as one: it contains `rc`, `alpha`, `beta`, `pre`, or a semver suffix such as `-rc.1`. An optional tag pattern keeps only the releases whose tag matches, where `*` stands for anything: `v*` for a project that also releases other things under tags such as `artifact-contract/v0.2.0`. Pick how often to refresh everything while nothing is happening, and click **Add**. Watched projects show on the dashboard. Use **Edit** to change a project's branch or check interval, and **Remove** to stop watching it. Each cluster's list is kept across restarts of Lens.

The dashboard opens with a banner saying how the cluster stands: **Up to date**, **Behind**, **Deploying**, or **Failing** when CI fails on a branch's latest commit or Flux fails to apply a service. Under the banner, one card per watched project says how it stands (Up to date, Behind, Deploying, Failing), how many of its services run the latest version and which version runs, how many of its recent pipelines passed, and whether the latest merge into its branch passed. Click a card to show that project below; until one is chosen, the one that most needs a look is shown. A bot's commit that only sets the image tag (`[skip ci]`, or one naming the build it rolls out) builds no image, so a service on the build it rolls out counts as on the latest. At the bottom, **Ask AI** stays folded until it is opened; from there a project is watched by saying so, for example "watch group/app on main", and a watch is changed or stopped the same way. Below the cards, the chosen project, with a link to it on GitLab:

- **Services**: a table of every service the cluster runs from a build of the last 30 commits or releases, named after its image (such as `checkout-api`), with the version it runs and how many commits or releases behind the latest it is. Its **Deployed by** column names the Kustomization, HelmRelease or Argo CD Application that applies it, with its status and, for a HelmRelease, the chart version installed. When Flux has a newer chart, the status says so while it waits to install, is installing, or failed to install. When Flux image automation has picked up a newer build, the status follows it through Flux: **selected** by an ImagePolicy, **committed** to the GitOps repository by an ImageUpdateAutomation, **applying**, or **failed to apply**, then **rolling out**. Hover a service to see its workloads and what deploys them. Click a service to open its workload's details, and what deploys it to open its details.
- **GitOps syncs**, for a branch a Flux GitRepository or an Argo CD Application of the cluster follows: a table of the Kustomizations and Applications applying it, with the commit each applied and a newer one on its way, fetched, being applied, or failed to apply (the message on hover). This is what a GitOps repository, which deploys manifests rather than images, is followed by: watch it like any branch. The host in the Git remote has to be the host of the watch, so `gitlab.com/group/app` is not taken for the same project on a GitLab you host yourself.
- **Environments**, when the same project is watched on more than one cluster: a column per cluster, ordered dev, then stage, then prod, with the commit or release that cluster runs. A cluster is placed by a word in its name (`dev`, `stage`, `staging`, `prod`, `production`, and the same for qa and uat). The column you opened is marked. A cluster Lens is not connected to shows as *not connected*: opening the dashboard does not connect it. When the project records deployments in GitLab (`environment:` in `.gitlab-ci.yml`), each environment is shown with the version GitLab last deployed and the version the cluster of the same name runs. **production** also matches a cluster that follows `main`, `master` or `prod`. **Drift** means the two disagree, such as GitLab on `v1.4` while the cluster still runs `v1.3`. Click **Drift** to open the commits and merge requests between those two.
- **Recent commits** or **Recent releases**: a table of the five latest, each with its message, its pipeline results (only the pipelines it started count: a merge request pipeline, a security scan or a DAST run recorded against the same commit is listed apart and counts for nothing; for a release with no pipelines of its own, as when a project builds on its default branch and tags afterwards, those of the commit it was tagged on, marked "on main") and the services of the cluster that run its build. Click a commit id or tag, or its pipeline results, to open its details in a panel that slides in over the dashboard: its message, author and date, with a link to GitLab; the services, Kustomizations and Argo CD Applications of the cluster at it; and its pipelines, each a card with a timeline of its jobs, how long each took and, for a failed one, why it failed, with links to the pipeline and to each job. A failed pipeline can re-run its failed jobs after confirming. A job GitLab is waiting on (`when: manual`) has **Play**, which starts that job after confirming. Both need the GitLab CLI's account to be allowed to run jobs. Successful pipelines start folded. **Open in a tab** in the panel keeps the pipelines open in a tab of their own, next to the dashboard, with the end of a failed job's trace, errors and warnings marked; it goes on updating a pipeline in progress and comes back after Lens restarts.

For a branch, a service is recognised by the commit id, in full or abbreviated to at least 7 characters, in its image's tag, as in `backend:main-76cd335`. An image pinned by digest (`backend@sha256:…` or `backend:latest@sha256:…`) or tagged `latest` is recognised when the workload or its pod template carries `org.opencontainers.image.revision` for that commit, as an annotation or a label. For releases, by its image's tag being the release's tag, with or without a leading `v`, as in `backend:v2026.9.3-rc.1`. The cluster's Deployments, StatefulSets and DaemonSets are read, and Flux's Kustomizations, HelmReleases, ImagePolicies and ImageUpdateAutomations and Argo CD's Applications when the cluster has them. Opening the dashboard connects Lens to the cluster. If the cluster cannot be read, for instance while its connection is down, the dashboard says so and tries again every 30 seconds.

**DORA** is its own tab in the main tab strip, opened from the **DORA** button on the dashboard. It is for one watched project on this cluster or all of them, chosen from the menu, as this Lens sees it, over the last 7, 30 or 90 days. Each metric of [DORA's software delivery guide](https://dora.dev/guides/dora-metrics/) is a card, with the level the DORA reports put it at (Elite, High, Medium, Low; rework rate has none) and how it moved from the period before:

- **Change lead time**: the median time from a commit to that change running on this cluster.
- **Deployment frequency**: how many deploys landed per day, or per week when fewer than one a day.
- **Failed deployment recovery time**: the median time from a deploy that needed intervention until the next deploy of that same target reached the cluster. This is the measure that replaced mean time to restore.
- **Change fail rate**: the share of deploys that needed immediate intervention. A rollout that hits its progress deadline, a Flux or Argo CD apply that fails, a newer commit replaced by an older one, or a hotfix or revert committed within a day.
- **Deployment rework rate**: the share of deploys that were unplanned because of a failure, the rollback or the hotfix itself. Those are not counted again as change failures.

Below the cards, **Deployments** charts the deploys a day (a week over 90 days), the failed ones in red, and **Lead time** shows the median of each stage and every deploy of the period as a bar split the same way: CI (commit until the pipeline it started finished, or until the apply when the pipeline ran on after it), Flux or Argo CD (until that controller applied it), and rollout (until the workload was available). The stages add up to the lead time. A GitOps sync that applies manifests and has no workload ends at apply. A deploy whose pipeline end is not known is one grey bar from commit to applied.

Each deploy is remembered on this computer, so it is still there after the next one. Deploys made while Lens was closed are filled in from Argo CD's history of an Application (Argo CD keeps 10 by default) and the ReplicaSets the cluster still keeps (Kubernetes keeps about 10); their times are approximate. When Argo CD deploys a commit a bot made to set the image tag, such as `chore: roll app a0f24da2` or one marked `[skip ci]`, the deploy is counted for the commit it names, or the newest one before it that CI built. Commits older than the 30 the dashboard lists are read from GitLab one at a time, once each. These figures are from the Lens that was open to see them, not an organisation-wide DORA report.

While the dashboard is open, the cluster is followed live, and GitLab is checked as often as there is something to see. While pipelines are unfinished, or a service is on its way through Flux or rolling out, it checks every 15 seconds (**live** in the header). Otherwise it checks once a minute whether a new commit has landed, and refreshes everything at the project's check interval. If GitLab's rate limit is reached, it waits for the check interval before trying again. The refresh button checks right away.

## Security and privacy

- GitLabOps never sees, stores or sends a GitLab token. It runs your own `glab`, which signs in with what `glab auth login` saved. To sign out, or to switch account or host, use `glab auth logout` and `glab auth login`.
- What GitLabOps keeps on this computer is the list of watched projects per cluster (host, project, branch or release filter, check interval, notifications), the DORA deploys it has seen, and the pipelines tabs you opened. No tokens.
- It changes nothing in GitLab unless you click **Play** or **Re-run failed jobs** and confirm. It never retries either on its own. It never changes anything in your clusters: it only reads Deployments, StatefulSets, DaemonSets, Pods, ReplicaSets, and Flux and Argo CD resources.
- Ask AI can watch, change or stop watching a project from the dashboard's own Ask AI terminal, but only on gitlab.com or a GitLab host the cluster already watches. Ask AI cannot play or re-run jobs.
- Links open in your browser only when they are `https` pages on the watched host. Job logs are shown as plain text.

## Known limitations

- glab must be installed and on the `PATH` Lens starts with, and signed in to each host you watch.
- On Windows, glab is run only when Lens runs commands in cmd.exe (see [Requirements](#requirements)).
- Only the newest 100 jobs of a pipeline, the newest 100 deployments of a project, and the newest 50 merged merge requests of a drift are read.
- DORA counts only what this Lens saw while the project was followed (its dashboard or the DORA tab open, or its cluster the one the status bar shows), and what Argo CD's history and the cluster's ReplicaSets still keep, over the last 90 days at most; it is not an organisation-wide report. Flux keeps no such history, so for Flux only what this Lens saw counts.
- When the same project is watched on more than one cluster, **Environments** compares only the clusters Lens is already connected to. Opening a dashboard does not connect the others; they show as *not connected* until you connect them in Lens.

## Ask AI

From any Ask AI conversation you can ask how this cluster stands and which projects are watched, what the latest pipelines of a watched project are, and to open this cluster's GitLabOps dashboard or its GitLabOps settings.

On the GitLabOps dashboard, open **Ask AI** at the bottom to watch a project, change what it follows, or stop watching it. Say "watch group/app on main" instead of filling in the form.

## Changelog

What changed in each version is in [CHANGELOG.md](./CHANGELOG.md).
