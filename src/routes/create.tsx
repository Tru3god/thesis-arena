import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, ArrowRight, Info } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { z } from 'zod';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { SiteLayout } from '@/components/thesis-ui';
import { MAX_EVIDENCE_LINKS, parseEvidence, saveThesis, type Position, type Thesis } from '@/lib/theses';

export const Route = createFileRoute('/create')({ head: () => ({ meta: [
  { title: 'Make a thesis — THESIS' }, { name: 'description', content: 'Put your crypto idea on record with clear reasoning, conviction, and an invalidation condition.' }, { property: 'og:title', content: 'Make a thesis — THESIS' }, { property: 'og:description', content: 'Put your crypto idea on record.' }, { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary_large_image' },
] }), component: Create });
const schema = z.object({ asset: z.string().trim().min(2).max(60), ticker: z.string().trim().min(1).max(12).regex(/^[a-zA-Z0-9]+$/), headline: z.string().trim().min(12).max(160), reasoning: z.string().trim().min(40).max(5000), invalidation: z.string().trim().min(12).max(1000), horizon: z.string().min(1), target: z.string().trim().max(60) });
function Create() {
  const navigate = useNavigate();
  const [position, setPosition] = useState<Position>('Bullish');
  const [conviction, setConviction] = useState(7);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError('');
    const form = new FormData(e.currentTarget);
    const result = schema.safeParse(Object.fromEntries(['asset','ticker','headline','reasoning','invalidation','horizon','target'].map(key => [key, form.get(key) ?? ''])));
    if (!result.success) { setError('Please complete every required field. Use at least 12 characters for your headline and invalidation, and 40 for your reasoning.'); return; }
    const evidence = parseEvidence(String(form.get('evidence') ?? ''));
    if (evidence.error) { setError(evidence.error); return; }
    setSubmitting(true);
    const data = result.data;
    const thesis: Thesis = { id: crypto.randomUUID(), asset: data.asset, ticker: data.ticker.toUpperCase(), headline: data.headline, reasoning: data.reasoning, invalidation: data.invalidation, horizon: data.horizon, target: data.target || undefined, evidence: evidence.links.length ? evidence.links : undefined, position, conviction, author: 'You', handle: 'you', date: new Date().toISOString(), status: 'Open', updates: [], votes: { agree: 0, disagree: 0 }, comments: [] };
    try { saveThesis(thesis); toast.success('THESIS ON THE RECORD.', { description: 'Saved in this browser. Share it from this page.', duration: 6000 }); navigate({ to: '/thesis/$id', params: { id: thesis.id } }); } catch { setError('Could not save this thesis in this browser. Please check your storage settings and try again.'); setSubmitting(false); }
  }
  return <SiteLayout><div className="container-narrow create-page"><span className="eyebrow">PUT IT ON THE RECORD / 01</span><h1>MAKE A<br/><em>THESIS.</em></h1><p className="create-lede">What do you believe, and what would change your mind?</p><div className="form-note"><Info size={18}/><p>This is a local demo. Your thesis is saved in this browser, not published to a shared community. The original cannot be edited after saving.</p></div><form onSubmit={submit} className="thesis-form"><div className="form-section"><div className="form-step">01 / THE ASSET</div><div className="form-two"><label>ASSET NAME <span>*</span><input required name="asset" maxLength={60} placeholder="e.g. Bitcoin"/></label><label>TICKER <span>*</span><input required name="ticker" maxLength={12} placeholder="e.g. BTC"/></label></div></div><div className="form-section"><div className="form-step">02 / YOUR POSITION</div><div className="position-choice" role="group" aria-label="Position">{(['Bullish','Bearish'] as const).map(value => <Button type="button" key={value} variant={position === value ? 'default' : 'outline'} className={position === value ? (value === 'Bullish' ? 'selected-bull' : 'selected-bear') : ''} onClick={() => setPosition(value)}><span>{value === 'Bullish' ? '↗' : '↘'}</span>{value}</Button>)}</div></div><div className="form-section"><div className="form-step">03 / THE ARGUMENT</div><label>THESIS HEADLINE <span>*</span><input required name="headline" minLength={12} maxLength={160} placeholder="The one-sentence version of your idea"/></label><label>YOUR REASONING <span>*</span><textarea required name="reasoning" minLength={40} maxLength={5000} rows={7} placeholder="Make the case. What do you see that others might be missing?"/></label><label>WHAT WOULD INVALIDATE THIS? <span>*</span><textarea required name="invalidation" minLength={12} maxLength={1000} rows={3} placeholder="Be specific about what would change your mind."/></label></div><div className="form-section"><div className="form-step">04 / THE PARAMETERS</div><div className="form-two"><label>TIME HORIZON <span>*</span><select required name="horizon" defaultValue=""><option value="" disabled>Select a horizon</option><option>1 month</option><option>3 months</option><option>6 months</option><option>12 months</option><option>18 months</option><option>2 years</option><option>2–3 years</option><option>5 years</option></select></label><label>TARGET PRICE <span className="optional">OPTIONAL</span><input name="target" maxLength={60} placeholder="e.g. $120,000"/></label></div><label>CONVICTION <span>*</span><div className="conviction-control"><input type="range" min="1" max="10" value={conviction} onChange={e => setConviction(Number(e.target.value))} aria-label="Conviction"/><strong>{conviction}<small>/ 10</small></strong></div></label><div className="range-labels"><span>EXPLORING</span><span>HIGH CONVICTION</span></div></div><div className="form-section"><div className="form-step">05 / THE EVIDENCE</div><label>SUPPORTING LINKS <span className="optional">OPTIONAL</span><textarea name="evidence" rows={4} maxLength={2000} placeholder={'https://example.com/report\nhttps://example.com/dataset'} /><small className="field-hint">Add data, dashboards, reports, or essays that back your case — one link per line, up to {MAX_EVIDENCE_LINKS}. Nothing here is required.</small></label></div>{error && <p className="form-error" role="alert">{error}</p>}<div className="form-actions"><Button variant="ghost" type="button" onClick={() => history.back()}><ArrowLeft/> Back</Button><Button size="lg" type="submit" disabled={submitting}>SAVE DEMO THESIS <ArrowRight/></Button></div></form></div></SiteLayout>;
}
