/**
 * `show_file`: the model puts a file in front of the user, in the chat.
 *
 * Before this, showing somebody a screenshot meant opening the folder it was
 * saved in, or launching a viewer outside VS Code. The card this draws is the
 * panel's - `previewNames.ts` names it, the reducer finds the call in the
 * stream - and the handler here does one thing: tell the model whether there
 * was anything at that path to show, so a wrong path is corrected in the same
 * turn instead of being described to the user as a card that is not there.
 *
 * The handler does not decide what the card draws. The panel reads the call
 * itself, which is what lets a reopened session rebuild every card from its
 * transcript through the same fold.
 */

import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { lookAt } from './filePreviewRead';
import { PREVIEW_LIMITS, shownAnswer } from './filePreview';
import { PREVIEW_SERVER, SHOW_FILE_TOOL, SHOW_FILE_TOOL_PERMISSION } from './previewNames';
import { failed, said } from './toolResult';
import { formatBytes } from './byteSize';

/**
 * Four of its paragraphs answer questions the first model to use the tool
 * reported having to guess at, on 2026-10-14: what the caption is for (it
 * wrote the file's name and size, which the card already shows), what the
 * caps are (it learned the video one from a refusal), whether several files
 * can go in one turn (it showed twelve in twelve turns), and what a wrong path
 * leaves behind.
 */
export const SHOW_DESCRIPTION = [
  'Show the user a file as a preview right in this chat, where they can enlarge,',
  'copy, save or open it.',
  '',
  'Images (png, jpg, gif, webp, svg, bmp, ico, avif) appear as a picture, videos',
  '(webm, mp4) as a player, and Markdown (md) rendered. Any other file appears as a',
  'card with buttons to open it in VS Code or reveal it in its folder.',
  '',
  `A preview loads images up to ${formatBytes(PREVIEW_LIMITS.image)}, videos up to ${formatBytes(PREVIEW_LIMITS.video)}`,
  `and Markdown up to ${formatBytes(PREVIEW_LIMITS.markdown)}. A larger file still gets a card, without the`,
  'preview, so trim or compress a long recording before showing it.',
  '',
  'Use it whenever the point is that the user SEES a file: a screenshot you took,',
  'a recording, a chart or a report you wrote, or anything they asked to be shown.',
  'Use it instead of opening a folder, launching an image viewer, or only naming',
  'the path in your reply.',
  '',
  'To show several files, make several calls in one message: the cards appear in',
  'the order of the calls.',
  '',
  'A path with no file behind it shows nothing and returns an error, so call again',
  'with the right path - no broken card is left in the chat.',
  '',
  'The file is read from disk each time the chat is drawn. Do not delete it after',
  'showing it, and save a new version under a new name rather than over the old',
  'one, since overwriting a file changes every earlier preview of it.',
].join('\n');

/**
 * Added to Claude Code's prompt while the switch is on. One habit, stated where
 * the decision is made: the moment of wanting to show something is the moment
 * the model otherwise reaches for `start` or `open`.
 */
export const PREVIEW_PROMPT = [
  `To show the user a file - a screenshot, a recording, an image, a Markdown report -`,
  `call ${SHOW_FILE_TOOL_PERMISSION} with its path. It appears as a preview in this chat.`,
  'Prefer it to opening a folder or a viewer, and use it whenever the user asks to see a file.',
].join(' ');

/**
 * `root` is the session's working folder, which a relative path is read
 * against - the same folder the model's own tools resolve one in.
 */
export function createPreviewServer(root: string) {
  return createSdkMcpServer({
    name: PREVIEW_SERVER,
    version: '1.0.0',
    tools: [
      tool(
        SHOW_FILE_TOOL,
        SHOW_DESCRIPTION,
        {
          path: z.string().describe('The file to show: absolute, or relative to the working folder.'),
          caption: z
            .string()
            .optional()
            .describe(
              'One short line under the preview: what to look at, or why it is shown. The card ' +
                'already shows the file name and size, so do not repeat them. Optional.'
            ),
        },
        async (args) => {
          const path = String(args.path);
          const looked = await lookAt(root, path);
          const answer = shownAnswer(path, looked);
          // An error when nothing was there, so the panel can take the card
          // away: it is drawn from the call, before this answer exists.
          return looked.state === 'file' ? said(answer) : failed(answer);
        },
        // Loaded up front, like the plan and terminal tools: the moment to show
        // a file is the moment the model would otherwise open a folder, and a
        // tool it has to search for first is one it finds afterwards.
        { alwaysLoad: true }
      ),
    ],
  });
}
