import { getInjectable2 } from "@k8slens/injectable";
import { comparer, computed, reaction } from "mobx";
import { watchOnClusterInjectable } from "../dashboard/watch-on-cluster.injectable";
import { watchOfKey } from "../watched-repositories/watched-repository";
import { deploysOfWatch } from "./deploys-of-watch";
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

    const open = (clusterId: string, watchKey: string) => {
      const watchState = watchOnCluster(clusterId, watchKey);
      const watch = watchOfKey(watchKey);
      const store = doraStoreOf(clusterId);
      let followers = 0;
      let stop: (() => void) | undefined;

      const incoming = computed(
        (): readonly DoraDeploy[] => {
          const { activity, cluster, summary } = watchState;

          if (activity.status !== "loaded" || !summary) return [];

          return deploysOfWatch(
            watch,
            activity.versions,
            activity.recent,
            summary.services,
            summary.syncs,
            cluster.status === "loaded" ? (cluster.images.replicaSets ?? []) : [],
          );
        },
        { equals: comparer.structural },
      );

      return {
        /** Starts recording; the function it returns stops. */
        follow: () => {
          if (followers++ === 0)
            stop = reaction(
              () => incoming.get(),
              (deploys) => {
                if (deploys.length > 0) void store.record(deploys);
              },
              { fireImmediately: true },
            );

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
