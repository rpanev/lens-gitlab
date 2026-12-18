import { getInjectable2 } from "@k8slens/injectable";
import { action, computed, observable } from "mobx";
import { watchKeyOf } from "../watched-repositories/watched-repository";
import { watchedRepositoriesStoreInjectable } from "../watched-repositories/watched-repositories-store.injectable";
import { type DashboardHealth, watchHealthInjectable } from "./dashboard-health.injectable";

/** What needs a look first, when the user has not chosen a project. */
const urgency: Record<DashboardHealth["state"], number> = {
  failing: 0,
  unreachable: 1,
  deploying: 2,
  behind: 3,
  checking: 4,
  "up-to-date": 5,
  "nothing-deployed": 6,
};

/**
 * The project the dashboard of a cluster shows in full. Until the user picks one, the one that most needs
 * a look: failing, then unreachable, deploying, behind; the first watched when all stand alike.
 */
export const selectedProjectInjectable = getInjectable2({
  id: "lens-gitlab-selected-project",

  instantiate: (di) => {
    const storeOf = di.inject(watchedRepositoriesStoreInjectable);
    const watchHealth = di.inject(watchHealthInjectable);

    const open = (clusterId: string) => {
      const chosen = observable.box<string | undefined>(undefined);

      const selected = computed(() => {
        const keys = (storeOf(clusterId).all ?? []).map(watchKeyOf);
        const choice = chosen.get();

        if (choice && keys.includes(choice)) return choice;

        // The first watched stands in until everything is read, so the choice does not jump while checking.
        const ranked = keys.map((key) => ({ key, rank: urgency[watchHealth(clusterId, key).get().state] }));

        if (ranked.some((each) => each.rank === urgency.checking)) return keys[0];

        return [...ranked].sort((left, right) => left.rank - right.rank)[0]?.key;
      });

      return {
        get key() {
          return selected.get();
        },
        choose: action((watchKey: string) => chosen.set(watchKey)),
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
