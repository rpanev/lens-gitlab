import { Button, Div, Span } from "@k8slens/element-components";
import { useInject } from "@k8slens/use-inject";
import { observer } from "mobx-react";
import { mergeStandingOf } from "../pipelines/latest-merge-request";
import { pipelinesPassingOf } from "../pipelines/version";
import { followedLabelOf, isReleasesWatch, type WatchedRepository, watchKeyOf } from "../watched-repositories/watched-repository";
import { watchHealthInjectable } from "./dashboard-health.injectable";
import { HealthIcon, looks } from "./health-banner";
import { selectedProjectInjectable } from "./selected-project.injectable";
import { watchOnClusterInjectable } from "./watch-on-cluster.injectable";

const Fact = ({ label, value, color }: { label: string; value: string; color?: "critical" | "notice" | "success" }) => (
  <Span $flex={{ direction: "horizontal", gap: "xxs" }}>
    <Span $color={color ?? "textDefault"}>{value}</Span>
    <Span $color="textMuted">{label}</Span>
  </Span>
);

/** One project: how it stands, in a line of figures, and the button that shows it in full. */
const ProjectCard = observer(({ clusterId, watch }: { clusterId: string; watch: WatchedRepository }) => {
  const watchKey = watchKeyOf(watch);
  const { activity, summary, rows } = useInject(watchOnClusterInjectable)(clusterId, watchKey);
  const health = useInject(watchHealthInjectable)(clusterId, watchKey).get();
  const selection = useInject(selectedProjectInjectable)(clusterId);
  const selected = selection.key === watchKey;
  const releases = isReleasesWatch(watch);
  const name = watch.repository.slice(watch.repository.lastIndexOf("/") + 1);
  const merge =
    !releases && activity.status === "loaded"
      ? mergeStandingOf(
          activity.mergeRequest,
          activity.recent.map((row) => ({ id: row.version.id, title: row.version.title, runs: row.runs })),
        )
      : undefined;
  const pipelines = pipelinesPassingOf(rows);
  const services = summary?.services ?? [];
  const running = [...new Set(services.flatMap((service) => (service.running ? [service.running.label] : [])))];
  const look = looks[health.state];

  return (
    <Button
      $onClick={() => selection.choose(watchKey)}
      $interactive
      $tooltip={`${watch.repository}: ${health.message}`}
      $flex={{ direction: "vertical", gap: "xs" }}
      $padding={{ horizontal: "l", vertical: "m" }}
      $backgroundColor={selected ? "backgroundPrimaryDimmed" : "backgroundSecondary"}
      $border={{ color: selected ? "primary" : "borderPrimary", width: "xxs", radius: "m" }}
      $style={{ textAlign: "left", minWidth: 0 }}
    >
      <Div $flex={{ direction: "horizontal", gap: "s", verticalAlign: "center" }} $style={{ minWidth: 0 }}>
        <HealthIcon state={health.state} size="s" />
        <Span $font={{ bold: true }} $style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {name}
        </Span>
        <Span $color="textMuted" $flexChild $style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {followedLabelOf(watch)}
        </Span>
        <Span $color={look.color === "grey60" ? "textMuted" : look.color} $style={{ whiteSpace: "nowrap" }}>
          {look.label}
        </Span>
      </Div>
      <Div $flex={{ direction: "horizontal", gap: "m", wrap: true }}>
        {services.length > 0 ? (
          <Fact
            value={`${summary!.onNewest}/${services.length}`}
            label="on latest"
            color={summary!.onNewest < services.length ? "notice" : undefined}
          />
        ) : (
          <Span $color="textMuted">{summary ? "nothing running" : "reading…"}</Span>
        )}
        {running.length > 0 && <Fact value={running.join(", ")} label="running" />}
        {pipelines.ran > 0 && (
          <Fact
            value={`${pipelines.passing}/${pipelines.ran}`}
            label="CI passing"
            color={pipelines.passing < pipelines.ran ? "critical" : undefined}
          />
        )}
        {merge && merge.text !== "No merge" && (
          <Fact value={merge.text} label="last merge" color={merge.failed ? "critical" : undefined} />
        )}
      </Div>
    </Button>
  );
});

/** One card per watched project, side by side: how each stands, and which one is shown in full below. */
export const ProjectSummaries = ({
  clusterId,
  watches,
}: {
  clusterId: string;
  watches: readonly WatchedRepository[];
}) => (
  <Div $style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(17rem, 1fr))", gap: "0.75rem" }}>
    {watches.map((watch) => (
      <ProjectCard key={watchKeyOf(watch)} clusterId={clusterId} watch={watch} />
    ))}
  </Div>
);
