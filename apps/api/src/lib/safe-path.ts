import { scrub } from '@elswarm/shared';

/** The address of a request without what it may hide: a permission, or what was typed. */
export const safePath = (url: string): string =>
  scrub(
    (url.split('?')[0] ?? '').replace(
      /\/(uploads|downloads|voice|unsubscribe|phone|tickets|calendar)\/.+/,
      '/$1/[secret]',
    ),
  );
