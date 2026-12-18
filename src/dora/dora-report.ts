import {
  changeFailureOf,
  deployCountedAt,
  deploymentReworkOf,
  deploysInPeriodOf,
  deploysPerDayOf,
  type DoraDeploy,
  type LeadStage,
  leadStagesOf,
  leadTimeOf,
  medianLeadTimeOf,
  medianRestoreOf,
  medianStageOf,
  pipelineRanOnOf,
} from "./dora";

const dayMs = 24 * 60 * 60 * 1000;
const hourMs = 60 * 60 * 1000;

/** The periods the DORA tab looks over; deploys are kept for 90 days. */
export const doraPeriods = [7, 30, 90] as const;
export type DoraPeriod = (typeof doraPeriods)[number];

/** The performance levels of the DORA reports, from the best. */
export type DoraLevel = "elite" | "high" | "medium" | "low";

/** One figure of the period, the same figure over the period before it, and the level it is at. */
export interface DoraFigure {
  readonly value?: number;
  readonly previous?: number;
  readonly level?: DoraLevel;
}

export interface DoraBucket {
  /** Epoch milliseconds the bucket starts at. */
  readonly start: number;
  readonly days: number;
  readonly good: number;
  readonly failed: number;
  readonly rework: number;
}

export interface DoraRow {
  readonly deploy: DoraDeploy;
  /** When it counted: running, applied, or for a failure, committed. */
  readonly at: number;
  readonly lead?: number;
  readonly stages: readonly LeadStage[];
  /** The pipeline went on this long after the version was applied; CI is counted up to the apply. */
  readonly pipelineRanOn?: number;
}

export interface DoraReport {
  readonly periodDays: DoraPeriod;
  readonly leadTime: DoraFigure;
  readonly frequency: DoraFigure & { readonly total: number };
  readonly recovery: DoraFigure;
  readonly changeFailure: DoraFigure & { readonly failed: number; readonly total: number };
  readonly rework: DoraFigure & { readonly rework: number; readonly total: number };
  /** The median of each stage, for deploys that reached running in the period with the pipeline's end known. */
  readonly stages: readonly LeadStage[];
  readonly buckets: readonly DoraBucket[];
  /** The deploys of the period, newest first. */
  readonly rows: readonly DoraRow[];
  /** When the oldest deploy remembered counted, which is as far back as the figures can see. */
  readonly since?: number;
}

/*
 * Levels as the DORA State of DevOps reports draw them. Lead time: under a day, under a week, under a
 * month. Deploys: daily or more, weekly, monthly. Recovery: under an hour, a day, a week. Change failure:
 * up to 5%, 10%, 15%. Rework rate has no levels yet.
 */
const leadLevelOf = (ms?: number): DoraLevel | undefined =>
  ms === undefined ? undefined : ms < dayMs ? "elite" : ms < 7 * dayMs ? "high" : ms < 30 * dayMs ? "medium" : "low";

const frequencyLevelOf = (perDay?: number): DoraLevel | undefined =>
  perDay === undefined
    ? undefined
    : perDay >= 1
      ? "elite"
      : perDay >= 1 / 7
        ? "high"
        : perDay >= 1 / 30
          ? "medium"
          : "low";

const recoveryLevelOf = (ms?: number): DoraLevel | undefined =>
  ms === undefined ? undefined : ms < hourMs ? "elite" : ms < dayMs ? "high" : ms < 7 * dayMs ? "medium" : "low";

const failureLevelOf = (rate?: number): DoraLevel | undefined =>
  rate === undefined ? undefined : rate <= 0.05 ? "elite" : rate <= 0.1 ? "high" : rate <= 0.15 ? "medium" : "low";

const stageNames: readonly LeadStage["name"][] = ["CI", "Flux", "Argo CD", "rollout"];

/** A day a bar for a week or a month, a week a bar for longer. Buckets end at the end of today. */
const bucketsOf = (deploys: readonly DoraDeploy[], now: number, periodDays: DoraPeriod): DoraBucket[] => {
  const days = periodDays > 30 ? 7 : 1;
  const count = Math.ceil(periodDays / days);
  const today = new Date(now);
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1).getTime();
  const buckets = Array.from({ length: count }, (_, index) => {
    const start = new Date(end);

    start.setDate(start.getDate() - (count - index) * days);

    return { start: start.getTime(), days, good: 0, failed: 0, rework: 0 };
  });

  for (const deploy of deploys) {
    const when = deployCountedAt(deploy);

    if (when === undefined) continue;

    const bucket = buckets.findLast((each) => each.start <= when);

    if (!bucket || when >= end) continue;

    if (deploy.failed) bucket.failed++;
    else bucket.good++;

    if (deploy.rework) bucket.rework++;
  }

  return buckets;
};

/** The DORA figures of the period ending now, each beside the same figure for the period before. */
export const doraReportOf = (deploys: readonly DoraDeploy[], now: number, periodDays: DoraPeriod): DoraReport => {
  const periodMs = periodDays * dayMs;
  const before = now - periodMs;

  const lead = medianLeadTimeOf(deploys, now, periodMs);
  const failure = changeFailureOf(deploys, now, periodMs);
  const failureBefore = changeFailureOf(deploys, before, periodMs);
  const perDay = deploysPerDayOf(failure.total, periodDays);
  const recovery = medianRestoreOf(deploys, now, periodMs);
  const rework = deploymentReworkOf(deploys, now, periodMs);
  const counted = deploys.flatMap((deploy) => {
    const when = deployCountedAt(deploy);

    return when === undefined ? [] : [when];
  });

  return {
    periodDays,
    leadTime: { value: lead, previous: medianLeadTimeOf(deploys, before, periodMs), level: leadLevelOf(lead) },
    frequency: {
      value: perDay,
      previous: deploysPerDayOf(failureBefore.total, periodDays),
      level: frequencyLevelOf(perDay),
      total: failure.total,
    },
    recovery: { value: recovery, previous: medianRestoreOf(deploys, before, periodMs), level: recoveryLevelOf(recovery) },
    changeFailure: {
      value: failure.rate,
      previous: failureBefore.rate,
      level: failureLevelOf(failure.rate),
      failed: failure.failed,
      total: failure.total,
    },
    rework: {
      value: rework.rate,
      previous: deploymentReworkOf(deploys, before, periodMs).rate,
      rework: rework.rework,
      total: rework.total,
    },
    // Without the pipeline's end, commit to applied is not split into CI and the apply, so it is left out here.
    stages: stageNames.flatMap((name) => {
      const ms = medianStageOf(
        deploys.filter((deploy) => deploy.ciFinishedAt),
        now,
        name,
        periodMs,
      );

      return ms === undefined ? [] : [{ name, ms }];
    }),
    buckets: bucketsOf(deploys, now, periodDays),
    rows: deploysInPeriodOf(deploys, now, periodMs)
      .map((deploy) => ({
        deploy,
        at: deployCountedAt(deploy)!,
        lead: leadTimeOf(deploy),
        stages: leadStagesOf(deploy),
        pipelineRanOn: pipelineRanOnOf(deploy),
      }))
      .sort((left, right) => right.at - left.at),
    since: counted.length > 0 ? Math.min(...counted) : undefined,
  };
};
