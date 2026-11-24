# Arsto agent instructions

Before changing this package, read `SKILL.md`. It is the canonical usage guide for coding agents.

- Build with `npm run build`; verify with `npm test`, `npm run typecheck`, `npm run lint`, `npm run format:check`.
- Keep the root entry browser-safe. Node-only code goes in `src/cli`, `src/server`, `src/workspace/node.ts`, or `src/workspace/shell.ts`.
- Do not reintroduce a hosted gateway default. `providers.gateway()` requires an explicit endpoint.
- Preserve zero runtime dependencies.
