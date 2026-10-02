import { createFileRoute, Link } from '@tanstack/react-router';
import { ArrowUpRight, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Avatar, Feed, SiteLayout } from '@/components/thesis-ui';
import { readTheses, type Thesis } from '@/lib/theses';
export const Route = createFileRoute('/profile')({ head: () => ({ meta: [
  { title: 'Your profile — THESIS' }, { name: 'description', content: 'Your crypto thesis record, published ideas, and open calls on THESIS.' }, { property: 'og:title', content: 'Your profile — THESIS' }, { property: 'og:description', content: 'Your ideas and your record, all in one place.' }, { property: 'og:type', content: 'profile' }, { name: 'twitter:card', content: 'summary_large_image' },
] }), component: Profile });
function Profile() {
  const [personal, setPersonal] = useState<Thesis[]>([]);
  useEffect(() => setPersonal(readTheses().filter(t => t.handle === 'you')), []);
  return <SiteLayout><section className="profile-hero"><div className="container-wide"><span className="eyebrow">YOUR RECORD / LOCAL DEMO</span><div className="profile-identity"><Avatar name="You" size="large"/><div><h1>YOUR THESIS<span className="punctuation">.</span></h1><p>@you · Your ideas, in your own words.</p></div></div><div className="profile-metrics"><div><strong>{personal.length}</strong><span>PUBLISHED</span></div><div><strong>{personal.filter(t => t.status === 'Open').length}</strong><span>OPEN</span></div><div><strong>{personal.filter(t => t.status === 'Resolved').length}</strong><span>RESOLVED</span></div><div><strong>—</strong><span>ACCURACY*</span></div></div><p className="profile-caption">*Accuracy only applies to resolved predictions with defined criteria. There aren’t any verified results in this demo. Follower counts and badges are not shown without real accounts.</p></div></section>{personal.length ? <Feed theses={personal} title="YOUR IDEAS." kicker="YOUR PUBLISHED THESES"/> : <section className="profile-empty container-wide"><span className="eyebrow">NOTHING ON THE RECORD YET</span><h2>EVERYTHING STARTS<br/>WITH AN IDEA.</h2><p>Your locally saved theses will appear here.</p><Button asChild size="lg"><Link to="/create">MAKE YOUR FIRST THESIS <ArrowUpRight/></Link></Button></section>}</SiteLayout>;
}
