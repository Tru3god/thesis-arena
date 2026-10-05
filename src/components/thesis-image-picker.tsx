import { useEffect, useState } from "react";
import { Button } from "./ui/button";
import type { DraftImage } from "@/lib/thesis-image-upload";
import { THESIS_IMAGE_LIMIT, validateThesisImage } from "@/lib/thesis-image-input";
export function ThesisImagePicker({
  images,
  onChange,
  disabled,
}: {
  images: DraftImage[];
  onChange: (images: DraftImage[]) => void;
  disabled: boolean;
}) {
  const [error, setError] = useState("");
  const [previews, setPreviews] = useState<string[]>([]);
  useEffect(() => {
    const urls = images.map((image) => URL.createObjectURL(image.file));
    setPreviews(urls);
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, [images]);
  return (
    <div className="thesis-image-picker">
      <label htmlFor="thesis-images">
        ANALYSIS IMAGES <span className="optional">OPTIONAL</span>
      </label>
      <p className="field-hint">
        Upload screenshots or charts to support your analysis. Up to 10 JPG, PNG or WebP images, 5
        MB each. Images become public with your thesis.
      </p>
      <input
        id="thesis-images"
        type="file"
        accept="image/png,image/jpeg,image/webp"
        multiple
        disabled={disabled || images.length >= THESIS_IMAGE_LIMIT}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          setError("");
          if (images.length + files.length > THESIS_IMAGE_LIMIT) {
            setError("You can attach at most 10 images. Remove an image before adding more.");
            return;
          }
          try {
            files.forEach(validateThesisImage);
            onChange([...images, ...files.map((file) => ({ id: crypto.randomUUID(), file }))]);
          } catch (err) {
            setError(err instanceof Error ? err.message : "Could not add images.");
          }
        }}
      />
      <p className="field-hint">
        {images.length} / 10 images
        {disabled && images.length === 0 ? " · Sign in to attach images." : ""}
      </p>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <div className="thesis-image-grid">
        {images.map((image, index) => (
          <figure key={image.id}>
            {previews[index] && <img src={previews[index]} alt={`Preview of ${image.file.name}`} />}
            <figcaption>{image.file.name}</figcaption>
            <Button
              type="button"
              variant="outline"
              disabled={disabled}
              onClick={() => {
                setError("");
                onChange(images.filter((item) => item.id !== image.id));
              }}
            >
              Remove image {index + 1}
            </Button>
          </figure>
        ))}
      </div>
    </div>
  );
}
