/**
 * What Claude is told when someone presses "What can Chatty do?" on an empty
 * tab.
 *
 * Claude knows Claude Code and knows nothing of this panel, so asked bare it
 * describes Claude Code, or Anthropic's own extension, and calls that Chatty.
 * The answer has to come from somewhere that knows, and the README is that
 * place: it ships in the VSIX (`.vscodeignore` lets it through for the store)
 * and is rewritten every release, so a tour drawn from it moves when the
 * product does and nothing here has to be kept in step with it.
 *
 * It goes into the system prompt of that one session rather than into the
 * message, so the bubble reads as the question the user pressed and not as
 * seventeen kilobytes of markdown. The cost of that is stated where it is
 * set: a session reopened after a reload is rebuilt without it.
 */

/**
 * The README as Claude should read it. The badges and the logo are HTML for
 * the store and say nothing; a screenshot's URL is an asset the model can
 * neither see nor use, but its alt text says where a thing sits in the panel,
 * which is half of what a tour is for.
 */
function readable(readme: string): string {
  return readme
    .replace(/<p\b[\s\S]*?<\/p>/g, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '(Screenshot: $1)')
    .replace(/(\r?\n){3,}/g, '\n\n')
    .trim();
}

/** `ru` as "Russian (ru)", so the instruction does not rest on the model decoding a locale. */
function languageName(code: string): string {
  try {
    const name = new Intl.DisplayNames(['en'], { type: 'language' }).of(code);
    return name && name !== code ? `${name} (${code})` : code;
  } catch {
    return code;
  }
}

/** The text appended to the tour session's system prompt. `language` is `vscode.env.language`. */
export function tourGuide(readme: string, language: string): string {
  return [
    'The user pressed "What can Chatty do?" on the opening screen of this panel. The panel is Chatty, the VS Code extension this session runs inside: it runs Claude Code and adds its own views around it. Chatty\'s own guide follows.',
    'Answer with a short tour of what Chatty does, taken ONLY from this guide - never from what you know of Anthropic\'s own Claude Code extension or any other, which are different products. Group it into a few short sections, lead each item with what the user gets, and say where in the panel to find it when the guide says. Leave out installing and accounts unless asked. Do not read files or run tools for this: everything needed is below.',
    'Answer later questions about Chatty from the guide too, and when it does not cover something, say so rather than guess.',
    `Write in ${languageName(language)}, the language VS Code is set to, unless the user writes in another.`,
    `<chatty-guide>\n${readable(readme)}\n</chatty-guide>`,
  ].join('\n\n');
}
