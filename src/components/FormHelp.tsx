"use client";

import { useState } from "react";
import { formUrlFor, parseHttpUrl } from "@/lib/exercises";

type FormFields = { name: string; formVideoUrl?: string | null; formImageUrl?: string | null };

/** "Form" link: saved video if set, else a YouTube search. Opens in a new tab. */
export function FormButton({ exercise }: { exercise: FormFields }) {
  return (
    <a
      href={formUrlFor(exercise)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Form help for ${exercise.name}`}
      className="flex h-11 shrink-0 items-center rounded-lg border border-border bg-surface-2 px-3 text-sm font-medium"
    >
      Form
    </a>
  );
}

/** Thumbnail of the user's saved image URL; hidden if it fails to load. */
export function FormThumb({ exercise }: { exercise: FormFields }) {
  const url = exercise.formImageUrl ? parseHttpUrl(exercise.formImageUrl) : null;
  const [failed, setFailed] = useState<string | null>(null);
  if (!url || failed === url) return null;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" aria-label={`${exercise.name} image`} className="mr-2 shrink-0">
      {/* User-supplied URL: plain img, no optimisation proxy. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(url)}
        className="h-11 w-11 rounded-lg object-cover"
      />
    </a>
  );
}
