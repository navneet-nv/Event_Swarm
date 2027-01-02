import { createMailLinks } from '../../src/modules/messages/mail-links.ts';

export const LINK_SECRET = 'only-for-tests-0123456789abcdef-0123';
export const testLinks = createMailLinks({
  WEB_ORIGIN: 'http://localhost:5273',
  API_ORIGIN: 'http://localhost:4100',
  RENDER_EXTERNAL_URL: undefined,
  LINK_SECRET,
});
