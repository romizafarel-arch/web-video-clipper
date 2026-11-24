import { useEffect, useRef, useState } from 'react';
import type { FC, FormEvent } from 'react';

// n8n Webhook (Production URL). Widget stays hidden when unset, so the landing never shows a dead chat.
const WEBHOOK_URL: string = (import.meta.env.VITE_CHAT_WEBHOOK_URL as string | undefined) ?? '';
const TIMEOUT_MS = 30_000;

interface ChatMessage {
  role: 'user' | 'bot';
  text: string;
}

interface ChatReply {
  reply?: string;
}

const GREETING: ChatMessage = {
  role: 'bot',
  text: 'Halo! Aku asisten Reef Clipper. Tanya soal fitur, mode lokal/BYOK, atau cara pakai.',
};
const SUGGESTIONS: string[] = ['Apa bedanya Mode Lokal dan BYOK?', 'Ada watermark nggak?', 'Subtitle bisa bahasa Indonesia?'];

export const ChatWidget: FC = () => {
  const [open, setOpen] = useState<boolean>(false);
  const [messages, setMessages] = useState<ChatMessage[]>([GREETING]);
  const [input, setInput] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);
  const sessionId = useRef<string>(crypto.randomUUID());
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages, busy, open]);

  useEffect(() => {
    if (!open) return;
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
        body: JSON.stringify({ sessionId: sessionId.current, message }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as ChatReply;
      const text = data.reply?.trim();
      setMessages((m) => [...m, { role: 'bot', text: text || 'Maaf, jawabannya kosong. Coba tanya lagi.' }]);
    } catch {
      setMessages((m) => [...m, { role: 'bot', text: 'Maaf, chatbot lagi gangguan. Coba lagi sebentar.' }]);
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
      {open && (
        <section className="lp-chat-panel lp-surface" role="dialog" aria-label="Chat Reef Clipper">
          <header className="lp-chat-head">
            <span className="lp-label" style={{ color: 'var(--lp-fg)' }}>Tanya Reef</span>
            <button type="button" className="lp-chat-x" onClick={() => setOpen(false)} aria-label="Tutup chat">
              ×
            </button>
          </header>
          <div className="lp-chat-list" ref={listRef} aria-live="polite">
            {messages.map((m, i) => (
              <p key={i} className={`lp-chat-msg lp-chat-${m.role}`}>
                {m.text}
              </p>
            ))}
            {busy && <p className="lp-chat-msg lp-chat-bot lp-chat-typing">Mengetik…</p>}
            {messages.length === 1 && (
              <div className="lp-chat-sugs">
                {SUGGESTIONS.map((s) => (
                  <button type="button" className="lp-chip" key={s} onClick={() => void send(s)}>
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
          <form className="lp-chat-form" onSubmit={onSubmit}>
            <input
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
      )}
      <button
        type="button"
        className="lp-chat-fab lp-btn lp-btn-primary"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        {open ? 'Tutup' : 'Tanya AI'}
      </button>
    </div>
  );
};
