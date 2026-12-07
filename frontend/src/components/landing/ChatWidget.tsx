import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, FC, FormEvent } from 'react';

// n8n Webhook (Production URL). Widget stays hidden when unset, so the landing never shows a dead chat.
const WEBHOOK_URL: string = (import.meta.env.VITE_CHAT_WEBHOOK_URL as string | undefined) ?? '';
const TIMEOUT_MS = 30_000;

interface ChatMessage {
  role: 'user' | 'bot';
  text: string;
  fresh?: boolean;
}

interface ChatReply {
  output?: string;
}

const GREETING: ChatMessage = {
  role: 'bot',
  text: 'Halo! Aku asisten Reef Clipper. Tanya soal paket, harga, fitur, atau cara pakai.',
};
const SUGGESTIONS: string[] = ['Harga paket 5 klip?', 'Ada watermark nggak?', 'Subtitle bisa bahasa Indonesia?'];

// Splits a reply into words that fade in one after another (delay capped so long answers stay quick).
const Reveal: FC<{ text: string }> = ({ text }) => (
  <>
    {text.split(/(\s+)/).map((t, i) =>
      /^\s*$/.test(t) ? (
        t
      ) : (
        <span key={i} className="lp-w" style={{ animationDelay: `${Math.min((i >> 1) * 28, 1200)}ms` }}>
          {t}
        </span>
      ),
    )}
  </>
);

export const ChatWidget: FC = () => {
  const [open, setOpen] = useState<boolean>(false);
  const [nudge, setNudge] = useState<boolean>(true);
  const inputRef = useRef<HTMLInputElement>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([GREETING]);
  const [input, setInput] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);
  const sessionId = useRef<string>(crypto.randomUUID());
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listRef.current?.scrollTo({
      top: listRef.current.scrollHeight,
      behavior: 'smooth',
    });
  }, [messages, busy, open]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!WEBHOOK_URL) return null;

  const send = async (raw: string): Promise<void> => {
    const message = raw.trim();
    if (!message || busy) return;
    setMessages((m) => [...m, { role: 'user', text: message }]);
    setInput('');
    setBusy(true);
    try {
      const res = await fetch(WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'sendMessage',
          sessionId: sessionId.current,
          chatInput: message,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as ChatReply;
      const text = data.output?.trim();
      setMessages((m) => [
        ...m,
        {
          role: 'bot',
          text: text || 'Maaf, jawabannya kosong. Coba tanya lagi.',
          fresh: true,
        },
      ]);
    } catch {
      setMessages((m) => [
        ...m,
        {
          role: 'bot',
          text: 'Maaf, chatbot lagi gangguan. Coba lagi sebentar.',
          fresh: true,
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    void send(input);
  };

  return (
    <div className="lp-chat">
      <section
        className="lp-chat-panel lp-surface"
        role="dialog"
        aria-label="Chat Reef Clipper"
        data-open={open}
        data-busy={busy}
        inert={!open}
      >
        <header className="lp-chat-head">
          <span className="lp-chat-title">
            <span className="lp-chat-dot" aria-hidden="true" />
            <span className="lp-label" style={{ color: 'var(--lp-fg)' }}>
              Tanya Reef
            </span>
          </span>
          <button type="button" className="lp-chat-x" onClick={() => setOpen(false)} aria-label="Tutup chat">
            ×
          </button>
        </header>
        <div className="lp-chat-list" ref={listRef} aria-live="polite">
          {messages.map((m, i) => (
            <p key={i} className={`lp-chat-msg lp-chat-${m.role}${i === 0 ? ' lp-chat-intro' : ''}`}>
              {m.fresh ? <Reveal text={m.text} /> : m.text}
            </p>
          ))}
          {busy && (
            <p className="lp-chat-msg lp-chat-bot lp-chat-typing" role="status" aria-label="Mengetik">
              <i />
              <i />
              <i />
            </p>
          )}
          {messages.length === 1 && (
            <div className="lp-chat-sugs">
              {SUGGESTIONS.map((s, i) => (
                <button
                  type="button"
                  className="lp-chip"
                  key={s}
                  style={{ '--i': i } as CSSProperties}
                  onClick={() => void send(s)}
                >
                  {s}
                </button>
              ))}
            </div>
          )}
        </div>
        <form className="lp-chat-form" onSubmit={onSubmit}>
          <input
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Tulis pertanyaan…"
            aria-label="Pesan"
            maxLength={500}
          />
          <button type="submit" className="lp-btn lp-btn-primary" disabled={busy || !input.trim()}>
            Kirim
          </button>
        </form>
      </section>
      <button
        type="button"
        className={`lp-chat-fab lp-btn lp-btn-primary${nudge ? ' is-nudge' : ''}`}
        onClick={() =>
          setOpen((o) => {
            const next = !o;
            if (next) setNudge(false);
            return next;
          })
        }
        aria-expanded={open}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          {open ? (
            <path d="M6 6l12 12M18 6L6 18" />
          ) : (
            <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
          )}
        </svg>
        {open ? 'Tutup' : 'Tanya AI'}
      </button>
    </div>
  );
};
