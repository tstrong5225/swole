import Link from "next/link";
import { ExerciseList } from "@/components/ExerciseList";

export default function Page() {
  return (
    <>
      <header className="mb-4 flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">Exercises</h1>
        <Link
          href="/exercises/new"
          className="flex h-12 items-center rounded-xl bg-accent px-4 font-semibold text-accent-fg active:opacity-80"
        >
          + New
        </Link>
      </header>
      <ExerciseList />
    </>
  );
}
