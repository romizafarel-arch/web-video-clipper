import type { FramingMode } from '../types';

export interface TimedWord {
  word: string;
  start: number;
  end: number;
}

export interface TranscriptCue {
  text: string;
  start: number;
  end: number;
  words: TimedWord[];
}

export interface IllustrationTranscript {
  key: string;
  text: string;
  cues: TranscriptCue[];
}

const LANDSCAPE_ENTRY: IllustrationTranscript = {
  key: '16:9',
  text: 'Satu tujuh. Satu tujuh. Satu tujuh berapa? Tiga. Oh, tuh. Ngobrol begini dong gue.',
  cues: [
    {
      text: 'Satu tujuh. Satu tujuh.',
      start: 0.0,
      end: 1.74,
      words: [
        { word: 'Satu', start: 0.0, end: 0.72 },
        { word: 'tujuh.', start: 0.72, end: 1.08 },
        { word: 'Satu', start: 1.08, end: 1.3 },
        { word: 'tujuh.', start: 1.3, end: 1.74 },
      ],
    },
    {
      text: 'Satu tujuh berapa? Tiga.',
      start: 1.74,
      end: 3.3,
      words: [
        { word: 'Satu', start: 1.8, end: 2.4 },
        { word: 'tujuh', start: 2.4, end: 2.6 },
        { word: 'berapa?', start: 2.6, end: 2.8 },
        { word: 'Tiga.', start: 2.82, end: 3.2 },
      ],
    },
    {
      text: 'Oh, tuh. Ngobrol begini dong gue.',
      start: 3.3,
      end: 6.0,
      words: [
        { word: 'Oh,', start: 3.36, end: 3.52 },
        { word: 'tuh.', start: 3.62, end: 3.76 },
        { word: 'Ngobrol', start: 4.3, end: 4.78 },
        { word: 'begini', start: 4.78, end: 5.12 },
        { word: 'dong', start: 5.12, end: 5.3 },
        { word: 'gue.', start: 5.3, end: 5.54 },
      ],
    },
  ],
};

const SQUARE_ENTRY: IllustrationTranscript = {
  key: '1:1',
  text: 'Psikologi sudah kita tahu nih. Enggak, kayaknya di sana tuh fun banget gitu. Pengen ke pantai-pantainya gitu doang, bang. Emang pantai-pantai...',
  cues: [
    {
      text: 'Psikologi sudah kita tahu nih.',
      start: 0.0,
      end: 1.24,
      words: [
        { word: 'Psikologi', start: 0.0, end: 0.48 },
        { word: 'sudah', start: 0.48, end: 0.6 },
        { word: 'kita', start: 0.6, end: 0.74 },
        { word: 'tahu', start: 0.74, end: 1.06 },
        { word: 'nih.', start: 1.06, end: 1.24 },
      ],
    },
    {
      text: 'Enggak, kayaknya di sana tuh fun banget gitu.',
      start: 1.24,
      end: 3.26,
      words: [
        { word: 'Enggak,', start: 1.24, end: 1.8 },
        { word: 'kayaknya', start: 2.02, end: 2.24 },
        { word: 'di', start: 2.24, end: 2.32 },
        { word: 'sana', start: 2.32, end: 2.46 },
        { word: 'tuh', start: 2.46, end: 2.54 },
        { word: 'fun', start: 2.54, end: 2.74 },
        { word: 'banget', start: 2.74, end: 3.0 },
        { word: 'gitu.', start: 3.0, end: 3.26 },
      ],
    },
    {
      text: 'Pengen ke pantai-pantainya gitu doang, bang.',
      start: 3.26,
      end: 5.34,
      words: [
        { word: 'Pengen', start: 3.26, end: 3.88 },
        { word: 'ke', start: 3.88, end: 4.0 },
        { word: 'pantai-pantainya', start: 4.0, end: 4.7 },
        { word: 'gitu', start: 4.7, end: 4.84 },
        { word: 'doang,', start: 4.84, end: 5.16 },
        { word: 'bang.', start: 5.16, end: 5.34 },
      ],
    },
    {
      text: 'Emang pantai-pantai...',
      start: 5.34,
      end: 6.0,
      words: [
        { word: 'Emang', start: 5.34, end: 5.78 },
        { word: 'pantai-pantai...', start: 5.78, end: 5.98 },
      ],
    },
  ],
};

const VERTICAL_PODCAST_ENTRY: IllustrationTranscript = {
  key: '9:16:podcast',
  text: 'Terus itu berarti genetik mendukung nutrisi, apakah keluarga dari cukup berada.',
  cues: [
    {
      text: 'Terus itu berarti genetik mendukung nutrisi,',
      start: 0.0,
      end: 3.4,
      words: [
        { word: 'Terus', start: 0.0, end: 1.04 },
        { word: 'itu', start: 1.04, end: 1.26 },
        { word: 'berarti', start: 1.26, end: 1.56 },
        { word: 'genetik', start: 1.56, end: 1.98 },
        { word: 'mendukung', start: 1.98, end: 2.44 },
        { word: 'nutrisi,', start: 2.44, end: 3.26 },
      ],
    },
    {
      text: 'apakah keluarga dari cukup berada.',
      start: 3.4,
      end: 6.0,
      words: [
        { word: 'apakah', start: 3.46, end: 4.3 },
        { word: 'keluarga', start: 4.38, end: 4.74 },
        { word: 'dari', start: 4.74, end: 4.9 },
        { word: 'cukup', start: 4.9, end: 5.3 },
        { word: 'berada.', start: 5.3, end: 5.72 },
      ],
    },
  ],
};

const VERTICAL_DUAL_ENTRY: IllustrationTranscript = {
  key: '9:16:dual',
  text: 'Saya ke Pataya akhirnya. Iya main-main. Sama siapa? Sama Uus. Oh sama Uus. Oh ngele.',
  cues: [
    {
      text: 'Saya ke Pataya akhirnya.',
      start: 0.0,
      end: 1.0,
      words: [
        { word: 'Saya', start: 0.0, end: 0.1 },
        { word: 'ke', start: 0.1, end: 0.3 },
        { word: 'Pataya', start: 0.3, end: 0.58 },
        { word: 'akhirnya.', start: 0.58, end: 0.92 },
      ],
    },
    {
      text: 'Iya main-main.',
      start: 1.0,
      end: 1.8,
      words: [
        { word: 'Iya', start: 1.04, end: 1.22 },
        { word: 'main-main.', start: 1.22, end: 1.74 },
      ],
    },
    {
      text: 'Sama siapa? Sama Uus.',
      start: 1.8,
      end: 3.6,
      words: [
        { word: 'Sama', start: 1.84, end: 1.96 },
        { word: 'siapa?', start: 1.96, end: 2.18 },
        { word: 'Sama', start: 2.64, end: 3.0 },
        { word: 'Uus.', start: 3.0, end: 3.34 },
      ],
    },
    {
      text: 'Oh sama Uus. Oh ngele.',
      start: 3.6,
      end: 6.0,
      words: [
        { word: 'Oh', start: 4.08, end: 4.26 },
        { word: 'sama', start: 4.26, end: 4.5 },
        { word: 'Uus.', start: 4.5, end: 5.06 },
        { word: 'Oh', start: 5.1, end: 5.28 },
        { word: 'ngele.', start: 5.28, end: 5.92 },
      ],
    },
  ],
};

const VERTICAL_GAMING_ENTRY: IllustrationTranscript = {
  key: '9:16:gaming',
  text: 'Iya sama aja ya. Anjing, nol semua. Ngebug kan, ngebug. Nol semua. Anjing, nol semua.',
  cues: [
    {
      text: 'Iya sama aja ya.',
      start: 0.0,
      end: 1.74,
      words: [
        { word: 'Iya', start: 0.0, end: 0.68 },
        { word: 'sama', start: 0.68, end: 1.04 },
        { word: 'aja', start: 1.04, end: 1.5 },
        { word: 'ya.', start: 1.5, end: 1.74 },
      ],
    },
    {
      text: 'Anjing, nol semua.',
      start: 1.74,
      end: 2.92,
      words: [
        { word: 'Anjing,', start: 1.74, end: 2.12 },
        { word: 'nol', start: 2.12, end: 2.48 },
        { word: 'semua.', start: 2.48, end: 2.92 },
      ],
    },
    {
      text: 'Ngebug kan, ngebug.',
      start: 2.92,
      end: 4.06,
      words: [
        { word: 'Ngebug', start: 2.92, end: 3.56 },
        { word: 'kan,', start: 3.56, end: 3.68 },
        { word: 'ngebug.', start: 3.68, end: 4.06 },
      ],
    },
    {
      text: 'Nol semua. Anjing, nol semua.',
      start: 4.06,
      end: 6.0,
      words: [
        { word: 'Nol', start: 4.06, end: 4.6 },
        { word: 'semua.', start: 4.6, end: 4.98 },
        { word: 'Anjing,', start: 4.98, end: 5.66 },
        { word: 'nol', start: 5.66, end: 5.94 },
        { word: 'semua.', start: 5.94, end: 6.0 },
      ],
    },
  ],
};

const VERTICAL_SINGLE_ENTRY: IllustrationTranscript = {
  key: '9:16:single',
  text: 'Adakah masalah kita di inflasi? Adakah masalah kita di mata uang? Adakah masalah kita di tempat lain? Dan ternyata ketika...',
  cues: [
    {
      text: 'Adakah masalah kita di inflasi?',
      start: 0.0,
      end: 1.84,
      words: [
        { word: 'Adakah', start: 0.0, end: 0.56 },
        { word: 'masalah', start: 0.56, end: 1.0 },
        { word: 'kita', start: 1.0, end: 1.2 },
        { word: 'di', start: 1.2, end: 1.32 },
        { word: 'inflasi?', start: 1.32, end: 1.78 },
      ],
    },
    {
      text: 'Adakah masalah kita di mata uang?',
      start: 1.84,
      end: 3.48,
      words: [
        { word: 'Adakah', start: 1.84, end: 2.14 },
        { word: 'masalah', start: 2.14, end: 2.5 },
        { word: 'kita', start: 2.5, end: 2.7 },
        { word: 'di', start: 2.7, end: 2.94 },
        { word: 'mata', start: 2.94, end: 3.12 },
        { word: 'uang?', start: 3.12, end: 3.42 },
      ],
    },
    {
      text: 'Adakah masalah kita di tempat lain?',
      start: 3.48,
      end: 5.2,
      words: [
        { word: 'Adakah', start: 3.48, end: 3.74 },
        { word: 'masalah', start: 3.74, end: 4.14 },
        { word: 'kita', start: 4.14, end: 4.34 },
        { word: 'di', start: 4.34, end: 4.5 },
        { word: 'tempat', start: 4.5, end: 4.72 },
        { word: 'lain?', start: 4.72, end: 4.92 },
      ],
    },
    {
      text: 'Dan ternyata ketika...',
      start: 5.2,
      end: 6.0,
      words: [
        { word: 'Dan', start: 5.3, end: 5.5 },
        { word: 'ternyata', start: 5.5, end: 5.76 },
        { word: 'ketika...', start: 5.76, end: 5.98 },
      ],
    },
  ],
};

const VERTICAL_CENTER_ENTRY: IllustrationTranscript = {
  key: '9:16:center',
  text: 'Perempuan, terus laki-laki kan juga usil ya kalau pas kecil. Jadi mereka, kamu tinggi banget, kamu jangkung.',
  cues: [
    {
      text: 'Perempuan, terus laki-laki kan juga usil ya kalau pas kecil.',
      start: 0.0,
      end: 3.4,
      words: [
        { word: 'Perempuan,', start: 0.0, end: 0.5 },
        { word: 'terus', start: 0.72, end: 1.1 },
        { word: 'laki-laki', start: 1.1, end: 1.5 },
        { word: 'kan', start: 1.5, end: 1.62 },
        { word: 'juga', start: 1.62, end: 1.86 },
        { word: 'usil', start: 1.86, end: 2.4 },
        { word: 'ya', start: 2.4, end: 2.52 },
        { word: 'kalau', start: 2.52, end: 2.7 },
        { word: 'pas', start: 2.7, end: 2.88 },
        { word: 'kecil.', start: 2.88, end: 3.24 },
      ],
    },
    {
      text: 'Jadi mereka, kamu tinggi banget, kamu jangkung.',
      start: 3.4,
      end: 6.0,
      words: [
        { word: 'Jadi', start: 3.48, end: 3.76 },
        { word: 'mereka,', start: 3.76, end: 3.98 },
        { word: 'kamu', start: 4.12, end: 4.3 },
        { word: 'tinggi', start: 4.3, end: 4.66 },
        { word: 'banget,', start: 4.66, end: 4.82 },
        { word: 'kamu', start: 4.98, end: 5.08 },
        { word: 'jangkung.', start: 5.08, end: 5.54 },
      ],
    },
  ],
};

export const ILLUSTRATION_TRANSCRIPTS: Record<string, IllustrationTranscript> = {
  '16:9': LANDSCAPE_ENTRY,
  '1:1': SQUARE_ENTRY,
  '9:16:podcast': VERTICAL_PODCAST_ENTRY,
  '9:16:dual': VERTICAL_DUAL_ENTRY,
  '9:16:gaming': VERTICAL_GAMING_ENTRY,
  '9:16:single': VERTICAL_SINGLE_ENTRY,
  '9:16:center': VERTICAL_CENTER_ENTRY,
};

export function getIllustrationTranscript(
  aspectRatio: string,
  framingMode: FramingMode = 'podcast'
): IllustrationTranscript {
  if (aspectRatio === '16:9') return LANDSCAPE_ENTRY;
  if (aspectRatio === '1:1') return SQUARE_ENTRY;
  return ILLUSTRATION_TRANSCRIPTS[`9:16:${framingMode}`] ?? VERTICAL_PODCAST_ENTRY;
}

export function isKnownIllustrationTranscriptText(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return false;
  return Object.values(ILLUSTRATION_TRANSCRIPTS).some(
    (entry) => entry.text.toLowerCase() === normalized
  );
}

export function resolveSyncedIllustrationCues(
  text: string,
  aspectRatio: string = '9:16',
  framingMode: FramingMode = 'podcast'
): TranscriptCue[] | null {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return null;

  const expected = getIllustrationTranscript(aspectRatio, framingMode);
  if (expected.text.toLowerCase() === normalized) {
    return expected.cues;
  }

  const matched = Object.values(ILLUSTRATION_TRANSCRIPTS).find(
    (entry) => entry.text.toLowerCase() === normalized
  );
  return matched ? matched.cues : null;
}

export function getActiveWordFromCues(
  cues: TranscriptCue[],
  currentTime: number
): {
  words: string[];
  activeWordIndex: number;
  activeWord: string;
} {
  if (cues.length === 0) {
    return { words: [], activeWordIndex: 0, activeWord: '' };
  }

  const lastCue = cues[cues.length - 1];
  const activeCue =
    cues.find((cue) => currentTime >= cue.start && currentTime < cue.end) ??
    (currentTime >= lastCue.start ? lastCue : cues[0]);

  const words = activeCue.words.map((w) => w.word);
  let activeWordIndex = activeCue.words.findIndex(
    (w) => currentTime >= w.start && currentTime <= w.end
  );

  if (activeWordIndex === -1) {
    let lastStarted = 0;
    for (let i = 0; i < activeCue.words.length; i++) {
      if (currentTime >= activeCue.words[i].start) {
        lastStarted = i;
      }
    }
    activeWordIndex = lastStarted;
  }

  return {
    words,
    activeWordIndex,
    activeWord: activeCue.words[activeWordIndex]?.word ?? '',
  };
}
