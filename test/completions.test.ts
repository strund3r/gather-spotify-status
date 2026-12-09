import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  COMPLETION_MARKER,
  detectCompletionShell,
  ensureCompletions,
  generateCompletions,
  installCompletionsCommand,
  isCompletionShell,
  SHELLS,
} from "../src/completions";
import { CONFIG_KEYS } from "../src/config";
import { APP_NAME } from "../src/constants";
import { SETTING_KEYS } from "../src/settings";

describe("isCompletionShell", () => {
  test("accepts bash, zsh, fish, and powershell", () => {
    for (const shell of SHELLS) {
      expect(isCompletionShell(shell)).toBe(true);
    }
  });

  test("rejects unknown or missing values", () => {
    expect(isCompletionShell(undefined)).toBe(false);
    expect(isCompletionShell("")).toBe(false);
    expect(isCompletionShell("cmd")).toBe(false);
    expect(isCompletionShell("sh")).toBe(false);
  });
});

describe("generateCompletions", () => {
  const expectedFlags = [
    "start",
    "status",
    "doctor",
    "stop",
    "restart",
    "pause",
    "resume",
    "logs",
    "foreground",
    "debug",
    "get",
    "set",
    "setup",
    "set-config",
    "autostart",
    "logout",
    "reset",
    "config-path",
    "readme",
    "check-update",
    "update",
    "completions",
    "insecure",
    "no-install",
    "version",
    "help",
  ];

  test.each([...SHELLS])("%s includes flags, keys, and sub-arguments", (shell) => {
    const script = generateCompletions(shell);
    expect(script).toContain(APP_NAME);
    expect(script.endsWith("\n")).toBe(true);

    for (const flag of expectedFlags) {
      expect(script).toContain(flag);
    }
    for (const key of SETTING_KEYS) {
      expect(script).toContain(key);
      expect(script).toContain(`${key}=`);
    }
    for (const key of CONFIG_KEYS) {
      expect(script).toContain(key);
    }
    for (const action of ["on", "off", "status"]) {
      expect(script).toContain(action);
    }
    for (const target of SHELLS) {
      expect(script).toContain(target);
    }
    for (const hint of ["30m", "1h", "2h", "until"]) {
      expect(script).toContain(hint);
    }
  });

  test("emits shell-specific headers and registrations", () => {
    const bash = generateCompletions("bash");
    expect(bash).toContain(`complete -F _gather_spotify_status ${APP_NAME}`);
    expect(bash).toContain("compopt -o nospace");
    expect(bash).toContain("compgen -W");

    const zsh = generateCompletions("zsh");
    expect(zsh.startsWith(`#compdef ${APP_NAME}\n`)).toBe(true);
    expect(zsh).toContain("_arguments -s");
    expect(zsh).toContain(`(( $+functions[compdef] )) && compdef _gather_spotify_status ${APP_NAME}`);

    const fish = generateCompletions("fish");
    expect(fish).toContain(`complete -c ${APP_NAME} -f`);
    expect(fish).toContain(`complete -c ${APP_NAME} -s v -l version`);
    expect(fish).toContain(`complete -c ${APP_NAME} -s h -l help`);

    const powershell = generateCompletions("powershell");
    expect(powershell).toContain(`Register-ArgumentCompleter -Native -CommandName '${APP_NAME}', '${APP_NAME}.exe'`);
    expect(powershell).toContain("CompletionResult");
  });
});

describe("detectCompletionShell", () => {
  test("reads SHELL env var when supported", () => {
    expect(detectCompletionShell("linux", { SHELL: "/bin/zsh" })).toBe("zsh");
    expect(detectCompletionShell("darwin", { SHELL: "/bin/bash" })).toBe("bash");
    expect(detectCompletionShell("linux", { SHELL: "/usr/bin/fish" })).toBe("fish");
    expect(detectCompletionShell("linux", { SHELL: "/usr/bin/pwsh" })).toBe("powershell");
    expect(detectCompletionShell("win32", { SHELL: "powershell.exe" })).toBe("powershell");
  });

  test("falls back by platform when SHELL is missing or unsupported", () => {
    expect(detectCompletionShell("win32", {})).toBe("powershell");
    expect(detectCompletionShell("darwin", {})).toBe("zsh");
    expect(detectCompletionShell("linux", { SHELL: "/bin/ksh" })).toBe("bash");
  });
});

describe("ensureCompletions & installCompletionsCommand", () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "gss-comp-"));
  });

  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });

  test("zsh: appends marked snippet using ZDOTDIR when set and stays idempotent", () => {
    const zdot = path.join(home, "zdot");
    const env = { SHELL: "/bin/zsh", ZDOTDIR: zdot };
    expect(ensureCompletions(home, "linux", env)).toEqual({
      status: "added",
      shell: "zsh",
      files: [path.join(zdot, ".zshrc")],
    });
    expect(ensureCompletions(home, "linux", env)).toEqual({
      status: "already",
      shell: "zsh",
      files: [path.join(zdot, ".zshrc")],
    });
    const content = fs.readFileSync(path.join(zdot, ".zshrc"), "utf8");
    expect(content).toContain(`${APP_NAME} --completions zsh`);
    expect(content.match(new RegExp(COMPLETION_MARKER, "g"))?.length).toBe(1);
  });

  test("bash on macOS: updates ~/.bashrc and ~/.bash_profile cleanly", () => {
    const bashrc = path.join(home, ".bashrc");
    fs.writeFileSync(bashrc, "alias ll='ls -la'"); // no trailing newline
    const res = ensureCompletions(home, "darwin", { SHELL: "/bin/bash" });
    expect(res.status).toBe("added");
    expect(res.files).toEqual([bashrc, path.join(home, ".bash_profile")]);
    expect(fs.readFileSync(bashrc, "utf8").startsWith("alias ll='ls -la'\n\n")).toBe(true);
    expect(fs.readFileSync(path.join(home, ".bash_profile"), "utf8")).toContain(`${APP_NAME} --completions bash`);
  });

  test("fish: writes completions file under XDG_CONFIG_HOME", () => {
    const xdg = path.join(home, "xdg");
    const res = ensureCompletions(home, "linux", { SHELL: "/usr/bin/fish", XDG_CONFIG_HOME: xdg });
    const target = path.join(xdg, "fish", "completions", `${APP_NAME}.fish`);
    expect(res).toEqual({ status: "added", shell: "fish", files: [target] });
    expect(fs.readFileSync(target, "utf8")).toContain(`${APP_NAME} --completions fish | source`);
  });

  test("powershell on win32 targets WindowsPowerShell, PowerShell, or both when present", () => {
    const docs = path.join(home, "Documents");
    const ps5Profile = path.join(docs, "WindowsPowerShell", "Microsoft.PowerShell_profile.ps1");
    const ps7Dir = path.join(docs, "PowerShell");
    const ps7Profile = path.join(ps7Dir, "Microsoft.PowerShell_profile.ps1");

    // Neither exists yet -> defaults to WindowsPowerShell
    expect(ensureCompletions(home, "win32", {})).toEqual({
      status: "added",
      shell: "powershell",
      files: [ps5Profile],
    });
    expect(fs.readFileSync(ps5Profile, "utf8")).toContain(`${APP_NAME} --completions powershell`);

    // PowerShell 7 folder appears -> configures PowerShell 7 alongside existing WindowsPowerShell
    fs.mkdirSync(ps7Dir, { recursive: true });
    expect(ensureCompletions(home, "win32", {})).toEqual({
      status: "added",
      shell: "powershell",
      files: [ps7Profile],
    });
    expect(ensureCompletions(home, "win32", {})).toEqual({
      status: "already",
      shell: "powershell",
      files: [ps7Profile, ps5Profile],
    });

    // Linux pwsh -> uses XDG_CONFIG_HOME/powershell
    const xdg = path.join(home, "xdg-ps");
    expect(ensureCompletions(home, "linux", { SHELL: "/usr/bin/pwsh", XDG_CONFIG_HOME: xdg })).toEqual({
      status: "added",
      shell: "powershell",
      files: [path.join(xdg, "powershell", "Microsoft.PowerShell_profile.ps1")],
    });
  });

  test("installCompletionsCommand reports added, already, and failure", () => {
    const env = { SHELL: "/bin/zsh", ZDOTDIR: home };
    expect(installCompletionsCommand(home, "linux", env)).toBe(true);
    expect(installCompletionsCommand(home, "linux", env)).toBe(true);

    // Replace target .zshrc with a directory so writing fails cleanly
    const badHome = path.join(home, "bad");
    fs.mkdirSync(path.join(badHome, ".zshrc"), { recursive: true });
    expect(installCompletionsCommand(badHome, "linux", { SHELL: "/bin/zsh", ZDOTDIR: badHome })).toBe(false);
  });
});
