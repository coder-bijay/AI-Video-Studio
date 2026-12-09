'use client';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { MediaTray } from '@/components/media-tray';
import { Card } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';
import type { ContentItem } from './types';

/** The idea's own photos/clips: saved on every change; the next generated video places them on scenes in order. */
export function ItemMedia({ item, onChange }: { item: ContentItem; onChange: () => void }) {
  const toast = useUI((s) => s.toast);
  const [ids, setIds] = useState(item.mediaAssetIds);
  useEffect(() => setIds(item.mediaAssetIds), [item.mediaAssetIds]);
  const save = useMutation({
    mutationFn: (next: string[]) => api.patch(`/content-items/${item.id}`, { mediaAssetIds: next }),
    onSuccess: onChange,
    onError: (e) => {
      setIds(item.mediaAssetIds);
      toast('error', errorText(e));
    },
  });
  return (
    <Card title="Your photos & videos" actions={save.isPending ? <span className="text-xs text-muted">Saving…</span> : null}>
      <MediaTray
        compact
        projectId={item.projectId}
        value={ids}
        onChange={(next) => {
          setIds(next);
          save.mutate(next);
        }}
      />
      <p className="mt-2 text-xs text-muted">
        New videos use these on scenes 1, 2, 3… in this order; scenes without one use animated template motion. To change a video you already rendered, drag a
        tile onto a scene in the editor below.
      </p>
    </Card>
  );
}
