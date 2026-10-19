# JavaScript style

This project uses an adapted subset of the [Google JavaScript Style Guide](https://google.github.io/styleguide/jsguide.html) for all first-party browser JavaScript, the Node.js server, tests, and tool configuration. It replaces the previous Felix Geisendörfer baseline. The exceptions below mean this is not a claim of full Google Style compliance.

Google's JavaScript guide is no longer maintained and recommends TypeScript. This project remains JavaScript; adopting these conventions does not require a language migration.

## Commands

- `npm run format` formats first-party JavaScript with Prettier, then applies ESLint fixes. ESLint is the final authority where formatting differs.
- `npm run style:check` checks the same code without modifying files.
- `npm test` runs behavior tests and rendering regression checks.

Run `npm install` after pulling dependency changes. Third-party code in `node_modules` is excluded.

## Formatting and language conventions

Use two-space block indentation, LF line endings, final newlines, semicolons, single-quoted ordinary strings, and same-line opening braces. Always use braces for control statements. Use no padding inside object literals, destructuring braces, or named imports: `import {fileKind} from './files.js';`. Use trailing commas in multiline lists, including arguments and parameters. Omit parentheses around a single simple arrow parameter; retain them for destructuring, default parameters, or multiple parameters.

Use `const` by default and `let` for reassignment, one variable per declaration, and strict equality. Keep ES module imports together at the top and include relative file extensions. Prefer named exports for application APIs. Use array and object literals, rest parameters, and spread syntax instead of their older alternatives. Do not use `var`, `with`, dynamic evaluation, primitive wrapper constructors, or changes to built-in prototypes. Throw Error objects; switch statements need a default case and must not fall through accidentally. These rules are checked by ESLint.

Use descriptive lowerCamelCase names for variables, parameters, and functions; UpperCamelCase for classes; and CONSTANT_CASE for module-level immutable constants. A `const` binding alone does not make a mutable object a constant. Keep functions focused. Use arrow callbacks when they make local operations clear. Use JSDoc to explain exported APIs with non-obvious parameters, return values, or side effects; comments should explain intent and lifecycle constraints. Naming, API documentation, and function design require review as well as linting.

## Project exceptions

- This app uses standard ES modules. Google's Closure modules, compiler annotations, and Google-internal tooling requirements do not apply. Tool configuration may use a default export where the tool requires it.
- Aim for 80 columns. Lint excludes URLs, regular expressions, and literal/template strings to preserve their content. Existing HTML templates retain their whitespace because it is part of generated markup.
- Prettier controls expression wrapping. Continuation lines use its layout rather than Google's mandatory four-space minimum continuation indent. ESLint applies two-space syntactic indentation and skips template-literal internals.
- Existing file names and public export names remain stable to preserve imports and compatibility.
- JSDoc is selective rather than mandatory for every function; comprehensive Closure type annotations are not required.
- Single-quoted strings may use double quotes when that avoids escaping an apostrophe.

The shared ESLint and Prettier configuration defines the enforceable baseline. Do not add blanket lint suppressions to bypass it.

## Regression coverage

The rendering regression fixture contains SHA-256 hashes of the pre-refactor markup. It covers connections, group chat, direct messages, personal and group calendars, file cards, and an empty search. It checks exact generated markup using fixed dates and escaped file names, without a browser, allowing only the intentionally added Meetings tab. Meeting views have separate content assertions. It does not replace browser interaction tests. Update those fixtures only for intentional UI changes, after inspecting the change.


## Hosted application

The same conventions apply to `server/production`, the hosted browser adapter, and production integration tests. `npm test` includes an embedded PostgreSQL-engine test and HTTP integration checks; it needs permission to bind loopback sockets. See `DEPLOYMENT.md` for container and real-browser acceptance checks that are separate from the automated suite.
