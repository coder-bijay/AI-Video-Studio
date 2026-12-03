'use client';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, Button, Card, Progress } from '@/components/ui';
import { api, useJob } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';
import type { ContentItem } from './types';

/** Phase 4 — project chat, classification display and clarification loop. */
export function ChatPanel({ item, jobId, onChange }: { item: ContentItem; jobId: string | null; onChange: () => void }) {
  const toast = useUI((s) => s.toast);
  const [text, setText] = useState('');
  const [job, setJob] = useState<string | null>(jobId);
  const progress = useJob(job, onChange);
  const conv = item.conversations[0];

  const send = useMutation({
    mutationFn: () => api.post<{ jobId?: string }>(`/conversations/${conv!.id}/messages`, { content: text }),
    onSuccess: (r) => {
      setText('');
      if (r.jobId) setJob(r.jobId);
      onChange();
    },
    onError: (e) => toast('error', errorText(e)),
  });
  const research = useMutation({
    mutationFn: () => api.post<{ jobId: string }>(`/content-items/${item.id}/research`),
    onSuccess: (r) => {
      setJob(r.jobId);
      toast('info', 'Research started');
      onChange();
    },
    onError: (e) => toast('error', errorText(e)),
  });

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card title="Conversation" className="lg:col-span-2">
        <ol className="max-h-[28rem] space-y-3 overflow-y-auto pr-1">
          {conv?.messages.map((m) => (
            <li key={m.id} className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm ${m.role === 'USER' ? 'ml-auto bg-brand text-white' : 'bg-slate-100'}`}>
              {m.content}
            </li>
          ))}
        </ol>
        <div className="mt-4">
          <Progress job={progress} />
        </div>
        {conv && (
          <form
            className="mt-4 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              send.mutate();
            }}
          >
            <input
              className="input"
              aria-label="Message"
              placeholder="Add detail or answer a clarification…"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <Button type="submit" disabled={!text.trim()} loading={send.isPending}>
              Send
            </Button>
          </form>
        )}
      </Card>
      <Card title="Detected intent">
        {!item.contentType ? (
          <p className="text-sm text-muted">Classifying…</p>
        ) : (
          <dl className="space-y-2 text-sm">
            <Row k="Topic" v={item.topic} />
            <Row k="Type" v={<Badge tone="blue">{item.contentType}</Badge>} />
            <Row k="Category" v={item.category} />
            <Row k="Audience" v={item.audience} />
            <Row k="Risk" v={item.riskLevel && <Badge>{item.riskLevel}</Badge>} />
            <Row k="Time-sensitive" v={item.timeSensitive ? 'Yes — freshness checked' : 'No'} />
            <Row k="Languages" v={item.languages.join(', ').toUpperCase()} />
          </dl>
        )}
        <Button className="mt-5 w-full" disabled={!item.contentType || item.status === 'DRAFT'} loading={research.isPending} onClick={() => research.mutate()}>
          {item.researchReports.length ? 'Run research again' : 'Run research'}
        </Button>
        {item.status === 'DRAFT' && item.contentType && <p className="mt-2 text-xs text-amber-700">Answer the clarification question first.</p>}
      </Card>
    </div>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted">{k}</dt>
      <dd className="text-right">{v ?? '—'}</dd>
    </div>
  );
}
