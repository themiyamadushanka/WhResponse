// This closure belongs to exactly one call. Only the opening phrase can select the reply language.
export function languageSelector(initial = 'si-LK') {
  let pinned;
  return (text, detected) => {
    if (pinned) return pinned;
    const t = text
      .toLowerCase()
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
      const request =
        /^(please |in |to )?(english|sinhala|sinhalese)( please)?$/.test(t) ||
        /\b(switch|change|speak|talk|answer|reply|respond|continue|use|communicate)( to| in| back to| with me in| the language to| from (?:english|sinhala|sinhalese) to)? (english|sinhala|sinhalese)\b/.test(
          t,
        ) ||
        /^(සිංහලෙන්|ඉංග්‍රීසියෙන්|ඉංග්රිසියෙන්)$|කතා ?(කර|කමු)|කියන්න|මාරු ?(කර|වෙ)|උත්තර දෙ|පිළිතුරු දෙ|පුළුවන්ද/u.test(
          t,
        ) ||
        !rest;
      if (request && !/\b(don't|do not|stop|never)\b|එපා/u.test(t)) {
        pinned = /^(english|ඉංග්)/u.test(target[1]) ? 'en-US' : 'si-LK';
      }
    }
    if (pinned) return pinned;
    if (!/\p{L}/u.test(t)) return initial;
    if (detected === 'si-LK' || detected === 'en-US') pinned = detected;
    else if (/[\u0d80-\u0dff]/.test(t)) pinned = 'si-LK';
    else if (/[a-z]{2}/.test(t)) pinned = 'en-US';
    return pinned || initial;
  };
}
