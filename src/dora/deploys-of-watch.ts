import { imageIsOfCommit, imageIsOfRelease } from "../deployments/cluster-images";
import type { ReplicaRollout } from "../deployments/cluster-images";
import type { GitOpsSync } from "../deployments/gitops-syncs";
import type { Service } from "../deployments/services";
import type { Version, VersionRuns } from "../pipelines/version";
import { isReleasesWatch, type WatchedRepository } from "../watched-repositories/watched-repository";
import { ciFinishedAtOf, deployOf, type DoraDeploy, type DoraVia } from "./dora";

const viaOf = (kind?: string): DoraVia | undefined =>
  kind === "Application" ? "argo" : kind === "Kustomization" || kind === "HelmRelease" ? "flux" : undefined;

const latestTime = (times: readonly (string | undefined)[]) => times.flatMap((time) => (time ? [time] : [])).sort().at(-1);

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
  const ciOf = (id: string) => ciFinishedAtOf(recent.find((row) => row.version.id === id)?.runs ?? []);
  const deploys: DoraDeploy[] = [];
  const seen = new Set<string>();

  const add = (deploy: DoraDeploy) => {
    if (seen.has(deploy.id)) return;

    seen.add(deploy.id);
    deploys.push(deploy);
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
  }

  const covered = new Set(
    services.flatMap((service) =>
      service.deployer ? [`${service.deployer.kind}/${service.deployer.namespace}/${service.deployer.name}`] : [],
    ),
  );

  for (const sync of syncs) {
    const via = viaOf(sync.resource.kind);
    const version = versionOf(sync.applied?.id);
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
  }

  const workloads = services.flatMap((service) => service.workloads);

  for (const set of replicaSets) {
    const version = versions.find((each) => set.images.some((image) => matches(image, each)));
    const workload = workloads.find(
      (each) => each.kind === "Deployment" && each.namespace === set.namespace && each.name === set.ownerName,
    );
    const via = viaOf(workload?.owner?.kind);

    if (!version || !via || (workload && sameImages(workload.images, set.images))) continue;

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
