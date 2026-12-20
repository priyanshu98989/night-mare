import { spawn } from "node:child_process";
import process from "node:process";
import { sanitizeText } from "./sanitize.js";

export type ShellResult = {
  cmd: string;
  args: string[];
  cwd: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
};

export type ShellOptions = {
  cwd?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  allowNonZero?: boolean;
};

export async function runShell(cmd: string, args: string[], options: ShellOptions = {}): Promise<ShellResult> {
  const cwd = options.cwd ?? process.cwd();
  const timeoutMs = options.timeoutMs ?? 120000;

  return new Promise<ShellResult>((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      env: { ...process.env, ...options.env },
      shell: false,
      windowsHide: true
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* ignore */ } }, 5000).unref();
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const exitCode = code ?? (timedOut ? 124 : 1);
      const result: ShellResult = { cmd, args, cwd, exitCode, stdout, stderr, timedOut };
      if (exitCode !== 0 && !options.allowNonZero) {
        const err = new Error(
          `Command failed (${exitCode}): ${formatCommand(cmd, args)}\n${sanitizeText(tail(stderr || stdout), 800)}`
        );
        (err as Error & { result?: ShellResult }).result = result;
        reject(err);
        return;
      }
      resolve(result);
    });
  });
}

function tail(text: string, max = 800): string {
  const t = text.trim();
  return t.length > max ? t.slice(t.length - max) : t;
}

export function formatCommand(cmd: string, args: string[]): string {
  return [cmd, ...args].map((a) => (/\s|"/.test(a) ? JSON.stringify(a) : a)).join(" ");
}
