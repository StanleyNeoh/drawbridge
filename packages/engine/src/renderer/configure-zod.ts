import { config } from "zod/v4/core";

// Chromium's CSP blocks Zod's startup probe for dynamic code generation.
config({ jitless: true });
