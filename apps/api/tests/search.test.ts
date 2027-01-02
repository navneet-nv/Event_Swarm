import { describe, expect, it } from 'vitest';
import {
  findByMeaning,
  findByWords,
  fuse,
  similarity,
  toParts,
  wordsOf,
  type Part,
} from '../src/modules/helpline/search.ts';

const part = (title: string, text: string): Part => ({ articleId: title, title, text });
const PARTS = [
  part('Parking', 'You can park for free behind the main gate. Bicycles go next to the library.'),
  part('Wi-Fi', 'The network is called DemoFest. Ask for the password at the front desk.'),
  part(
    'Food',
    'Lunch is from 12 to 1 in the canteen. Vegetarian and vegan food is there every day.',
  ),
  part('खाना', 'दोपहर का खाना कैंटीन में मिलता है।'),
  part('Certificates', 'Everybody who was there on both days gets a certificate by email.'),
];
const titles = (question: string) => findByWords(question, PARTS, 3).map(({ title }) => title);

describe('finding by words', () => {
  it.each([
    ['Where can I park my car?', 'Parking'],
    ['is there parking', 'Parking'],
    ['wifi password?', 'Wi-Fi'],
    ['do you have vegan food', 'Food'],
    ['खाना कहाँ मिलेगा?', 'खाना'],
    ['Will I get certificates?', 'Certificates'],
  ])('%s', (question, title) => {
    expect(titles(question)[0]).toBe(title);
  });

  it('finds nothing where nothing fits', () => {
    expect(titles('Who won the football game?')).toEqual([]);
    expect(titles('what is this')).toEqual([]);
    expect(findByWords('parking', [], 3)).toEqual([]);
  });

  it('knows that a rare word says more than a common one', () => {
    const parts = [part('1', 'room room room'), part('2', 'room lift'), part('3', 'room'), part('4', 'room')];
    expect(findByWords('lift room', parts, 1)[0]?.title).toBe('2');
  }); // prettier-ignore

  it('keeps the signs of Hindi letters together', () => {
    expect(wordsOf('कैंटीन में खाना')).toEqual(['कैंटीन', 'खाना']);
  });
});

describe('finding by meaning', () => {
  it('orders by how near two texts are, and leaves out what is far away', () => {
    const near = { ...part('near', 'a'), vector: [1, 0.1] };
    const nearer = { ...part('nearer', 'b'), vector: [2, 0] };
    const far = { ...part('far', 'c'), vector: [0, 1] };
    const unknown = { ...part('unknown', 'd'), vector: null };
    const found = findByMeaning([1, 0], [near, far, nearer, unknown], 5);
    expect(found.map(({ title }) => title)).toEqual(['nearer', 'near']);
    expect(similarity([1, 2], [2, 4])).toBeCloseTo(1);
    expect(similarity([0, 0], [1, 1])).toBe(0);
  });

  it('puts first what both ways find', () => {
    const [a, b, c] = ['a', 'b', 'c'].map((name) => ({ ...part(name, name), score: 1 }));
    if (!a || !b || !c) throw new Error('no parts');
    expect(fuse([[a, b], [c, b]], 2).map(({ title }) => title)[0]).toBe('b'); // prettier-ignore
  });
});

describe('cutting an article', () => {
  it('leaves a short one whole, and cuts a long one between sentences', () => {
    expect(toParts({ id: '1', title: 't', text: 'One.\n\nTwo.' })).toEqual([
      { articleId: '1', title: 't', text: 'One.\nTwo.' },
    ]);
    const long = Array.from({ length: 60 }, (_, n) => `This is sentence number ${n}.`).join(' ');
    const parts = toParts({ id: '1', title: 't', text: long });
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every(({ text }) => text.length <= 900 && text.endsWith('.'))).toBe(true);
    expect(parts.map(({ text }) => text).join(' ')).toBe(long);
  });

  it('cuts also where nobody made a break', () => {
    const parts = toParts({ id: '1', title: 't', text: 'x'.repeat(2000) });
    expect(parts.map(({ text }) => text.length)).toEqual([900, 900, 200]);
  });
});
