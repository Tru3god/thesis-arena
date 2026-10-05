import { useQuery } from "@tanstack/react-query";
import { getThesisImages } from "@/lib/thesis-images.functions";
import { Button } from "./ui/button";
export function ThesisImages({ thesisId, asset }: { thesisId: string; asset: string }) {
  const images = useQuery({
    queryKey: ["thesis-images", thesisId],
    queryFn: () => getThesisImages({ data: { thesisId } }),
    staleTime: 900_000,
    refetchInterval: 1_800_000,
    retry: false,
  });
  return (
    <section id="analysis-images" className="evidence">
      <h2>ANALYSIS IMAGES.</h2>
      {images.isPending ? (
        <p role="status">Loading analysis images…</p>
      ) : images.isError ? (
        <p role="alert">
          Could not load analysis images.{" "}
          <Button variant="outline" onClick={() => void images.refetch()}>
            Retry images
          </Button>
        </p>
      ) : (
        <div className="thesis-image-grid">
          {images.data.map((image, index) => (
            <figure key={image.path}>
              <a href={image.url} target="_blank" rel="noopener noreferrer">
                <img
                  src={image.url}
                  alt={`Analysis image ${index + 1} for ${asset}`}
                  loading="lazy"
                />
              </a>
              <figcaption>Image {index + 1} · Open full size</figcaption>
            </figure>
          ))}
        </div>
      )}
      <p className="evidence-note">
        Images are supplied by the author and are part of the original publication.
      </p>
    </section>
  );
}
