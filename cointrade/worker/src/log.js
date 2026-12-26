export const log = (...a) => console.log(`[${new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 19).replace('T', ' ')}]`, ...a);
