export interface GuideSubSection {
  id: string;
  title: string;
  line: number;
}

export interface GuideSection {
  id: string;
  number: string;
  title: string;
  line: number;
  items: GuideSubSection[];
}

export interface GuideIndex {
  sections: GuideSection[];
  idByLine: Map<number, string>;
}

const FENCE_RE = /^\s*(`{3,}|~{3,})/;
const HEADING_RE = /^(#{2,3})\s+(.+?)\s*#*$/;

/** Strip simple markdown inline syntax from headings so index labels stay readable. */
export function cleanHeadingText(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/[*_~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Generate a URL-safe slug from heading text. */
export function slugifyHeading(text: string): string {
  const base = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');

  return base || 'section';
}

/**
 * Extract level-2 chapters and nested level-3 subsections from guide markdown,
 * ignoring headings inside fenced code blocks and mapping 1-based line numbers
 * to deterministic, unique anchor ids.
 */
export function extractGuideIndex(markdown: string): GuideIndex {
  const lines = markdown.split(/\r?\n/);
  const seen = new Map<string, number>();
  const idByLine = new Map<number, string>();
  const sections: GuideSection[] = [];
  let activeFence: string | null = null;
  let currentSection: GuideSection | null = null;

  const uniqueSlug = (title: string): string => {
    const base = slugifyHeading(title);
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base}-${count}`;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const lineNumber = i + 1;

    const fenceMatch = FENCE_RE.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1] ?? '';
      if (activeFence === null) {
        activeFence = marker[0] ?? '`';
      } else if (marker.startsWith(activeFence)) {
        activeFence = null;
      }
      continue;
    }

    if (activeFence !== null) {
      continue;
    }

    const headingMatch = HEADING_RE.exec(line);
    if (!headingMatch) {
      continue;
    }

    const level = headingMatch[1]?.length ?? 0;
    const title = cleanHeadingText(headingMatch[2] ?? '');

    if (!title) {
      continue;
    }

    const id = uniqueSlug(title);
    idByLine.set(lineNumber, id);

    if (level === 2) {
      currentSection = {
        id,
        number: String(sections.length + 1),
        title,
        line: lineNumber,
        items: [],
      };
      sections.push(currentSection);
    } else if (level === 3 && currentSection !== null) {
      currentSection.items.push({
        id,
        title,
        line: lineNumber,
      });
    }
  }

  return { sections, idByLine };
}
