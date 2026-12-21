export function languageAcknowledgement(locale) {
  return locale === 'si-LK'
    ? 'හරි, අපි සිංහලෙන් කතා කරමු.'
    : 'Okay, let’s continue in English.';
}

export function languageOnly(text) {
  const words = text.toLowerCase().replace(/[.,!?]+/g, ' ').trim().replace(/\s+/g, ' ');
  return /^(?:(?:can|could|shall|would) (?:you|we) )?(?:please )?(?:(?:continue|switch|reply|answer|respond|speak|talk|use|excuse|change) )?(?:(?:(?:the|our|this) )?(?:conversation|call|language) )?(?:in |to |the )?(?:english|sinhala|sinhalese)(?: language)?(?: please)?$|^(?:සිංහල|සිංහලෙන්|ඉංග්‍රීසියෙන්|ඉංග්රිසියෙන්)(?: කතා ?(?:කරන්න|කරමු|කමු|කරන්න පුළුවන්ද))?$/u.test(words);
}

// This closure belongs to exactly one call. Only explicit requests override the initial language.
export function languageSelector(initial = 'si-LK') {
  let pinned;
  return (text, detected) => {
    const t = text
      .toLowerCase()
      .replace(/[’]/g, "'")
      .replace(/\b(the |our |this )?(conversation|call|language) (in|to) /g, '$3 ')
      .replace(/[.,!?।]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const target = [
      ...t.matchAll(
        /(?:^| )(english|sinhala|sinhalese|සිංහල(?:ෙන්|ට|ින්)?|ඉංග්‍රීසි(?:යෙන්|යට)?|ඉංග්රිසි(?:යෙන්|යට)?|ඉංග්ලිෂ්|ඉංග්‍රීසිවලින්)(?= |$)/gu,
      ),
    ].at(-1);
    if (target) {
      const rest = t.replace(target[1], '').trim();
      const request = languageOnly(t) ||
        /^(please |in |to )?(english|sinhala|sinhalese)( please)?$/.test(t) ||
        /\b(switch|change|speak|talk|answer|reply|respond|continue|use|communicate)( to| in| back to| with me in| the language to| from (?:english|sinhala|sinhalese) to)? (english|sinhala|sinhalese)\b/.test(
          t,
        ) ||
        /^(සිංහලෙන්|ඉංග්‍රීසියෙන්|ඉංග්රිසියෙන්)$|කතා ?(කර|කමු)|කියන්න|මාරු ?(කර|වෙ)|උත්තර දෙ|පිළිතුරු දෙ|පුළුවන්ද/u.test(
          t,
        ) ||
        !rest;
      if (request && !/\b(don't|do not|stop|never|not|can't|cannot)\b|එපා/u.test(t)) {
        pinned = /^(english|ඉංග්)/u.test(target[1]) ? 'en-US' : 'si-LK';
      }
    }
    if (pinned) return pinned;
    if (!/\p{L}/u.test(t)) return initial;
    if (/[\u0d80-\u0dff]/.test(t)) pinned = 'si-LK';
    else if (detected === 'si-LK' || detected === 'en-US') pinned = detected;
    else if (/[a-z]{2}/.test(t)) pinned = 'en-US';
    return pinned || initial;
  };
}
