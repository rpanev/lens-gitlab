import { runCliCommandInjectionToken } from "@k8slens/cli-contracts";
import { getInjectable2 } from "@k8slens/injectable";
import { glabCommand, httpErrorOf, isNotModifiedFailure, parseGlabHttp } from "./glab-http";
import { shellFamilyInjectable, unsupportedShellMessage } from "./shell-family.injectable";

// A notice on standard error fails the command, the way Lens runs it, so keep glab quiet: no colour, no
// update or what's-new notices, and no prompt, which would also wait for an answer nobody can give.
export const glabEnv = {
  NO_COLOR: "1",
  GIT_TERMINAL_PROMPT: "0",
  GLAB_CHECK_UPDATE: "false",
  GLAB_SHOW_WHATS_NEW: "false",
  GLAB_NOTIFY_SKILL_UPDATES: "false",
  GLAB_NO_PROMPT: "true",
};

/**
 * How long a read may take before it counts as GitLab not answering. A read that hangs would otherwise
 * hold every check of the watch, which joins it, for good. Lens offers no way to stop the command, so
 * it is left to finish on its own. A write is not timed out: it may have reached GitLab.
 */
export const glabReadTimeoutMs = 60_000;

/** How long reads of a host wait for a timed-out read to finish before they are tried again anyway. */
export const glabStuckCeilingMs = 5 * glabReadTimeoutMs;

const timeoutMessage = (ms: number) => `GitLab did not answer within ${Math.round(ms / 1000)} seconds (i/o timeout).`;

export const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(timeoutMessage(ms))), ms);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });

/**
 * Runs the GitLab CLI against one host. `path` is the API path, already encoded, such as
 * `projects/group%2Fapp/pipelines`, or `graphql?…` for one GraphQL query. A method of POST sends a write.
 * `json` reads a GET and, when GitLab answers 304, returns the previous value without parsing it again.
 */
export type Glab = ((host: string, path: string, method?: "POST") => Promise<string>) & {
  json?: (host: string, path: string) => Promise<unknown>;
};

/** A GET's JSON, or the value already parsed when GitLab answered 304. */
export const readGlabJson = (glab: Glab, host: string, path: string): Promise<unknown> =>
  glab.json ? glab.json(host, path) : glab(host, path).then((body) => JSON.parse(body) as unknown);

/**
 * The error with the command Lens names in it taken out. The command carries the project, refs, shas and
 * ETag, and a "401", "404" or "429" among them must not read as what GitLab said.
 */
export const withoutCommand = (error: unknown, line: string) => {
  const message = error instanceof Error ? error.message : String(error);

  return message.includes(line) ? new Error(message.replaceAll(line, "glab api …")) : error;
};

/** How many GET answers are kept for their ETag: enough for every watch's paths, bounded over a long session. */
export const glabCacheEntries = 500;

const isTracePath = (path: string) => /\/jobs\/\d+\/trace$/.test(path);

interface Cached {
  etag?: string;
  body: string;
  parsed?: unknown;
  notModified: boolean;
}

export const glabInjectable = getInjectable2({
  id: "lens-gitlab-glab",
  consumptions: [runCliCommandInjectionToken],

  instantiate: (di) => {
    const runCliCommand = di.inject(runCliCommandInjectionToken)();
    const shellFamily = di.inject(shellFamilyInjectable)();

    return (): Glab => {
      const cache = new Map<string, Cached>();
      // Hosts with a read that timed out and has not finished: another read would only pile up beside it.
      const stuck = new Map<string, Promise<unknown>>();

      const readWithin = (host: string, command: Promise<string>) =>
        withTimeout(command, glabReadTimeoutMs).catch((error: unknown) => {
          if (error instanceof Error && error.message === timeoutMessage(glabReadTimeoutMs)) {
            const settled = command.then(
              () => undefined,
              () => undefined,
            );

            const release = () => {
              clearTimeout(ceiling);
              if (stuck.get(host) === settled) stuck.delete(host);
            };
            // A process that never ends must not keep the host unread for the rest of the session.
            const ceiling = setTimeout(release, glabStuckCeilingMs);

            stuck.set(host, settled);
            void settled.then(release);
          }

          throw error;
        });

      // Most recently used last, so the oldest is dropped first once there are too many.
      const remember = (key: string, entry: Cached) => {
        cache.delete(key);
        cache.set(key, entry);

        while (cache.size > glabCacheEntries) cache.delete(cache.keys().next().value!);
      };

      const call = async (host: string, path: string, method?: "POST") => {
        const key = `${method ?? "GET"}\n${host}\n${path}`;
        const cached = method ? undefined : cache.get(key);

        if (cached) remember(key, cached);
        if (!method && stuck.has(host)) throw new Error(timeoutMessage(glabReadTimeoutMs));

        // Quoting for a shell it does not know would not hold, so nothing is run in one.
        const shell = await withTimeout(shellFamily(), glabReadTimeoutMs);

        if (shell === "unsupported") throw new Error(unsupportedShellMessage);
        // A read may have timed out on this host while the shell was found out.
        if (!method && stuck.has(host)) throw new Error(timeoutMessage(glabReadTimeoutMs));

        // glab exits on 304, so Lens reports a failed command. The cached body is still the answer.
        let reused = false;
        const line = glabCommand(host, path, method, cached?.etag, shell);

        const command = runCliCommand(line, { env: glabEnv });
        const output = await (method ? command : readWithin(host, command)).catch(
          (error: unknown) => {
            if (!cached || !isNotModifiedFailure(error)) throw withoutCommand(error, line);

            cached.notModified = true;
            reused = true;

            return cached.body;
          },
        );

        if (reused) return output;

        if (method === "POST" || path.startsWith("graphql?")) return output;

        const http = parseGlabHttp(output);

        if (http.status === 304) {
          if (!cached) throw new Error("GitLab returned 304 for a request that was not cached.");

          cached.notModified = true;

          return cached.body;
        }

        const failed = httpErrorOf(http);

        if (failed) throw new Error(failed);

        // A finished job's trace does not change and can be megabytes: it is not kept.
        if (!isTracePath(path)) remember(key, { etag: http.etag, body: http.body, notModified: false });

        return http.body;
      };

      const json = async (host: string, path: string) => {
        const key = `GET\n${host}\n${path}`;
        const before = cache.get(key);
        const body = await call(host, path);
        const after = cache.get(key);

        if (after?.notModified && before?.parsed !== undefined) return before.parsed;

        const parsed: unknown = JSON.parse(body);

        if (after) after.parsed = parsed;

        return parsed;
      };

      return Object.assign(call, { json });
    };
  },
});
