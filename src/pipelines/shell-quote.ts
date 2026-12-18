/**
 * Lens runs a CLI command as one string through "the system shell", and says no more about which shell
 * that is. These quote a value as one word for the shells GitLabOps knows how to quote for; which one is
 * in use is found out by `shell-family.injectable.ts`.
 */
export type ShellFamily = "posix" | "cmd";

/** Quotes a value as one word for a POSIX shell, so nothing in it is interpreted. */
export const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

// What cmd.exe acts on outside quotes. A caret before each makes it literal; since every quote is escaped
// too, cmd never enters quoted mode, so nothing in the value is ever read as an operator.
const cmdMetaCharacters = /[()[\]%!^"`<>&|;, *?]/g;

/**
 * Quotes a value as one argument for a program cmd.exe starts, glab among them: first as the Windows C
 * runtime and Go split a command line into arguments, then with every character cmd.exe would act on
 * escaped by a caret. A `%` stays literal because the name between it and the next `%` always ends in a
 * caret, which no environment variable has. The algorithm is the one in https://qntm.org/cmd.
 */
export const cmdQuote = (value: string) => {
  const forArgv = `"${value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1")}"`;

  return forArgv.replace(cmdMetaCharacters, "^$&");
};

export const quoteFor = (family: ShellFamily) => (family === "cmd" ? cmdQuote : shellQuote);
