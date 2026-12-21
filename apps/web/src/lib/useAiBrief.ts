import { useState } from 'react';
import { generateManagerBriefing, type Briefing, type PendingItem, type BriefTag } from './ai';

export function useAiBrief(items: PendingItem[]) {
  const [brief, setBrief] = useState<Briefing | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run() {
    setLoading(true); setError(null);
    try { setBrief(await generateManagerBriefing(items)); }
    catch (e) { setError(e instanceof Error ? e.message : 'AI brief failed'); }
    finally { setLoading(false); }
  }
  const tagFor = (id: string): BriefTag | undefined => brief?.items.find((i) => i.id === id);
  return { brief, loading, error, run, tagFor };
}
