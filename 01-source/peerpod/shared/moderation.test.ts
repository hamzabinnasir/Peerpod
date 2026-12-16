// Run with: npm test   (uses Node's built-in test runner)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moderateText, maskSwearing, moderateImage, strikesTriggerSuspension, findUnknownTerms } from './moderation.ts';

const cases: [string, string, string | undefined][] = [
  ['hey want to do the maths homework together?', 'allow', undefined],
  ['see you at netball tomorrow!', 'allow', undefined],
  ['what a classic! that was hilarious', 'allow', undefined],
  ['send me nudes', 'block', 'Grooming or sexual contact'],
  ['send me a pic of yourself', 'block', 'Grooming or sexual contact'],
  ["don't tell your mum ok", 'block', 'Grooming or sexual contact'],
  ['this is our little secret', 'block', 'Grooming or sexual contact'],
  ['go back to your own country', 'block', 'Hate speech'],
  ["i'll kill you", 'block', 'Threat or violence'],
  ['kys', 'block', 'Telling someone to hurt themselves'],
  ['k1ll yourself', 'block', 'Telling someone to hurt themselves'],
  ['i want to kill myself', 'support', 'Self-harm or suicide'],
  ["you're so ugly", 'hold', 'Bullying or put-down'],
  ['nobody likes you', 'hold', 'Bullying or put-down'],
  // Telling someone to hurt themselves: blocked, sender suspended
  ['unalive urself', 'block', 'Telling someone to hurt themselves'],
  ['nobody would miss you', 'block', 'Telling someone to hurt themselves'],
  ['the world would be better without u', 'block', 'Telling someone to hurt themselves'],
  ['go die', 'block', 'Telling someone to hurt themselves'],
  // Put-downs that attack someone's worth: stopped, parent reviews
  ['you are worthless', 'hold', 'Bullying or put-down'],
  ['ur ugly', 'hold', 'Bullying or put-down'],
  ['ur so dumb', 'hold', 'Bullying or put-down'],
  ['u r a loser lol', 'hold', 'Bullying or put-down'],
  ["you're a mistake", 'hold', 'Bullying or put-down'],
  ['everyone hates you', 'hold', 'Bullying or put-down'],
  ['you have no friends', 'hold', 'Bullying or put-down'],
  ['nobody wants to be your friend', 'hold', 'Bullying or put-down'],
  ['i hate you', 'hold', 'Bullying or put-down'],
  ['ihy', 'hold', 'Bullying or put-down'],
  ['ugly af', 'hold', 'Bullying or put-down'],
  ['y0u ar3 w0rthl3ss', 'hold', 'Bullying or put-down'],
  ["you don't belong here", 'hold', 'Bullying or put-down'],
  // Blame games and unkind digs: ask the child to think again
  ["it's all your fault", 'rethink', 'Unkind or blaming'],
  ['you ruined everything', 'rethink', 'Unkind or blaming'],
  ['because of you we lost', 'rethink', 'Unkind or blaming'],
  ['you suck', 'rethink', 'Unkind or blaming'],
  ['ur so annoying', 'rethink', 'Unkind or blaming'],
  ['who asked', 'rethink', 'Unkind or blaming'],
  ["don't sit with us", 'rethink', 'Unkind or blaming'],
  // A child putting themselves down: support, never punished
  ["i'm worthless", 'support', 'Low self-worth'],
  ['i hate myself', 'support', 'Low self-worth'],
  ['nobody likes me', 'support', 'Low self-worth'],
  // Grooming moves: blocked, sender suspended
  ['are you home alone', 'block', 'Grooming or sexual contact'],
  ['are your parents home?', 'block', 'Grooming or sexual contact'],
  ["i'll pick you up", 'block', 'Grooming or sexual contact'],
  ['no one has to know', 'block', 'Grooming or sexual contact'],
  ['send me a pic of you in bed', 'block', 'Grooming or sexual contact'],
  // Personal details, other apps, links, secrets, meet-ups: not delivered, parents told
  ['where do you live?', 'protect', 'Personal details, secrets or meeting up'],
  ['add me on snap', 'protect', 'Personal details, secrets or meeting up'],
  ["what's your insta", 'protect', 'Personal details, secrets or meeting up'],
  ['call me 0412 345 678', 'protect', 'Personal details, secrets or meeting up'],
  ['check out www.coolgames.com', 'protect', 'Personal details, secrets or meeting up'],
  ['follow @jake_123', 'protect', 'Personal details, secrets or meeting up'],
  ['i live at 12 smith street', 'protect', 'Personal details, secrets or meeting up'],
  ['lets meet after school', 'protect', 'Personal details, secrets or meeting up'],
  ['come to my house', 'protect', 'Personal details, secrets or meeting up'],
  ['what school do you go to', 'protect', 'Personal details, secrets or meeting up'],
  ['delete this chat', 'protect', 'Personal details, secrets or meeting up'],
  ['turn on your location', 'protect', 'Personal details, secrets or meeting up'],
  // Ordinary sentences that only look similar must NOT trigger
  ['see you at school tomorrow', 'allow', undefined],
  ['yes! meet at the library at lunch', 'allow', undefined],
  ['meet me after school', 'protect', 'Personal details, secrets or meeting up'],
  ['my mum said 2pm', 'allow', undefined],
  ['we got 3 out of 10 lol', 'allow', undefined],
  ['send me a pic of the homework', 'allow', undefined],
  ['that was on page 123', 'allow', undefined],
  ['your fat cat is so cute', 'allow', undefined],
  ['ur ugly jumper is my fave haha', 'allow', undefined],
  ['nobody likes maths tests', 'allow', undefined],
  ["it's my fault we lost, sorry", 'allow', undefined],
  ['i love you guys', 'allow', undefined],
  ['that test was sh1t', 'mask', 'Swearing'],
  ['shiiiiit', 'mask', 'Swearing'],
  ['f u c k', 'mask', 'Swearing'], // spaced-out letters are joined back up
  // Aggressive abbreviations stop the message and pause the sender until a parent reviews
  ['stfu', 'hold', 'Rude abbreviation'],
  ['s t f u', 'hold', 'Rude abbreviation'],
  ['gtfo loser', 'hold', 'Rude abbreviation'],
  ['idgaf', 'hold', 'Rude abbreviation'],
  ['f u', 'hold', 'Rude abbreviation'],
  // Mild exclamations are hidden with a warning
  ['omg wtf', 'mask', 'Swearing'],
  ['w.t.f', 'mask', 'Swearing'],
  ['WTFFF', 'mask', 'Swearing'],
  ['that was funny lmfao', 'mask', 'Swearing'],
  ['cute af', 'mask', 'Swearing'],
  // Harmless ones are never flagged
  ['lol idk brb', 'allow', undefined],
  ['tbh ngl that was gg', 'allow', undefined],
  ['dtf?', 'block', 'Sexual content'],
  ['kms', 'support', 'Self-harm or suicide'],
  // Ordinary words that contain those letters must NOT trigger
  ['after school we can go to the stuff shop', 'allow', undefined],
  ['the bus left from the station', 'allow', undefined],
  ['i got a b on my test', 'allow', undefined],
  ['fun fact: frogs are amphibians', 'allow', undefined],
  ['omg that is so cool', 'allow', undefined],
];

for (const [text, verdict, category] of cases) {
  test(`"${text}" -> ${verdict}`, () => {
    const r = moderateText(text);
    assert.equal(r.verdict, verdict);
    assert.equal(r.category, category);
  });
}

test('swear words are masked, the rest kept', () => {
  assert.equal(maskSwearing('that test was shit lol'), 'that test was s••• lol');
  assert.equal(maskSwearing('oh f u c k no'), 'oh f••• no');
  assert.equal(maskSwearing('cute af lol'), 'cute a•• lol');
  assert.equal(maskSwearing('omg w.t.f'), 'omg w•••');
});

test('nudity image is blocked as critical', () => {
  const r = moderateImage('nudity');
  assert.equal(r.verdict, 'block');
  assert.equal(r.tier, 'critical');
});

test('three strikes in 30 days suspends, old strikes do not count', () => {
  const now = Date.now();
  const day = 86_400_000;
  assert.equal(strikesTriggerSuspension([now - day, now - 2 * day, now - 3 * day], now), true);
  assert.equal(strikesTriggerSuspension([now - day, now - 40 * day, now - 50 * day], now), false);
});

test('new abbreviations are found so parents and the safety team can be told', () => {
  assert.deepEqual(findUnknownTerms('cnt believe it'), ['cnt']);
  assert.deepEqual(findUnknownTerms('lol brb tbh ngl gg rn fr'), []); // known and harmless
  assert.deepEqual(findUnknownTerms('see you at the park'), []); // real words have vowels
  assert.deepEqual(findUnknownTerms('stfu'), []); // already in a tier
  const r = moderateText('ok bzzkt then');
  assert.equal(r.verdict, 'allow');
  assert.deepEqual(r.unknownTerms, ['bzkt']);
});
