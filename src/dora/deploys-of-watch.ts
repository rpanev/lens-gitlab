import { imageIsOfCommit, imageIsOfRelease } from "../deployments/cluster-images";
import type { DeployedCommit, ReplicaRollout } from "../deployments/cluster-images";
import type { GitOpsSync } from "../deployments/gitops-syncs";
import type { Service } from "../deployments/services";
import { isImageBump, shasNamedIn, type Version, type VersionRuns } from "../pipelines/version";
import { isReleasesWatch, type WatchedRepository } from "../watched-repositories/watched-repository";
import { ciFinishedAtOf, deployOf, type DoraDeploy, type DoraVia } from "./dora";

const viaOf = (kind?: string): DoraVia | undefined =>
  kind === "Application" ? "argo" : kind === "Kustomization" || kind === "HelmRelease" ? "flux" : undefined;

const latestTime = (times: readonly (string | undefined)[]) => times.flatMap((time) => (time ? [time] : [])).sort().at(-1);


const knownVersionOf = (versions: readonly Version[]) => (sha: string) =>
  versions.find((version) => version.id.toLowerCase().startsWith(sha.toLowerCase()));

/** The words of an image's tag that may be a commit id, as imageIsOfCommit reads them: "app:demo-a0f24da2". */
const commitWordsOf = (image: string) => {
  const lastSegment = image.split("@")[0].split("/").at(-1) ?? "";
  const tag = lastSegment.includes(":") ? lastSegment.slice(lastSegment.indexOf(":") + 1) : "";

  return tag.split(/[^0-9a-f]+/i).filter((word) => word.length >= 7 && word.length <= 40 && /\d/.test(word));
};

/** The versions, newest first, with the older commits read for the deploys added. */
export const withOlderVersions = (versions: readonly Version[], older: readonly Version[]) =>
  [...versions, ...older.filter((version) => !versions.some((each) => each.id === version.id))].sort(
    (left, right) => Date.parse(right.at) - Date.parse(left.at),
  );

/**
 * Commits a deploy of this watch names that are not among its versions, to be read from GitLab: the
 * revisions in Argo CD's history, the commit a bot's commit names, and the image tag of a ReplicaSet
 * of one of its Deployments.
 */
export const commitsToReadOf = (
  watch: WatchedRepository,
  versions: readonly Version[],
  services: readonly Service[],
  syncs: readonly GitOpsSync[],
  replicaSets: readonly ReplicaRollout[],
): string[] => {
  if (isReleasesWatch(watch)) return [];

  const known = knownVersionOf(versions);
  const deployed = [
    ...services.flatMap((service) => service.deployer?.deployed ?? []),
    ...syncs.flatMap((sync) => sync.resource.deployed ?? []),
  ].map((entry) => entry.commit);
  // A bot's commit names the build, or another bot's commit that names it: two steps are followed here,
  // one each time the commits named are read.
  const namedBy = (sha: string) => {
    const version = known(sha);

    return version && isImageBump(version) ? shasNamedIn(version.title) : [];
  };
  const named = deployed.flatMap(namedBy);
  const namedTwice = named.flatMap(namedBy);
  const deployments = services.flatMap((service) => service.workloads.filter((workload) => workload.kind === "Deployment"));
  const rolledOut = replicaSets
    .filter((set) => deployments.some((each) => each.namespace === set.namespace && each.name === set.ownerName))
    .flatMap((set) => set.images.flatMap(commitWordsOf));

  return [...new Set([...deployed, ...named, ...namedTwice, ...rolledOut])].filter((sha) => !known(sha));
};

const sameImages = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((image) => right.includes(image));

/** Deploys Flux or Argo CD made of one project, including ReplicaSets of versions no longer running. */
export const deploysOfWatch = (
  watch: WatchedRepository,
  versions: readonly Version[],
  recent: readonly VersionRuns[],
  services: readonly Service[],
  syncs: readonly GitOpsSync[],
  replicaSets: readonly ReplicaRollout[],
): DoraDeploy[] => {
  const releases = isReleasesWatch(watch);
  const matches = (image: string, version: Version) =>
    releases ? imageIsOfRelease(image, version.id) : imageIsOfCommit(image, version.id);
  const versionOf = (id?: string) => versions.find((version) => version.id === id);

  /**
   * The version a deployed commit runs. Argo CD often deploys a commit a bot made to set the image tag:
   * when its title names a commit ("roll core-app pods a0f24da2"), that is what runs; when it says CI
   * skipped it, what runs is the newest commit before it that CI did not skip.
   */
  const builtVersionOf = (id: string, depth = 0): Version | undefined => {
    const from = versions.findIndex((version) => version.id === id);
    const deployed = versions[from];

    if (releases || !deployed || depth > 3) return undefined;
    if (!isImageBump(deployed)) return deployed;

    const named = shasNamedIn(deployed.title);

    // A bot's commit may name another bot's commit, which names the build in turn.
    if (named.length > 0) {
      const next = named.map(knownVersionOf(versions)).find((version) => version !== undefined);

      return next && next.id !== id ? builtVersionOf(next.id, depth + 1) : undefined;
    }

    return versions.slice(from).find((version) => !isImageBump(version));
  };

  const ciOf = (id: string) => ciFinishedAtOf(recent.find((row) => row.version.id === id)?.runs ?? []);
  const deploys: DoraDeploy[] = [];
  const seen = new Set<string>();

  const add = (deploy: DoraDeploy) => {
    if (seen.has(deploy.id)) return;

    seen.add(deploy.id);
    deploys.push(deploy);
  };

  // A ReplicaSet already counted as a deploy from Argo CD's history: "<namespace>/<Deployment>\n<commit>".
  const rolloutsCounted = new Set<string>();

  /**
   * Earlier deploys Argo CD's history keeps, so a deploy made while Lens was closed still counts. It ran
   * from when the Deployment's ReplicaSet of it was created, if the cluster still keeps that, else from
   * when Argo CD finished the sync; either is approximate.
   */
  const addDeployed = (
    target: string,
    via: DoraVia,
    deployed: readonly DeployedCommit[] | undefined,
    skip: readonly (string | undefined)[],
    owned: readonly { readonly namespace: string; readonly name: string }[],
  ) => {
    for (const entry of deployed ?? []) {
      const version = builtVersionOf(entry.commit);

      if (!version || skip.includes(version.id)) continue;

      const rollout = replicaSets
        .filter(
          (set) =>
            owned.some((each) => each.namespace === set.namespace && each.name === set.ownerName) &&
            set.images.some((image) => matches(image, version)),
        )
        .map((set) => set.createdAt)
        .sort()[0];

      for (const each of owned) rolloutsCounted.add(`${each.namespace}/${each.name}\n${version.id}`);

      add(
        deployOf({
          repository: watch.repository,
          target,
          via,
          versionId: version.id,
          versionLabel: version.label,
          versionTitle: version.title,
          committedAt: version.at,
          ciFinishedAt: ciOf(version.id),
          appliedAt: entry.deployedAt,
          runningAt: rollout && rollout >= (entry.startedAt ?? "") ? rollout : entry.deployedAt,
          approximate: true,
          failed: false,
        }),
      );
    }
  };

  for (const service of services) {
    const via = viaOf(service.deployer?.kind);
    const running = service.running;
    const version = versionOf(running?.id);

    if (!via || !running || !version) continue;

    const stalled = service.workloads.some((workload) => workload.stalled);
    const rolledOut = service.workloads.length > 0 && service.workloads.every((workload) => workload.rolledOut);
    const settledAt = latestTime(service.workloads.map((workload) => workload.settledAt));
    const startedAt = latestTime(service.workloads.map((workload) => workload.rolloutStartedAt));
    const applyFailed =
      service.deployer?.state === "failed" &&
      (!service.deployer.attemptedCommit || service.deployer.attemptedCommit === version.id);

    add(
      deployOf({
        repository: watch.repository,
        target: service.name,
        via,
        versionId: version.id,
        versionLabel: version.label,
        versionTitle: version.title,
        committedAt: version.at,
        ciFinishedAt: ciOf(version.id),
        appliedAt: service.deployer?.appliedAt,
        runningAt: rolledOut ? (settledAt ?? startedAt) : undefined,
        approximate: rolledOut && !settledAt && !!startedAt,
        failed: stalled || applyFailed,
        failure: stalled ? "rollout" : applyFailed ? "apply" : undefined,
      }),
    );

    const attempted = versionOf(service.deployer?.attemptedCommit);

    if (service.deployer?.state === "failed" && attempted && attempted.id !== version.id) {
      add(
        deployOf({
          repository: watch.repository,
          target: service.name,
          via,
          versionId: attempted.id,
          versionLabel: attempted.label,
          versionTitle: attempted.title,
          committedAt: attempted.at,
          ciFinishedAt: ciOf(attempted.id),
          failed: true,
          failure: "apply",
        }),
      );
    }

    addDeployed(
      service.name,
      via,
      service.deployer?.deployed,
      [version.id],
      service.workloads.filter((workload) => workload.kind === "Deployment"),
    );
  }

  const covered = new Set(
    services.flatMap((service) =>
      service.deployer ? [`${service.deployer.kind}/${service.deployer.namespace}/${service.deployer.name}`] : [],
    ),
  );

  for (const sync of syncs) {
    const via = viaOf(sync.resource.kind);
    const applied = sync.applied?.id;
    const version = releases ? versionOf(applied) : applied ? builtVersionOf(applied) : undefined;
    const key = `${sync.resource.kind}/${sync.resource.namespace}/${sync.resource.name}`;

    if (!via || !version || covered.has(key)) continue;

    const failed = sync.resource.state === "failed" || sync.pending?.stage === "failed";

    add(
      deployOf({
        repository: watch.repository,
        target: `${sync.resource.kind} ${sync.resource.name}`,
        via,
        versionId: version.id,
        versionLabel: version.label,
        versionTitle: version.title,
        committedAt: version.at,
        ciFinishedAt: ciOf(version.id),
        appliedAt: sync.resource.appliedAt,
        runningAt: sync.resource.state === "ready" ? sync.resource.appliedAt : undefined,
        failed,
        failure: failed ? "apply" : undefined,
      }),
    );

    addDeployed(`${sync.resource.kind} ${sync.resource.name}`, via, sync.resource.deployed, [version.id], []);
  }

  const workloads = services.flatMap((service) => service.workloads);

  for (const set of replicaSets) {
    const version = versions.find((each) => set.images.some((image) => matches(image, each)));
    const workload = workloads.find(
      (each) => each.kind === "Deployment" && each.namespace === set.namespace && each.name === set.ownerName,
    );
    const via = viaOf(workload?.owner?.kind);

    if (!version || !via || (workload && sameImages(workload.images, set.images))) continue;
    if (rolloutsCounted.has(`${set.namespace}/${set.ownerName}\n${version.id}`)) continue;

    add(
      deployOf({
        repository: watch.repository,
        target: set.ownerName,
        via,
        versionId: version.id,
        versionLabel: version.label,
        versionTitle: version.title,
        committedAt: version.at,
        ciFinishedAt: ciOf(version.id),
        runningAt: set.createdAt,
        approximate: true,
        failed: false,
      }),
    );
  }

  return deploys;
};
