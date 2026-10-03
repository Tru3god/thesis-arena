import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Feed, SiteLayout } from "@/components/thesis-ui";
import { readTheses, type Thesis } from "@/lib/theses";
export const Route = createFileRoute("/demos")({
  head: () => ({
    meta: [{ title: "Demo sandbox — THESIS" }, { name: "robots", content: "noindex" }],
  }),
  component: Demos,
});
function Demos() {
  const [theses, setTheses] = useState<Thesis[]>([]);
  useEffect(() => setTheses(readTheses().map((thesis) => ({ ...thesis, local: true }))), []);
  return (
    <SiteLayout>
      <section className="page-intro container-wide">
        <span className="eyebrow">DEMO SANDBOX</span>
        <h1>TRY THE IDEAS.</h1>
        <p>
          Sample ideas and interactions stored only in this browser. These are separate from the
          public community record.
        </p>
      </section>
      <Feed theses={theses} title="DEMO THESES." kicker="SAMPLES · NOT COMMUNITY ACTIVITY" />
    </SiteLayout>
  );
}
