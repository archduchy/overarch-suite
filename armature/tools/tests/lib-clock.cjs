// The time a check has used: what this thread itself had the processor for, in milliseconds, so other programs and tests beside it don't count. Windows counts it in steps of 16 ms:
// good for work of some hundred, too coarse for a single block. Those are run several times and their least time counts.
// It does not see waiting: for another processor, for the disk, for the engine's own threads while they clear memory. So where the owner waits for the work, its time by the clock is printed beside it; the limit is held against the thread's.
exports.spent = () => { const u = process.threadCpuUsage(); return (u.user + u.system) / 1000; };
