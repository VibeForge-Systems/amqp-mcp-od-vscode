# Contributing

Thanks for your interest in improving the VS Code AMQP MCP Bridge!

## Development Setup

- Node.js 22 or later
- VS Code 1.95+

Install dependencies and build:

```bash
npm ci
npm run compile
```

`npm ci` also arms the git hooks (`git config core.hooksPath .vibeforge/hooks`). They run the
repository's merge bar, `.vibeforge/gate.sh`, which is declared in `.vibeforge/gates.yaml`: the fast
checks before each commit, the full bar before each push. There is no hosted CI, so this is the bar.
Run it yourself with `npm run gate`, or `.vibeforge/gate.sh --explain <check>` to see why a check
exists.

Tests: `npm test` runs the bridge's unit tests (no broker). Before changing the wire protocol in
`src/bridge.js`, also run `npm run check:od` against a running MCP Open Discovery server on a local
broker; the README's Testing section says how.

Run in Extension Development Host via F5.

## Code Style

- Use TypeScript where possible
- Follow the existing project structure and naming
- Keep changes focused and well documented

## Pull Requests

1. Fork and create a feature branch
2. Add tests or manual test steps
3. Update docs (README/INSTALL/QUICKSTART) if behavior changes
4. Make sure `.vibeforge/gate.sh` passes (the pre-push hook runs it)
5. Submit PR with a clear description

## Reporting Issues

Use the issue templates and include logs from the Output panel ("AMQP MCP Bridge") and any AMQP server logs relevant to the issue.

## License

By contributing, you agree that your contributions will be licensed under the Apache License 2.0.
