import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { createHash } from "crypto";

export async function withSyncLock<T>(identity: string, action: () => Promise<T>): Promise<T> {
  const hash = createHash("sha256").update(identity).digest("hex");
  const lockPath = path.join(os.tmpdir(), `testcase-agent-${hash}.lock`);
  let fd: number;
  try {
    fd = fs.openSync(lockPath, "wx", 0o600);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") {
      throw new Error(`A sync for this story is already running or an interrupted run left a lock: ${lockPath}. Verify the owning process has stopped before manually removing that exact lock.`);
    }
    throw error;
  }
  try {
    fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
    return await action();
  } finally {
    fs.closeSync(fd);
    fs.unlinkSync(lockPath);
  }
}
