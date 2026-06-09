# Contributing

Thanks for your interest. parry is small on purpose — every line of
code adds maintenance cost. Before opening a PR, consider whether
the change fits the library's goals (see the README's "What's not
here" section).

## Setup

```bash
npm install
```

## Workflow

1. Branch off `main`: `git checkout -b feat/your-feature main`
2. Make your change
3. Run the checks locally:
   ```bash
   npm test
   npm run typecheck
   npm run build
   ```
4. Push and open a PR against `main`

## Style

- TypeScript strict mode (we use `noUncheckedIndexedAccess`)
- No runtime dependencies. This is non-negotiable.
- Comments explain *why*, not *what*. If the code is self-explanatory,
  don't comment it.
- Tests for new behavior. The existing test suite is in `test/`.

## Commit messages

- Imperative mood: "add retry policy", not "added retry policy"
- Lowercase first letter
- Reference issues where applicable: "fix #42: ..."
