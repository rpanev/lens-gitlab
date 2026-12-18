import { observable, runInAction } from "mobx";
import { describe, expect, it, vi } from "vitest";
import { watchOnClusterInjectable } from "../src/dashboard/watch-on-cluster.injectable";
import { doraStoreInjectable } from "../src/dora/dora-store.injectable";
import { recordDeploysInjectable } from "../src/dora/record-deploys.injectable";
import { deployedCommitsInjectable } from "../src/dora/deployed-commits.injectable";
import { otherClustersToReadOf } from "../src/dashboard/promotion-panel";
import { watchKeyOf, type WatchedRepository } from "../src/watched-repositories/watched-repository";

// What a watch yields is decided here, so the test is about when it is recorded, not how deploys are derived.
vi.mock("../src/dora/deploys-of-watch", () => ({
  commitsToReadOf: () => [],
  withOlderVersions: (versions: readonly unknown[]) => versions,
  deploysOfWatch: (_watch: unknown, versions: readonly { id: string }[]) =>
    versions.map((version) => ({ id: `deploy-${version.id}` })),
}));

const watch: WatchedRepository = { repository: "o/r", branch: "main" } as WatchedRepository;
const watchKey = watchKeyOf(watch);

const setUp = () => {
  const versions = observable.box<readonly { id: string }[]>([{ id: "a" }]);
  const recorded: string[][] = [];
  const state = {
    get activity() {
      return { status: "loaded", versions: versions.get(), recent: [] };
    },
    cluster: { status: "loaded", images: { replicaSets: [] } },
    summary: { services: [], syncs: [] },
  };
  const di = {
    inject: (injectable: unknown) => {
      if (injectable === watchOnClusterInjectable) return () => state;
      if (injectable === deployedCommitsInjectable) return () => ({ versionOf: () => undefined, ask: () => undefined });
      if (injectable === doraStoreInjectable)
        return () => ({ record: async (deploys: { id: string }[]) => void recorded.push(deploys.map((each) => each.id)) });
      throw new Error("not faked");
    },
  };
  const recorderOf = (recordDeploysInjectable as any).instantiate(di);

  return { recorder: recorderOf("cluster-1", watchKey), versions, recorded };
};

describe("AUD-015: DORA deploys are recorded while a watch is followed, not only while the DORA tab is open", () => {
  it("records when following starts and whenever the deploys change", () => {
    const { recorder, versions, recorded } = setUp();
    const stop = recorder.follow();

    expect(recorded).toEqual([["deploy-a"]]);

    runInAction(() => versions.set([{ id: "a" }, { id: "b" }]));
    expect(recorded).toEqual([["deploy-a"], ["deploy-a", "deploy-b"]]);

    // The same deploys again record nothing.
    runInAction(() => versions.set([{ id: "a" }, { id: "b" }]));
    expect(recorded).toHaveLength(2);

    stop();
  });

  it("is shared by its followers and stops with the last of them", () => {
    const { recorder, versions, recorded } = setUp();
    const stopDashboard = recorder.follow();
    const stopStatusBar = recorder.follow();

    expect(recorded).toHaveLength(1);

    stopDashboard();
    runInAction(() => versions.set([{ id: "b" }]));
    expect(recorded).toEqual([["deploy-a"], ["deploy-b"]]);

    stopStatusBar();
    runInAction(() => versions.set([{ id: "c" }]));
    expect(recorded).toHaveLength(2);
  });

  it("records nothing while there are no deploys", () => {
    const { recorder, versions, recorded } = setUp();

    runInAction(() => versions.set([]));
    const stop = recorder.follow();

    expect(recorded).toEqual([]);
    stop();
  });
});

describe("AUD-016: Environments reads only other clusters Lens is already connected to", () => {
  const production = { repository: "o/r", branch: "master" } as WatchedRepository;

  it("follows connected clusters and leaves the others alone", () => {
    const read = otherClustersToReadOf(
      "current",
      watchKey,
      [
        { id: "current", connected: true },
        { id: "stage", connected: true },
        { id: "dev", connected: false },
      ],
      [
        { id: "prod", connected: false, watch: production },
        { id: "prod-eu", connected: true, watch: production },
      ],
    );

    expect(read).toEqual([
      { id: "stage", key: watchKey },
      { id: "prod-eu", key: watchKeyOf(production) },
    ]);
  });

  it("never lists the cluster of the dashboard itself, which it reads anyway", () => {
    expect(otherClustersToReadOf("current", watchKey, [{ id: "current", connected: false }], [])).toEqual([]);
  });
});

describe("AUD-015: following a watch starts and stops its DORA recording", () => {
  it("records for as long as followWatch follows", async () => {
    const { followWatchInjectable } = await import("../src/notifications/follow-watch.injectable");
    const { watchNotifierInjectable } = await import("../src/notifications/watch-notifier.injectable");
    const calls: string[] = [];
    const follower = (name: string) => () => ({
      watch: () => (calls.push(`${name} start`), () => calls.push(`${name} stop`)),
      follow: () => (calls.push(`${name} start`), () => calls.push(`${name} stop`)),
    });
    const di = {
      inject: (injectable: unknown) => {
        if (injectable === watchOnClusterInjectable) return follower("reading");
        if (injectable === watchNotifierInjectable) return follower("notifier");
        if (injectable === recordDeploysInjectable) return follower("recorder");
        throw new Error("not faked");
      },
    };
    const followWatch = (followWatchInjectable as any).instantiate(di)();
    const stop = followWatch("cluster-1", watchKey);

    expect(calls).toContain("recorder start");

    stop();
    expect(calls).toContain("recorder stop");
    // Recording stops before the reading it records from.
    expect(calls.indexOf("recorder stop")).toBeLessThan(calls.indexOf("reading stop"));
  });
});
