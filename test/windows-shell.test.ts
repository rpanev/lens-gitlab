import { execFileSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { glabCommand } from "../src/pipelines/glab-http";
import { glabInjectable } from "../src/pipelines/glab.injectable";
import { glabProblemOf } from "../src/pipelines/glab-problems";
import {
  shellFamilyInjectable,
  shellFamilyOfProbe,
  shellProbe,
} from "../src/pipelines/shell-family.injectable";
import { cmdQuote } from "../src/pipelines/shell-quote";

/*
 * There is no Windows here, so cmd.exe is simulated, conservatively: phase 1 must find no %name% of a
 * defined variable, phase 2 removes carets and must meet no operator outside quotes, and the result is
 * split into arguments the way the Windows C runtime and Go do.
 */
const definedVariables = ["OS", "PATH", "2Fb", "2Fapp", "USERNAME", "x"];

const cmdExpands = (line: string) => {
  const percents = [...line].flatMap((char, index) => (char === "%" ? [index] : []));

  return percents.some((start, i) => {
    const end = percents[i + 1];

    return end !== undefined && definedVariables.includes(line.slice(start + 1, end));
  });
};

const cmdPhaseTwo = (line: string) => {
  // With delayed expansion on (a registry setting /d does not turn off), a `!` would expand a variable.
  if (line.includes("!")) throw new Error("cmd.exe may expand a ! with delayed expansion on");

  let out = "";
  let quoted = false;

  for (let index = 0; index < line.length; index++) {
    const char = line[index]!;

    if (char === "^" && !quoted) {
      out += line[++index] ?? "";
    } else if (char === '"') {
      quoted = !quoted;
      out += char;
    } else if (!quoted && "&|<>()".includes(char)) {
      throw new Error(`cmd.exe would act on ${char}`);
    } else out += char;
  }

  return out;
};

const windowsArgv = (line: string) => {
  const args: string[] = [];
  let current = "";
  let quoted = false;
  let started = false;

  for (let index = 0; index < line.length; ) {
    const char = line[index]!;

    if (char === "\\") {
      let count = 0;

      while (line[index + count] === "\\") count++;
      if (line[index + count] === '"') {
        current += "\\".repeat(Math.floor(count / 2));
        if (count % 2 === 1) {
          current += '"';
          index += count + 1;
        } else index += count;
      } else {
        current += "\\".repeat(count);
        index += count;
      }
      started = true;
    } else if (char === '"') {
      quoted = !quoted;
      started = true;
      index++;
    } else if ((char === " " || char === "\t") && !quoted) {
      if (started) args.push(current);
      current = "";
      started = false;
      index++;
    } else {
      current += char;
      started = true;
      index++;
    }
  }
  if (started) args.push(current);

  return args;
};

const throughCmd = (line: string) => {
  expect(cmdExpands(line)).toBe(false);

  return windowsArgv(cmdPhaseTwo(line));
};

const hostile = [
  "",
  "plain",
  "with space",
  'quote"inside',
  'trailing backslash\\',
  'backslash before quote\\"',
  "a & calc.exe",
  "a | whoami",
  "a > out.txt < in.txt",
  "(group) ^caret",
  "%PATH%",
  "a%2Fb%2Fapp",
  "%OS%%USERNAME%",
  "$(whoami) `id` ${x}",
  "semi;colon,comma",
  'W/"etag-1"',
  "\\\\server\\share\\",
];

describe("AUD-019: commands are quoted for cmd.exe on Windows", () => {
  it.each(hostile)("passes %j through cmd.exe as one argument, unchanged", (value) => {
    expect(throughCmd(`glab ${cmdQuote(value)}`)).toEqual(["glab", value]);
  });

  it("builds every glab command so that cmd.exe passes each value as it is", () => {
    const branch = 'feat&calc|x"y%PATH%';
    const path = `projects/group%2Fapp/repository/commits?ref_name=${encodeURIComponent(branch)}&per_page=100`;

    expect(throughCmd(glabCommand("gitlab.example.com:8443", path, undefined, 'W/"abc"', "cmd"))).toEqual([
      "glab",
      "api",
      "-i",
      "-H",
      'If-None-Match: W/"abc"',
      "--hostname",
      "gitlab.example.com:8443",
      path,
    ]);

    expect(throughCmd(glabCommand("gitlab.com", "projects/a%2Fb/jobs/7/play", "POST", undefined, "cmd"))).toEqual([
      "glab",
      "api",
      "--method",
      "POST",
      "--hostname",
      "gitlab.com",
      "projects/a%2Fb/jobs/7/play",
    ]);

    const graphql = throughCmd(glabCommand("gitlab.com", "graphql?fullPath=g%2Fsub%2Fapp&pipelines=5", undefined, undefined, "cmd"));

    expect(graphql.slice(0, 6)).toEqual(["glab", "api", "graphql", "--hostname", "gitlab.com", "-f"]);
    expect(graphql[6]).toMatch(/^query=\{ project\(fullPath: "g\/sub\/app"\) \{ pipelines\(first: 5\)/);
    expect(graphql).toHaveLength(7);
  });

  it("refuses a GraphQL project that is not a project path, rather than write it into the query", () => {
    for (const shell of ["posix", "cmd"] as const)
      expect(() => glabCommand("gitlab.com", 'graphql?fullPath=g%2F%22)%20%7B&pipelines=5', undefined, undefined, shell)).toThrow(
        "Not a GitLab project path.",
      );
  });

  it("percent-encodes a ! in a branch, so delayed expansion has nothing to expand, and GitLab reads the same", () => {
    const path = `projects/a%2Fb/repository/commits?ref_name=${encodeURIComponent("x!GITLAB_TOKEN!y(1)*'")}`;
    const line = glabCommand("gitlab.com", path, undefined, undefined, "cmd");

    expect(line).not.toContain("!");
    expect(throughCmd(line).at(-1)).toBe("projects/a%2Fb/repository/commits?ref_name=x%21GITLAB_TOKEN%21y%281%29%2A%27");
    expect(decodeURIComponent(throughCmd(line).at(-1)!.split("=")[1]!)).toBe("x!GITLAB_TOKEN!y(1)*'");
  });

  it("does not send back an ETag with characters a shell acts on in quotes", () => {
    for (const etag of [`"\\';id;#"`, '"a!b"', '"a%PATH%"', `"it's"`])
      expect(glabCommand("gitlab.com", "projects/a%2Fb/pipelines", undefined, etag)).not.toContain("If-None-Match");
  });

  it("refuses a backslash for a POSIX shell, whose quotes fish reads it in", () => {
    expect(() => glabCommand("gitlab.com", "projects/a%2Fb/pipelines", undefined, undefined, "posix")).not.toThrow();
    expect(() => glabCommand("gitlab.com", "projects/a\\b/pipelines")).toThrow("cannot be passed to the shell safely");
  });

  it("still quotes for a POSIX shell by default, as before", () => {
    expect(glabCommand("gitlab.com", "projects/a%2Fb/pipelines")).toBe("glab api -i --hostname 'gitlab.com' 'projects/a%2Fb/pipelines'");
  });
});

describe("AUD-019: which shell Lens runs commands in is found out, not assumed", () => {
  it("reads the probe of each shell", () => {
    expect(shellFamilyOfProbe("%OS% $x\n")).toBe("posix");
    expect(shellFamilyOfProbe(`'Windows_NT' "\\$x"\r\n`)).toBe("cmd");
    // PowerShell prints each word on its own line, and expands $x.
    expect(shellFamilyOfProbe("%OS%\r\n\\\r\n")).toBe("unsupported");
    expect(shellFamilyOfProbe("")).toBe("unsupported");
    // cmd.exe's AutoRun may print first.
    expect(shellFamilyOfProbe(`Clink v1.6 banner\r\nActive code page: 65001\r\n'Windows_NT' "\\$x"\r\n`)).toBe("cmd");
  });

  it("recognises this machine's /bin/sh as POSIX with the real probe", () => {
    expect(shellFamilyOfProbe(execFileSync("/bin/sh", ["-c", shellProbe], { encoding: "utf8" }))).toBe("posix");
  });

  it("asks once, and again only after the probe failed", async () => {
    const asked: string[] = [];
    let fail = true;
    const runCliCommand = async (line: string) => {
      asked.push(line);
      if (fail) throw new Error("not started");

      return "%OS% $x\n";
    };
    const shellFamily = (shellFamilyInjectable as any).instantiate({ inject: () => () => runCliCommand })();

    await expect(shellFamily()).rejects.toThrow("not started");
    fail = false;
    expect(await shellFamily()).toBe("posix");
    expect(await shellFamily()).toBe("posix");
    expect(asked).toEqual([shellProbe, shellProbe]);
  });

  it("runs nothing in a shell it cannot quote for, and says so as waiting for the user", async () => {
    const commands: string[] = [];
    const runCliCommand = async (line: string) => (commands.push(line), "");
    const di = {
      inject: (token: unknown) => (token === shellFamilyInjectable ? () => async () => "unsupported" : () => runCliCommand),
    };
    const glab = (glabInjectable as any).instantiate(di)();
    const message = await glab("gitlab.com", "projects/a%2Fb/pipelines").catch((error: Error) => error.message);
    const posted = await glab("gitlab.com", "projects/a%2Fb/jobs/1/play", "POST").catch((error: Error) => error.message);

    expect(commands).toEqual([]);
    expect(posted).toBe(message);

    const problem = glabProblemOf(message, "a/b");

    expect(problem.cause).toBe("unsupported-shell");
    expect(problem.waitsForUser).toBe(true);
  });

  it("times a probe that never answers out like a read, and runs nothing", async () => {
    vi.useFakeTimers();
    try {
      const commands: string[] = [];
      const runCliCommand = async (line: string) => (commands.push(line), "");
      const di = {
        inject: (token: unknown) =>
          token === shellFamilyInjectable ? () => () => new Promise(() => undefined) : () => runCliCommand,
      };
      const glab = (glabInjectable as any).instantiate(di)();
      const read = glab("gitlab.com", "projects/a%2Fb/pipelines").catch((error: Error) => error.message);

      await vi.advanceTimersByTimeAsync(60_000);

      expect(await read).toMatch(/did not answer/);
      expect(commands).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("quotes for cmd.exe when the shell is cmd.exe", async () => {
    const commands: string[] = [];
    const runCliCommand = async (line: string) => (commands.push(line), "HTTP/1.1 200 OK\r\n\r\n[]");
    const di = { inject: (token: unknown) => (token === shellFamilyInjectable ? () => async () => "cmd" : () => runCliCommand) };
    const glab = (glabInjectable as any).instantiate(di)();

    await glab("gitlab.com", "projects/a%2Fb/pipelines");

    expect(commands).toEqual([`glab api -i --hostname ${cmdQuote("gitlab.com")} ${cmdQuote("projects/a%2Fb/pipelines")}`]);
  });
});
