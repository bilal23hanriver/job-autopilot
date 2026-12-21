const t = () => new Date().toISOString().slice(11, 19);
const c = {
  reset: "\x1b[0m", dim: "\x1b[2m", red: "\x1b[31m",
  green: "\x1b[32m", yellow: "\x1b[33m", blue: "\x1b[34m", cyan: "\x1b[36m",
};
export const log = {
  info:  (...a: unknown[]) => console.log(`${c.dim}${t()}${c.reset} ${c.blue}i${c.reset}`, ...a),
  ok:    (...a: unknown[]) => console.log(`${c.dim}${t()}${c.reset} ${c.green}+${c.reset}`, ...a),
  warn:  (...a: unknown[]) => console.log(`${c.dim}${t()}${c.reset} ${c.yellow}!${c.reset}`, ...a),
  error: (...a: unknown[]) => console.log(`${c.dim}${t()}${c.reset} ${c.red}x${c.reset}`, ...a),
  step:  (...a: unknown[]) => console.log(`\n${c.cyan}==${c.reset}`, ...a),
};
