import { Button, Div, Span } from "@k8slens/element-components";
import { KeyboardArrowDownIcon } from "@k8slens/icon";
import { type SelectOption, SingleSelect } from "@k8slens/input-components";
import { useInject } from "@k8slens/use-inject";
import { observer } from "mobx-react";
import { useState } from "react";
import {
  changeFailureOf,
  deploymentReworkOf,
  deploysPerDayOf,
  doraWeekMs,
  formatDuration,
  latestRunningOf,
  leadLineOf,
  leadTimeOf,
  medianLeadTimeOf,
  medianRestoreOf,
  withHotfixes,
  withRollbacks,
} from "../dora/dora";
import { doraStoreInjectable } from "../dora/dora-store.injectable";
import type { WatchedRepository } from "../watched-repositories/watched-repository";

const percent = (rate: number) => `${Math.round(rate * 100)}%`;

const Count = ({ value, label, color }: { value: string; label: string; color?: "success" | "critical" | "notice" | "primary" }) => (
  <Div $flex={{ direction: "horizontal", gap: "xs", verticalAlign: "center" }}>
    <Span $font={{ size: "l" }} $color={color}>
      {value}
    </Span>
    <Span $color="textMuted">{label}</Span>
  </Div>
);

/** One option per watched project. Two watches of the same project share its deploys. */
const repositoryOptionsOf = (watches: readonly WatchedRepository[]): SelectOption<string>[] => {
  const seen = new Set<string>();
  const options: SelectOption<string>[] = [];

  for (const watch of watches) {
    const key = watch.repository.toLowerCase();

    if (seen.has(key)) continue;

    seen.add(key);
    options.push({ id: watch.repository, label: watch.repository });
  }

  return options;
};

/** Lead time and change failure rate of one watched project, from deploys Flux or Argo CD made. */
export const DoraPanel = observer(({ clusterId, watches }: { clusterId: string; watches: readonly WatchedRepository[] }) => {
  // Deploys are recorded while the watch is followed (record-deploys.injectable.ts); this only shows them.
  const store = useInject(doraStoreInjectable)(clusterId);
  const remembered = store.all ?? [];
  const options = repositoryOptionsOf(watches);
  const [chosen, setChosen] = useState<string | undefined>();
  const [menuOpen, setMenuOpen] = useState(false);
  const chosenStillWatched = options.find((option) => option.id.toLowerCase() === chosen?.toLowerCase());
  const openedOn = latestRunningOf(remembered)?.repository;
  const openedStillWatched = options.find((option) => option.id.toLowerCase() === openedOn?.toLowerCase());
  const repository = chosenStillWatched?.id ?? openedStillWatched?.id ?? options[0]?.id;
  const selected = repository
    ? remembered.filter((deploy) => deploy.repository.toLowerCase() === repository.toLowerCase())
    : remembered;
  const deploys = withHotfixes(withRollbacks(selected));
  const now = Date.now();
  const median = medianLeadTimeOf(deploys, now);
  const failure = changeFailureOf(deploys, now);
  const latest = latestRunningOf(deploys);
  const line = latest && leadLineOf(latest);
  const lead = latest && leadTimeOf(latest);
  const counted = deploys.filter((deploy) => deploy.runningAt).length;

  const leadLabel = median === undefined ? "–" : formatDuration(median);
  const failureLabel = failure.rate === undefined ? "–" : percent(failure.rate);
  const perDay = deploysPerDayOf(failure.total);
  const frequencyLabel =
    perDay === undefined ? "–" : Number.isInteger(perDay) ? `${perDay}/day` : `${perDay.toFixed(1)}/day`;
  const restore = medianRestoreOf(deploys, now);
  const rework = deploymentReworkOf(deploys, now);
  const reworkLabel = rework.rate === undefined ? "–" : percent(rework.rate);
  const duration = (ms: number | undefined) => (ms === undefined ? "–" : formatDuration(ms));

  return (
    <Div $flex={{ direction: "vertical" }} $width="full" $height="full">
      <Div
        $flex={{ direction: "horizontal", gap: "xl", verticalAlign: "center", wrap: true }}
        $padding={{ horizontal: "xl", vertical: "m" }}
        $border={{ bottom: { width: "xxs", color: "grey60" } }}
      >
        <Count value={leadLabel} label="Change lead time" color={median === undefined ? undefined : "primary"} />
        <Count value={frequencyLabel} label="Deployment frequency" color={perDay === undefined ? undefined : "primary"} />
        <Count value={duration(restore)} label="Recovery time" color={restore === undefined ? undefined : "notice"} />
        <Count
          value={failureLabel}
          label="Change fail rate"
          color={failure.rate === undefined ? undefined : failure.failed > 0 ? "notice" : "success"}
        />
        <Count
          value={reworkLabel}
          label="Rework rate"
          color={rework.rate === undefined ? undefined : rework.rework > 0 ? "notice" : "success"}
        />
        <Div $flexChild />
        {repository && (
          <Div $anchor $onOutsideClick={() => setMenuOpen(false)}>
            <Button
              $onClick={() => setMenuOpen((open) => !open)}
              $tooltip="Choose the project"
              $interactive
              $border={{ color: "borderPrimary", width: "xxs", radius: "s" }}
              $padding={{ horizontal: "m", vertical: "xs" }}
              $flex={{ direction: "horizontal", gap: "s", verticalAlign: "center" }}
            >
              <Span>{repository}</Span>
              <KeyboardArrowDownIcon $size="s" />
            </Button>
            {menuOpen && (
              <Div
                $anchoredAt="bottom span-right"
                $backgroundColor="backgroundSecondary"
                $border={{ color: "borderPrimary", width: "xxs", radius: "s" }}
                $boxShadow="elevated"
                $style={{ minWidth: "16rem" }}
              >
                <SingleSelect
                  options={options}
                  selected={repository}
                  onSelect={(id) => {
                    setChosen(id);
                    setMenuOpen(false);
                  }}
                />
              </Div>
            )}
          </Div>
        )}
        <Span $color="textMuted">last {doraWeekMs / (24 * 60 * 60 * 1000)} days · this Lens</Span>
      </Div>
      <Div $flex={{ direction: "vertical", gap: "s" }} $padding="xl">
        {latest && line && lead !== undefined ? (
          <>
            <Span>
              {latest.repository} · {latest.target} · {latest.versionLabel} · {formatDuration(lead)}
              {latest.via === "argo" ? " · Argo CD" : " · Flux"}
            </Span>
            <Span $color="textMuted">{line}</Span>
            {latest.approximate && (
              <Span $color="textMuted">
                The running time is when Kubernetes created the ReplicaSet, which it still keeps.
              </Span>
            )}
          </>
        ) : (
          <Span $color="textMuted">
            {counted === 0
              ? "A deploy counts once Flux or Argo CD has applied it. ReplicaSets the cluster still keeps fill in rollouts from before Lens was open."
              : "Stages appear once a pipeline finish and an apply time are both known."}
          </Span>
        )}
      </Div>
    </Div>
  );
});
