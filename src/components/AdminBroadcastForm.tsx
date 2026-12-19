import React, { useState } from 'react';
import { Bell, Send, ChevronDown, ChevronUp, CheckCircle2, AlertCircle } from 'lucide-react';

interface AdminBroadcastFormProps {
  getAdminHeaders: () => Record<string, string>;
}

export const AdminBroadcastForm: React.FC<AdminBroadcastFormProps> = ({ getAdminHeaders }) => {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [link, setLink] = useState<'/' | '/templates'>('/templates');
  const [sendPush, setSendPush] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [status, setStatus] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    const trimmedBody = body.trim();
    if (!trimmedTitle || !trimmedBody) {
      setStatus({ kind: 'error', text: 'Title and message are required.' });
      return;
    }

    setSubmitting(true);
    setStatus(null);
    try {
      const res = await fetch('/api/admin/notifications/broadcast', {
        method: 'POST',
        headers: getAdminHeaders(),
        body: JSON.stringify({
          title: trimmedTitle,
          body: trimmedBody,
          link,
          sendPush
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setStatus({
          kind: 'error',
          text: data?.error || `Failed to send announcement (HTTP ${res.status}).`
        });
        return;
      }

      setTitle('');
      setBody('');
      setStatus({
        kind: 'success',
        text: data.pushed
          ? 'Announcement published to In-App Bell and Web Push sent.'
          : 'Announcement published to In-App Bell (Web Push not sent or not configured).'
      });
    } catch {
      setStatus({ kind: 'error', text: 'Network error while sending announcement.' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-2xl border border-amber-500/25 bg-[#121016]/90 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-white/[0.03] transition-colors cursor-pointer"
        aria-expanded={open}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Bell className="w-4 h-4 text-[#ffb703] shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-bold text-stone-100 truncate">Send Customer Announcement</p>
            <p className="text-[11px] text-stone-400 truncate">
              In-App Bell &amp; optional Web Push (Admin only)
            </p>
          </div>
        </div>
        {open ? (
          <ChevronUp className="w-4 h-4 text-stone-400 shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-stone-400 shrink-0" />
        )}
      </button>

      {open && (
        <form onSubmit={handleSubmit} className="px-3.5 pb-3.5 pt-1 border-t border-white/5 space-y-2.5">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <label htmlFor="admin-broadcast-title" className="font-semibold text-stone-300">
                Title
              </label>
              <span className="text-stone-500 tabular-nums">{title.length}/80</span>
            </div>
            <input
              id="admin-broadcast-title"
              type="text"
              maxLength={80}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. New templates added"
              className="w-full min-h-[44px] px-3 rounded-xl bg-black/40 border border-white/10 text-xs text-stone-100 placeholder:text-stone-500 focus:outline-none focus:border-[#ffb703]/60"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <label htmlFor="admin-broadcast-body" className="font-semibold text-stone-300">
                Message
              </label>
              <span className="text-stone-500 tabular-nums">{body.length}/220</span>
            </div>
            <textarea
              id="admin-broadcast-body"
              rows={2}
              maxLength={220}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="e.g. Fresh wedding and portrait styles are live now. Try them today!"
              className="w-full px-3 py-2.5 rounded-xl bg-black/40 border border-white/10 text-xs text-stone-100 placeholder:text-stone-500 focus:outline-none focus:border-[#ffb703]/60 resize-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              <label htmlFor="admin-broadcast-link" className="text-[11px] font-semibold text-stone-300">
                Opens
              </label>
              <select
                id="admin-broadcast-link"
                value={link}
                onChange={(e) => setLink(e.target.value === '/templates' ? '/templates' : '/')}
                className="min-h-[36px] px-2.5 rounded-lg bg-black/50 border border-white/10 text-xs text-stone-200 focus:outline-none focus:border-[#ffb703]/60"
              >
                <option value="/templates">Templates (/templates)</option>
                <option value="/">Home (/)</option>
              </select>
            </div>

            <label className="flex items-center gap-2 text-[11px] text-stone-300 cursor-pointer select-none min-h-[36px]">
              <input
                type="checkbox"
                checked={sendPush}
                onChange={(e) => setSendPush(e.target.checked)}
                className="w-4 h-4 accent-[#ffb703] rounded cursor-pointer"
              />
              Also send Web Push
            </label>
          </div>

          {status && (
            <div
              className={`p-2.5 rounded-xl border text-[11px] flex items-start gap-2 ${
                status.kind === 'success'
                  ? 'bg-emerald-950/30 border-emerald-500/35 text-emerald-200'
                  : 'bg-rose-950/30 border-rose-500/35 text-rose-200'
              }`}
            >
              {status.kind === 'success' ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 text-rose-300 shrink-0 mt-0.5" />
              )}
              <span>{status.text}</span>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting || !title.trim() || !body.trim()}
              className="min-h-[44px] px-4 rounded-xl bg-gradient-to-r from-[#ff9f00] to-[#ea580c] text-stone-950 text-xs font-extrabold flex items-center gap-1.5 hover:brightness-110 transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Send className="w-3.5 h-3.5" />
              {submitting ? 'Sending...' : 'Send Announcement'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
