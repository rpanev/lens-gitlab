import { Button, Div, Span } from "@k8slens/element-components";
import {
  CheckCircleIcon,
  ErrorIcon,
  RemoveCircleOutlineIcon,
  ScheduleIcon,
  SettingsIcon,
  WarningIcon,
} from "@k8slens/icon";
import { useInject } from "@k8slens/use-inject";
import { observer } from "mobx-react";
import type { DashboardHealth } from "./dashboard-health.injectable";
import { openDoraTabInjectable } from "./dora-tab.injectable";
import { dashboardHealthInjectable } from "./dashboard-health.injectable";

type Color = "success" | "critical" | "notice" | "primary" | "grey60";

export const looks: Record<DashboardHealth["state"], { label: string; color: Color }> = {
  checking: { label: "Checking", color: "grey60" },
  unreachable: { label: "Unreachable", color: "notice" },
  failing: { label: "Failing", color: "critical" },
  deploying: { label: "Deploying", color: "primary" },
  behind: { label: "Behind", color: "notice" },
  "up-to-date": { label: "Up to date", color: "success" },
  "nothing-deployed": { label: "Not deployed", color: "grey60" },
};

export const HealthIcon = ({ state, size = "m" }: { state: DashboardHealth["state"]; size?: "s" | "m" }) => {
  switch (state) {
    case "up-to-date":
      return <CheckCircleIcon $size={size} $color="success" />;
    case "failing":
      return <ErrorIcon $size={size} $color="critical" />;
    case "behind":
    case "unreachable":
      return <WarningIcon $size={size} $color="notice" />;
    case "deploying":
      return <ScheduleIcon $size={size} $color="primary" />;
    default:
      return <RemoveCircleOutlineIcon $size={size} $color="textMuted" />;
  }
};

interface HealthBannerProps {
  readonly clusterId: string;
  readonly aside: string;
  readonly onSettings: () => void;
}

export const HealthBanner = observer(({ clusterId, aside, onSettings }: HealthBannerProps) => {
  const health = useInject(dashboardHealthInjectable)(clusterId).get();
  const openDora = useInject(openDoraTabInjectable)();
  const { label, color } = looks[health.state];

  return (
    <Div
      $flex={{ direction: "horizontal", gap: "m", verticalAlign: "center" }}
      $padding={{ horizontal: "xl", vertical: "m" }}
      $border={{ left: { width: "xs", color }, bottom: { width: "xxs", color: "grey60" } }}
    >
      <HealthIcon state={health.state} />
      <Span $color={color === "grey60" ? "textMuted" : color}>{label}</Span>
      <Span $flexChild>{health.message}</Span>
      <Span $color="textMuted">{aside}</Span>
      <Button
        $onClick={() => void openDora(clusterId)}
        $tooltip="Open DORA"
        $interactive
        $border={{ color: "borderPrimary", width: "xxs", radius: "s" }}
        $padding={{ horizontal: "m", vertical: "xs" }}
      >
        <Span>DORA</Span>
      </Button>
      <Button $onClick={onSettings} $tooltip="GitLabOps settings" $interactive>
        <SettingsIcon $size="s" />
      </Button>
    </Div>
  );
});
