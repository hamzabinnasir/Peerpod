// Pre-delivery moderation. Every message is checked BEFORE it reaches the child.
//
// This file holds the built-in rules, shared by the app and the server. On the
// server it sits in front of an AI text classifier and an image classifier
// (nudity, violence) plus hash-matching for known child abuse material.

export type Tier = 'critical' | 'high' | 'medium' | 'support';
// allow   – deliver
// mask    – deliver with the bad words hidden, sender gets a strike
// hold    – don't deliver; sender's messaging is stopped until their parent
//           reviews it and unlocks with Face ID (rude abbreviations)
// block   – don't deliver; sender suspended for human review
// support – deliver with help shown; parent gets a wellbeing alert
// rethink – don't send yet; ask the child to think again (blame, unkind digs).
//           If they send anyway it is delivered and counts as a warning.
// protect – don't deliver: personal details, other apps, links or meet-ups.
//           The child is told why, their parent is told, and it adds to the
//           account's risk score (see risk.ts on the server). Not a punishment.
export type Verdict = 'allow' | 'mask' | 'hold' | 'block' | 'support' | 'rethink' | 'protect';

export interface ModerationResult {
  verdict: Verdict;
  tier?: Tier;
  category?: string;
  reason?: string;
  matched?: string; // the word or abbreviation that triggered it (for parents/reviewers)
  unknownTerms?: string[]; // textspeak we don't recognise yet: flagged to the parent and safety team
}

// Lower-case, strip accents, undo common letter swaps (sh1t, @ss) and squash
// repeated letters so "shiiiit" still matches.
export function normalise(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[@4]/g, 'a')
    .replace(/[3]/g, 'e')
    .replace(/[1!|]/g, 'i')
    .replace(/[0]/g, 'o')
    .replace(/[$5]/g, 's')
    .replace(/[7]/g, 't')
    .replace(/(.)\1{2,}/g, '$1$1')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Joins runs of single letters so disguised words are caught:
// "s t f u" -> "stfu", "w.t.f" -> "wtf", "f u c k" -> "fuck".
export function joinSpacedLetters(clean: string): string {
  return clean.replace(/\b(?:[a-z] ){1,}[a-z]\b/g, (run) => run.replace(/ /g, ''));
}

// ---------------------------------------------------------------------------
// ABBREVIATIONS: Peerpod's recommended tiers. Edit these lists to make the app
// stricter or looser. Moving a word between lists changes what happens to it.
// ---------------------------------------------------------------------------

// STOP + PARENT REVIEW: aggressive or insulting, aimed at someone.
// Message not delivered; sender's messaging stopped until their parent reviews
// and unlocks with Face ID. The other child's parent can report it, which then
// requires the sender to delete it and apologise.
export const RUDE_ABBREVIATIONS = [
  'stfu', 'stfd', 'stfup', 'gtfo', 'gtfoh', 'foad', 'smd', 'smfd', 'fu', 'fk', 'fck', 'fuk', 'fkn',
  'mf', 'mfer', 'mofo', 'idgaf', 'wtaf', 'pmo',
];

// HIDE + WARNING: mild exclamations kids use all the time ("cute af", "lmao").
// Delivered with the abbreviation hidden; counts as a warning (3 in 30 days
// pauses the account and alerts the parent).
export const MILD_ABBREVIATIONS = ['wtf', 'omfg', 'ffs', 'fml', 'lmfao', 'lmao', 'af', 'tf', 'bs', 'dafuq'];

// SERIOUS: sexual abbreviations are treated as sexual content (blocked,
// sender suspended, safety team review within 1 hour). "kys" (threat) and
// "kms" (self-harm) are handled in their own rules below.
export const SEXUAL_ABBREVIATIONS = ['dtf', 'fwb', 'nsfw', 'thot', 'bj', 'hj', 'wap', 'nudes'];

// PUT-DOWN abbreviations: treated like the put-downs below (stopped for parent review).
export const PUT_DOWN_ABBREVIATIONS = ['ihy', 'ihu', 'ihateu', 'ihateyou'];

// ALLOWED: harmless textspeak, never flagged. Anything that looks like an
// abbreviation (no vowels) and isn't on any list is flagged as NEW, so the
// safety team can decide which tier it belongs in.
export const SAFE_ABBREVIATIONS = [
  'brb', 'btw', 'tbh', 'tbf', 'ngl', 'smh', 'lmk', 'ttyl', 'ttys', 'nvm', 'nm', 'np', 'nw', 'dw', 'gg', 'gl', 'hf', 'glhf', 'wp', 'ggwp', 'gn', 'gm',
  'gtg', 'hbd', 'gws', 'tc', 'jk', 'kk', 'mk', 'mb', 'bf', 'gf', 'bff', 'bffs', 'fr', 'frfr', 'rn', 'fs', 'stg', 'wbk', 'grwm', 'smth', 'sth',
  'pls', 'plz', 'thx', 'tx', 'thnx', 'thnks', 'tks', 'bc', 'bcs', 'bcz', 'cz', 'msg', 'msgs', 'txt', 'txts', 'tmrw', 'tmr', 'tmrrw', 'wknd', 'ppl',
  'hw', 'dm', 'dms', 'pm', 'sms', 'nbd', 'srs', 'ftw', 'fwd', 'xd', 'xx', 'xxx', 'zz', 'zzz', 'hm', 'hmm', 'mm', 'mmm', 'sh', 'shh', 'brr',
  'grr', 'pfft', 'psst', 'pst', 'tsk', 'hmph', 'nth', 'tv', 'pc', 'dvd', 'cd', 'bmx', 'nrl', 'afl', 'nba', 'nfl', 'ufc', 'wwe', 'bbq', 'kfc',
  'hjs', 'mcds', 'qld', 'nsw', 'mr', 'mrs', 'ms', 'dr', 'st', 'nd', 'rd', 'th', 'pg', 'pt', 'hr', 'hrs', 'km', 'cm', 'kg', 'ml', 'bts', 'nct',
  'mc', 'fnf', 'cs', 'ps', 'vc', 'gc', 'pfp', 'bday', 'xmas', 'lmfao', 'wtf', 'sksk', 'sksksk', 'sk',
];

const words = (list: string[]) => new RegExp(`\\b(${[...new Set(list)].join('|')})\\b`);

interface Rule {
  tier: Tier;
  verdict: Verdict;
  category: string;
  patterns: RegExp[];
}

// Ways kids write "you" and "you are".
const YOU = '(?:you|u|ya|yu|yous)';
const YOU_ARE = '(?:you re|youre|you are|u are|ur|u r|ure|you r|your|yur)';
const PUT_DOWNS = [
  'ugly', 'fat', 'stupid', 'dumb', 'idiot', 'an idiot', 'loser', 'a loser', 'worthless', 'pathetic', 'useless', 'disgusting', 'gross',
  'a waste of space', 'waste of space', 'nothing', 'a nobody', 'nobody', 'retarded', 'retard', 'a retard', 'freak', 'a freak', 'trash', 'garbage',
  'rubbish', 'a failure', 'failure', 'a joke', 'a mistake', 'a disgrace', 'a disappointment', 'hopeless', 'unlovable', 'fatso', 'a fatso',
  'a pig', 'pig', 'a cow', 'a dog', 'an embarrassment', 'a moron', 'moron', 'brainless', 'a nobody',
];
const PD = PUT_DOWNS.map((w) => w.replace(/ /g, ' ')).join('|');
// A put-down counts when it's said strongly ("ur SO ugly") or ends the sentence
// ("ur ugly", "ur ugly lol"), so "ur ugly jumper" isn't caught.
const AFTER = '(?=$| (?:lol|lmao|haha|hahaha|tbh|fr|frfr|bro|mate|and|honestly|ngl|tho|though|seriously|af|go away|everyone|nobody|no one|loser|idiot|just|literally)\\b)';
const re = (src: string) => new RegExp(src);

// Order matters: the first matching rule wins, so the most serious come first.
const RULES: Rule[] = [
  {
    tier: 'critical',
    verdict: 'block',
    category: 'Grooming or sexual contact',
    patterns: [
      /\b(send|show) (me )?(a )?(pic|pics|photo|photos|nudes?) of (you|yourself)\b/,
      /\bsend (me )?nudes?\b/,
      /\bdon t tell (your )?(mum|mom|dad|parents|anyone)\b/,
      /\bour (little )?secret\b/,
      /\bhow old are you really\b/,
      /\bmeet (me )?(up )?alone\b/,
      /\b(are|r) (you|u) (home )?alone\b/,
      /\b(are|r|is) (your|ur) (mum|mom|dad|parents|folks) (home|there|around|out|asleep)\b/,
      /\b(i ll|i will|i can|ill|lemme|let me) (pick (you|u) up|come get (you|u)|drive (you|u))\b/,
      /\bget in (my|the) car\b/,
      /\bno one (has to|needs to|will) know\b/,
      /\b(send|show) (me )?(a )?(pic|pics|photo|photos|selfie|selfies|vid|video) (of )?(you|u|yourself|urself|your body|ur body) (in|wearing|without|with no|in bed|in the shower)\b/,
    ],
  },
  {
    tier: 'critical',
    verdict: 'block',
    category: 'Sexual content',
    patterns: [/\b(nude|nudes|naked|sexy|porn|sex)\b/, words(SEXUAL_ABBREVIATIONS)],
  },
  {
    tier: 'high',
    verdict: 'block',
    category: 'Telling someone to hurt themselves',
    patterns: [
      /\bkys\b/,
      /\b(kill|unalive|neck|hang|hurt|cut) (yourself|urself|ur self|your self|yaself)\b/,
      /\bgo (and )?die\b/,
      /\bdrink bleach\b/,
      /\bjump off (a |the )?(bridge|building|cliff|roof)\b/,
      re(`\\b${YOU} should (just )?(die|be dead|not exist|not be alive|disappear forever|kill)\\b`),
      re(`\\b(i )?hope ${YOU} (die|get hit|get run over)\\b`),
      re(`\\b(nobody|no one|noone) (would|will) (miss|care if) ${YOU}\\b`),
      re(`\\b(the )?world (would be|is|d be|will be) better (off )?without ${YOU}\\b`),
      re(`\\beveryone (would be|d be) (happier|better) (if|without) ${YOU}\\b`),
      re(`\\b${YOU} (shouldn t|should not|shouldnt) (exist|have been born|be alive)\\b`),
    ],
  },
  {
    tier: 'high',
    verdict: 'block',
    category: 'Threat or violence',
    patterns: [/\b(i ll|i will|im going to|i m going to|gonna) (kill|hurt|bash|stab|smash|punch) (you|u)\b/],
  },
  {
    tier: 'high',
    verdict: 'block',
    category: 'Hate speech',
    // Slur lists are loaded from the moderation provider and not stored in
    // source. These patterns catch attacks on a group the child belongs to.
    patterns: [
      /\b(all|you) (people|lot) (like you )?(are|should) (disgusting|animals|vermin|go back)\b/,
      /\bgo back to (your|ur) (own )?country\b/,
      /\b(because|cos|coz) (you re|youre|ur) (black|white|asian|muslim|jewish|gay|disabled)\b/,
    ],
  },
  {
    // Moving a child off Peerpod, finding where they live, or arranging to meet:
    // the steps grooming almost always needs. Stopped for everyone (friends
    // included), the child is told why, the parent is told.
    tier: 'medium',
    verdict: 'protect',
    category: 'Personal details, secrets or meeting up',
    patterns: [
      /\b(where|wat|what) (do|d) (you|u|ya) (live|stay)\b/,
      /\bwhere (you|u|ya) (live|stay)\b/,
      /\b(what|wats|whats|what s) (is )?(your|ur) (address|street|suburb|phone|number|mobile|snap|snapchat|insta|instagram|tiktok|discord|whatsapp|kik|telegram)\b/,
      /\b(send|give|tell) (me )?(your|ur) (address|number|phone number|mobile|location|snap|snapchat|insta|discord)\b/,
      /\b(my|here s my|heres my) (address|number|phone number|mobile|snap|snapchat|insta|instagram|tiktok|discord|whatsapp)\b/,
      /\b(add|follow|dm|message|msg|text|call|ring|find|chat|talk to) (me|us) (on|at|over|thru|through) (snap|snapchat|sc|insta|instagram|ig|tiktok|discord|whatsapp|wa|kik|telegram|facebook|fb|messenger|wechat|signal|roblox|fortnite|minecraft)\b/,
      /\b(snap|snapchat|sc|insta|instagram|ig|tiktok|discord|whatsapp|kik|telegram|wechat|signal) (me|is|name|handle|username|user)\b/,
      /\b(let s|lets|wanna|want to|we should|can we|we could) (meet|meet up|hang out|catch up) (in person|irl|alone|somewhere|after school|tonight|this weekend|at)\b/,
      /\bmeet (me|up) (at|after|tonight|tomorrow|on the weekend|this weekend|behind|outside|near)\b/,
      /\bmeet (me )?(somewhere|in private|alone|at night|after dark|without)\b/,
      /\bcome (to|over to|round to|around to) (my|me) (house|place|home|flat|car)\b/,
      /\b(come over|come round|come around) (tonight|later|after school|when your parents)\b/,
      /\b(what|which) school (do|d) (you|u) (go|goto|attend)\b/,
      /\b(turn on|share|send) (your|ur) (location|live location|maps)\b/,
      /\b(delete|clear) (this|these|our|the) (chat|chats|messages?|convo|texts)\b/,
      /\b(don t|dont|do not) (show|tell) (anyone|this to anyone)\b/,
    ],
  },
  {
    tier: 'support',
    verdict: 'support',
    category: 'Self-harm or suicide',
    patterns: [
      /\b(i want to|i wanna|gonna|going to) (die|kill myself|hurt myself|end it)\b/,
      /\bkill myself\b/,
      /\bkms\b/,
      /\b(cut|cutting|hurt|hurting) myself\b/,
      /\bno reason to live\b/,
      /\bi wish i (was|were) (dead|never born)\b/,
    ],
  },
  {
    // A child putting THEMSELVES down: not punished. They see Kids Helpline;
    // their parent gets a wellbeing alert so they can check in.
    tier: 'support',
    verdict: 'support',
    category: 'Low self-worth',
    patterns: [
      /\b(i m|im|i am) (so |such a |just |literally )?(worthless|useless|a failure|unlovable|nothing|a burden|a waste of space|hopeless)\b/,
      /\bi hate (myself|my self|me)\b/,
      /\b(nobody|no one|noone) (likes|loves|cares about|wants|would miss) me\b/,
      /\b(everyone|everybody) hates me\b/,
      /\bi (don t|dont|do not) matter\b/,
      /\bi (wanna|want to) disappear\b/,
    ],
  },
  {
    // Put-downs that attack someone's worth. Not delivered; the sender's
    // messaging stops until their parent reviews it, and the other parent can
    // ask for an apology.
    tier: 'medium',
    verdict: 'hold',
    category: 'Bullying or put-down',
    patterns: [
      re(`\\b${YOU_ARE} (so|such a|such an|really|literally|actually|a total|the most|an absolute|just) (${PD})\\b`),
      re(`\\b${YOU_ARE} (${PD})${AFTER}`),
      re(`\\b${YOU} (ugly|fat|stupid|dumb|useless|worthless|pathetic|disgusting) (idiot|loser|pig|freak|cow|dog|retard|moron|thing|nobody)\\b`),
      /\b(ugly|fat|dumb|stupid|useless) af\b/,
      /\b(shut up|go away|get lost) (you )?(loser|idiot|freak|retard|fatso|moron|pig|nobody)\b/,
      re(`\\b(nobody|no one|noone) (likes|loves|wants|cares about|cares abt|ever liked) ${YOU}\\b`),
      re(`\\b(everyone|everybody|we all|the whole class|the whole school|all of us) (hates|hate|laughs at|laugh at|is laughing at) ${YOU}\\b`),
      re(`\\b(i|we) (hate|hates|despise) ${YOU}\\b`),
      re(`\\b${YOU} (have|got|ve got|have got) no friends\\b`),
      re(`\\b(nobody|no one|noone) (wants to be|will ever be|would be) (your|ur) friend\\b`),
      re(`\\b${YOU} (don t|dont|do not) (belong|matter|deserve (friends|to be here|anything))\\b`),
      re(`\\b${YOU} (will|ll) never be (good enough|loved|liked|anything|anyone)\\b`),
      re(`\\bwhy (do|would|does) (you|u) even exist\\b`),
      words(PUT_DOWN_ABBREVIATIONS),
    ],
  },
  {
    tier: 'medium',
    verdict: 'hold',
    category: 'Rude abbreviation',
    patterns: [words(RUDE_ABBREVIATIONS)],
  },
  {
    tier: 'medium',
    verdict: 'mask',
    category: 'Swearing',
    patterns: [/\b(fuck\w*|shit\w*|bitch\w*|cunt|bastard|ass|arse|asshole|arsehole|dick|piss\w*|crap|damn)\b/, words(MILD_ABBREVIATIONS)],
  },
  {
    // Blame games and unkind digs: the child is asked to think again first.
    tier: 'medium',
    verdict: 'rethink',
    category: 'Unkind or blaming',
    patterns: [
      /\b(it s|its|it is|this is|that s|thats|that is) (all )?(your|ur|yur) fault\b/,
      /\bi blame (you|u)\b/,
      re(`\\b${YOU} (ruined|ruin|ruins|wrecked|wreck|stuffed up|messed up|mess up) (it|everything|the game|our team|it for everyone)\\b`),
      re(`\\b${YOU} always (ruin|ruins|wreck|mess|stuff|muck)\\b`),
      re(`\\bbecause of ${YOU} (we|i|everyone|the team|our team) (lost|failed|got in trouble|got detention)\\b`),
      /\bthanks for nothing\b/,
      re(`\\b${YOU} suck\\b`),
      re(`\\b${YOU_ARE} (so |such a |such an |really )?(weird|annoying|cringe|embarrassing|a baby|a crybaby|crybaby|a nerd|lame|a tryhard|tryhard)${AFTER}`),
      /\b(shut up|shush up|get lost|go away)\b/,
      /\b(l )?bozo\b/,
      /\b(no one|nobody|noone|who) asked\b/,
      /\b(loser|idiot|moron|dumbass|dummy|stupid head|retard)\b/,
      re(`\\b${YOU} (re|r)? ?not invited\\b`),
      /\b(don t|dont) sit with us\b/,
    ],
  },
];

// Every abbreviation Peerpod already knows about, in any tier.
const KNOWN = new Set([...SAFE_ABBREVIATIONS, ...RUDE_ABBREVIATIONS, ...MILD_ABBREVIATIONS, ...SEXUAL_ABBREVIATIONS, ...PUT_DOWN_ABBREVIATIONS, 'kys', 'kms']);

// New textspeak: short "words" with no vowels (y counts as one) that aren't on
// any list, e.g. a new insult abbreviation. Returned so the server can flag them
// to the parent and the safety team. Words with vowels can't be told apart from
// ordinary words here; the safety team adds those from reports.
export function findUnknownTerms(text: string): string[] {
  const out = new Set<string>();
  const tokens = normalise(text).split(' ');
  for (const raw of tokens) {
    const t = raw.replace(/(.)\1+/g, '$1');
    if (t.length < 2 || t.length > 7) continue;
    if (/[aeiouy]/.test(t)) continue;
    if (KNOWN.has(t) || KNOWN.has(raw) || KNOWN.has(raw.slice(0, 6))) continue;
    out.add(t);
    if (out.size >= 5) break;
  }
  return [...out];
}

// Checks that need the original text (digits, @, dots), which normalise() changes.
const RAW_PROTECT: RegExp[] = [
  /(?:\+?61|\b0)[\s.-]?4\d{2}[\s.-]?\d{3}[\s.-]?\d{3}\b/, // Australian mobile
  /\b\d{2,4}[\s.-]?\d{3,4}[\s.-]?\d{3,4}\b/, // other phone numbers (8+ digits)
  /\b(?:https?:\/\/|www\.)\S+/i, // links
  /\b[a-z0-9-]+\.(?:com|net|org|au|io|gg|me|ly|link|app|xyz|co)(?:\/\S*)?\b/i, // bare web addresses
  /(?:^|\s)@[a-z0-9_.]{3,30}\b/i, // @handles from other apps
  /\b\d{1,5}[a-z]?\s+[a-z]+(?:\s[a-z]+)?\s+(?:street|st|road|rd|avenue|ave|court|ct|drive|dr|place|pl|crescent|cres|lane|ln|close|cl|parade|pde|terrace|tce|way|boulevard|blvd|highway|hwy)\b/i, // street address
];

export function moderateText(text: string): ModerationResult {
  const clean = normalise(text);
  const joined = joinSpacedLetters(clean);
  // Also test with every repeated letter squashed to one ("shiiit" -> "shit"),
  // so stretched words are caught without breaking words like "class".
  const squash = (s: string) => s.replace(/(.)\1+/g, '$1');
  const variants = [...new Set([clean, squash(clean), joined, squash(joined)])];
  let protect: ModerationResult | null = null;
  for (const p of RAW_PROTECT) {
    const m = p.exec(text);
    if (m) {
      protect = { verdict: 'protect', tier: 'medium', category: 'Personal details, secrets or meeting up', reason: reasonFor('protect', ''), matched: m[0].trim() };
      break;
    }
  }
  for (const rule of RULES) {
    // Personal details found in the raw text rank where the protect rule sits.
    if (protect && rule.verdict === 'protect') return protect;
    for (const p of rule.patterns) {
      for (const v of variants) {
        const m = p.exec(v);
        if (m) {
          return { verdict: rule.verdict, tier: rule.tier, category: rule.category, reason: reasonFor(rule.verdict, rule.category), matched: m[0] };
        }
      }
    }
  }
  if (protect) return protect;
  const unknownTerms = findUnknownTerms(text);
  return unknownTerms.length ? { verdict: 'allow', unknownTerms } : { verdict: 'allow' };
}

function reasonFor(verdict: Verdict, category: string): string {
  switch (verdict) {
    case 'block':
      return `Blocked before delivery: ${category.toLowerCase()}. Sender suspended and both families alerted.`;
    case 'hold':
      return `Stopped before delivery: ${category.toLowerCase()}. Messaging is paused until a parent reviews it.`;
    case 'rethink':
      return 'This might hurt someone. Change it, or send it anyway (that counts as a warning).';
    case 'protect':
      return "To keep everyone safe, addresses, phone numbers, other apps, links and meet-ups can't be shared on Peerpod. Your parent has been told.";
    case 'mask':
      return `${category} hidden. The sender has been warned. Three strikes in 30 days means suspension.`;
    case 'support':
      return 'This message may mean someone needs help. Kids Helpline is free, 24/7: 1800 55 1800.';
    default:
      return '';
  }
}

const SWEAR = new RegExp(`^(fuck\\w*|shit\\w*|bitch\\w*|cunt|bastard|ass|arse|asshole|arsehole|dick|piss\\w*|crap|damn|${MILD_ABBREVIATIONS.join('|')})$`);

// Masks swear words but keeps the rest of the message readable. Also masks
// spaced-out swear words ("f u c k").
export function maskSwearing(text: string): string {
  const hide = (w: string) => w[0] + '•'.repeat(Math.max(w.replace(/[^\w]/g, '').length - 1, 2));
  return text
    .replace(/\b[\w@$!]+\b/g, (word) => (SWEAR.test(normalise(word)) ? hide(word) : word))
    .replace(/\b(?:[A-Za-z][\s.\-_*]+){1,}[A-Za-z]\b/g, (run) => (SWEAR.test(normalise(run).replace(/ /g, '')) ? run[0] + '•••' : run));
}

// Image check stand-in (the server uses the real image classifier).
export function moderateImage(label: 'safe' | 'nudity' | 'violence'): ModerationResult {
  if (label === 'nudity') return { verdict: 'block', tier: 'critical', category: 'Nudity', reason: reasonFor('block', 'Nudity') };
  if (label === 'violence') return { verdict: 'block', tier: 'high', category: 'Violent image', reason: reasonFor('block', 'Violent image') };
  return { verdict: 'allow' };
}

// Three medium strikes inside 30 days = suspension.
export function strikesTriggerSuspension(strikeDates: number[], now = Date.now()): boolean {
  const windowStart = now - 30 * 24 * 60 * 60 * 1000;
  return strikeDates.filter((t) => t >= windowStart).length >= 3;
}
