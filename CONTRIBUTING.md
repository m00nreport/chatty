# Contributing

Bugs, ideas and pull requests are all welcome.

## A bug or an idea

Open an [issue](https://github.com/m00nreport/chatty/issues/new/choose). For a
bug, the most useful things are your Chatty version, your system, and the steps
that lead to it. Please remove anything private from logs and screenshots.

A security problem is better reported in private, as [SECURITY.md](SECURITY.md)
says.

## A pull request

- **Small fixes:** just send one.
- **Anything larger:** open an issue first, so we can agree on it before you
  spend the time.

[DEVELOPING.md](DEVELOPING.md) says how to build, run and test. Before you send
it, please check that `npm run typecheck`, `npm run build` and `npm test` pass,
and add a test for what you changed where one is possible.

GitHub then runs the same on Linux, Windows and macOS. It starts only after we
have looked at the change, so it can take a while before you see a result.

**How it gets merged.** We work in a repository of our own and copy the source
here with every release. So a pull request is not merged with the button: we
apply it there, name you as an author of that change in the changelog, and it
arrives here with the next release. The pull request is then closed with a note
saying which version has it.

## Two rules for the code

- **Never read the user's Claude sign-in.** Chatty runs the `claude` program and
  lets it sign in by itself. Code that opens its credentials, or makes a request
  to Anthropic with them, cannot be accepted
  ([Anthropic's rules](https://code.claude.com/docs/en/legal-and-compliance)).
- **Do not copy from closed programs.** Not from the `claude` program, not from
  Anthropic's extension or desktop app. Something you saw on screen is fine;
  something you found by opening their files is not.

By sending a change you agree that it is released under this repository's
[MIT licence](LICENSE).
