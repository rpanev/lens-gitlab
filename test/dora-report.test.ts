import { describe, expect, it } from "vitest";
import { argoDeployedOf } from "../src/deployments/argo-kinds";
import type { GitOpsSync } from "../src/deployments/gitops-syncs";
import { commitsToReadOf, deploysOfWatch, withOlderVersions } from "../src/dora/deploys-of-watch";
import { deployOf, type DoraDeploy, leadStagesOf, leadTimeOf, pipelineRanOnOf } from "../src/dora/dora";
import { doraReportOf } from "../src/dora/dora-report";
import type { Version } from "../src/pipelines/version";
import type { WatchedRepository } from "../src/watched-repositories/watched-repository";

const deploy = (overrides: Partial<DoraDeploy> & Pick<DoraDeploy, "target" | "versionId" | "committedAt">): DoraDeploy =>
  deployOf({ repository: "group/app", via: "argo", versionLabel: overrides.versionId, failed: false, ...overrides });

const sha = (start: string) => start.padEnd(40, "0");
const dayMs = 24 * 60 * 60 * 1000;
const now = Date.parse("2026-12-18T12:00:00Z");
const daysAgo = (days: number, minutes = 0) => new Date(now - days * dayMs + minutes * 60_000).toISOString();

describe("lead stages", () => {
  it("count CI up to the apply when the pipeline ran on after the deploy, so the stages add up to the lead time", () => {
    // As on the demo cluster: Argo CD applied at 10:53, the pipeline finished at 10:56.
    const late = deploy({
      target: "core-app",
      versionId: "a0f24da",
      committedAt: "2026-12-17T10:37:01.000+00:00",
      ciFinishedAt: "2026-12-17T10:56:55Z",
      appliedAt: "2026-12-17T10:53:04Z",
      runningAt: "2026-12-17T10:53:19Z",
    });
    const stages = leadStagesOf(late);

    expect(stages.map((stage) => stage.name)).toEqual(["CI", "Argo CD", "rollout"]);
    expect(stages.reduce((sum, stage) => sum + stage.ms, 0)).toBe(leadTimeOf(late));
    expect(stages.find((stage) => stage.name === "Argo CD")?.ms).toBe(0);
    expect(pipelineRanOnOf(late)).toBe((3 * 60 + 51) * 1000);
  });

  it("do not run the apply past the running time", () => {
    const stages = leadStagesOf(
      deploy({
        target: "core-app",
        versionId: "b",
        committedAt: "2026-12-17T10:00:00Z",
        ciFinishedAt: "2026-12-17T10:10:00Z",
        appliedAt: "2026-12-17T10:20:00Z",
        runningAt: "2026-12-17T10:15:00Z",
      }),
    );

    expect(stages.reduce((sum, stage) => sum + stage.ms, 0)).toBe(15 * 60_000);
  });
});

describe("doraReportOf", () => {
  const deploys = [
    // The period before: one deploy a day for two days, each an hour from commit to running.
    deploy({ target: "web", versionId: "p1", committedAt: daysAgo(12), runningAt: daysAgo(12, 60) }),
    deploy({ target: "web", versionId: "p2", committedAt: daysAgo(11), runningAt: daysAgo(11, 60) }),
    // This week: four deploys of twenty minutes, one of them failed.
    deploy({ target: "web", versionId: "c1", committedAt: daysAgo(3), runningAt: daysAgo(3, 20) }),
    deploy({ target: "web", versionId: "c2", committedAt: daysAgo(2), runningAt: daysAgo(2, 20) }),
    deploy({
      target: "web",
      versionId: "c3",
      committedAt: daysAgo(1),
      runningAt: daysAgo(1, 20),
      failed: true,
      failure: "rollout",
    }),
    deploy({ target: "web", versionId: "c4", committedAt: daysAgo(1, 60), runningAt: daysAgo(1, 80) }),
  ];

  it("gives this period's figures beside the period before, with their DORA level", () => {
    const report = doraReportOf(deploys, now, 7);

    expect(report.leadTime).toEqual({ value: 20 * 60_000, previous: 60 * 60_000, level: "elite" });
    expect(report.frequency.total).toBe(4);
    expect(report.frequency.value).toBeCloseTo(4 / 7);
    expect(report.frequency.previous).toBeCloseTo(2 / 7);
    expect(report.frequency.level).toBe("high");
    expect(report.changeFailure).toMatchObject({ failed: 1, total: 4, value: 0.25, previous: 0, level: "low" });
    expect(report.recovery.value).toBe(60 * 60_000);
    expect(report.recovery.level).toBe("high");
    expect(report.since).toBe(Date.parse(daysAgo(12, 60)));
  });

  it("lists the period's deploys newest first, and buckets them a day a bar", () => {
    const report = doraReportOf(deploys, now, 7);

    expect(report.rows.map((row) => row.deploy.versionId)).toEqual(["c4", "c3", "c2", "c1"]);
    expect(report.buckets).toHaveLength(7);
    expect(report.buckets.reduce((sum, bucket) => sum + bucket.good + bucket.failed, 0)).toBe(4);
    expect(report.buckets.reduce((sum, bucket) => sum + bucket.failed, 0)).toBe(1);
  });

  it("buckets ninety days a week a bar and sees the whole period", () => {
    const report = doraReportOf(deploys, now, 90);

    expect(report.buckets).toHaveLength(13);
    expect(report.buckets.every((bucket) => bucket.days === 7)).toBe(true);
    expect(report.frequency.total).toBe(6);
    expect(report.leadTime.previous).toBeUndefined();
  });
});

describe("Argo CD's history", () => {
  it("names each commit once, at the first time it was deployed", () => {
    expect(
      argoDeployedOf({
        history: [
          { revision: sha("aaa"), deployedAt: "2026-12-01T10:00:00Z", deployStartedAt: "2026-12-01T09:59:00Z" },
          { revision: sha("bbb"), deployedAt: "2026-12-02T10:00:00Z" },
          { revision: sha("bbb"), deployedAt: "2026-12-03T10:00:00Z" },
          { revision: "HEAD", deployedAt: "2026-12-04T10:00:00Z" },
          { revisions: [sha("ccc")], deployedAt: "2026-12-05T10:00:00Z" },
        ],
      }),
    ).toEqual([
      { commit: sha("aaa"), startedAt: "2026-12-01T09:59:00Z", deployedAt: "2026-12-01T10:00:00Z" },
      { commit: sha("bbb"), startedAt: undefined, deployedAt: "2026-12-02T10:00:00Z" },
      { commit: sha("ccc"), startedAt: undefined, deployedAt: "2026-12-05T10:00:00Z" },
    ]);
  });

  it("fills in deploys made while Lens was closed", () => {
    const version = (id: string, at: string): Version => ({ id: sha(id), label: id, title: id, at, url: "" });
    const versions = [version("ccc", "2026-12-10T09:00:00Z"), version("bbb", "2026-12-05T09:00:00Z"), version("aaa", "2026-12-01T09:00:00Z")];
    const sync = {
      resource: {
        kind: "Application",
        namespace: "argocd",
        name: "app",
        state: "ready",
        appliedAt: "2026-12-10T09:30:00Z",
        deployed: [
          { commit: sha("aaa"), deployedAt: "2026-12-01T09:20:00Z" },
          { commit: sha("bbb"), deployedAt: "2026-12-05T09:40:00Z" },
          { commit: sha("ccc"), deployedAt: "2026-12-10T09:30:00Z" },
        ],
      },
      source: { namespace: "argocd", name: "app" },
      applied: { id: sha("ccc"), label: "ccc", at: "2026-12-10T09:00:00Z", behind: 0, url: "" },
    } as unknown as GitOpsSync;

    const deploys = deploysOfWatch({ repository: "group/app" } as WatchedRepository, versions, [], [], [sync], []);

    expect(deploys.map((each) => [each.versionLabel, each.appliedAt, each.approximate ?? false])).toEqual([
      ["ccc", "2026-12-10T09:30:00Z", false],
      ["aaa", "2026-12-01T09:20:00Z", true],
      ["bbb", "2026-12-05T09:40:00Z", true],
    ]);
  });

  it("runs the commit a bot's commit names, and asks GitLab for the commits it does not know", () => {
    const version = (id: string, title: string, at: string): Version => ({ id: sha(id), label: id.slice(0, 7), title, at, url: "" });
    const bump = version("0d88655", "chore(demo): roll core-app pods a0f24da2", "2026-12-17T10:50:00Z");
    const built = version("a0f24da2", "Merge branch 'dev' into 'demo'", "2026-12-17T10:37:00Z");
    const oldBump = version("83624fb", "chore(demo): roll core-app pods 5c3a1e9f", "2026-11-24T10:20:00Z");
    const oldBuilt = version("5c3a1e9f", "Merge branch 'dev' into 'demo'", "2026-11-24T10:00:00Z");
    const sync = {
      resource: {
        kind: "Application",
        namespace: "argocd",
        name: "core-app",
        state: "ready",
        appliedAt: "2026-12-17T10:53:04Z",
        deployed: [
          { commit: sha("83624fb"), deployedAt: "2026-11-24T10:27:49Z" },
          { commit: sha("0d88655"), deployedAt: "2026-12-17T10:53:04Z" },
        ],
      },
      source: { namespace: "argocd", name: "core-app" },
      applied: { id: sha("a0f24da2"), label: "a0f24da", at: built.at, behind: 1, url: "" },
    } as unknown as GitOpsSync;
    const watch = { repository: "acme/core-app" } as WatchedRepository;

    // Only the two newest commits are listed: the older bump is read first, then the commit it names.
    expect(commitsToReadOf(watch, [bump, built], [], [sync], [])).toEqual([sha("83624fb")]);
    expect(commitsToReadOf(watch, withOlderVersions([bump, built], [oldBump]), [], [sync], [])).toEqual(["5c3a1e9f"]);

    const all = withOlderVersions([bump, built], [oldBump, oldBuilt]);

    expect(commitsToReadOf(watch, all, [], [sync], [])).toEqual([]);
    expect(
      deploysOfWatch(watch, all, [], [], [sync], []).map((each) => [each.versionLabel, each.committedAt, each.appliedAt]),
    ).toEqual([
      ["a0f24da", built.at, "2026-12-17T10:53:04Z"],
      ["5c3a1e9", oldBuilt.at, "2026-11-24T10:27:49Z"],
    ]);
  });
});
