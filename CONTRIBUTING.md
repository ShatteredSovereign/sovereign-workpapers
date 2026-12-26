# Contributing to sovereign-workpapers

Thank you for contributing! Every pull request must pass the same deterministic automated quality gates with zero bypass actors:

1. `npm run typecheck` (strict TypeScript)
2. `npm run lint` (`eslint --max-warnings 0 .`, complexity <= 8, nesting <= 3)
3. `npm run test:coverage` (>= 90% lines, >= 85% branches, >= 90% functions)
4. `npm run build && npm run smoke && npm run stress`
5. `npx sovereign-repo-standard@0.6.4 pr-gate . --strict` (100/100)
6. `npx sovereign-repo-guardrails@0.4.2 secrets --all && npx sovereign-repo-guardrails@0.4.2 audit`

Please never commit real client data, EINs, SSNs, or credentials. Record any real edge-case catch in `docs/FAILURE_MODES.md` alongside a regression test.
