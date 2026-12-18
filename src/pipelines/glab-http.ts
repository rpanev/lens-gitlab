import { quoteFor, type ShellFamily } from "./shell-quote";

/** What `glab api -i` prints: a status line, headers, a blank line, then the body. */
export interface GlabHttp {
  readonly status: number;
  readonly etag?: string;
  readonly body: string;
}

const statusLine = /^HTTP\/\d+(?:\.\d+)? (\d{3})\b/;
/**
 * An entity tag as RFC 9110 writes it, optionally weak and quoted, with only characters no shell acts on
 * inside quotes: GitLab's are hex. Any other is not sent back, which only costs the cache.
 */
const etagPattern = /^(?:W\/)?"[\w.:/+=-]{0,200}"$/;

/** A project path as a watch stores it: `group/project`, with subgroups. */
const projectPathPattern = /^[\w.-]+(?:\/[\w.-]+)+$/;

/**
 * Percent-encodes what `encodeURIComponent` leaves of `!'()*`. GitLab decodes them the same, and cmd.exe
 * with delayed expansion on would read a `!` as the start of a variable.
 */
const withShellSafeUrl = (path: string) =>
  path.replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

/** A GitLab host as a watch stores it: a name or an address, with an optional port, and no path. */
export const glabHostPattern = /^(?:localhost|[A-Za-z0-9_](?:[\w.-]*[A-Za-z0-9_])?\.?)(?::\d{1,5})?$/;

/**
 * Splits a `glab api -i` response into its status, ETag and body. Output that is not an HTTP
 * response, as a GitLab error printed without headers, is the body of a 200.
 */
export const parseGlabHttp = (output: string): GlabHttp => {
  if (!output.startsWith("HTTP/")) return { status: 200, body: output };

  const splitAt = output.search(/\r?\n\r?\n/);
  const head = splitAt === -1 ? output : output.slice(0, splitAt);
  const body = splitAt === -1 ? "" : output.slice(splitAt).replace(/^\r?\n\r?\n/, "");
  const status = Number(statusLine.exec(head)?.[1] ?? 200);
  const sent = /^etag:\s*(.+?)\s*$/im.exec(head)?.[1];
  // The ETag goes back into the next command, so only the shape HTTP defines is kept.
  const etag = sent && etagPattern.test(sent) ? sent : undefined;

  return { status, etag, body };
};

/** A GitLab error status that `glab api -i` printed and still exited 0. 304 is not an error. */
export const httpErrorOf = (http: GlabHttp) =>
  http.status >= 400 ? `HTTP ${http.status} ${http.body.slice(0, 500)}` : undefined;

/**
 * glab exits with an error on 304, and Lens then reports the command as failed. The body has not
 * changed, so a cached answer is the successful result.
 */
export const isNotModifiedFailure = (error: unknown) =>
  /HTTP(?:\/\d+(?:\.\d+)?)? 304\b/.test(error instanceof Error ? error.message : String(error));

/**
 * The `glab` command for one request. A GET includes response headers, and sends the cached ETag
 * when there is one. GraphQL is one query for a project's latest pipelines, not a REST path. Values are
 * quoted for the shell Lens runs the command in.
 */
export const glabCommand = (
  host: string,
  path: string,
  method?: "POST",
  etag?: string,
  shell: ShellFamily = "posix",
) => {
  const quote = quoteFor(shell);
  // What no quoting holds for: a `!` under cmd.exe with delayed expansion, a backslash in fish's quotes.
  const shellQuote = (value: string) => {
    if (shell === "cmd" ? value.includes("!") : value.includes("\\"))
      throw new Error("A value in this GitLab request cannot be passed to the shell safely.");

    return quote(value);
  };

  // Every value is quoted for the shell; these also keep glab from reading one as a flag of its own.
  if (!glabHostPattern.test(host)) throw new Error(`Not a GitLab host: ${JSON.stringify(host.slice(0, 100))}`);
  if (!/^(?:projects\/|graphql\?)/.test(path)) throw new Error("Not a GitLab API path this extension asks for.");

  if (path.startsWith("graphql?")) {
    const params = new URLSearchParams(path.slice("graphql?".length));
    const fullPath = params.get("fullPath") ?? "";
    const asked = Number(params.get("pipelines"));
    const first = Number.isInteger(asked) && asked > 0 && asked <= 100 ? asked : 100;

    // Written into the query, so it is a project path and nothing else. A GraphQL variable would need a
    // `$` and a `!` (ID!), which shells act on.
    if (!projectPathPattern.test(fullPath)) throw new Error("Not a GitLab project path.");

    const query = `{ project(fullPath: "${fullPath}") { pipelines(first: ${first}) { nodes { id sha ref status source name finishedAt } } } }`;

    return `glab api graphql --hostname ${shellQuote(host)} -f query=${shellQuote(query)}`;
  }

  const header = !method && etag && etagPattern.test(etag) ? `-H ${shellQuote(`If-None-Match: ${etag}`)}` : "";
  const include = method ? "" : "-i";
  const verb = method ? `--method ${method}` : "";

  return ["glab api", include, header, verb, `--hostname ${shellQuote(host)}`, shellQuote(withShellSafeUrl(path))]
    .filter(Boolean)
    .join(" ");
};
