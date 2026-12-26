/** Milliseconds that this process has worked. A limit on them holds on a busy machine too, where a clock on the wall counts the waiting. */
export const worked = (): number => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };
