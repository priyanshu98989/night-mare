import fs from "node:fs";
import path from "node:path";
import process from "node:process";

type LockContents = { pid: number; runId: string; createdAt: string };

export function acquireRunLock(stateDir: string, runId: string): () => void {
  fs.mkdirSync(stateDir, { recursive: true });
  const lockPath = path.join(stateDir, "run.lock");

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = fs.openSync(lockPath, "wx");
      const contents: LockContents = { pid: process.pid, runId, createdAt: new Date().toISOString() };
      fs.writeFileSync(fd, JSON.stringify(contents), "utf8");
      return () => releaseLock(lockPath, fd);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EEXIST" && !ownerAlive(lockPath)) {
        try { fs.unlinkSync(lockPath); } catch { /* ignore */ }
        continue;
      }
      if (code === "EEXIST") {
        throw new Error("Another night crew run is already active for this state directory");
      }
      throw error;
    }
  }

  throw new Error("Could not acquire night crew run lock");
}

function ownerAlive(lockPath: string): boolean {
  try {
    const parsed = JSON.parse(fs.readFileSync(lockPath, "utf8")) as Partial<LockContents>;
    if (typeof parsed.pid !== "number" || parsed.pid <= 0) return false;
    if (parsed.pid === process.pid) return true;
    process.kill(parsed.pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

function releaseLock(lockPath: string, fd: number): void {
  try { fs.closeSync(fd); } catch { /* ignore */ }
  try { fs.unlinkSync(lockPath); } catch { /* ignore */ }
}
