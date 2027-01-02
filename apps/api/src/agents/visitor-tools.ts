import { z } from 'zod';
import type { ArticleSearch } from '../modules/helpline/helpline.service.ts';
import { addOpenQuestion } from '../modules/helpline/helpline.service.ts';
import { ORGANIZER_TOOLS, tool, type Tool } from './tools.ts';

const MAX_FOUND = 4;

/**
 * What the helpline can do for visitors: read what is public, and ask a person. The schedule is the same
 * tool as for organisers, but the context of a visitor leaves out the drafts (see context.ts).
 */
export function createVisitorTools(search: ArticleSearch): readonly Tool[] {
  const searchArticles = tool({
    name: 'search_articles',
    kind: 'read',
    label: 'Looks it up',
    description:
      'Searches what the organisers wrote about the event: the way there, food, rules, Wi-Fi and so on. Use it for everything that is not in the schedule. Each result has a number for naming it as the source.',
    allow: 'event:view',
    input: z.strictObject({ question: z.string().min(1).max(500) }),
    async run(context, { question }) {
      const scope = { organizationId: context.org.id, eventId: context.eventId };
      const found = await search(scope, question, MAX_FOUND);
      const results = found.map(({ title, text }) => {
        context.sources.push(title);
        return { number: context.sources.length, title, text };
      });
      return {
        result:
          results.length > 0
            ? { results }
            : { results, note: 'Nothing fits. Say that you do not know, and use ask_a_person.' },
      };
    },
  });
  const askAPerson = tool({
    name: 'ask_a_person',
    kind: 'propose',
    label: 'Passes the question on',
    description:
      'Puts a question on the list of the organisers, when neither the schedule nor the articles answer it. Write it as one clear question, without names or contact details. Nobody answers at once.',
    allow: 'event:view',
    input: z.strictObject({ question: z.string().min(3).max(300) }),
    async run(context, { question }) {
      const scope = { organizationId: context.org.id, eventId: context.eventId };
      await addOpenQuestion(scope, question);
      return { result: { status: 'The organisers can see the question now.' } };
    },
  });
  const findSessions = ORGANIZER_TOOLS.filter(({ name }) => name === 'find_sessions');
  return [...findSessions, searchArticles, askAPerson];
}
