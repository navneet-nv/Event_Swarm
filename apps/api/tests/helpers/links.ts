import { createCallLinks } from '../../src/modules/calls/call-links.ts';
import { createMailLinks } from '../../src/modules/messages/mail-links.ts';

export const LINK_SECRET = 'only-for-tests-0123456789abcdef-0123';
const env = {
  WEB_ORIGIN: 'http://localhost:5273',
  API_ORIGIN: 'http://localhost:4100',
  RENDER_EXTERNAL_URL: undefined,
  LINK_SECRET,
};
export const testLinks = createMailLinks(env);
export const callLinksTo = (port: number) =>
  createCallLinks({ ...env, API_ORIGIN: `http://127.0.0.1:${port}` });
/** For tests in which nobody is called. */
export const noPhone = { phone: null, callLinks: callLinksTo(1) };
