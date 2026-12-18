import { getInjectable2 } from "@k8slens/injectable";
import { action, observable } from "mobx";
import { z } from "zod";
import { urlOnHost } from "../pipelines/browser-url";
import { glabInjectable, readGlabJson } from "../pipelines/glab.injectable";
import type { Version } from "../pipelines/version";

const commitSchema = z.object({
  id: z.string(),
  title: z.string(),
  committed_date: z.string(),
  author_name: z.string().nullish(),
  web_url: z.string().nullish(),
});

/** Commits kept, found or not: enough for the history of every watch, bounded over a long session. */
export const deployedCommitsKept = 500;

const keyOf = (host: string, project: string, sha: string) => `${host}\n${project.toLowerCase()}\n${sha.toLowerCase()}`;

/**
 * Commits a deploy names that are older than the versions a watch lists: a revision in Argo CD's history,
 * the image of a ReplicaSet the cluster keeps. Each is read from GitLab once, one at a time; a commit is
 * immutable, so what was read is kept, and one that could not be read is not asked for again.
 */
export const deployedCommitsInjectable = getInjectable2({
  id: "lens-gitlab-deployed-commits",

  instantiate: (di) => {
    const glab = di.inject(glabInjectable)();
    const known = observable.map<string, Version | null>({}, { deep: false });
    const queue: { host: string; project: string; sha: string }[] = [];
    let reading = false;

    const keep = action((key: string, version: Version | null) => {
      known.delete(key);
      known.set(key, version);

      while (known.size > deployedCommitsKept) known.delete(known.keys().next().value!);
    });

    const readNext = async () => {
      if (reading) return;

      reading = true;

      try {
        for (let next = queue.shift(); next; next = queue.shift()) {
          const { host, project, sha } = next;
          const path = `projects/${encodeURIComponent(project)}/repository/commits/${encodeURIComponent(sha)}`;

          try {
            const commit = commitSchema.parse(await readGlabJson(glab, host, path));

            keep(keyOf(host, project, sha), {
              id: commit.id,
              label: commit.id.slice(0, 7),
              title: commit.title,
              at: commit.committed_date,
              author: commit.author_name ?? undefined,
              url: urlOnHost(commit.web_url, host) ?? `https://${host}/${project}/-/commit/${commit.id}`,
            });
          } catch {
            // Not a commit of this project (an image of another one), or GitLab could not be read.
            keep(keyOf(host, project, sha), null);
          }
        }
      } finally {
        reading = false;
      }
    };

    const deployedCommits = {
      /** The commit, once read; undefined while it is not, or when it could not be. */
      versionOf: (host: string, project: string, sha: string) => known.get(keyOf(host, project, sha)) ?? undefined,

      /** Reads the commits not read or asked for yet. */
      ask: (host: string, project: string, shas: readonly string[]) => {
        for (const sha of shas) {
          if (!/^[0-9a-f]{7,40}$/i.test(sha)) continue;

          const key = keyOf(host, project, sha);

          if (known.has(key) || queue.some((each) => keyOf(each.host, each.project, each.sha) === key)) continue;

          queue.push({ host, project, sha });
        }

        void readNext();
      },
    };

    return () => deployedCommits;
  },
});
