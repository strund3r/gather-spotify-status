// SPDX-License-Identifier: GPL-3.0-or-later
// Shell completion script generators and auto-configuration (bash, zsh, fish, powershell).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { err, out } from "./colors";
import { CONFIG_KEYS } from "./config";
import { APP_NAME } from "./constants";
import { xdgConfigHome } from "./paths";
import { SETTING_KEYS } from "./settings";
import { errorMessage } from "./util";

export const SHELLS = ["bash", "zsh", "fish", "powershell"] as const;

export type CompletionShell = (typeof SHELLS)[number];

export const COMPLETION_MARKER = `# ${APP_NAME} completions`;

interface OptionSpec {
  short?: string;
  long?: string;
  description: string;
  argName?: string;
  values?: string;
  required?: boolean;
  repeatable?: boolean;
  noSpace?: boolean;
}

const WORDS = {
  settings: SETTING_KEYS.join(" "),
  settingSet: SETTING_KEYS.map((k) => `${k}=`).join(" "),
  configs: CONFIG_KEYS.join(" "),
  autostart: "on off status",
  shells: SHELLS.join(" "),
  pause: "30m 1h 2h until",
} as const;

const OPTIONS: readonly OptionSpec[] = [
  { long: "start", description: "Start in the background (default)" },
  { long: "status", description: "Show running status, current track, and log path" },
  { long: "doctor", description: "Run diagnostic checks" },
  { long: "stop", description: "Stop the background process and clear status" },
  { long: "restart", description: "Restart the background process" },
  { long: "pause", description: "Temporarily pause status updates", argName: "duration", values: WORDS.pause },
  { long: "resume", description: "Resume status updates" },
  { long: "logs", description: "Show recent log lines and follow new ones" },
  { short: "n", description: "Number of log lines to show", argName: "lines", required: true },
  { long: "foreground", description: "Stay in foreground instead of backgrounding" },
  { long: "debug", description: "Enable verbose logging" },
  { long: "get", description: "Show settings", argName: "key", values: WORDS.settings },
  {
    long: "set",
    description: "Change a setting",
    argName: "key=value",
    values: WORDS.settingSet,
    required: true,
    repeatable: true,
    noSpace: true,
  },
  { long: "setup", description: "Re-run the setup wizard" },
  {
    long: "set-config",
    description: "Change a connection credential",
    argName: "key",
    values: WORDS.configs,
    required: true,
    repeatable: true,
  },
  { long: "autostart", description: "Start automatically when you log in", argName: "action", values: WORDS.autostart },
  { long: "logout", description: "Forget the saved Spotify login" },
  { long: "reset", description: "Delete saved config and secrets, and prompt again" },
  { long: "config-path", description: "Print the config file location" },
  { long: "readme", description: "Open the README PDF" },
  { long: "check-update", description: "Check for a newer version" },
  { long: "update", description: "Download, verify, and install the latest version" },
  {
    long: "completions",
    description: "Print shell completions",
    argName: "shell",
    values: WORDS.shells,
    required: true,
  },
  { long: "insecure", description: "Disable TLS verification without asking" },
  { long: "no-install", description: "Run this copy as-is without installing" },
  { short: "v", long: "version", description: "Print the version" },
  { short: "h", long: "help", description: "Show help" },
];

const FN_NAME = `_${APP_NAME.replace(/-/g, "_")}`;

function optionFlagNames(opt: OptionSpec): string[] {
  const names: string[] = [];
  if (opt.short) names.push(`-${opt.short}`);
  if (opt.long) names.push(`--${opt.long}`);
  return names;
}

/** Check whether a CLI argument names a supported completion shell. */
export function isCompletionShell(s: string | undefined): s is CompletionShell {
  return Boolean(s && (SHELLS as readonly string[]).includes(s));
}

function bashCompletions(): string {
  const allFlags = OPTIONS.flatMap(optionFlagNames).join(" ");
  const cases = OPTIONS.filter((o) => o.argName !== undefined).map((o) => {
    const pattern = optionFlagNames(o).join("|");
    const lines = [`    ${pattern})`];
    if (o.noSpace) lines.push("      compopt -o nospace 2>/dev/null || true");
    if (o.values) lines.push(`      COMPREPLY=($(compgen -W "${o.values}" -- "$cur"))`);
    lines.push("      return", "      ;;");
    return lines.join("\n");
  });

  return `# bash completion for ${APP_NAME}
${FN_NAME}() {
  local cur prev
  cur="\${COMP_WORDS[COMP_CWORD]}"
  prev="\${COMP_WORDS[COMP_CWORD-1]}"

  case "$prev" in
${cases.join("\n")}
  esac

  COMPREPLY=($(compgen -W "${allFlags}" -- "$cur"))
}
complete -F ${FN_NAME} ${APP_NAME}
`;
}

function zshArgSpec(opt: OptionSpec): string[] {
  if (opt.short && opt.long) {
    const group = `(-${opt.short} --${opt.long})`;
    return [`'${group}-${opt.short}[${opt.description}]'`, `'${group}--${opt.long}[${opt.description}]'`];
  }
  const flag = optionFlagNames(opt)[0] ?? "";
  const prefix = opt.repeatable ? "*" : "";
  const sep = opt.required ? ":" : "::";
  const arg = opt.argName !== undefined ? `${sep}${opt.argName}:${opt.values ? `(${opt.values})` : ""}` : "";
  return [`'${prefix}${flag}[${opt.description}]${arg}'`];
}

function zshCompletions(): string {
  const specs = OPTIONS.flatMap(zshArgSpec)
    .map((s) => `    ${s} \\`)
    .join("\n")
    .replace(/ \\$/, "");

  return `#compdef ${APP_NAME}

${FN_NAME}() {
  _arguments -s \\
${specs}
}

(( $+functions[compdef] )) && compdef ${FN_NAME} ${APP_NAME}
`;
}

function fishCompletions(): string {
  const rules = OPTIONS.map((o) => {
    const parts = [`complete -c ${APP_NAME}`];
    if (o.short) parts.push(`-s ${o.short}`);
    if (o.long) parts.push(`-l ${o.long}`);
    if (o.required) parts.push("-r");
    parts.push(`-d "${o.description}"`);
    if (o.values) parts.push(`-a "${o.values}"`);
    return parts.join(" ");
  });
  return [`# fish completion for ${APP_NAME}`, `complete -c ${APP_NAME} -f`, ...rules, ""].join("\n");
}

function psQuote(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

function powershellCompletions(): string {
  const subArgLines = OPTIONS.filter((o) => o.argName !== undefined).flatMap((o) => {
    const items = (o.values ? o.values.split(" ") : []).map(psQuote).join(", ");
    return optionFlagNames(o).map((flag) => `    ${psQuote(flag)} = @(${items})`);
  });

  const flagLines = OPTIONS.flatMap((o) =>
    optionFlagNames(o).map((flag) => `    @{ Name = ${psQuote(flag)}; Desc = ${psQuote(o.description)} }`),
  );

  return `# PowerShell completion for ${APP_NAME}
Register-ArgumentCompleter -Native -CommandName '${APP_NAME}', '${APP_NAME}.exe' -ScriptBlock {
  param($wordToComplete, $commandAst, $cursorPosition)

  $subArgs = @{
${subArgLines.join("\n")}
  }

  $elements = @($commandAst.CommandElements)
  $prev = if ($wordToComplete) {
    if ($elements.Count -ge 2) { $elements[-2].Extent.Text } else { '' }
  } elseif ($elements.Count -ge 1) {
    $elements[-1].Extent.Text
  } else {
    ''
  }

  if ($subArgs.ContainsKey($prev)) {
    $subArgs[$prev] |
      Where-Object { $_ -like "$wordToComplete*" } |
      ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
    return
  }

  $flags = @(
${flagLines.join("\n")}
  )

  $flags |
    Where-Object { $_.Name -like "$wordToComplete*" } |
    ForEach-Object { [System.Management.Automation.CompletionResult]::new($_.Name, $_.Name, 'ParameterValue', $_.Desc) }
}
`;
}

/** Generate a shell tab-completion script for bash, zsh, fish, or powershell. */
export function generateCompletions(shell: CompletionShell): string {
  switch (shell) {
    case "bash":
      return bashCompletions();
    case "zsh":
      return zshCompletions();
    case "fish":
      return fishCompletions();
    case "powershell":
      return powershellCompletions();
  }
}

/** Detect which shell to configure completions for based on SHELL env and platform. */
export function detectCompletionShell(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): CompletionShell {
  const shell = path
    .basename(env.SHELL || "")
    .replace(/\.exe$/i, "")
    .toLowerCase();
  if (shell === "pwsh" || shell === "powershell") return "powershell";
  if (isCompletionShell(shell)) return shell;
  if (platform === "win32") return "powershell";
  if (platform === "darwin") return "zsh";
  return "bash";
}

function completionTargets(
  shell: CompletionShell,
  home: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): { files: string[]; line: string } {
  const xdg = env.XDG_CONFIG_HOME || xdgConfigHome(home);
  switch (shell) {
    case "zsh":
      return {
        files: [path.join(env.ZDOTDIR || home, ".zshrc")],
        line: `command -v ${APP_NAME} >/dev/null 2>&1 && eval "$(${APP_NAME} --completions zsh)"  ${COMPLETION_MARKER}`,
      };
    case "bash": {
      const files = [path.join(home, ".bashrc")];
      if (platform === "darwin") files.push(path.join(home, ".bash_profile"));
      return {
        files,
        line: `command -v ${APP_NAME} >/dev/null 2>&1 && eval "$(${APP_NAME} --completions bash)"  ${COMPLETION_MARKER}`,
      };
    }
    case "fish":
      return {
        files: [path.join(xdg, "fish", "completions", `${APP_NAME}.fish`)],
        line: `command -sq ${APP_NAME}; and ${APP_NAME} --completions fish | source  ${COMPLETION_MARKER}`,
      };
    case "powershell": {
      const line = `if (Get-Command ${APP_NAME} -ErrorAction SilentlyContinue) { Invoke-Expression (& ${APP_NAME} --completions powershell | Out-String) }  ${COMPLETION_MARKER}`;
      if (platform !== "win32") {
        return { files: [path.join(xdg, "powershell", "Microsoft.PowerShell_profile.ps1")], line };
      }
      const ps7 = path.join(home, "Documents", "PowerShell");
      const ps5 = path.join(home, "Documents", "WindowsPowerShell");
      const existing = [ps7, ps5].filter((d) => fs.existsSync(d));
      const dirs = existing.length ? existing : [ps5];
      return { files: dirs.map((d) => path.join(d, "Microsoft.PowerShell_profile.ps1")), line };
    }
  }
}

function displayPath(file: string, home: string): string {
  return file.startsWith(home + path.sep) ? `~${file.slice(home.length)}` : file;
}

export interface EnsureCompletionsResult {
  status: "added" | "already" | "failed";
  shell: CompletionShell;
  files: string[];
}

/**
 * Ensure shell tab completions are wired into the user's shell profile. Idempotent and safe on errors.
 * `home`, `platform`, and `env` are parameters so tests can run against a temp dir.
 */
export function ensureCompletions(
  home = os.homedir(),
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  quiet = false,
): EnsureCompletionsResult {
  const shell = detectCompletionShell(platform, env);
  const { files, line } = completionTargets(shell, home, platform, env);
  const changed: string[] = [];
  const already: string[] = [];

  for (const file of files) {
    try {
      const content = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
      if (content.includes(COMPLETION_MARKER)) {
        already.push(file);
        continue;
      }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const prefix = content && !content.endsWith("\n") ? "\n" : "";
      fs.appendFileSync(file, `${prefix}\n${line}\n`);
      changed.push(file);
    } catch (e) {
      console.warn(err.yellow(`Could not update ${file} (${errorMessage(e)}).`));
    }
  }

  if (changed.length) {
    if (!quiet) {
      console.log(out.dim(`Added tab completions to ${changed.map((f) => displayPath(f, home)).join(", ")}.`));
    }
    return { status: "added", shell, files: changed };
  }

  return already.length ? { status: "already", shell, files: already } : { status: "failed", shell, files: [] };
}

/** Configure shell tab completions for the current shell and print the result. */
export function installCompletionsCommand(
  home = os.homedir(),
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const res = ensureCompletions(home, platform, env, true);
  const list = res.files.map((f) => displayPath(f, home)).join(", ");
  if (res.status === "added") {
    console.log(
      out.green(`✓ Tab completions enabled for ${res.shell}`) +
        out.dim(` in ${list} (open a new terminal to use them).`),
    );
    return true;
  }
  if (res.status === "already") {
    console.log(out.green(`✓ Tab completions already enabled for ${res.shell}`) + out.dim(` in ${list}.`));
    return true;
  }
  return false;
}
