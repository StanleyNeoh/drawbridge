import { createHash } from "node:crypto";
import { closeSync, constants, openSync } from "node:fs";
import { stat } from "node:fs/promises";
import net from "node:net";

export async function acquireForestLock(root: string): Promise<{ close(): void }> {
  try {
    if (process.platform === "darwin") {
      // Darwin's O_EXLOCK (sys/fcntl.h) locks the directory inode until close or process exit.
      const O_EXLOCK = 0x20;
      const fd = openSync(root, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW | constants.O_NONBLOCK | O_EXLOCK);
      return { close: () => closeSync(fd) };
    }
    let address: string;
    if (process.platform === "win32") {
      const key = createHash("sha256").update(root.toLowerCase()).digest("hex");
      address = "\\\\.\\pipe\\drawbridge-forest-" + key;
    } else {
      // An abstract Linux socket has no stale file after a crash. Aliases of the same directory share its lock.
      const { dev, ino } = await stat(root, { bigint: true });
      address = "\0drawbridge-forest-" + dev + "-" + ino;
    }
    const lock = net.createServer(socket => socket.destroy());
    await new Promise<void>((resolve, reject) => {
      lock.once("error", reject);
      lock.listen(address, resolve);
    });
    return lock;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EADDRINUSE" || code === "EAGAIN" || code === "EWOULDBLOCK" || process.platform === "win32" && code === "EACCES") {
      throw new Error("This forest is already open in another Drawbridge process.", { cause: error });
    }
    throw error;
  }
}
