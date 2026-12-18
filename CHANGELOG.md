# Changelog

What changed in each version of this extension, newest first.

From 0.3.0, a version's notes are grouped the way [Keep a Changelog](https://keepachangelog.com/en/2.0.0/) describes. Older versions stay as they were published.

## 0.4.0

### Added

- **DORA** looks over 7, 30 or 90 days, and over all watched projects together or one of them. Each metric shows its DORA level (Elite, High, Medium, Low) and how it moved from the period before.
- **DORA** charts the deploys of the period a day (a week over 90 days), the failed ones in red, and lists every deploy with its lead time as a bar split into CI, Flux or Argo CD, and rollout, beside the median of each stage.
- **Dashboard** shows one project at a time. The cards at the top, one per watched project, say how each stands (Up to date, Behind, Deploying, Failing), how many services run the latest version, what runs, CI and the last merge; click one to show it below. Until one is chosen, the one that most needs a look is shown. Every watched project is still followed, and still notifies.
- **Dashboard** lists the services first, and its tables are as tall as their rows, with no empty space below them. The project's header links to it on GitLab.
- **DORA** fills in deploys made while Lens was closed from Argo CD's history of an Application, reading the older commits it names from GitLab once each.

### Fixed

- **Behind** is no longer said of services that run the latest build when the branch's newest commit is a bot's commit that only sets the image tag (`[skip ci]`, or "roll app pods <sha>"). Such a commit builds no image; the build it rolls out is the latest. CI failing is read from the latest build too.
- **DORA** stages add up to the lead time. A pipeline that ran on after the deploy (tests, a later stage) made CI look longer than the whole lead time and hid the Argo CD or Flux stage.
- **DORA** counts a deploy of a bot's commit that sets the image tag (`[skip ci]`, or one naming the commit it rolls out) for the commit that was built, and drops such deploys and duplicates an earlier version remembered.

## 0.3.2

### Fixed

- Lens 2026.11 no longer refuses to install the extension with *Declared range for "zod" (^3.25.76) is not compatible with Lens's 4.6.7*. The extension now declares the versions of zod and of the `@k8slens/*` packages that this Lens bundles.

### Security

- zod moves to 4.6.7, which fixes the memory exhaustion advisory for zod before 4.6.6.

### Compatibility

- 0.3.2 needs a Lens that bundles zod 4, such as Lens 2026.11. On an older Lens, stay on 0.3.1.

## 0.3.1

### Changed

- **DORA** remembers deploys whenever the project is followed (its dashboard, the DORA tab, or the status bar for the cluster in front), not only while the DORA tab is open.
- **Environments** no longer connects Lens to the other clusters that watch the same project. It compares only the clusters already connected, and shows the others as *not connected*.

### Fixed

- A pipeline waiting on a manual job, such as a manual deploy to production, no longer keeps its project checked every 15 seconds and marked **live** for as long as it waits. A failure of the newest commit beside such a pipeline now notifies.
- When GitLab needs you to act, such as after the GitLab CLI's sign-in expired, the banner and the status bar say so, rather than the state read before checking paused.
- A GitLab or network error is no longer mistaken for a rate limit, an expired sign-in or single sign-on because the project's name, a commit id or a pipeline id contains 401, 404, 429 or "saml".
- **DORA** no longer counts a newer commit as a rollback, or a deploy as rework, when the commits were made in different time zones.
- A GitLab call that never answers stops holding every later check of that project: after 60 seconds it counts as GitLab not answering, and checks go on.
- An update or what's-new notice of the GitLab CLI no longer makes a successful call count as failed.
- Clicking **Play** or **Re-run failed jobs** again while the first is still being confirmed or sent no longer sends it twice. Saving a watch twice in quick succession no longer adds it twice.
- Answers kept from GitLab are bounded, and a failed job's trace is no longer kept after it is shown, so a long-running Lens does not keep growing.

### Security

- The GitLab dashboard's Ask AI terminal can watch projects only on gitlab.com or on a GitLab host this cluster already watches. A first project on another host is added in the GitLabOps settings, so text the assistant reads cannot point the GitLab CLI at a server you did not choose.
- A tag pattern can no longer freeze Lens: tags are matched without a regular expression.
- Only a well-formed ETag from GitLab is sent back on the next request, and a GitLab host or API path that is not of the expected shape is refused before any command runs.
- More kinds of GitLab tokens are taken out of errors shown in Lens.
- On Windows, what goes into a GitLab CLI command (a branch, a path, an ETag) is quoted for cmd.exe, so characters such as `&`, `|` or `%` in it are passed to glab as they are rather than read by the shell. When Lens runs commands in a shell other than cmd.exe or a POSIX shell, GitLabOps runs nothing and says so.

## 0.3.0

### Added

- **DORA** is a tab in the main tab strip, opened from the **DORA** button on the dashboard. For one watched project over the last 7 days it shows the five software delivery metrics: change lead time, deployment frequency, failed deployment recovery time, change fail rate, and deployment rework rate. The latest deploy still shows how its lead time split across CI, Flux or Argo CD, and rollout.

### Security

- The Lens UI package lists its test helper as a production dependency. The extension never loads the Jest parts of it, and a stand-in takes its place, so `is-arrayish`, `fb-watchman` and `bser` are not installed.

## 0.2.0

- A service deployed by image digest, or tagged `latest`, is matched to its commit when the workload carries `org.opencontainers.image.revision`.
- A GitLab answer of 304, meaning nothing changed, no longer counts as the GitLab CLI failing. The last reading stays. An error status GitLab returns is reported as that error.
- **Environments**: one project across the clusters that watch it, in columns ordered dev, then stage, then prod, with the commit or release each one runs.
- GitLab's last successful deployment of an environment, beside the cluster of the same name. **production** also matches a cluster that follows `main`, `master` or `prod`. **Drift** opens the commits and merge requests between the two.
- **Play** on a manual job, after confirming, which starts that job on GitLab.
- **DORA** for a watched project, chosen from the menu: median lead time from commit to running, split into CI, Flux or Argo CD, and rollout, and the change failure rate of the week's deploys. Deploys are remembered on this Lens. A rollout that does not finish, a Flux or Argo CD apply that fails, a rollback, or a hotfix within a day counts as a failure.

## 0.1.0

- The extension is named **GitLabOps** in the navigator, the status bar, and the settings.
- A card at the top of a cluster's dashboard for each watched project: whether the latest merge request into its branch passed, and a link to the repository when that pipeline failed.
- The Ask AI terminal on the dashboard stays folded until it is opened.
- A **GitLab** item under every cluster, opening that cluster's dashboard of the latest commits or releases of each watched project, with the status of their pipelines and whether the cluster already runs them.
- A status bar item for the cluster you are looking at: **Up to date**, **Behind**, **Deploying**, **Failing** or **Unreachable**.
- Notifications when services go live, CI fails, something fails to apply, or GitLab or the cluster cannot be read.
- Per-cluster settings for watched projects, on gitlab.com or a GitLab you host yourself, following a branch or releases.
- A pipeline's jobs, with the end of a failed job's trace, and re-running its failed jobs after confirming.
- Ask AI can say how a cluster stands, list its watched projects, report a project's latest pipelines, and open the dashboard or the settings, from any conversation.
- The GitLab dashboard has its own Ask AI terminal, which can watch a project, change it, or stop watching it.
- A link GitLab returns is opened only when it is a page on the watched host. A sign-in token in a GitLab CLI error is not shown.
