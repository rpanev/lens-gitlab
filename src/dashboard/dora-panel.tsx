import { Badge } from "@k8slens/badge";
import { Button, Div, Span } from "@k8slens/element-components";
import { KeyboardArrowDownIcon } from "@k8slens/icon";
import { type SelectOption, SingleSelect } from "@k8slens/input-components";
import { useInject } from "@k8slens/use-inject";
import { observer } from "mobx-react";
import { useState } from "react";
import { type DoraDeploy, formatDuration, type LeadStage } from "../dora/dora";
import {
  type DoraBucket,
  type DoraFigure,
  type DoraLevel,
  type DoraPeriod,
  doraPeriods,
  type DoraReport,
  type DoraRow,
} from "../dora/dora-report";
import { allProjects, doraViewInjectable } from "../dora/dora-view.injectable";
import { formatAge } from "./format-time-ago";
import { Panel } from "./panel";

type Role = "primary" | "success" | "notice" | "warning" | "critical" | "link";

const percent = (rate: number) => `${Math.round(rate * 100)}%`;

/** A day or more apart reads better per week than as a fraction of a day. */
const frequency = (perDay: number) =>
  perDay >= 1
    ? `${Number.isInteger(perDay) ? perDay : perDay.toFixed(1)}/day`
    : `${Number.isInteger(perDay * 7) ? perDay * 7 : (perDay * 7).toFixed(1)}/week`;

const levels: Record<DoraLevel, { label: string; role: Role }> = {
  elite: { label: "Elite", role: "success" },
  high: { label: "High", role: "primary" },
  medium: { label: "Medium", role: "warning" },
  low: { label: "Low", role: "critical" },
};

const stageRole: Record<LeadStage["name"], Role> = { CI: "primary", Flux: "notice", "Argo CD": "notice", rollout: "success" };

const day = (time: number) => new Date(time).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const dayAndTime = (time: number) =>
  new Date(time).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

interface MetricProps {
  readonly title: string;
  readonly explain: string;
  readonly figure: DoraFigure;
  readonly format: (value: number) => string;
  /** Whether a higher value is the better one. */
  readonly higherIsBetter?: boolean;
  readonly detail?: string;
  readonly periodDays: DoraPeriod;
}

/** The change from the period before, coloured by whether it is for the better. */
const Trend = ({ figure, format, higherIsBetter, periodDays }: Omit<MetricProps, "title" | "explain" | "detail">) => {
  const { value, previous } = figure;

  if (value === undefined || previous === undefined)
    return <Span $color="textMuted">no data for the {periodDays} days before</Span>;
  if (value === previous) return <Span $color="textMuted">same as the {periodDays} days before</Span>;

  const better = higherIsBetter ? value > previous : value < previous;

  return (
    <Span $color={better ? "success" : "critical"}>
      {value > previous ? "▲" : "▼"} from {format(previous)} the {periodDays} days before
    </Span>
  );
};

const Metric = ({ title, explain, figure, format, detail, ...trend }: MetricProps) => {
  const level = figure.level && levels[figure.level];

  return (
    <Panel $tooltip={explain} $style={{ gap: "0.5rem" }}>
      <Div $flex={{ direction: "horizontal", gap: "s", verticalAlign: "center" }}>
        <Span $color="textMuted" $flexChild>
          {title}
        </Span>
        {level && <Badge small label={level.label} $backgroundColor={level.role} $color="white" />}
      </Div>
      <Div $flex={{ direction: "horizontal", gap: "s", verticalAlign: "bottom" }}>
        <Span $font={{ size: "xxl" }} $color={figure.value === undefined ? "textMuted" : "textHighlight"}>
          {figure.value === undefined ? "–" : format(figure.value)}
        </Span>
        {detail && <Span $color="textMuted">{detail}</Span>}
      </Div>
      <Trend figure={figure} format={format} {...trend} />
    </Panel>
  );
};

const bucketLabel = (bucket: DoraBucket) =>
  bucket.days === 1 ? day(bucket.start) : `${day(bucket.start)} – ${day(bucket.start + (bucket.days - 1) * 86_400_000)}`;

const bucketTooltip = (bucket: DoraBucket) => {
  const total = bucket.good + bucket.failed;
  const parts = [`${total} deploy${total === 1 ? "" : "s"}`];

  if (bucket.failed) parts.push(`${bucket.failed} failed`);
  if (bucket.rework) parts.push(`${bucket.rework} rework`);

  return `${bucketLabel(bucket)}: ${parts.join(", ")}`;
};

const chartHeight = "8rem";

/** Deploys per day (per week over 90 days), the failed ones stacked on top in red. */
const DeploysChart = ({ report }: { report: DoraReport }) => {
  const most = Math.max(1, ...report.buckets.map((bucket) => bucket.good + bucket.failed));
  const first = report.buckets[0];
  const last = report.buckets.at(-1);

  return (
    <Panel
      heading="Deployments"
      aside={`${report.frequency.total} in ${report.periodDays} days · ${report.buckets[0]?.days === 7 ? "a bar a week" : "a bar a day"}`}
    >
      <Div $flex={{ direction: "horizontal", gap: "s" }}>
        <Div
          $flex={{ direction: "vertical", horizontalAlign: "right" }}
          $style={{ height: chartHeight, justifyContent: "space-between" }}
        >
          <Span $color="textMuted">{most}</Span>
          <Span $color="textMuted">0</Span>
        </Div>
        <Div
          $flexChild
          $flex={{ direction: "horizontal", gap: report.buckets.length > 14 ? "xxs" : "xs", verticalAlign: "bottom" }}
          $border={{ bottom: { width: "xxs", color: "grey60" }, left: { width: "xxs", color: "grey60" } }}
          $style={{ height: chartHeight }}
        >
          {report.buckets.map((bucket) => (
            <Div
              key={bucket.start}
              $flexChild
              $tooltip={bucketTooltip(bucket)}
              $flex={{ direction: "vertical" }}
              $height="full"
              $style={{ justifyContent: "flex-end" }}
            >
              {bucket.failed > 0 && (
                <Div $backgroundColor="critical" $style={{ height: `${(bucket.failed / most) * 100}%` }} />
              )}
              {bucket.good > 0 && (
                <Div $backgroundColor="success" $style={{ height: `${(bucket.good / most) * 100}%` }} />
              )}
            </Div>
          ))}
        </Div>
      </Div>
      {report.buckets.length <= 14 ? (
        <Div $flex={{ direction: "horizontal", gap: "xs" }} $style={{ paddingLeft: "1.5rem" }}>
          {report.buckets.map((bucket, index) => (
            <Span key={bucket.start} $flexChild $color="textMuted" $textAlign="center">
              {index === report.buckets.length - 1 && bucket.days === 1 ? "today" : day(bucket.start)}
            </Span>
          ))}
        </Div>
      ) : first && last && (
        <Div $flex={{ direction: "horizontal" }} $style={{ paddingLeft: "1.5rem" }}>
          <Span $color="textMuted" $flexChild>
            {day(first.start)}
          </Span>
          <Span $color="textMuted">{last.days === 1 ? "today" : day(last.start)}</Span>
        </Div>
      )}
      <Div $flex={{ direction: "horizontal", gap: "l" }}>
        <Legend role="success" label="Deployed" />
        <Legend role="critical" label="Failed: needed a fix, a rollback or a hotfix" />
      </Div>
    </Panel>
  );
};

const Legend = ({ role, label }: { role: Role | "grey60"; label: string }) => (
  <Div $flex={{ direction: "horizontal", gap: "xs", verticalAlign: "center" }}>
    <Div $backgroundColor={role} $width="xs" $height="xs" $border={{ radius: "s" }} />
    <Span $color="textMuted">{label}</Span>
  </Div>
);

/** Without the pipeline's end, the stage before the rollout runs from the commit: CI and the apply together. */
const ciUnknown = (deploy: DoraDeploy | undefined, name: LeadStage["name"]) =>
  !!deploy && !deploy.ciFinishedAt && (name === "Flux" || name === "Argo CD");

const stageLabel = (deploy: DoraDeploy | undefined, name: LeadStage["name"]) =>
  ciUnknown(deploy, name)
    ? "Commit to applied (the pipeline's end is not known)"
    : name === "CI"
      ? "CI pipeline"
      : name === "rollout"
        ? "Rollout"
        : (deploy?.via === "argo" ? "Argo CD" : "Flux") + " apply";

/** The stages of one lead time as one bar, each as wide as its share of the longest bar shown. */
const StageBar = ({ stages, scale, deploy }: { stages: readonly LeadStage[]; scale: number; deploy?: DoraDeploy }) => (
  <Div $flex={{ direction: "horizontal" }} $height="s" $border={{ radius: "s" }} $style={{ overflow: "hidden" }}>
    {stages.map((stage) => (
      <Div
        key={stage.name}
        $backgroundColor={ciUnknown(deploy, stage.name) ? "grey60" : stageRole[stage.name]}
        $tooltip={`${stageLabel(deploy, stage.name)}: ${formatDuration(stage.ms)}`}
        $style={{ width: `${(stage.ms / scale) * 100}%`, minWidth: stage.ms > 0 ? "2px" : 0 }}
      />
    ))}
  </Div>
);

const status = (deploy: DoraDeploy): { label: string; role: Role; tip: string } | undefined => {
  if (deploy.failed) {
    const why = {
      rollout: "The rollout stalled.",
      apply: "Flux or Argo CD could not apply it.",
      rollback: "It was rolled back to an older commit.",
      hotfix: "A hotfix or a revert replaced it within a day.",
    }[deploy.failure ?? "apply"];

    return { label: "Failed", role: "critical", tip: why };
  }

  if (deploy.rework) return { label: "Rework", role: "warning", tip: "An unplanned deploy: a rollback or a hotfix." };

  return undefined;
};

const rowGrid = { display: "grid", gridTemplateColumns: "8rem minmax(10rem, 1.2fr) 4.5rem minmax(8rem, 2fr) 5rem 5rem", gap: "0.75rem", alignItems: "center" } as const;

const DeployRow = ({ row, scale, showProject }: { row: DoraRow; scale: number; showProject: boolean }) => {
  const { deploy } = row;
  const marked = status(deploy);
  const notes = [
    deploy.versionTitle,
    deploy.approximate ? "Times are approximate: read from Argo CD's history or the ReplicaSet the cluster keeps." : "",
    row.pipelineRanOn
      ? `The pipeline went on ${formatDuration(row.pipelineRanOn)} after the deploy; CI is counted up to the apply.`
      : "",
  ].filter(Boolean);

  return (
    <Div
      $padding={{ vertical: "xs" }}
      $style={rowGrid}
    >
      <Span $color="textMuted" $tooltip={`${formatAge(new Date(row.at).toISOString())} ago`}>
        {dayAndTime(row.at)}
      </Span>
      <Span $tooltip={`${deploy.repository} → ${deploy.target}`} $style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {showProject ? `${deploy.repository.split("/").at(-1)} · ` : ""}
        {deploy.target}
      </Span>
      <Span $tooltip={notes.join("\n") || undefined}>
        {deploy.versionLabel}
        {notes.length > 1 ? " *" : ""}
      </Span>
      {row.stages.length > 0 ? (
        <StageBar stages={row.stages} scale={scale} deploy={deploy} />
      ) : (
        <Span $color="textMuted">no stage times</Span>
      )}
      <Span $textAlign="right">{row.lead === undefined ? "–" : formatDuration(row.lead)}</Span>
      <Div $flex={{ direction: "horizontal", horizontalAlign: "right" }}>
        {marked ? (
          <Badge small label={marked.label} $backgroundColor={marked.role} $color="white" $tooltip={marked.tip} />
        ) : (
          <Span $color="textMuted">{deploy.via === "argo" ? "Argo CD" : "Flux"}</Span>
        )}
      </Div>
    </Div>
  );
};

const shownRows = 25;

/** Where commit-to-running goes: the median of each stage, then every deploy of the period as a bar. */
const LeadTimes = ({ report, showProject }: { report: DoraReport; showProject: boolean }) => {
  const rows = report.rows.slice(0, shownRows);
  const scale = Math.max(1, ...rows.map((row) => row.stages.reduce((sum, stage) => sum + stage.ms, 0)));
  const medianTotal = report.stages.reduce((sum, stage) => sum + stage.ms, 0);
  const controller = rows.find((row) => row.deploy.ciFinishedAt)?.deploy;

  return (
    <Panel heading="Lead time, commit to running" aside={report.rows.length > shownRows ? `newest ${shownRows} of ${report.rows.length}` : undefined}>
      {report.stages.length > 0 && (
        <Div $flex={{ direction: "vertical", gap: "s" }}>
          <Span $color="textMuted">Median of each stage</Span>
          <StageBar stages={report.stages} scale={medianTotal} deploy={controller} />
          <Div $flex={{ direction: "horizontal", gap: "l", wrap: true }}>
            {report.stages.map((stage) => (
              <Legend
                key={stage.name}
                role={stageRole[stage.name]}
                label={`${stageLabel(controller, stage.name)} ${formatDuration(stage.ms)} (${percent(stage.ms / medianTotal)})`}
              />
            ))}
          </Div>
        </Div>
      )}
      {rows.length === 0 ? (
        <Span $color="textMuted">
          No deploys in the last {report.periodDays} days. A deploy counts once Flux or Argo CD has applied it; Argo CD's
          history and the ReplicaSets the cluster keeps fill in deploys from before Lens was open.
        </Span>
      ) : (
        <Div $flex={{ direction: "vertical" }}>
          <Div
            $style={rowGrid}
            $padding={{ bottom: "xs" }}
            $border={{ bottom: { width: "xxs", color: "grey60" } }}
          >
            <Span $color="textMuted">When</Span>
            <Span $color="textMuted">{showProject ? "Project · target" : "Target"}</Span>
            <Span $color="textMuted">Version</Span>
            <Span $color="textMuted">Stages</Span>
            <Span $color="textMuted" $textAlign="right">
              Lead time
            </Span>
            <Span $color="textMuted" $textAlign="right">
              Result
            </Span>
          </Div>
          {rows.map((row) => (
            <DeployRow key={row.deploy.id} row={row} scale={scale} showProject={showProject} />
          ))}
          <Div $flex={{ direction: "horizontal", gap: "l", wrap: true }} $padding={{ top: "s" }}>
            <Legend role="primary" label="CI pipeline" />
            <Legend role="notice" label={controller?.via === "flux" ? "Flux apply" : "Argo CD apply"} />
            <Legend role="success" label="Rollout" />
            {rows.some((row) => !row.deploy.ciFinishedAt) && (
              <Legend role="grey60" label="Commit to applied, the pipeline's end not known" />
            )}
          </Div>
        </Div>
      )}
    </Panel>
  );
};

const ProjectMenu = ({ projects, project, onChoose }: { projects: readonly string[]; project: string; onChoose: (name: string) => void }) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const options: SelectOption<string>[] = [
    ...(projects.length > 1 ? [{ id: allProjects, label: "All projects" }] : []),
    ...projects.map((name) => ({ id: name, label: name })),
  ];

  return (
    <Div $anchor $onOutsideClick={() => setMenuOpen(false)}>
      <Button
        $onClick={() => setMenuOpen((open) => !open)}
        $tooltip="Choose the project"
        $interactive
        $border={{ color: "borderPrimary", width: "xxs", radius: "s" }}
        $padding={{ horizontal: "m", vertical: "xs" }}
        $flex={{ direction: "horizontal", gap: "s", verticalAlign: "center" }}
      >
        <Span>{project === allProjects ? "All projects" : project}</Span>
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
            selected={project}
            onSelect={(id) => {
              onChoose(id);
              setMenuOpen(false);
            }}
          />
        </Div>
      )}
    </Div>
  );
};

const PeriodChoice = ({ period, onChoose }: { period: DoraPeriod; onChoose: (days: DoraPeriod) => void }) => (
  <Div $flex={{ direction: "horizontal" }} $border={{ color: "borderPrimary", width: "xxs", radius: "s" }} $style={{ overflow: "hidden" }}>
    {doraPeriods.map((days) => (
      <Button
        key={days}
        $onClick={() => onChoose(days)}
        $interactive
        $tooltip={`The last ${days} days`}
        $padding={{ horizontal: "m", vertical: "xs" }}
        $backgroundColor={days === period ? "primary" : "transparent"}
        $color={days === period ? "white" : "textDefault"}
      >
        {days}d
      </Button>
    ))}
  </Div>
);

/** The DORA figures of the watched projects, from the deploys Flux or Argo CD made on this cluster. */
export const DoraPanel = observer(({ clusterId }: { clusterId: string }) => {
  // Deploys are recorded while the watch is followed (record-deploys.injectable.ts); this only shows them.
  const view = useInject(doraViewInjectable)(clusterId);

  if (!view.loaded) return null;

  const { report, project, period } = view;
  const trend = { periodDays: period };

  return (
    <Div $flex={{ direction: "vertical", gap: "l" }} $padding="xl" $width="full" $style={{ overflowY: "auto" }}>
      <Div $flex={{ direction: "horizontal", gap: "m", verticalAlign: "center", wrap: true }}>
        <ProjectMenu projects={view.projects} project={project} onChoose={view.choose} />
        <PeriodChoice period={period} onChoose={view.choosePeriod} />
        <Div $flexChild />
        <Span
          $color="textMuted"
          $tooltip="Lens records a deploy while it follows the project, and reads earlier ones from Argo CD's history and the ReplicaSets the cluster keeps. Deploys are kept for 90 days."
        >
          {report.since === undefined ? "nothing recorded yet" : `recorded since ${day(report.since)} · this Lens`}
        </Span>
      </Div>

      <Div $style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(10rem, 1fr))", gap: "0.75rem" }}>
        <Metric
          title="Change lead time"
          explain="Median time from commit to running in the cluster, of the deploys that reached running in the period. Elite: under a day."
          figure={report.leadTime}
          format={formatDuration}
          {...trend}
        />
        <Metric
          title="Deployment frequency"
          explain="Deploys that reached the cluster, failed or were rework, over the days of the period. Elite: daily or more."
          figure={report.frequency}
          format={frequency}
          higherIsBetter
          detail={`${report.frequency.total} deploy${report.frequency.total === 1 ? "" : "s"}`}
          {...trend}
        />
        <Metric
          title="Failed deployment recovery"
          explain="Median time from a deploy that needed intervention to the next good deploy of the same target. Elite: under an hour."
          figure={report.recovery}
          format={formatDuration}
          {...trend}
        />
        <Metric
          title="Change fail rate"
          explain="Share of the period's deploys that needed intervention: a stalled rollout, a failed apply, a rollback, or a hotfix within a day. Elite: 5% or less."
          figure={report.changeFailure}
          format={percent}
          detail={report.changeFailure.total ? `${report.changeFailure.failed} of ${report.changeFailure.total}` : undefined}
          {...trend}
        />
        <Metric
          title="Rework rate"
          explain="Share of the period's deploys that were unplanned: a rollback or a hotfix made because of a failure in production."
          figure={report.rework}
          format={percent}
          detail={report.rework.total ? `${report.rework.rework} of ${report.rework.total}` : undefined}
          {...trend}
        />
      </Div>

      <DeploysChart report={report} />
      <LeadTimes report={report} showProject={project === allProjects} />
    </Div>
  );
});
