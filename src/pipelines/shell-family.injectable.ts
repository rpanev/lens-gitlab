import { runCliCommandInjectionToken } from "@k8slens/cli-contracts";
import { getInjectable2 } from "@k8slens/injectable";
import type { ShellFamily } from "./shell-quote";

/**
 * A command that prints something different in each shell, and runs nothing but echo in any of them.
 * A POSIX shell (sh, bash, zsh, fish) prints `%OS% $x`; cmd.exe expands %OS%, always Windows_NT there,
 * and keeps the quotes; PowerShell prints neither.
 */
export const shellProbe = `echo '%OS%' "\\$x"`;

export const shellFamilyOfProbe = (output: string): ShellFamily | "unsupported" => {
  // The last line: cmd.exe's AutoRun, when Lens does not skip it, may print before the probe does.
  const printed = output.trim().split(/\r?\n/).at(-1)?.trim() ?? "";

  if (printed === "%OS% $x") return "posix";
  if (printed === `'Windows_NT' "\\$x"`) return "cmd";

  return "unsupported";
};

/** Said when the shell is neither: glab is then not run at all, rather than run with quoting that may not hold. */
export const unsupportedShellMessage =
  "GitLabOps cannot quote commands for the shell Lens runs them in here. It quotes for cmd.exe and POSIX shells.";

/**
 * Which shell Lens runs CLI commands in, found out once by running `shellProbe` through it. A probe that
 * failed is tried again on the next call; a shell found out stays known.
 */
export const shellFamilyInjectable = getInjectable2({
  id: "lens-gitlab-shell-family",
  consumptions: [runCliCommandInjectionToken],

  instantiate: (di) => {
    const runCliCommand = di.inject(runCliCommandInjectionToken)();
    let known: Promise<ShellFamily | "unsupported"> | undefined;

    return () => () => {
      if (!known) {
        const asked = runCliCommand(shellProbe).then(shellFamilyOfProbe);

        known = asked;
        asked.catch(() => {
          if (known === asked) known = undefined;
        });
      }

      return known;
    };
  },
});
