// Regression tests for the findings fixed by the audit in docs/audit.md. Each names its finding id.
import { showErrorNotificationInjectionToken } from "@k8slens/notifications-contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dashboardHealthInjectable } from "../src/dashboard/dashboard-health.injectable";
import { deployOf, type DoraDeploy, rememberDeploys } from "../src/dora/dora";
import { carryForward, changesBetween, readingOf } from "../src/notifications/reading";
import { glabCommand, parseGlabHttp } from "../src/pipelines/glab-http";
import { glabProblemOf, redactSecrets } from "../src/pipelines/glab-problems";
import { glabCacheEntries, glabInjectable, glabStuckCeilingMs, withTimeout } from "../src/pipelines/glab.injectable";
import { shellFamilyInjectable } from "../src/pipelines/shell-family.injectable";

// The shell is POSIX here; finding it out is tested on its own.
const glabDi = (runCliCommand: unknown) => ({
  inject: (token: unknown) => (token === shellFamilyInjectable ? () => async () => "posix" : () => runCliCommand),
});
import { playManualJobInjectable } from "../src/pipelines/play-job.injectable";
import { runJobsInjectable } from "../src/pipelines/run-jobs.injectable";
import { trackActivityInjectable } from "../src/pipelines/track-activity.injectable";
import { askAiHostProblemOf, planSaveWatch } from "../src/watched-repositories/watch-input";
import { watchedRepositoriesStoreInjectable } from "../src/watched-repositories/watched-repositories-store.injectable";
import { tagMatches, watchKeyOf, type WatchedRepository } from "../src/watched-repositories/watched-repository";
import { commit, run } from "./fixtures";

describe("AUD-005: a GitLab error is read without the command it names", () => {
  // However Lens words the failure, the command line it names is taken out before it is classified.
  const failureOf = async (path: string, said: string) => {
    const runCliCommand = async (line: string) => {
      throw new Error(`Command failed: ${line}\n${said}`);
    };
    const glab = (glabInjectable as any).instantiate(glabDi(runCliCommand))();

    return glab("gitlab.com", path).then(
      () => "resolved",
      (error: Error) => glabProblemOf(error.message, "acme/app").cause,
    );
  };

  it.each([
    ["projects/acme%2Fapp/repository/commits?sha=1a429bc&per_page=20", "offline"],
    ["projects/acme%2Fservice-401/pipelines", "offline"],
    ["projects/acme%2Fservice-404/pipelines", "offline"],
    ["projects/team%2Fsamlify/pipelines", "offline"],
  ])("%s → %s", async (path, cause) => {
    expect(await failureOf(path, "error connecting to gitlab.com: no such host")).toBe(cause);
  });

  it("still reads what glab itself said", async () => {
    expect(await failureOf("projects/a%2Fb/pipelines", "glab: 401 Unauthorized (HTTP 401)")).toBe("expired-sign-in");
    expect(await failureOf("projects/a%2Fb/pipelines", "glab: 429 Too Many Requests")).toBe("rate-limit");
    expect(await failureOf("projects/a%2Fb/pipelines", "you don't have access (404), it can't be read")).toBe(
      "no-access",
    );
  });

  it("does not take a number containing 429 for a rate limit", () => {
    expect(glabProblemOf("job 14290 failed oddly", "a/b").cause).toBe("unknown");
  });
});

describe("AUD-002: only an ETag of the shape HTTP defines goes back into a command", () => {
  it("drops an ETag that carries shell syntax", () => {
    const http = parseGlabHttp('HTTP/1.1 200 OK\r\nEtag: "x" & calc & rem\r\n\r\n[]');

    expect(http.etag).toBeUndefined();
    expect(glabCommand("gitlab.com", "projects/a%2Fb/pipelines", undefined, '"x" & calc')).not.toContain("If-None-Match");
  });

  it("keeps a weak or strong ETag", () => {
    expect(parseGlabHttp('HTTP/1.1 200 OK\r\nETag: W/"311a5f9b"\r\n\r\n[]').etag).toBe('W/"311a5f9b"');
    expect(parseGlabHttp('HTTP/2 200\r\netag: "abc-123"\r\n\r\n[]').etag).toBe('"abc-123"');
  });
});

describe("AUD-004: a command is only built for a GitLab host and an API path", () => {
  it.each(["-x", "--hostname=evil", "a b", "gitlab.com/sub", "", "host;rm"])("refuses host %j", (host) => {
    expect(() => glabCommand(host, "projects/a%2Fb/pipelines")).toThrow(/Not a GitLab host/);
  });

  it("refuses a path that is not one the extension asks for", () => {
    expect(() => glabCommand("gitlab.com", "--method DELETE")).toThrow(/Not a GitLab API path/);
  });

  it("accepts the hosts watches store", () => {
    for (const host of [
      "gitlab.com",
      "gitlab.example.com",
      "gitlab.example.com.",
      "gitlab.example.com.:443",
      "localhost:8080",
      "10.0.0.5:443",
      "git_lab.internal",
      "xn--gtlab-gra.example",
    ])
      expect(() => glabCommand(host, "projects/a%2Fb/pipelines")).not.toThrow();
  });
});

describe("AUD-006: tag patterns are matched in linear time", () => {
  it("matches as before", () => {
    expect(tagMatches("v*", "v1.2.3")).toBe(true);
    expect(tagMatches("v*", "artifact-contract/v1")).toBe(false);
    expect(tagMatches("artifact-contract/v*", "artifact-contract/v0.2.0")).toBe(true);
    expect(tagMatches("*-rc*", "v1.0.0-rc.1")).toBe(true);
    expect(tagMatches("v1.*.0", "v1.20.0")).toBe(true);
    expect(tagMatches("v1.*.0", "v1.20.1")).toBe(false);
    expect(tagMatches("a.b", "axb")).toBe(false);
    expect(tagMatches("**", "")).toBe(true);
    expect(tagMatches(undefined, "anything")).toBe(true);
  });

  it("does not stall on a pattern of many stars", () => {
    const started = performance.now();

    expect(tagMatches(`${"*a".repeat(30)}*b`, "a".repeat(5000))).toBe(false);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("AUD-012: tokens of more kinds are redacted", () => {
  it.each(["glagent-abcdefghijklmnop", "glimt-abcdefghijklmnop", "GR1348941abcdefghijklmnop", "glpat-abcdefghijklmnop"])(
    "%s",
    (token) => {
      expect(redactSecrets(`failed with ${token} here`)).toBe("failed with [redacted] here");
    },
  );
});

describe("AUD-001: Ask AI only saves watches on hosts the cluster already watches", () => {
  const onCom: WatchedRepository = { repository: "group/app", branch: "main", intervalMinutes: 5 };
  const onOwn: WatchedRepository = { host: "git.example.com", repository: "group/app", branch: "main", intervalMinutes: 5 };

  it("refuses a new host", () => {
    const plan = planSaveWatch([onCom], { project: "group/other", host: "attacker.example" });

    expect(plan.action).toBe("add");
    expect(askAiHostProblemOf([onCom], plan)).toMatch(/GitLabOps settings/);
  });

  it("refuses a pasted URL on a new host", () => {
    const plan = planSaveWatch([onCom], { project: "https://attacker.example/group/app" });

    expect(askAiHostProblemOf([onCom], plan)).toBeDefined();
  });

  it("allows gitlab.com and a host already watched, and always allows stopping", () => {
    expect(askAiHostProblemOf([], planSaveWatch([], { project: "group/app" }))).toBeUndefined();
    expect(askAiHostProblemOf([onOwn], planSaveWatch([onOwn], { project: "group/b", host: "git.example.com" }))).toBeUndefined();
    expect(askAiHostProblemOf([onOwn], planSaveWatch([onOwn], { project: "group/app", host: "git.example.com", stop: true }))).toBeUndefined();
  });
});

describe("AUD-003: a pipeline waiting on a manual job does not keep checks live", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("goes idle when the newest version's pipeline waits on a manual job", async () => {
    let calls = 0;
    const version = commit("aaaaaaa");
    const source = {
      headOf: async () => (calls++, version.id),
      all: async () => (calls++, { versions: [version], recent: [{ version, runs: [run("deploy", "manual", "")] }] }),
      runsOf: async () => (calls++, { version, runs: [run("deploy", "manual", "")] }),
    };
    const activity = (trackActivityInjectable as any).instantiate({ inject: () => () => () => source })(
      watchKeyOf({ repository: "o/manual", branch: "main", intervalMinutes: 5 }),
    );

    const stop = activity.watch();
    await vi.advanceTimersByTimeAsync(0);

    expect(activity.state).toMatchObject({ status: "loaded", mode: "idle" });

    const before = calls;
    await vi.advanceTimersByTimeAsync(59_000);

    expect(calls).toBe(before); // no 15-second live checks
    stop();
  });

  it("stops asking for the jobs of a pipeline waiting on a manual job", async () => {
    let calls = 0;
    const jobs = JSON.stringify([
      { id: 1, name: "build", status: "success", web_url: "https://gitlab.com/o/app/-/jobs/1" },
      { id: 2, name: "deploy", status: "manual", web_url: "https://gitlab.com/o/app/-/jobs/2" },
      { id: 3, name: "verify", status: "created", web_url: "https://gitlab.com/o/app/-/jobs/3" },
    ]);
    const glab = async (_host: string, path: string) => (calls++, path.includes("/bridges") ? "[]" : jobs);
    const runJobs = (runJobsInjectable as any).instantiate({ inject: () => () => glab })("gitlab.com", "o/app", 7);

    const stop = runJobs.watch("manual/");
    await vi.advanceTimersByTimeAsync(5 * 60_000);

    expect(calls).toBe(2); // jobs and bridges once
    stop();
  });

  it("notifies a failure of the newest version beside a pipeline waiting on a manual job", () => {
    const reading = readingOf({
      newest: { version: commit("aaaaaaa"), runs: [run("build", "completed", "failure", 1), run("deploy", "manual", "", 2)] },
      services: [],
      syncs: [],
    });

    expect(reading.newest?.failedPipelines).toEqual(["build"]);
  });
});

describe("AUD-007: a problem waiting for the user is shown by the banner and status bar", () => {
  it("says unreachable, not the last state, while checks are paused", () => {
    const watch: WatchedRepository = { repository: "group/app", branch: "main", intervalMinutes: 5 };
    const state = {
      cluster: { status: "loaded" },
      activity: {
        status: "loaded",
        versions: [],
        recent: [],
        checkedAt: new Date(),
        mode: "idle",
        warning: { cause: "expired-sign-in", title: "The GitLab CLI's sign-in has expired.", fix: "Sign in.", waitsForUser: true, detail: "" },
      },
      summary: { services: [], syncs: [] },
      rows: [],
    };
    const inject = (token: unknown) =>
      token === watchedRepositoriesStoreInjectable ? () => ({ all: [watch] }) : () => state;
    const health = (dashboardHealthInjectable as any).instantiate({ inject })("cluster-1").get();

    expect(health.state).toBe("unreachable");
    expect(health.message).toContain("sign-in has expired");
    expect(health.message).toContain("paused");
  });
});

describe("AUD-008: DORA orders commits by time, not by how their offsets are written", () => {
  const deploy = (overrides: Partial<DoraDeploy> & Pick<DoraDeploy, "target" | "versionId" | "committedAt">) =>
    deployOf({ repository: "group/app", via: "flux", versionLabel: overrides.versionId, failed: false, ...overrides });

  it("does not take a newer commit written in a later offset for a rollback", () => {
    const now = Date.parse("2026-10-14T18:00:00.000Z");
    // 07:00Z, written in +03:00, then 08:00Z: b is newer.
    const a = deploy({ target: "backend", versionId: "a", committedAt: "2026-10-14T10:00:00.000+03:00", runningAt: "2026-10-14T07:30:00.000Z" });
    const b = deploy({ target: "backend", versionId: "b", committedAt: "2026-10-14T08:00:00.000Z", runningAt: "2026-10-14T09:00:00.000Z" });

    const remembered = rememberDeploys(rememberDeploys([], [a], now), [b], now);

    expect(remembered.find((each) => each.versionId === "a")?.failed).toBe(false);
    expect(remembered.find((each) => each.versionId === "b")?.rework).toBeUndefined();
    expect(remembered.map((each) => each.versionId)).toEqual(["a", "b"]);
  });
});

describe("AUD-009: a read that never answers does not hold checks for good", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("rejects as GitLab not answering, which is read as offline", async () => {
    const hung = withTimeout(new Promise<string>(() => undefined), 60_000);
    const caught = hung.catch((error: Error) => error);

    await vi.advanceTimersByTimeAsync(60_000);

    expect(glabProblemOf((await caught).message, "a/b").cause).toBe("offline");
  });

  it("times out reads, not writes, and starts no more reads on a host while one hangs", async () => {
    const commands: string[] = [];
    const pending: (() => void)[] = [];
    const finish = () => pending.splice(0).forEach((resolve) => resolve());
    const runCliCommand = (line: string) => {
      commands.push(line);

      // Hangs until finished; once finished, later calls answer at once.
      return new Promise<string>((resolve) => {
        const answer = () => resolve("HTTP/1.1 200 OK\r\n\r\n[]");

        if (commands.length > 2) answer();
        else pending.push(answer);
      });
    };
    const glab = (glabInjectable as any).instantiate(glabDi(runCliCommand))();

    const read = glab("gitlab.com", "projects/a%2Fb/pipelines").catch((error: Error) => error.message);
    let written = false;
    void glab("gitlab.com", "projects/a%2Fb/jobs/1/play", "POST").then(() => (written = true));

    await vi.advanceTimersByTimeAsync(60_000);

    expect(await read).toMatch(/did not answer/);
    expect(written).toBe(false); // still waiting: a write may have reached GitLab

    const again = await glab("gitlab.com", "projects/a%2Fb/pipelines").catch((error: Error) => error.message);

    expect(again).toMatch(/did not answer/);
    expect(commands).toHaveLength(2); // the hung read and the write; no second read

    finish();
    await vi.advanceTimersByTimeAsync(0);
    await glab("gitlab.com", "projects/a%2Fb/pipelines");

    expect(commands).toHaveLength(3); // reads go on once the hung one finished
  });

  it("tries a host again after a while, even when the hung read never finishes", async () => {
    const commands: string[] = [];
    const runCliCommand = (line: string) => (commands.push(line), new Promise<string>(() => undefined));
    const glab = (glabInjectable as any).instantiate(glabDi(runCliCommand))();

    void glab("gitlab.com", "projects/a%2Fb/pipelines").catch(() => undefined);
    await vi.advanceTimersByTimeAsync(glabStuckCeilingMs + 60_000);
    void glab("gitlab.com", "projects/a%2Fb/pipelines").catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0); // the command starts once the shell is known

    expect(commands).toHaveLength(2);
  });
});

describe("AUD-010: the GitLab CLI's answers kept for their ETag are bounded", () => {
  const glabWith = () => {
    const commands: string[] = [];
    const runCliCommand = async (line: string) => (commands.push(line), 'HTTP/1.1 200 OK\r\nETag: W/"e"\r\n\r\n[]');
    const glab = (glabInjectable as any).instantiate(glabDi(runCliCommand))();

    return { glab, commands };
  };

  it("does not keep a job's trace", async () => {
    const { glab, commands } = glabWith();

    await glab("gitlab.com", "projects/a%2Fb/jobs/1/trace");
    await glab("gitlab.com", "projects/a%2Fb/jobs/1/trace");

    expect(commands[1]).not.toContain("If-None-Match");
  });

  it("drops the least recently used answer beyond the limit", async () => {
    const { glab, commands } = glabWith();

    const page = (index: number) => glab("gitlab.com", `projects/a%2Fb/pipelines?page=${index}`);

    for (let index = 0; index < glabCacheEntries; index++) await page(index);
    await page(0); // used again: now the most recent
    await page(glabCacheEntries); // one over the limit drops the least recently used, page 1

    await page(0);
    expect(commands.at(-1)).toContain("If-None-Match");
    await page(1);
    expect(commands.at(-1)).not.toContain("If-None-Match");
  });
});

describe("AUD-011: a manual job is played once however often Play is clicked", () => {
  it("sends one request while the first is under way", async () => {
    let answer: (confirmed: boolean) => void = () => undefined;
    const glab = vi.fn(async () => "");
    const inject = (token: unknown) => {
      if (token === glabInjectable) return () => glab;
      if (token === showErrorNotificationInjectionToken) return () => () => undefined;
      return () => () => new Promise<boolean>((resolve) => (answer = resolve));
    };
    const play = (playManualJobInjectable as any).instantiate({ inject, scopeIds: [] })();

    const first = play("gitlab.com", "o/app", 2, "deploy", "aaaaaaa");
    const second = await play("gitlab.com", "o/app", 2, "deploy", "aaaaaaa");

    answer(true);

    expect(second).toBe(false);
    expect(await first).toBe(true);
    expect(glab).toHaveBeenCalledTimes(1);

    // Once it is done, Play asks again.
    const third = play("gitlab.com", "o/app", 2, "deploy", "aaaaaaa");

    answer(false);

    expect(await third).toBe(false);
    expect(glab).toHaveBeenCalledTimes(1);
  });
});

describe("AUD-003: a version's failure is told once, and a new failure of it again", () => {
  const version = commit("aaaaaaa");
  const readingWith = (...runs: ReturnType<typeof run>[]) =>
    readingOf({ newest: { version, runs }, services: [], syncs: [] });
  const toldAcross = (...readings: ReturnType<typeof readingOf>[]) => {
    const told: string[] = [];
    let previous = carryForward(undefined, readingOf({ services: [], syncs: [] }));

    for (const next of readings) {
      told.push(...changesBetween(previous, next).map((change) => `${change.kind}:${"pipelines" in change ? change.pipelines.join(",") : ""}`));
      previous = carryForward(previous, next);
    }

    return told;
  };

  it("does not tell it again when a manual job beside it is played and passes", () => {
    expect(
      toldAcross(
        readingWith(run("build", "completed", "failure", 1), run("deploy", "manual", "", 2)),
        readingWith(run("build", "completed", "failure", 1), run("deploy", "in_progress", "", 2)),
        readingWith(run("build", "completed", "failure", 1), run("deploy", "completed", "success", 2)),
      ),
    ).toEqual(["ci-failed:build"]);
  });

  it("tells a played manual job that fails", () => {
    expect(
      toldAcross(
        readingWith(run("build", "completed", "failure", 1), run("deploy", "manual", "", 2)),
        readingWith(run("build", "completed", "failure", 1), run("deploy", "in_progress", "", 2)),
        readingWith(run("build", "completed", "failure", 1), run("deploy", "completed", "failure", 2)),
      ),
    ).toEqual(["ci-failed:build", "ci-failed:build,deploy"]);
  });

  it("tells a re-run that fails again", () => {
    expect(
      toldAcross(
        readingWith(run("build", "completed", "failure", 1)),
        readingWith(run("build", "in_progress", "", 1)),
        readingWith(run("build", "completed", "failure", 1)),
      ),
    ).toEqual(["ci-failed:build", "ci-failed:build"]);
  });

  it("does not tell a failure that was there when Lens started, after a manual job beside it passes", () => {
    const first = readingWith(run("build", "completed", "failure", 1), run("deploy", "manual", "", 2));
    let previous = carryForward(undefined, first);
    const told: string[] = [];

    for (const next of [
      readingWith(run("build", "completed", "failure", 1), run("deploy", "in_progress", "", 2)),
      readingWith(run("build", "completed", "failure", 1), run("deploy", "completed", "success", 2)),
    ]) {
      told.push(...changesBetween(previous, next).map((change) => change.kind));
      previous = carryForward(previous, next);
    }

    expect(told).toEqual([]);
  });

  it("tells nothing while runs are unsettled, nor for the same failure read twice", () => {
    expect(
      toldAcross(
        readingWith(run("build", "completed", "failure", 1), run("test", "in_progress", "", 2)),
        readingWith(run("build", "completed", "failure", 1), run("test", "completed", "success", 2)),
        readingWith(run("build", "completed", "failure", 1), run("test", "completed", "success", 2)),
      ),
    ).toEqual(["ci-failed:build"]);
  });
});

describe("AUD-008: a rollback or hotfix flag saved under the old comparison is worked out again", () => {
  it("clears a rollback that the times do not support", () => {
    const now = Date.parse("2026-10-14T18:00:00.000Z");
    const wronglyFlagged = deployOf({
      repository: "group/app",
      via: "flux",
      target: "backend",
      versionId: "a",
      versionLabel: "a",
      committedAt: "2026-10-14T10:00:00.000+03:00",
      runningAt: "2026-10-14T07:30:00.000Z",
      failed: true,
      failure: "rollback",
    } as never);
    const newer = deployOf({
      repository: "group/app",
      via: "flux",
      target: "backend",
      versionId: "b",
      versionLabel: "b",
      committedAt: "2026-10-14T08:00:00.000Z",
      runningAt: "2026-10-14T09:00:00.000Z",
      failed: false,
    } as never);

    const remembered = rememberDeploys([wronglyFlagged, newer], [], now);

    expect(remembered.find((each) => each.versionId === "a")).toMatchObject({ failed: false });
    expect(remembered.find((each) => each.versionId === "a")?.failure).toBeUndefined();
  });
});
