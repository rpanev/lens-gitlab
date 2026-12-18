import { Button, Div, Span } from "@k8slens/element-components";
import { OpenInBrowserIcon, RefreshIcon } from "@k8slens/icon";
import { GitlabIcon } from "../gitlab-icon";
import { Table } from "@k8slens/table-contracts";
import { useInject } from "@k8slens/use-inject";
import { observer } from "mobx-react";
import { useMemo } from "react";
import {
  followedLabelOf,
  hostOf,
  isReleasesWatch,
  type WatchedRepository,
  watchKeyOf,
} from "../watched-repositories/watched-repository";
import { projectUrlOf } from "../pipelines/latest-merge-request";
import { openVersionInjectable } from "../pipelines/open-version.injectable";
import { clusterRetrySeconds } from "../deployments/cluster-images.injectable";
import { liveCheckSeconds } from "../pipelines/track-activity.injectable";
import { versionsAsked, versionsWithRuns } from "../pipelines/track-sources.injectable";
import { gitOpsSyncsTableKind } from "./gitops-syncs-table.injectable";
import { GlabProblemNotice } from "./glab-problem-notice";
import { PromotionPanel } from "./promotion-panel";
import { Panel } from "./panel";
import { servicesTableKind } from "./services-table.injectable";
import { versionsTableKind } from "./versions-table.injectable";
import { watchOnClusterInjectable } from "./watch-on-cluster.injectable";

const checkedLabel = (activity: { mode: "live" | "idle"; checkedAt: Date }) =>
  activity.mode === "live"
    ? `live · checking every ${liveCheckSeconds}s`
    : `checked ${activity.checkedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;

/** The project chosen on the dashboard, in full: what runs, the recent versions, the GitOps syncs and the environments. */
export const RepositorySection = observer(({ clusterId, watch }: { clusterId: string; watch: WatchedRepository }) => {
  const watchKey = watchKeyOf(watch);
  const watchState = useInject(watchOnClusterInjectable)(clusterId, watchKey);
  const openPage = useInject(openVersionInjectable)();
  const { activity, cluster, summary, rows } = watchState;
  const params = useMemo((): [string, string] => [clusterId, watchKey], [clusterId, watchKey]);
  const releases = isReleasesWatch(watch);
  const unit = releases ? "release" : "commit";
  const syncs = summary?.syncs ?? [];
  // A repository the cluster runs no images of, but applies with Flux or Argo CD: a GitOps repository.
  const gitOpsOnly = !!summary && summary.services.length === 0 && syncs.length > 0;
  const projectUrl = projectUrlOf(hostOf(watch), watch.repository);

  // The dashboard follows every watched project (dashboard-tab), so this one is followed whether shown or not.

  return (
    <Div $flex={{ direction: "vertical", gap: "l" }}>
      <Div $flex={{ direction: "horizontal", gap: "s", verticalAlign: "center" }}>
        <GitlabIcon $size="m" />
        <Span $font={{ size: "l", bold: true }}>{watch.repository}</Span>
        <Span $color="textMuted" $font={{ size: "l" }} $flexChild>
          {followedLabelOf(watch)}
        </Span>
        {activity.status === "loaded" && (
          <Span $color={activity.mode === "live" ? "primary" : "textMuted"}>{checkedLabel(activity)}</Span>
        )}
        {projectUrl && (
          <Button $onClick={() => void openPage({ url: projectUrl })} $tooltip="Open the project on GitLab" $interactive>
            <OpenInBrowserIcon $size="s" />
          </Button>
        )}
        <Button $onClick={() => void watchState.refresh()} $tooltip="Check now" $interactive>
          <RefreshIcon $size="s" />
        </Button>
      </Div>

      {activity.status === "failed" && (
        <Panel>
          <GlabProblemNotice problem={activity.problem} hadData={false} />
        </Panel>
      )}

      {activity.status === "loaded" && activity.warning && (
        <Panel>
          <GlabProblemNotice problem={activity.warning} hadData />
        </Panel>
      )}

      {!gitOpsOnly && (
        <Panel
          heading={`Services${summary ? ` (${summary.services.length})` : ""}`}
          aside={summary && summary.services.length > 0 ? `${summary.onNewest} of ${summary.services.length} on the latest ${unit}` : undefined}
        >
          {cluster.status === "failed" ? (
            <Div $flex={{ direction: "vertical", gap: "xs" }}>
              <Span $color="warning">Could not read what this cluster runs: {cluster.message}</Span>
              <Span $color="textMuted">Trying again every {clusterRetrySeconds} seconds.</Span>
            </Div>
          ) : !summary ? (
            <Span $color="textMuted">Reading what the cluster runs…</Span>
          ) : summary.services.length === 0 ? (
            <Span $color="textMuted">
              Nothing in this cluster runs a build of the last {versionsAsked} {unit}s.
            </Span>
          ) : (
            <Table kind={servicesTableKind} params={params} fitsRows />
          )}
        </Panel>
      )}

      <Panel heading={releases ? "Recent releases" : "Recent commits"} aside={`last ${versionsWithRuns}`}>
        <Table kind={versionsTableKind} params={params} fitsRows />
      </Panel>

      {syncs.length > 0 && (
        <Panel heading={`GitOps syncs (${syncs.length})`} aside="Kustomizations and Argo CD Applications applying this branch">
          <Table kind={gitOpsSyncsTableKind} params={params} fitsRows />
        </Panel>
      )}

      <PromotionPanel
        clusterId={clusterId}
        watch={watch}
        checkedAt={activity.status === "loaded" ? activity.checkedAt : undefined}
      />
    </Div>
  );
});
