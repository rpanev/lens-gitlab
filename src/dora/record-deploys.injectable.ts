import { getInjectable2 } from "@k8slens/injectable";
import { comparer, computed, reaction } from "mobx";
import { watchOnClusterInjectable } from "../dashboard/watch-on-cluster.injectable";
import { hostOf, watchOfKey } from "../watched-repositories/watched-repository";
import { deployedCommitsInjectable } from "./deployed-commits.injectable";
import { commitsToReadOf, deploysOfWatch, withOlderVersions } from "./deploys-of-watch";
import { doraStoreInjectable } from "./dora-store.injectable";
import type { DoraDeploy } from "./dora";

/**
 * Remembers the deploys of one watch on one cluster for as long as something follows it (the dashboard,
 * the DORA tab, the status bar), not only while the DORA tab is open.
 */
export const recordDeploysInjectable = getInjectable2({
  id: "lens-gitlab-record-deploys",

  instantiate: (di) => {
    const watchOnCluster = di.inject(watchOnClusterInjectable);
    const doraStoreOf = di.inject(doraStoreInjectable);
    const deployedCommits = di.inject(deployedCommitsInjectable)();

    const open = (clusterId: string, watchKey: string) => {
      const watchState = watchOnCluster(clusterId, watchKey);
      const watch = watchOfKey(watchKey);
      const store = doraStoreOf(clusterId);
      let followers = 0;
      let stop: (() => void) | undefined;

      const host = hostOf(watch);
      const replicaSets = () => (watchState.cluster.status === "loaded" ? (watchState.cluster.images.replicaSets ?? []) : []);

      /**
       * The watch's versions with the older commits its deploys name, once read: a bot's commit names the
       * one it rolls out, which may be another bot's commit, so those are looked for again.
       */
      const versions = computed(() => {
        const { activity, summary } = watchState;

        if (activity.status !== "loaded" || !summary) return undefined;

        let all = activity.versions;

        for (let round = 0; round < 3; round++) {
          const older = commitsToReadOf(watch, all, summary.services, summary.syncs, replicaSets()).flatMap((sha) => {
            const version = deployedCommits.versionOf(host, watch.repository, sha);

            return version ? [version] : [];
          });

          all = withOlderVersions(all, older);
        }

        return all;
      });

      const toRead = computed(
        () => {
          const all = versions.get();
          const { summary } = watchState;

          return all && summary ? commitsToReadOf(watch, all, summary.services, summary.syncs, replicaSets()) : [];
        },
        { equals: comparer.structural },
      );

      const incoming = computed(
        (): readonly DoraDeploy[] => {
          const { activity, summary } = watchState;
          const all = versions.get();

          if (activity.status !== "loaded" || !summary || !all) return [];

          return deploysOfWatch(watch, all, activity.recent, summary.services, summary.syncs, replicaSets());
        },
        { equals: comparer.structural },
      );

      return {
        /** Starts recording; the function it returns stops. */
        follow: () => {
          if (followers++ === 0) {
            const stopRecording = reaction(
              () => incoming.get(),
              (deploys) => {
                if (deploys.length > 0) void store.record(deploys);
              },
              { fireImmediately: true },
            );
            const stopReading = reaction(
              () => toRead.get(),
              (shas) => deployedCommits.ask(host, watch.repository, shas),
              { fireImmediately: true },
            );

            stop = () => {
              stopRecording();
              stopReading();
            };
          }

          return () => {
            if (--followers > 0) return;

            stop?.();
            stop = undefined;
          };
        },
      };
    };

    const byClusterWatch = new Map<string, ReturnType<typeof open>>();

    return (clusterId: string, watchKey: string) => {
      const key = `${clusterId}\n${watchKey}`;
      const kept = byClusterWatch.get(key);

      if (kept) return kept;

      const created = open(clusterId, watchKey);

      byClusterWatch.set(key, created);

      return created;
    };
  },
});
