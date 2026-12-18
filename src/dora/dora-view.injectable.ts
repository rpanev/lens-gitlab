import { getInjectable2 } from "@k8slens/injectable";
import { action, computed, observable } from "mobx";
import { watchedRepositoriesStoreInjectable } from "../watched-repositories/watched-repositories-store.injectable";
import { latestRunningOf, trustedDeploysOf, withHotfixes, withRollbacks } from "./dora";
import { doraStoreInjectable } from "./dora-store.injectable";
import { type DoraPeriod, doraReportOf } from "./dora-report";

/** Every watched project together. */
export const allProjects = "";

/** What the DORA tab of a cluster shows: the project and the period chosen, and the figures of them. */
export const doraViewInjectable = getInjectable2({
  id: "lens-gitlab-dora-view",

  instantiate: (di) => {
    const doraStoreOf = di.inject(doraStoreInjectable);
    const watchedOf = di.inject(watchedRepositoriesStoreInjectable);

    const open = (clusterId: string) => {
      const store = doraStoreOf(clusterId);
      const chosen = observable.box<string | undefined>(undefined);
      const period = observable.box<DoraPeriod>(7);

      // One option per watched project: two watches of the same project share its deploys.
      const projects = computed(() => {
        const seen = new Set<string>();

        return (watchedOf(clusterId).all ?? []).flatMap((watch) => {
          const key = watch.repository.toLowerCase();

          if (seen.has(key)) return [];

          seen.add(key);

          return [watch.repository];
        });
      });

      const project = computed(() => {
        const choice = chosen.get();

        if (choice === allProjects) return allProjects;

        const named = (name?: string) => projects.get().find((each) => each.toLowerCase() === name?.toLowerCase());

        // A project no longer watched falls back to all of them, or to the only one there is.
        return named(choice) ?? (projects.get().length === 1 ? projects.get()[0] : allProjects);
      });

      const deploys = computed(() => {
        const remembered = trustedDeploysOf(store.all ?? []);
        const watched = new Set(projects.get().map((each) => each.toLowerCase()));
        const selected = project.get();
        const shown = remembered.filter((deploy) =>
          selected === allProjects
            ? watched.has(deploy.repository.toLowerCase())
            : deploy.repository.toLowerCase() === selected.toLowerCase(),
        );

        return withHotfixes(withRollbacks(shown));
      });

      return {
        get loaded() {
          return store.all !== undefined;
        },
        get projects() {
          return projects.get();
        },
        get project() {
          return project.get();
        },
        get period() {
          return period.get();
        },
        get report() {
          return doraReportOf(deploys.get(), Date.now(), period.get());
        },
        get latest() {
          return latestRunningOf(deploys.get());
        },
        choose: action((name: string) => chosen.set(name)),
        choosePeriod: action((days: DoraPeriod) => period.set(days)),
      };
    };

    const byCluster = new Map<string, ReturnType<typeof open>>();

    return (clusterId: string) => {
      const kept = byCluster.get(clusterId);

      if (kept) return kept;

      const created = open(clusterId);

      byCluster.set(clusterId, created);

      return created;
    };
  },
});
