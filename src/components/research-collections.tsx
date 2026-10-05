import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Folder, Lock } from "lucide-react";
import {
  collectionsQuery,
  collectionTheses,
  privateCollectionTheses,
  saveCollection,
  deleteCollection,
  setCollectionItem,
} from "@/lib/research.functions";
import { getThesisDetail } from "@/lib/thesis-db.functions";
import type { Database } from "@/integrations/supabase/types";
import { Button } from "./ui/button";
import { ResearchCard } from "./research-card";
type Collection = Database["public"]["Tables"]["research_collections"]["Row"];
export function ResearchCollections({ userId, owner }: { userId: string; owner: boolean }) {
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Collection | null>(null);
  const [editing, setEditing] = useState<Collection | null | "new">(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const query = useQuery(collectionsQuery(userId, owner, page));
  const client = useQueryClient();
  async function mutate(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
      await client.invalidateQueries({ queryKey: ["research-collections"] });
      await client.invalidateQueries({ queryKey: ["collection-theses"] });
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the collection.");
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="research-collections">
      <div className="research-section-top">
        <h2>COLLECTIONS</h2>
        {owner && <Button onClick={() => setEditing("new")}>New collection</Button>}
      </div>
      {error && <p role="alert">{error}</p>}
      {owner && editing && (
        <form
          key={editing === "new" ? "new" : editing.id}
          className="research-editor"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const input = {
              id: editing === "new" ? crypto.randomUUID() : editing.id,
              title: String(form.get("title")),
              description: String(form.get("description")),
              is_public: form.get("is_public") === "on",
            };
            void mutate(() => saveCollection({ data: input })).then((ok) => {
              if (ok) {
                setEditing(null);
                setSelected(null);
              }
            });
          }}
        >
          <label>
            Collection title
            <input
              name="title"
              maxLength={80}
              required
              defaultValue={editing === "new" ? "" : editing.title}
            />
          </label>
          <label>
            Description
            <textarea
              name="description"
              maxLength={280}
              defaultValue={editing === "new" ? "" : editing.description}
            />
          </label>
          <label className="research-checkbox">
            <input
              name="is_public"
              type="checkbox"
              defaultChecked={editing !== "new" && editing.is_public}
            />{" "}
            Show this collection on my public portfolio
          </label>
          <div className="research-card-actions">
            <Button disabled={busy}>Save collection</Button>
            <Button type="button" variant="outline" onClick={() => setEditing(null)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {query.isPending ? (
        <p aria-busy="true">Loading collections…</p>
      ) : query.isError ? (
        <div role="alert">
          <p>Could not load collections.</p>
          <Button variant="outline" onClick={() => void query.refetch()}>
            Try again
          </Button>
        </div>
      ) : !query.data.collections.length ? (
        <p>
          {owner
            ? "Create a collection to organize published research. New collections are private until you choose to make them public."
            : "No public collections yet."}
        </p>
      ) : (
        <div className="research-collection-grid">
          {query.data.collections.map((collection) => (
            <article key={collection.id}>
              <Folder size={22} />
              <h3>{collection.title}</h3>
              <p>{collection.description}</p>
              <small>
                {collection.is_public ? (
                  "Public collection"
                ) : (
                  <>
                    <Lock size={12} /> Private collection
                  </>
                )}
              </small>
              <div className="research-card-actions">
                <Button variant="outline" onClick={() => setSelected(collection)}>
                  Open collection
                </Button>
                {owner && (
                  <>
                    <Button variant="ghost" onClick={() => setEditing(collection)}>
                      Edit
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm("Delete this collection? Its theses will be preserved."))
                          void mutate(() => deleteCollection({ data: { id: collection.id } })).then(
                            (ok) => {
                              if (ok) setSelected(null);
                            },
                          );
                      }}
                    >
                      Delete
                    </Button>
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      {(page > 0 || query.data?.hasMore) && (
        <div className="research-pagination">
          <Button variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>
            Previous collections
          </Button>
          <Button
            variant="outline"
            disabled={!query.data?.hasMore}
            onClick={() => setPage(page + 1)}
          >
            Next collections
          </Button>
        </div>
      )}
      {selected && (
        <CollectionContents
          key={`${userId}:${owner}:${selected.id}`}
          collection={selected}
          owner={owner}
          mutate={mutate}
          busy={busy}
          onClose={() => setSelected(null)}
        />
      )}
    </section>
  );
}
function CollectionContents({
  collection,
  owner,
  mutate,
  busy,
  onClose,
}: {
  collection: Collection;
  owner: boolean;
  mutate: (fn: () => Promise<unknown>) => Promise<boolean | undefined>;
  busy: boolean;
  onClose: () => void;
}) {
  const [page, setPage] = useState(0);
  const [reference, setReference] = useState("");
  const [error, setError] = useState("");
  const query = useQuery({
    queryKey: ["collection-theses", collection.id, owner, page],
    gcTime: 0,
    queryFn: () =>
      owner
        ? privateCollectionTheses({ data: { id: collection.id, page } })
        : collectionTheses({ data: { id: collection.id, page } }),
  });
  return (
    <section className="research-collection-contents">
      <div className="research-section-top">
        <h3>{collection.title}</h3>
        <Button variant="ghost" onClick={onClose}>
          Close collection
        </Button>
      </div>
      {owner && (
        <form
          className="research-collection-add"
          onSubmit={(event) => {
            event.preventDefault();
            setError("");
            void mutate(async () => {
              let id = reference.trim();
              if (/^https?:\/\//i.test(id)) {
                const url = new URL(id);
                id = url.pathname.match(/^\/thesis\/([^/]+)\/?$/)?.[1] ?? "";
              }
              const detail = await getThesisDetail({ data: { id } });
              if (!detail?.thesis.uuid || detail.thesis.demo)
                throw new Error("Enter the link, ID or slug of a published THESIS.");
              await setCollectionItem({
                data: { collectionId: collection.id, thesisId: detail.thesis.uuid, add: true },
              });
              setReference("");
            }).catch(() => setError("Could not add research."));
          }}
        >
          <label>
            Thesis link, ID or slug
            <input
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              required
              maxLength={500}
              placeholder="Paste a published THESIS link"
            />
          </label>
          <Button disabled={busy}>Add research</Button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {query.isPending ? (
        <p>Loading research…</p>
      ) : query.isError ? (
        <div role="alert">
          <p>Could not load collection research.</p>
          <Button onClick={() => void query.refetch()}>Try again</Button>
        </div>
      ) : !query.data.theses.length ? (
        <p>No published theses in this collection yet.</p>
      ) : (
        query.data.theses.map((thesis) => (
          <ResearchCard
            key={thesis.id}
            thesis={thesis}
            controls={
              owner && (
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    void mutate(() =>
                      setCollectionItem({
                        data: { collectionId: collection.id, thesisId: thesis.uuid!, add: false },
                      }),
                    )
                  }
                >
                  Remove from collection
                </Button>
              )
            }
          />
        ))
      )}
      {(page > 0 || query.data?.hasMore) && (
        <div className="research-pagination">
          <Button variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>
            Previous research
          </Button>
          <Button
            variant="outline"
            disabled={!query.data?.hasMore}
            onClick={() => setPage(page + 1)}
          >
            Next research
          </Button>
        </div>
      )}
    </section>
  );
}
