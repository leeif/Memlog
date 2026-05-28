// Backward-compat re-export. Source of truth lives in @memlog/core/auth.
// Lower-level packages (e.g. @memlog/llm) need loadAuth without a CLI dep,
// so the implementation moved to @memlog/core. CLI keeps this shim so
// existing imports (`from "./commands/auth.js"`) continue to work.
export { loadAuth, saveAuth, type AuthConfig } from "@memlog/core/auth.js";
