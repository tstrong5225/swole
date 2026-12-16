"use client";

import { useState } from "react";
import { LibraryError, setExerciseFormSettings, setExerciseTrackRir } from "@/lib/exerciseOps";
import type { Exercise } from "@/lib/types";
import { FormButton, FormThumb } from "./FormHelp";

const field = "mt-1 h-12 w-full rounded-xl border border-border bg-surface-2 px-3 text-base";

/** Exercise settings: custom form video / image links (any exercise). */
export function ExerciseFormSettings({ exercise }: { exercise: Exercise }) {
  const [video, setVideo] = useState(exercise.formVideoUrl ?? "");
  const [image, setImage] = useState(exercise.formImageUrl ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function save() {
    try {
      await setExerciseFormSettings(exercise.id, { videoUrl: video, imageUrl: image });
      setMsg({ ok: true, text: "Saved." });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof LibraryError ? e.message : "Could not save." });
    }
  }

  return (
    <>
    <section className="mt-4 rounded-2xl border border-border bg-surface p-4" aria-label="Tracking">
      <button
        type="button"
        role="switch"
        aria-checked={exercise.trackRir}
        onClick={() => void setExerciseTrackRir(exercise.id, !exercise.trackRir)}
        className="flex h-12 w-full items-center justify-between text-left"
      >
        <span>
          <span className="block font-semibold">Track RIR</span>
          <span className="block text-sm text-muted">Reps in reserve on each set</span>
        </span>
        <span className={`rounded-full px-3 py-1 text-sm font-semibold ${exercise.trackRir ? "bg-accent text-accent-fg" : "bg-surface-2 text-muted"}`}>
          {exercise.trackRir ? "On" : "Off"}
        </span>
      </button>
    </section>
    <section className="mt-4 rounded-2xl border border-border bg-surface p-4" aria-label="Form help">
      <div className="flex items-center">
        <FormThumb exercise={exercise} />
        <h2 className="flex-1 font-semibold">Form help</h2>
        <FormButton exercise={exercise} />
      </div>
      <p className="mt-1 text-sm text-muted">
        Without a saved video, Form searches YouTube for &ldquo;{exercise.name} proper form&rdquo;.
      </p>
      <label className="mt-3 block text-sm text-muted">
        Video link
        <input
          type="url"
          inputMode="url"
          placeholder="https://..."
          value={video}
          onChange={(e) => setVideo(e.target.value)}
          className={field}
        />
      </label>
      <label className="mt-3 block text-sm text-muted">
        Image link (optional)
        <input
          type="url"
          inputMode="url"
          placeholder="https://..."
          value={image}
          onChange={(e) => setImage(e.target.value)}
          className={field}
        />
      </label>
      <button type="button" onClick={() => void save()} className="mt-3 h-12 w-full rounded-xl bg-accent font-semibold text-accent-fg">
        Save form links
      </button>
      {msg && (
        <p role={msg.ok ? "status" : "alert"} className={`mt-2 text-sm ${msg.ok ? "text-accent" : "text-red-400"}`}>
          {msg.text}
        </p>
      )}
    </section>
    </>
  );
}
