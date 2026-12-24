import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mdPath = path.join(__dirname, 'omixelo-company-profile.md');

export const knowledgeTool = {
  type: 'function',
  name: 'search_knowledge',
  description:
    'Search Omixelo company knowledge when the caller asks about Omixelo or follows up on its services, team, contact info, podcast, or education. Not for general questions.',
  parameters: {
    type: 'object',
    required: ['query'],
    properties: { query: { type: 'string' } }
  }
};

// Split the Markdown file into sections by ## headings
const chunks = fs.existsSync(mdPath)
  ? fs
      .readFileSync(mdPath, 'utf8')
      .split(/\n(?=## )/)
      .map((s) => s.trim())
      .filter(Boolean)
  : [];

export function createRetriever() {
  return async (query) => {
    if (typeof query !== 'string' || !query.trim() || !chunks.length) {
      return { matches: [] };
    }

    const words = query
      .toLowerCase()
      .split(/\W+/)
      .filter((w) => w.length > 2);

    const scored = chunks
      .map((text) => {
        const lower = text.toLowerCase();
        const score = words.reduce((sum, w) => sum + (lower.includes(w) ? 1 : 0), 0);
        return { text, score };
      })
      .sort((a, b) => b.score - a.score);

    const top = scored.slice(0, 3).map((item) => item.text);
    return { matches: top };
};
}
